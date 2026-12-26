import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Canvas as FabricCanvas, Group, Path, Rect, type FabricObject } from 'fabric';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ImageEditor from './ImageEditor';
import { ToolType } from './types';

const editorMocks = vi.hoisted(() => ({
  activeTool: 'selection',
  canRedo: false,
  canUndo: false,
  activateImageDocument: vi.fn(),
  getActiveImageDocumentId: vi.fn(() => 'canvas'),
  getImageDocumentTabs: vi.fn(() => [{
    id: 'canvas',
    name: 'Canvas',
    sourceReference: null as { projectId: string; referenceId: string } | null,
  }]),
  enqueueCanvasRestore: vi.fn((restore: () => Promise<void> | void) => Promise.resolve().then(restore)),
  fabricRef: { current: null as unknown },
  imageMap: null as unknown,
  isApplyingHistoryRef: { current: false },
  pushSnapshot: vi.fn(),
  redo: vi.fn(),
  resetHistory: vi.fn(),
  selectHistoryDocument: vi.fn(() => false),
  setActiveTool: vi.fn(),
  syncCanvasToYjs: vi.fn(),
  undo: vi.fn(),
  yImage: {
    delete: vi.fn(),
    get: vi.fn(() => undefined),
    observe: vi.fn(),
    set: vi.fn(),
    unobserve: vi.fn(),
  },
}));

vi.mock('fabric', async importOriginal => {
  const actual = await importOriginal<typeof import('fabric')>();

  class MockCanvas {
    static latest: MockCanvas | null = null;
    backgroundColor = 'transparent';
    defaultCursor = 'default';
    freeDrawingBrush: { width: number; color: string } | undefined;
    isDrawingMode = false;
    objects: object[] = [];
    activeObject: FabricObject | undefined;
    selection = true;
    skipTargetFind = false;
    viewportTransform = [1, 0, 0, 1, 0, 0];
    private readonly handlers = new Map<string, Array<(event: unknown) => void>>();

    constructor() {
      MockCanvas.latest = this;
    }

    on(event: string, handler: (event: unknown) => void) {
      const eventHandlers = this.handlers.get(event) ?? [];
      eventHandlers.push(handler);
      this.handlers.set(event, eventHandlers);
      return this;
    }

    off(event: string, handler: (event: unknown) => void) {
      this.handlers.set(
        event,
        (this.handlers.get(event) ?? []).filter(existing => existing !== handler),
      );
      return this;
    }

    emit(event: string, value: unknown) {
      for (const handler of this.handlers.get(event) ?? []) handler(value);
    }

    add(...objects: object[]) {
      this.objects.push(...objects);
      return this;
    }

    remove(object: object) {
      this.objects = this.objects.filter(existing => existing !== object);
      return this;
    }

    getObjects() {
      return this.objects;
    }

    getActiveObjects() {
      return this.activeObject ? [this.activeObject] : [];
    }

    getActiveObject() {
      return this.activeObject;
    }

    getWidth() {
      return 512;
    }

    getHeight() {
      return 512;
    }

    getZoom() {
      return this.viewportTransform[0];
    }

    getScenePoint(event: unknown) {
      const point = this.getPoint(event);
      const [a, b, c, d, e, f] = this.viewportTransform;
      const determinant = a * d - b * c;
      if (determinant === 0) return point;
      return {
        x: (d * (point.x - e) - c * (point.y - f)) / determinant,
        y: (a * (point.y - f) - b * (point.x - e)) / determinant,
      };
    }

    getViewportPoint(event: unknown) {
      return this.getPoint(event);
    }

    setDimensions() {}

    setViewportTransform(transform: number[]) {
      this.viewportTransform = [...transform];
    }

    setActiveObject = vi.fn((object: FabricObject) => {
      this.activeObject = object;
    });
    discardActiveObject = vi.fn(() => {
      this.activeObject = undefined;
      return this;
    });
    clear = vi.fn(() => {
      this.objects = [];
      return this;
    });
    renderAll = vi.fn();
    requestRenderAll = vi.fn();
    toObject = vi.fn(() => ({ objects: [] }));
    loadFromJSON = vi.fn(async () => this);
    dispose = vi.fn(async () => true);

    private getPoint(event: unknown) {
      if (typeof event !== 'object' || event === null) return { x: 0, y: 0 };
      const point = event as { x?: unknown; y?: unknown };
      return {
        x: typeof point.x === 'number' ? point.x : 0,
        y: typeof point.y === 'number' ? point.y : 0,
      };
    }
  }

  class MockPencilBrush {
    width = 1;
    color = '#000000';
  }

  return { ...actual, Canvas: MockCanvas, PencilBrush: MockPencilBrush };
});

