import { act, fireEvent, render, screen } from '@testing-library/react';
import { Canvas, FabricImage, FabricObject, IText, Point } from 'fabric';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import EditingTools from './EditingTools';
import { ShapeType, ToolType, type ToolSettings } from './types';
import {
  isEditableShortcutTarget,
  resolveToolShortcutMap,
} from './hooks/useToolShortcuts';

function renderEditingTools(activeTool: ToolType = ToolType.TEXT, target?: FabricObject) {
  const handlers = new Map<string, (event: unknown) => void>();
  const objects = target ? [target] : [];
  const scenePoint = new Point(24, 36);
  const onSettingsChange = vi.fn();
  const canvas = {
    add: vi.fn(),
    getActiveObject: vi.fn(() => target ?? null),
    getObjects: vi.fn(() => objects),
    getScenePoint: vi.fn(() => scenePoint),
    fire: vi.fn(),
    on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      handlers.set(event, value => handler(value));
    }),
    off: vi.fn(),
    renderAll: vi.fn(),
    searchPossibleTargets: vi.fn(() => ({ target, subTargets: [] })),
    setActiveObject: vi.fn(),
  } as unknown as Canvas;
  const toolSettings: ToolSettings = {
    brushSize: 8,
    brushColor: '#ffffff',
    eraserSize: 24,
    fillColor: '#4f46e5',
    maskColor: 'rgba(239, 68, 68, 0.45)',
    strokeColor: '#000000',
    strokeWidth: 2,
    opacity: 1,
    blendMode: 'source-over',
    shapeType: ShapeType.RECTANGLE,
  };

  const view = render(
    <EditingTools
      canvas={canvas}
      activeTool={activeTool}
      toolSettings={toolSettings}
      onSettingsChange={onSettingsChange}
      documentBounds={null}
      contentBounds={null}
      onDocumentBoundsChange={vi.fn()}
    />,
  );

  return { canvas, handlers, objects, scenePoint, onSettingsChange, ...view };
}

function createFilterImage() {
  const element = document.createElement('canvas');
  vi.spyOn(element, 'toDataURL').mockReturnValue('data:image/png;base64,aGVsbG8=');
  const image = new FabricImage(element);
  const applyFilters = vi.spyOn(image, 'applyFilters').mockImplementation(() => undefined);
  return { image, applyFilters };
}