vi.mock('../../core/KeyboardShortcuts', () => ({
  isKeyboardInteractiveTarget: () => false,
  registerEditorHistory: () => () => undefined,
}));

vi.mock('../../core/useStudioStore', () => ({
  useStudioStore: () => ({
    featureMaps: { image: editorMocks.imageMap ?? editorMocks.yImage },
    yExperimental: null,
  }),
}));

vi.mock('../../core/useWorktree', () => ({
  useWorktree: () => ({
    activeProposalId: null,
    isReviewMode: false,
    proposals: new Map(),
  }),
}));

vi.mock('../../components/layout/DockWorkspace', () => ({
  DockWorkspace: ({ panels }: { panels: Array<{ id: string; content: ReactNode }> }) => (
    <div>{panels.map(panel => <div key={panel.id}>{panel.content}</div>)}</div>
  ),
}));

vi.mock('./LayerManager', () => ({ default: () => null }));
vi.mock('./EditingTools', () => ({ default: () => null }));
vi.mock('./ArtToolLookup', () => ({ default: () => null }));
vi.mock('./hooks/useToolShortcuts', () => ({
  useToolShortcuts: () => ({ shortcuts: {} }),
}));
vi.mock('./hooks/useImageEditor', () => ({
  activateImageDocument: editorMocks.activateImageDocument,
  getActiveImageDocumentId: editorMocks.getActiveImageDocumentId,
  getImageDocumentTabs: editorMocks.getImageDocumentTabs,
  useImageEditor: () => ({
    activeTool: editorMocks.activeTool,
    canRedo: editorMocks.canRedo,
    canUndo: editorMocks.canUndo,
    enqueueCanvasRestore: editorMocks.enqueueCanvasRestore,
    fabricRef: editorMocks.fabricRef,
    isApplyingHistoryRef: editorMocks.isApplyingHistoryRef,
    pushSnapshot: editorMocks.pushSnapshot,
    redo: editorMocks.redo,
    resetHistory: editorMocks.resetHistory,
    selectHistoryDocument: editorMocks.selectHistoryDocument,
    setActiveTool: editorMocks.setActiveTool,
    syncCanvasToYjs: editorMocks.syncCanvasToYjs,
    undo: editorMocks.undo,
  }),
}));

interface CanvasHarness {
  clear: ReturnType<typeof vi.fn>;
  activeObject: FabricObject | undefined;
  add(...objects: object[]): CanvasHarness;
  discardActiveObject: ReturnType<typeof vi.fn>;
  emit(event: string, value: unknown): void;
  getObjects(): object[];
  getActiveObject(): FabricObject | undefined;
  remove(object: object): CanvasHarness;
  selection: boolean;
  skipTargetFind: boolean;
  setActiveObject: ReturnType<typeof vi.fn>;
  setViewportTransform(transform: number[]): void;
  viewportTransform: number[];
}

const mockCanvasType = FabricCanvas as unknown as { latest: CanvasHarness | null };

async function renderEditor() {
  const view = render(<ImageEditor />);
  await waitFor(() => {
    expect(mockCanvasType.latest).not.toBeNull();
  });
  const canvas = mockCanvasType.latest as CanvasHarness;
  await waitFor(() => expect(canvas.clear).toHaveBeenCalledOnce());
  return { canvas, container: view.container, rerender: view.rerender };
}

function pointerEvent(button: number, x: number, y: number) {
  return { e: { button, x, y, altKey: false } };
}

describe('ImageEditor canvas behavior', () => {
  beforeEach(() => {
    editorMocks.activeTool = ToolType.SELECTION;
    editorMocks.fabricRef.current = null;
    editorMocks.imageMap = null;
    editorMocks.activateImageDocument.mockClear();
    editorMocks.getActiveImageDocumentId.mockReturnValue('canvas');
    editorMocks.getImageDocumentTabs.mockReturnValue([
      { id: 'canvas', name: 'Canvas', sourceReference: null },
    ]);
    mockCanvasType.latest = null;
    editorMocks.yImage.get.mockReturnValue(undefined);
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
  });

  describe('ImageEditor mutation history', () => {
    beforeEach(() => {
      editorMocks.activeTool = ToolType.SELECT;
      editorMocks.fabricRef.current = null;
      editorMocks.imageMap = null;
      mockCanvasType.latest = null;
      editorMocks.yImage.get.mockReturnValue(undefined);
      vi.stubGlobal('ResizeObserver', class {
        observe() {}
        disconnect() {}
      });
    });

    it('synchronizes and snapshots ordinary object modifications', async () => {
      const { canvas } = await renderEditor();
      editorMocks.syncCanvasToYjs.mockClear();
      editorMocks.pushSnapshot.mockClear();

      act(() => canvas.emit('object:modified', { target: {} }));

      expect(editorMocks.syncCanvasToYjs).toHaveBeenCalledOnce();
      expect(editorMocks.pushSnapshot).toHaveBeenCalledOnce();
    });

    it('disables target finding for every non-Select tool and restores it for Select', async () => {
      const { canvas, rerender } = await renderEditor();
      const nonSelectTools = [
        ToolType.BRUSH,
        ToolType.ERASER,
        ToolType.SELECTION,
        ToolType.SHAPE,
        ToolType.TEXT,
        ToolType.CROP,
      ];

      for (const tool of nonSelectTools) {
        editorMocks.activeTool = tool;
        act(() => rerender(<ImageEditor />));
        expect(canvas.selection).toBe(false);
        expect(canvas.skipTargetFind).toBe(true);
      }

      editorMocks.activeTool = ToolType.SELECT;
      act(() => rerender(<ImageEditor />));
      expect(canvas.selection).toBe(true);
      expect(canvas.skipTargetFind).toBe(false);
    });
  });

  describe('LayerManager mutation history', () => {
    async function renderLayerManager() {
      const { default: LayerManager } = await vi.importActual<typeof import('./LayerManager')>('./LayerManager');
      const targetState = {
        visible: true,
        selectable: true,
        evented: true,
        opacity: 1,
        globalCompositeOperation: 'source-over' as GlobalCompositeOperation,
        layerName: 'Layer 1',
      };
      const set = vi.fn((properties: Partial<typeof targetState>) => {
        Object.assign(targetState, properties);
      });
      const target = Object.assign(targetState, {
        set,
        getBoundingRect: () => ({ left: 0, top: 0, width: 16, height: 16 }),
        clone: vi.fn(async () => Object.assign({}, targetState, {
          set: vi.fn(),
          getBoundingRect: () => ({ left: 20, top: 20, width: 16, height: 16 }),
        })),
      }) as unknown as FabricObject;
      const handlers = new Map<string, Set<(event: unknown) => void>>();
      const objects = [target];
      const canvas = {
        fire: vi.fn((event: string, value: unknown) => {
          handlers.get(event)?.forEach(handler => handler(value));
        }),
        getActiveObjects: vi.fn(() => [target]),
        getObjects: vi.fn(() => objects),
        add: vi.fn((object: FabricObject) => {
          objects.push(object);
          canvas.fire('object:added', { target: object });
        }),
        remove: vi.fn((object: FabricObject) => {
          const index = objects.indexOf(object);
          if (index >= 0) objects.splice(index, 1);
          canvas.fire('object:removed', { target: object });
        }),
        setActiveObject: vi.fn(),
        off: vi.fn((event: string, handler: (event: unknown) => void) => {
          handlers.get(event)?.delete(handler);
        }),
        on: vi.fn((event: string, handler: (event: unknown) => void) => {
          const eventHandlers = handlers.get(event) ?? new Set();
          eventHandlers.add(handler);
          handlers.set(event, eventHandlers);
        }),
        renderAll: vi.fn(),
      } as unknown as FabricCanvas;

      render(
        <LayerManager
          canvas={canvas}
          documentBounds={null}
          contentBounds={null}
          onDocumentBoundsChange={vi.fn()}
          onGenerationBoundsChange={vi.fn()}
        />,
      );

      return { canvas, set, target };
    }

    it('batches opacity edits until the slider interaction ends', async () => {
      const { canvas, set, target } = await renderLayerManager();
      const opacitySlider = screen.getByRole('slider');

      fireEvent.change(opacitySlider, { target: { value: '60' } });
      fireEvent.change(opacitySlider, { target: { value: '35' } });

      expect(set).toHaveBeenLastCalledWith({ opacity: 0.35 });
      expect(canvas.fire).not.toHaveBeenCalled();

      fireEvent.pointerUp(opacitySlider);

      expect(canvas.fire).toHaveBeenCalledOnce();
      expect(canvas.fire).toHaveBeenCalledWith('object:modified', { target });

      fireEvent.change(opacitySlider, { target: { value: '25' } });
      fireEvent.keyUp(opacitySlider);

      expect(canvas.fire).toHaveBeenCalledTimes(2);
    });

    it('commits visibility changes immediately', async () => {
      const { canvas, set, target } = await renderLayerManager();

      fireEvent.click(screen.getByTitle('Hide layer'));

      expect(set).toHaveBeenCalledWith({ visible: false });
      expect(canvas.fire).toHaveBeenCalledOnce();
      expect(canvas.fire).toHaveBeenCalledWith('object:modified', { target });
    });

    it('commits lock changes immediately', async () => {
      const { canvas, set, target } = await renderLayerManager();

      fireEvent.click(screen.getByTitle('Lock layer'));

      expect(set).toHaveBeenCalledWith({ selectable: false, evented: false });
      expect(canvas.fire).toHaveBeenCalledOnce();
      expect(canvas.fire).toHaveBeenCalledWith('object:modified', { target });
    });

    it('commits blend-mode changes immediately', async () => {
      const { canvas, set, target } = await renderLayerManager();

      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'multiply' } });

      expect(set).toHaveBeenCalledWith({ globalCompositeOperation: 'multiply' });
      expect(canvas.fire).toHaveBeenCalledOnce();
      expect(canvas.fire).toHaveBeenCalledWith('object:modified', { target });
    });

    it('commits a layer rename immediately', async () => {
      const { canvas, target } = await renderLayerManager();

      fireEvent.doubleClick(screen.getByText('Layer 1'));
      const nameInput = screen.getByRole('textbox');
      fireEvent.change(nameInput, { target: { value: 'Hero' } });
      fireEvent.keyDown(nameInput, { key: 'Enter' });

      expect((target as FabricObject & { layerName?: string }).layerName).toBe('Hero');
      expect(canvas.fire).toHaveBeenCalledOnce();
      expect(canvas.fire).toHaveBeenCalledWith('object:modified', { target });
    });

    it('uses Fabric add/remove events for duplicate and delete operations', async () => {
      const { canvas, target } = await renderLayerManager();

      fireEvent.click(screen.getByTitle('Duplicate layer'));
      await waitFor(() => expect(vi.mocked(canvas.add)).toHaveBeenCalledOnce());
      expect(vi.mocked(canvas.fire)).toHaveBeenCalledWith('object:added', expect.objectContaining({ target: expect.anything() }));

      vi.mocked(canvas.fire).mockClear();
      fireEvent.click(screen.getAllByTitle('Delete layer')[1]);
      expect(vi.mocked(canvas.remove)).toHaveBeenCalledWith(target);
      expect(vi.mocked(canvas.fire)).toHaveBeenCalledWith('object:removed', { target });
    });
  });

  describe('ImageEditor logical paint layer', () => {
    beforeEach(() => {
      editorMocks.activeTool = ToolType.BRUSH;
      editorMocks.fabricRef.current = null;
      editorMocks.imageMap = null;
      mockCanvasType.latest = null;
      editorMocks.yImage.get.mockReturnValue(undefined);
      vi.stubGlobal('ResizeObserver', class {
        observe() {}
        disconnect() {}
      });
    });

    it('groups brush and eraser paths in one layer and preserves erase compositing', async () => {
      const { canvas, rerender } = await renderEditor();
      editorMocks.syncCanvasToYjs.mockClear();
      editorMocks.pushSnapshot.mockClear();
      const brushStroke = new Path('M 0 0 L 20 20');

      act(() => {
        canvas.emit('before:path:created', { path: brushStroke });
        canvas.emit('path:created', { path: brushStroke });
      });

      expect(canvas.getObjects()).toHaveLength(1);
      const paintLayer = canvas.getObjects()[0] as Group & {
        isPaintLayer?: boolean;
      };
      expect(paintLayer.isPaintLayer).toBe(true);
      expect(paintLayer.getObjects()).toEqual([brushStroke]);
      expect(editorMocks.syncCanvasToYjs).toHaveBeenCalledOnce();
      expect(editorMocks.pushSnapshot).toHaveBeenCalledOnce();

      editorMocks.activeTool = ToolType.ERASER;
      act(() => rerender(<ImageEditor />));
      const eraserStroke = new Path('M 0 0 L 12 12');
      act(() => {
        canvas.emit('before:path:created', { path: eraserStroke });
        canvas.emit('path:created', { path: eraserStroke });
      });

      expect(canvas.getObjects()).toEqual([paintLayer]);
      expect(paintLayer.getObjects()).toEqual([brushStroke, eraserStroke]);
      expect(eraserStroke.globalCompositeOperation).toBe('destination-out');
      expect((eraserStroke as Path & { isEraser?: boolean }).isEraser).toBe(true);
      expect(editorMocks.syncCanvasToYjs).toHaveBeenCalledTimes(2);
      expect(editorMocks.pushSnapshot).toHaveBeenCalledTimes(2);
    });
  });

  it('discards an in-progress marquee instead of committing it after cancellation', async () => {
    const { canvas } = await renderEditor();

    act(() => {
      canvas.emit('mouse:down', pointerEvent(0, 10, 10));
      canvas.emit('mouse:move', pointerEvent(0, 40, 40));
      window.dispatchEvent(new Event('pointercancel'));
      canvas.emit('mouse:up', pointerEvent(0, 40, 40));
    });

    expect(canvas.getObjects()).toHaveLength(0);
    expect(canvas.setActiveObject).not.toHaveBeenCalled();
  });

  it('stops panning and restores Select hit selection after cancellation', async () => {
    editorMocks.activeTool = ToolType.SELECT;
    const { canvas } = await renderEditor();
    const originalTransform = [...canvas.viewportTransform];

    act(() => {
      canvas.emit('mouse:down', pointerEvent(1, 10, 10));
      window.dispatchEvent(new Event('pointercancel'));
      canvas.emit('mouse:move', pointerEvent(0, 40, 40));
    });

    expect(canvas.viewportTransform).toEqual(originalTransform);
    expect(canvas.selection).toBe(true);
  });

  it('creates exact marquee bounds in scene space under zoom and pan', async () => {
    editorMocks.activeTool = ToolType.SELECTION;
    const { canvas } = await renderEditor();
    canvas.setViewportTransform([2, 0, 0, 2, 10, 20]);

    act(() => {
      canvas.emit('mouse:down', pointerEvent(0, 110, 70));
      canvas.emit('mouse:move', pointerEvent(0, 210, 150));
      canvas.emit('mouse:up', pointerEvent(0, 210, 150));
    });

    const marquee = canvas.getObjects()[0] as Rect;
    expect(marquee.left).toBe(50);
    expect(marquee.top).toBe(25);
    expect(marquee.width).toBe(50);
    expect(marquee.height).toBe(40);
  });

  it('cancels a pending shape when the image map changes during a project switch', async () => {
    editorMocks.activeTool = ToolType.SHAPE;
    const { canvas, container, rerender } = await renderEditor();

    act(() => {
      canvas.emit('mouse:down', pointerEvent(0, 10, 10));
      canvas.emit('mouse:move', pointerEvent(0, 50, 50));
    });
    expect(canvas.getObjects()).toHaveLength(1);

    const nextImageMap = {
      delete: vi.fn(),
      get: vi.fn(() => undefined),
      observe: vi.fn(),
      set: vi.fn(),
      unobserve: vi.fn(),
    };
    editorMocks.imageMap = nextImageMap;
    rerender(<ImageEditor />);
    await waitFor(() => expect(nextImageMap.get).toHaveBeenCalled());
    await waitFor(() => expect(mockCanvasType.latest).not.toBe(canvas));
    const nextCanvas = mockCanvasType.latest as CanvasHarness;
    await waitFor(() => expect(nextCanvas.clear).toHaveBeenCalledOnce());
    await waitFor(() => {
      expect(container.querySelector('.studio-canvas-viewport')?.classList.contains('pointer-events-none')).toBe(false);
    });

    act(() => nextCanvas.emit('mouse:up', pointerEvent(0, 50, 50)));

    expect(nextCanvas.getObjects()).toHaveLength(0);
    expect(nextCanvas.setActiveObject).not.toHaveBeenCalled();
    expect(canvas.setActiveObject).not.toHaveBeenCalled();
  });

  it('discards an in-progress marquee when the image map changes during a project switch', async () => {
    editorMocks.activeTool = ToolType.SELECTION;
    const { canvas, rerender } = await renderEditor();

    act(() => {
      canvas.emit('mouse:down', pointerEvent(0, 10, 10));
      canvas.emit('mouse:move', pointerEvent(0, 50, 50));
    });
    expect(canvas.getObjects()).toHaveLength(1);

    const nextImageMap = {
      delete: vi.fn(),
      get: vi.fn(() => undefined),
      observe: vi.fn(),
      set: vi.fn(),
      unobserve: vi.fn(),
    };
    editorMocks.imageMap = nextImageMap;
    rerender(<ImageEditor />);
    await waitFor(() => expect(nextImageMap.get).toHaveBeenCalled());
    await waitFor(() => expect(mockCanvasType.latest).not.toBe(canvas));
    const nextCanvas = mockCanvasType.latest as CanvasHarness;
    await waitFor(() => expect(nextCanvas.clear).toHaveBeenCalledOnce());

    act(() => nextCanvas.emit('mouse:up', pointerEvent(0, 50, 50)));

    expect(nextCanvas.getObjects()).toHaveLength(0);
    expect(nextCanvas.setActiveObject).not.toHaveBeenCalled();
  });

  it('copies a selected canvas object and pastes an offset duplicate', async () => {
    const { canvas } = await renderEditor();
    const sourceObject = new Rect({
      left: 10,
      top: 12,
      width: 20,
      height: 24,
      fill: '#ffffff',
    });

    act(() => {
      canvas.add(sourceObject);
      canvas.activeObject = sourceObject;
      canvas.emit('selection:created', {});
    });

    fireEvent.click(screen.getByRole('button', { name: 'Copy selected object' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Paste copied object' }).hasAttribute('disabled')).toBe(false);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Paste copied object' }));

    await waitFor(() => expect(canvas.getObjects()).toHaveLength(2));
    const pastedObject = canvas.getObjects()[1] as Rect;
    expect(pastedObject).not.toBe(sourceObject);
    expect(pastedObject.left).toBe(22);
    expect(pastedObject.top).toBe(24);
  });

  it('cuts the selected canvas object so it can be moved with paste', async () => {
    const { canvas } = await renderEditor();
    const sourceObject = new Rect({
      left: 30,
      top: 40,
      width: 20,
      height: 24,
      fill: '#ffffff',
    });

    act(() => {
      canvas.add(sourceObject);
      canvas.activeObject = sourceObject;
      canvas.emit('selection:created', {});
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cut selected object' }));
    await waitFor(() => expect(canvas.getObjects()).toHaveLength(0));
    fireEvent.click(screen.getByRole('button', { name: 'Paste copied object' }));

    await waitFor(() => expect(canvas.getObjects()).toHaveLength(1));
    const movedObject = canvas.getObjects()[0] as Rect;
    expect(movedObject).not.toBe(sourceObject);
    expect(movedObject.left).toBe(42);
    expect(movedObject.top).toBe(52);
  });

  it('renders saved image document tabs and activates the selected document', async () => {
    editorMocks.getImageDocumentTabs.mockReturnValue([
      { id: 'canvas', name: 'Canvas', sourceReference: null },
      {
        id: 'reference:project:file',
        name: 'armor.png',
        sourceReference: { projectId: 'project', referenceId: 'file' },
      },
    ]);
    const { canvas } = await renderEditor();

    expect(screen.getByRole('tab', { name: 'armor.png' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'armor.png' }));

    expect(editorMocks.activateImageDocument).toHaveBeenCalledWith(
      editorMocks.yImage,
      'reference:project:file',
    );
    expect(canvas.clear).toHaveBeenCalledOnce();
  });
});