describe('EditingTools text placement', () => {
  it('re-enters existing text without relying on Fabric pointer target finding', () => {
    const text = Object.create(IText.prototype) as IText;
    const enterEditing = vi.spyOn(text, 'enterEditing').mockImplementation(() => undefined);
    const { canvas, handlers, objects, scenePoint } = renderEditingTools(ToolType.TEXT, text);
    const mouseDown = handlers.get('mouse:down');

    expect(mouseDown).toBeDefined();
    const pointerEvent = new MouseEvent('mousedown');
    act(() => mouseDown?.({ e: pointerEvent }));

    expect(canvas.searchPossibleTargets).toHaveBeenCalledWith(objects, scenePoint);
    expect(canvas.setActiveObject).toHaveBeenCalledWith(text);
    expect(enterEditing).toHaveBeenCalledWith(pointerEvent);
    expect(canvas.add).not.toHaveBeenCalled();
  });

  it('does not offer inpaint-mask creation while inpainting is unavailable', () => {
    renderEditingTools(ToolType.SELECTION);

    expect(screen.queryByRole('button', { name: 'Create Inpaint Mask Area' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Crop Canvas to Selection' })).not.toBeNull();
  });
});

describe('EditingTools tool presets', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('saves and applies an active brush preset', async () => {
    const { onSettingsChange } = renderEditingTools(ToolType.BRUSH);

    fireEvent.change(screen.getByRole('textbox', { name: 'Preset name' }), {
      target: { value: 'Ink Detail' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('button', { name: 'Ink Detail' })).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Ink Detail' }));

    expect(onSettingsChange).toHaveBeenCalledWith(expect.objectContaining({
      brushSize: 8,
      brushColor: '#ffffff',
      opacity: 1,
      blendMode: 'source-over',
    }));
  });

  it('removes a selected user preset', async () => {
    renderEditingTools(ToolType.BRUSH);

    fireEvent.change(screen.getByRole('textbox', { name: 'Preset name' }), {
      target: { value: 'Temporary' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('button', { name: 'Temporary' })).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Temporary preset' }));

    expect(screen.queryByRole('button', { name: 'Temporary' })).toBeNull();
  });
});

describe('EditingTools shape subtools', () => {
  it('uses digit shortcuts and exposes the registered subtools', () => {
    const { onSettingsChange } = renderEditingTools(ToolType.SHAPE);

    expect(screen.getByRole('button', { name: 'Circle 2' })).not.toBeNull();
    fireEvent.keyDown(document, { key: '2' });
    expect(onSettingsChange).toHaveBeenCalledWith({ shapeType: ShapeType.CIRCLE });

    fireEvent.keyDown(document, { key: '3', ctrlKey: true });
    expect(onSettingsChange).not.toHaveBeenCalledWith({ shapeType: ShapeType.TRIANGLE });
  });
});

describe('EditingTools image filter history', () => {
  it('commits live filter edits once at the end of pointer or keyboard input', () => {
    const { image, applyFilters } = createFilterImage();
    const { canvas } = renderEditingTools(ToolType.SELECT, image);
    const brightnessSlider = screen.getAllByRole('slider')[0];

    fireEvent.change(brightnessSlider, { target: { value: '0.25' } });

    expect(applyFilters).toHaveBeenCalledOnce();
    expect(canvas.fire).not.toHaveBeenCalled();
    expect(image.toObject().filters).toEqual([{ type: 'Brightness', brightness: 0.25 }]);

    fireEvent.keyUp(brightnessSlider);

    expect(canvas.fire).toHaveBeenCalledOnce();
    expect(canvas.fire).toHaveBeenCalledWith('object:modified', { target: image });

    fireEvent.change(brightnessSlider, { target: { value: '0.5' } });
    fireEvent.pointerUp(brightnessSlider);

    expect(canvas.fire).toHaveBeenCalledTimes(2);
    expect(image.toObject().filters).toEqual([{ type: 'Brightness', brightness: 0.5 }]);
  });

  it('hydrates adjustment controls from the selected image filters', () => {
    const { image } = createFilterImage();
    const firstRender = renderEditingTools(ToolType.SELECT, image);
    const sliders = screen.getAllByRole('slider');

    fireEvent.change(sliders[0], { target: { value: '0.4' } });
    fireEvent.change(sliders[1], { target: { value: '-0.2' } });
    fireEvent.change(sliders[2], { target: { value: '0.3' } });
    fireEvent.change(sliders[3], { target: { value: '0.1' } });
    fireEvent.pointerUp(sliders[3]);

    expect(image.toObject().filters).toEqual([
      { type: 'Brightness', brightness: 0.4 },
      { type: 'Contrast', contrast: -0.2 },
      { type: 'Saturation', saturation: 0.3 },
      { type: 'Blur', blur: 0.1 },
    ]);

    firstRender.unmount();

    renderEditingTools(ToolType.SELECT, image);

    expect(screen.getAllByRole('slider').map(slider => (slider as HTMLInputElement).value)).toEqual([
      '0.4',
      '-0.2',
      '0.3',
      '0.1',
    ]);
  });

  it('flushes a pending filter edit when the canvas owner unmounts', () => {
    const { image } = createFilterImage();
    const view = renderEditingTools(ToolType.SELECT, image);
    const brightnessSlider = screen.getAllByRole('slider')[0];

    fireEvent.change(brightnessSlider, { target: { value: '0.3' } });
    expect(view.canvas.fire).not.toHaveBeenCalled();

    view.unmount();

    expect(view.canvas.fire).toHaveBeenCalledOnce();
    expect(view.canvas.fire).toHaveBeenCalledWith('object:modified', { target: image });
  });

  it('commits filter reset immediately', () => {
    const { image, applyFilters } = createFilterImage();
    const { canvas } = renderEditingTools(ToolType.SELECT, image);

    fireEvent.change(screen.getAllByRole('slider')[0], { target: { value: '0.5' } });
    fireEvent.pointerUp(screen.getAllByRole('slider')[0]);
    expect(canvas.fire).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Reset All Adjustments' }));

    expect(applyFilters).toHaveBeenCalledTimes(2);
    expect(canvas.fire).toHaveBeenCalledTimes(2);
    expect(canvas.fire).toHaveBeenLastCalledWith('object:modified', { target: image });
    expect(image.toObject().filters).toEqual([]);
  });
});

describe('Art tool shortcut contracts', () => {
  it('recovers persisted shortcut collisions deterministically', () => {
    const defaults = {
      select: 'v',
      marquee: 'm',
      brush: 'b',
    };

    expect(resolveToolShortcutMap({
      select: 'b',
      marquee: 'b',
      brush: 'v',
    }, defaults)).toEqual({
      select: 'b',
      marquee: 'm',
      brush: 'v',
    });
  });

  it('rejects invalid persisted keys and preserves unique defaults', () => {
    expect(resolveToolShortcutMap({
      select: 'F1',
      marquee: '',
      brush: ' ',
    }, {
      select: 'v',
      marquee: 'm',
      brush: 'b',
    })).toEqual({
      select: 'v',
      marquee: 'm',
      brush: 'b',
    });
  });

  it('detects native and plaintext-only rich-text targets', () => {
    const input = document.createElement('input');
    const plaintext = document.createElement('div');
    plaintext.setAttribute('contenteditable', 'plaintext-only');
    const plain = document.createElement('div');

    expect(isEditableShortcutTarget(input)).toBe(true);
    expect(isEditableShortcutTarget(plaintext)).toBe(true);
    expect(isEditableShortcutTarget(plain)).toBe(false);
  });
});
