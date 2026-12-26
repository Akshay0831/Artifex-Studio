import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Canvas,
  PencilBrush,
  FabricImage,
  FabricObject,
  Group,
  Point,
  Rect,
  Circle,
  Triangle,
} from 'fabric';
import {
  ClipboardPaste,
  Copy,
  Download,
  Undo2,
  Redo2,
  Layers,
  SlidersHorizontal,
  Image as ImageIcon,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Paintbrush,
  Maximize2,
  Minimize2,
  Scissors,
  Wand2,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import {
  isKeyboardInteractiveTarget,
  registerEditorHistory,
} from '../../core/KeyboardShortcuts';
import { useStudioStore } from '../../core/useStudioStore';
import { useWorktree } from '../../core/useWorktree';
import {
  activateImageDocument,
  getActiveImageDocumentId,
  getImageDocumentTabs,
  type ImageDocumentTab,
  useImageEditor,
} from './hooks/useImageEditor';
import { DockWorkspace, type DockLayoutNode } from '../../components/layout/DockWorkspace';
import LayerManager from './LayerManager';
import EditingTools from './EditingTools';
import { ShapeType, ToolType, ToolSettings } from './types';
import ArtToolLookup from './ArtToolLookup';
import { useToolShortcuts } from './hooks/useToolShortcuts';
import './art-image-editor.css';
import {
  CANVAS_OBJECT_PROPERTIES,
  DEFAULT_DOCUMENT_BOUNDS,
  type CanvasBounds,
  getCanvasContentBounds,
  getCanvasExportBounds,
  getFitViewportTransform,
  isCanvasBounds,
} from './canvasBounds';

const CANVAS_SIZE = 512;
const ART_TOOL_SHORTCUTS = {
  select: 'v',
  selection: 'm',
  brush: 'b',
  eraser: 'e',
  shape: 'u',
  text: 't',
  crop: 'c',
};
const DEFAULT_ART_EDITOR_LAYOUT: DockLayoutNode = {
  kind: 'split',
  axis: 'horizontal',
  ratio: 0.7,
  first: { kind: 'panel', panelId: 'canvas' },
  second: {
    kind: 'split',
    axis: 'vertical',
    ratio: 0.5,
    first: { kind: 'panel', panelId: 'layers' },
    second: { kind: 'panel', panelId: 'tool-options' },
  },
};

type ArtCanvasObject = FabricObject & {
  layerName?: string;
  isEraser?: boolean;
  isPaintLayer?: boolean;
  isTransient?: boolean;
  isMask?: boolean;
  isMarquee?: boolean;
};

type ArtPaintLayer = Group & ArtCanvasObject;

type CanvasGesture =
  | {
      kind: 'shape';
      start: Point;
      shapeType: ShapeType;
      object: ArtCanvasObject;
    }
  | {
      kind: 'crop';
      start: Point;
      object: Rect & ArtCanvasObject;
    };

function createShapePreview(
  shapeType: ShapeType,
  point: Point,
  settings: ToolSettings,
): ArtCanvasObject {
  const options = {
    left: point.x,
    top: point.y,
    originX: 'left' as const,
    originY: 'top' as const,
    fill: settings.fillColor,
    stroke: settings.strokeColor,
    strokeWidth: settings.strokeWidth,
    strokeDashArray: [4, 3],
    opacity: Math.min(settings.opacity, 0.65),
    selectable: false,
    evented: false,
    objectCaching: false,
  };
  const object = shapeType === ShapeType.CIRCLE
    ? new Circle({ ...options, radius: 1 })
    : shapeType === ShapeType.TRIANGLE
      ? new Triangle({ ...options, width: 1, height: 1 })
      : new Rect({ ...options, width: 1, height: 1 });
  return Object.assign(object, { isTransient: true });
}

function updateShapePreview(
  object: ArtCanvasObject,
  shapeType: ShapeType,
  start: Point,
  end: Point,
) {
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  if (shapeType === ShapeType.CIRCLE) {
    const diameter = Math.max(1, Math.abs(deltaX), Math.abs(deltaY));
    object.set({
      left: deltaX < 0 ? start.x - diameter : start.x,
      top: deltaY < 0 ? start.y - diameter : start.y,
      radius: diameter / 2,
    });
  } else {
    object.set({
      left: Math.min(start.x, end.x),
      top: Math.min(start.y, end.y),
      width: Math.max(1, Math.abs(deltaX)),
      height: Math.max(1, Math.abs(deltaY)),
    });
  }
  object.setCoords();
}

const ImageEditor: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const { featureMaps, yExperimental } = useStudioStore();
  const yImage = featureMaps.image;
  const { isReviewMode, activeProposalId, proposals } = useWorktree();
  const [activeDocumentId, setActiveDocumentId] = useState('canvas');
  const [imageDocumentTabs, setImageDocumentTabs] = useState<ImageDocumentTab[]>([
    { id: 'canvas', name: 'Canvas', sourceReference: null },
  ]);

  useEffect(() => {
    const updateDocuments = (event?: { keysChanged: Set<string> }) => {
      if (event && !event.keysChanged.has('imageDocuments')) return;
      try {
        setImageDocumentTabs(getImageDocumentTabs(yImage));
        setActiveDocumentId(getActiveImageDocumentId(yImage));
      } catch (error) {
        console.error('Image document tabs could not be loaded', error);
        toast.error('Saved image document tabs could not be loaded.');
      }
    };

    yImage.observe(updateDocuments);
    updateDocuments();
    return () => yImage.unobserve(updateDocuments);
  }, [yImage]);

  const {
    fabricRef,
    isApplyingHistoryRef,
    enqueueCanvasRestore,
    activeTool,
    setActiveTool,
    syncCanvasToYjs,
    pushSnapshot,
    selectHistoryDocument,
    undo,
    redo,
    canUndo,
    canRedo
  } = useImageEditor(yImage, activeDocumentId);
  const { shortcuts: toolShortcuts } = useToolShortcuts(
    'studio-art-tool-shortcuts:v1',
    ART_TOOL_SHORTCUTS,
    setActiveTool,
  );

  const [canvas, setCanvas] = useState<Canvas | null>(null);
  const [selectedLayer, setSelectedLayer] = useState<number | null>(null);
  const [selectedCanvasObject, setSelectedCanvasObject] = useState<FabricObject | null>(null);
  const [clipboardObject, setClipboardObject] = useState<FabricObject | null>(null);
  const [contentBounds, setContentBounds] = useState<CanvasBounds | null>(null);
  const [documentBounds, setDocumentBounds] = useState<CanvasBounds | null>(null);
  const [canvasStateReady, setCanvasStateReady] = useState(false);
  const [zoomLevel, setZoomLevel] = useState<number>(100);
  const [isSpacePanning, setIsSpacePanning] = useState<boolean>(false);
  const [isMaskMode] = useState<boolean>(false);
  const activeToolRef = useRef(activeTool);
  const isSpacePanningRef = useRef(isSpacePanning);
  const toolSettingsRef = useRef<ToolSettings | null>(null);
  const activeImageDataRef = useRef<string | null | undefined>(undefined);
  const activeImagePreviewRef = useRef<boolean | null | undefined>(undefined);
  const imageLoadRevisionRef = useRef(0);
  const canvasRestoreRevisionRef = useRef(0);
  const isRestoringCanvasRef = useRef(false);
  const isMutatingCanvasStructureRef = useRef(false);
  const isFreeDrawingPathPendingRef = useRef(false);
  const paintLayerRef = useRef<ArtPaintLayer | null>(null);
  const activeDocumentIdRef = useRef(activeDocumentId);
  const clipboardPasteCountRef = useRef(0);
  const canvasGestureRef = useRef<CanvasGesture | null>(null);
  const cancelCanvasPointerInteractionsRef = useRef<((removeCanvasObjects: boolean) => void) | null>(null);
  const contentBoundsRef = useRef<CanvasBounds | null>(null);
  contentBoundsRef.current = contentBounds;
  activeDocumentIdRef.current = activeDocumentId;
  const viewBoundsRef = useRef(DEFAULT_DOCUMENT_BOUNDS);
  viewBoundsRef.current = documentBounds ?? contentBounds ?? DEFAULT_DOCUMENT_BOUNDS;
  useEffect(() => { activeToolRef.current = activeTool; }, [activeTool]);
  useEffect(() => { isSpacePanningRef.current = isSpacePanning; }, [isSpacePanning]);
  const [isFocusMode, setIsFocusMode] = useState<boolean>(false);

  const handleDocumentBoundsChange = useCallback((bounds: CanvasBounds | null) => {
    const nextBounds = isCanvasBounds(bounds) ? { ...bounds } : null;
    setDocumentBounds(nextBounds);
    if (nextBounds) yImage?.set('documentBounds', nextBounds);
    else yImage?.delete('documentBounds');
  }, [yImage]);
  const handleGenerationBoundsChange = useCallback((bounds: CanvasBounds | null) => {
    if (bounds) yImage?.set('generationBounds', bounds);
    else yImage?.delete('generationBounds');
  }, [yImage]);

  const fitCanvasToBounds = useCallback((bounds: CanvasBounds) => {
    const currentCanvas = fabricRef.current;
    if (!currentCanvas) return;

    const transform = getFitViewportTransform(
      currentCanvas.getWidth(),
      currentCanvas.getHeight(),
      bounds,
    );
    currentCanvas.setViewportTransform(transform);
    setZoomLevel(Math.round(transform[0] * 100));
  }, [fabricRef]);

  const handleActivateDocument = (documentId: string) => {
    try {
      activateImageDocument(yImage, documentId);
    } catch (error) {
      console.error('Image document could not be opened', error);
      toast.error('Image document could not be opened.');
    }
  };

  const handleCopySelection = useCallback(async (removeSource = false) => {
    const currentCanvas = fabricRef.current;
    const selectedObject = currentCanvas?.getActiveObject() ?? selectedCanvasObject;
    if (!currentCanvas || !selectedObject) return;
    const sourceDocumentId = activeDocumentIdRef.current;

    try {
      const copiedObject = await selectedObject.clone(CANVAS_OBJECT_PROPERTIES);
      if (
        fabricRef.current !== currentCanvas ||
        activeDocumentIdRef.current !== sourceDocumentId
      ) return;
      setClipboardObject(copiedObject);
      clipboardPasteCountRef.current = 0;
      if (removeSource) {
        currentCanvas.discardActiveObject();
        currentCanvas.remove(selectedObject);
        currentCanvas.requestRenderAll();
        setSelectedCanvasObject(null);
      }
    } catch (error) {
      console.error('Canvas selection copy failed', error);
      toast.error('The selected canvas object could not be copied.');
    }
  }, [fabricRef, selectedCanvasObject]);

  const handlePasteSelection = useCallback(async () => {
    const currentCanvas = fabricRef.current;
    const sourceObject = clipboardObject;
    if (!currentCanvas || !sourceObject) return;
    const targetDocumentId = activeDocumentIdRef.current;

    try {
      const pastedObject = await sourceObject.clone(CANVAS_OBJECT_PROPERTIES);
      if (
        fabricRef.current !== currentCanvas ||
        activeDocumentIdRef.current !== targetDocumentId
      ) return;
      clipboardPasteCountRef.current += 1;
      const offset = clipboardPasteCountRef.current * 12;
      pastedObject.set({
        left: (pastedObject.left ?? 0) + offset,
        top: (pastedObject.top ?? 0) + offset,
      });
      currentCanvas.add(pastedObject);
      currentCanvas.setActiveObject(pastedObject);
      currentCanvas.requestRenderAll();
      setSelectedCanvasObject(pastedObject);
    } catch (error) {
      console.error('Canvas selection paste failed', error);
      toast.error('The copied canvas object could not be pasted.');
    }
  }, [clipboardObject, fabricRef]);

  useEffect(() => {
    if (!yImage) {
      setDocumentBounds(null);
      return;
    }

    const updateBounds = () => {
      const savedBounds = yImage.get('documentBounds');
      setDocumentBounds(isCanvasBounds(savedBounds) ? { ...savedBounds } : null);
    };

    yImage.observe(updateBounds);
    updateBounds();
    return () => yImage.unobserve(updateBounds);
  }, [yImage]);

  const [toolSettings, setToolSettings] = useState<ToolSettings>({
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
  });
  toolSettingsRef.current = toolSettings;

  const handleSettingsChange = (newSettings: Partial<ToolSettings>) => {
    setToolSettings(prev => ({ ...prev, ...newSettings }));

    if (fabricRef.current && (activeTool === ToolType.BRUSH || isMaskMode) && fabricRef.current.freeDrawingBrush) {
      fabricRef.current.freeDrawingBrush.width = newSettings.brushSize || toolSettings.brushSize;
      fabricRef.current.freeDrawingBrush.color = isMaskMode
        ? (newSettings.maskColor || toolSettings.maskColor)
        : (newSettings.brushColor || toolSettings.brushColor);
    }

    if (fabricRef.current && activeTool === ToolType.ERASER && fabricRef.current.freeDrawingBrush) {
      fabricRef.current.freeDrawingBrush.width = newSettings.eraserSize || toolSettings.eraserSize;
    }
  };

  // Initialize canvas
  useEffect(() => {
    let active = true;
    let cleanupCanvas: (() => void) | null = null;
    const initializeCanvas = () => {
      if (!active || !canvasRef.current) return;

      const c = new Canvas(canvasRef.current, {
        width: CANVAS_SIZE,
        height: CANVAS_SIZE,
        backgroundColor: 'transparent',
        preserveObjectStacking: true,
        selection: true,
        defaultCursor: 'crosshair',
        hoverCursor: 'crosshair'
      });

      let disposed = false;
      let removePointerCancel = () => {};
      cleanupCanvas = () => {
        if (disposed) return;
        disposed = true;
        removePointerCancel();
        paintLayerRef.current = null;
        canvasGestureRef.current = null;
        cancelCanvasPointerInteractionsRef.current = null;
        if (fabricRef.current === c) fabricRef.current = null;
        void enqueueCanvasRestore(async () => {
          await c.dispose();
        }).catch(error => {
          console.error('Canvas disposal failed', error);
        });
      };

      fabricRef.current = c;
      setCanvas(c);

      const pencilBrush = new PencilBrush(c);
      c.freeDrawingBrush = pencilBrush;
      c.isDrawingMode = false;

      // History & Sync events
      const handleMutation = (event?: { target?: FabricObject }) => {
        const target = event?.target as ArtCanvasObject | undefined;
        if (
          isRestoringCanvasRef.current ||
          isApplyingHistoryRef.current ||
          isMutatingCanvasStructureRef.current ||
          isFreeDrawingPathPendingRef.current ||
          target?.isTransient
        ) return;
        setContentBounds(getCanvasContentBounds(c));
        syncCanvasToYjs();
        pushSnapshot();
      };

      const handleSelection = () => {
        const activeObject = c.getActiveObject();
        const layerIndex = activeObject ? c.getObjects().indexOf(activeObject) : -1;
        setSelectedLayer(layerIndex !== -1 ? layerIndex : null);
        setSelectedCanvasObject(activeObject ?? null);
      };

      c.on('object:modified', handleMutation);
      c.on('object:added', handleMutation);
      c.on('object:removed', event => {
        if (event.target === paintLayerRef.current) paintLayerRef.current = null;
        handleMutation(event);
      });
      c.on('before:path:created', event => {
        isFreeDrawingPathPendingRef.current = true;
        const stroke = event.path as ArtCanvasObject;
        const isEraser = activeToolRef.current === ToolType.ERASER;
        stroke.isTransient = true;
        stroke.isEraser = isEraser;
        stroke.set({
          globalCompositeOperation: isEraser ? 'destination-out' : 'source-over',
          selectable: false,
          evented: false,
          objectCaching: false,
        });
      });
      c.on('path:created', event => {
        const stroke = event.path as ArtCanvasObject;
        const isEraser = stroke.isEraser === true;
        const existingLayer = paintLayerRef.current &&
          c.getObjects().includes(paintLayerRef.current)
          ? paintLayerRef.current
          : c.getObjects().find(object =>
            (object as ArtCanvasObject).isPaintLayer,
          ) as ArtPaintLayer | undefined;
        isMutatingCanvasStructureRef.current = true;
        try {
          c.remove(stroke);
          if (isEraser && !existingLayer) return;

          if (existingLayer) {
            stroke.isTransient = false;
            existingLayer.add(stroke);
            existingLayer.setCoords();
            paintLayerRef.current = existingLayer;
          } else {
            stroke.isTransient = false;
            const paintLayer = new Group([stroke], {
              subTargetCheck: false,
              objectCaching: true,
            }) as ArtPaintLayer;
            paintLayer.layerName = 'Paint Layer';
            paintLayer.isPaintLayer = true;
            c.add(paintLayer);
            paintLayerRef.current = paintLayer;
          }
        } finally {
          isFreeDrawingPathPendingRef.current = false;
          isMutatingCanvasStructureRef.current = false;
        }
        c.requestRenderAll();
        setContentBounds(getCanvasContentBounds(c));
        syncCanvasToYjs();
        pushSnapshot();
      });
      c.on('selection:created', handleSelection);
      c.on('selection:updated', handleSelection);
      c.on('selection:cleared', () => {
        setSelectedLayer(null);
        setSelectedCanvasObject(null);
      });

      // Wheel Zoom centered at cursor
      c.on('mouse:wheel', (opt: any) => {
        const delta = opt.e.deltaY;
        let zoom = c.getZoom() * (0.999 ** delta);
        zoom = Math.min(Math.max(0.1, zoom), 10);
        c.zoomToPoint(c.getViewportPoint(opt.e), zoom);
        setZoomLevel(Math.round(zoom * 100));
        opt.e.preventDefault();
        opt.e.stopPropagation();
      });

      // Panning with drag
      let isDragging = false;
      let lastPosX = 0;
      let lastPosY = 0;

      // Marquee selection dragging
      let isSelectingMarquee = false;
      let marqueeRect: Rect | null = null;
      let marqueeStartX = 0;
      let marqueeStartY = 0;
      const removeTransientGesture = (
        gesture: CanvasGesture | null = canvasGestureRef.current,
      ) => {
        if (!gesture) return;
        if (canvasGestureRef.current === gesture) canvasGestureRef.current = null;
        isMutatingCanvasStructureRef.current = true;
        try {
          c.remove(gesture.object);
        } finally {
          isMutatingCanvasStructureRef.current = false;
        }
        c.requestRenderAll();
      };

      c.on('mouse:down', (opt: any) => {
        if (isRestoringCanvasRef.current) return;
        const evt = opt.e;
        // Middle click (button === 1) or Spacebar held down
        if (evt.button === 1 || evt.altKey || isSpacePanningRef.current) {
          isDragging = true;
          c.selection = false;
          const pointer = c.getViewportPoint(evt);
          lastPosX = pointer.x;
          lastPosY = pointer.y;
          return;
        }

        const activeTool = activeToolRef.current;
        if (
          evt.button === 0 &&
          (activeTool === ToolType.SHAPE || activeTool === ToolType.CROP)
        ) {
          const point = c.getScenePoint(evt);
          if (activeTool === ToolType.SHAPE) {
            const settings = toolSettingsRef.current;
            if (!settings) return;
            const shapeType = settings.shapeType ?? ShapeType.RECTANGLE;
            const object = createShapePreview(shapeType, point, settings);
            canvasGestureRef.current = { kind: 'shape', start: point, shapeType, object };
          } else {
            const object = Object.assign(new Rect({
              left: point.x,
              top: point.y,
              width: 1,
              height: 1,
              fill: 'rgba(99, 102, 241, 0.12)',
              stroke: '#6366f1',
              strokeWidth: 1,
              strokeDashArray: [6, 4],
              selectable: false,
              evented: false,
              objectCaching: false,
            }), { isTransient: true });
            canvasGestureRef.current = { kind: 'crop', start: point, object };
          }
          c.selection = false;
          c.add(canvasGestureRef.current.object);
          c.requestRenderAll();
          return;
        }

        if (activeToolRef.current === ToolType.SELECTION && evt.button === 0) {
          isSelectingMarquee = true;
          c.selection = false;
          c.getObjects().filter((o: any) => o.isMarquee).forEach(o => c.remove(o));

          const pointer = c.getScenePoint(opt.e);
          marqueeStartX = pointer.x;
          marqueeStartY = pointer.y;

          marqueeRect = new Rect({
            left: marqueeStartX,
            top: marqueeStartY,
            width: 0,
            height: 0,
            fill: 'rgba(99, 102, 241, 0.15)',
            stroke: '#6366f1',
            strokeWidth: 1.5,
            strokeDashArray: [4, 4],
            selectable: true,
            hasRotatingPoint: false,
          });
          (marqueeRect as any).isMarquee = true;
          (marqueeRect as any).layerName = 'Marquee Selection';
          c.add(marqueeRect);
          c.renderAll();
        }
      });

      c.on('mouse:move', (opt: any) => {
        if (isRestoringCanvasRef.current) return;
        if (isDragging) {
          const pointer = c.getViewportPoint(opt.e);
          const vpt = c.viewportTransform;
          if (vpt) {
            vpt[4] += pointer.x - lastPosX;
            vpt[5] += pointer.y - lastPosY;
            c.requestRenderAll();
          }
          lastPosX = pointer.x;
          lastPosY = pointer.y;
          return;
        }

        const gesture = canvasGestureRef.current;
        if (gesture) {
          const point = c.getScenePoint(opt.e);
          if (gesture.kind === 'shape') {
            updateShapePreview(gesture.object, gesture.shapeType, gesture.start, point);
          } else {
            gesture.object.set({
              left: Math.min(gesture.start.x, point.x),
              top: Math.min(gesture.start.y, point.y),
              width: Math.max(1, Math.abs(point.x - gesture.start.x)),
              height: Math.max(1, Math.abs(point.y - gesture.start.y)),
            });
            gesture.object.setCoords();
          }
          c.requestRenderAll();
          return;
        }

        if (isSelectingMarquee && marqueeRect) {
          const pointer = c.getScenePoint(opt.e);
          const left = Math.min(marqueeStartX, pointer.x);
          const top = Math.min(marqueeStartY, pointer.y);
          const width = Math.abs(pointer.x - marqueeStartX);
          const height = Math.abs(pointer.y - marqueeStartY);
          marqueeRect.set({ left, top, width, height });
          c.renderAll();
        }
      });

      c.on('mouse:up', (opt: any) => {
        if (isRestoringCanvasRef.current) return;
        if (isDragging) {
          isDragging = false;
          c.selection = activeToolRef.current === ToolType.SELECT;
        }

        const gesture = canvasGestureRef.current;
        if (gesture) {
          const point = opt?.e ? c.getScenePoint(opt.e) : gesture.start;
          canvasGestureRef.current = null;
          if (gesture.kind === 'shape') {
            const settings = toolSettingsRef.current;
            if (!settings) {
              removeTransientGesture(gesture);
              return;
            }
            const dragDistance = Math.max(
              Math.abs(point.x - gesture.start.x),
              Math.abs(point.y - gesture.start.y),
            );
            const end = dragDistance < 3
              ? new Point(gesture.start.x + 100, gesture.start.y + 100)
              : point;
            updateShapePreview(gesture.object, gesture.shapeType, gesture.start, end);
            Object.assign(gesture.object, {
              isTransient: false,
              layerName: gesture.shapeType === ShapeType.CIRCLE
                ? 'Circle'
                : gesture.shapeType === ShapeType.TRIANGLE
                  ? 'Triangle'
                  : 'Rectangle',
            });
            gesture.object.set({
              opacity: settings.opacity,
              strokeDashArray: undefined,
              selectable: true,
              evented: true,
              objectCaching: true,
            });
            gesture.object.setCoords();
            c.setActiveObject(gesture.object);
            c.fire('object:modified', { target: gesture.object });
            c.requestRenderAll();
            setActiveTool(ToolType.SELECT);
          } else {
            const left = Math.min(gesture.start.x, point.x);
            const top = Math.min(gesture.start.y, point.y);
            const width = Math.min(8192, Math.abs(point.x - gesture.start.x));
            const height = Math.min(8192, Math.abs(point.y - gesture.start.y));
            isMutatingCanvasStructureRef.current = true;
            c.remove(gesture.object);
            isMutatingCanvasStructureRef.current = false;
            if (width >= 2 && height >= 2) {
              handleDocumentBoundsChange({ left, top, width, height });
            }
            c.requestRenderAll();
          }
          return;
        }

        if (isSelectingMarquee) {
          isSelectingMarquee = false;
          if (marqueeRect && ((marqueeRect.width || 0) < 5 || (marqueeRect.height || 0) < 5)) {
            c.remove(marqueeRect);
            marqueeRect = null;
          } else if (marqueeRect) {
            c.setActiveObject(marqueeRect);
          }
          c.renderAll();
        }
      });

      const cancelPointerInteraction = (removeCanvasObjects: boolean) => {
        isDragging = false;
        const cancelledGesture = canvasGestureRef.current;
        canvasGestureRef.current = null;
        if (removeCanvasObjects) removeTransientGesture(cancelledGesture);

        const cancelledMarquee = isSelectingMarquee ? marqueeRect : null;
        isSelectingMarquee = false;
        marqueeRect = null;
        if (removeCanvasObjects && cancelledMarquee) {
          isMutatingCanvasStructureRef.current = true;
          try {
            c.remove(cancelledMarquee);
          } finally {
            isMutatingCanvasStructureRef.current = false;
          }
        }

        if (removeCanvasObjects) {
          c.selection = activeToolRef.current === ToolType.SELECT;
          c.requestRenderAll();
        }
      };
      cancelCanvasPointerInteractionsRef.current = cancelPointerInteraction;
      const handlePointerCancel = () => cancelPointerInteraction(true);
      removePointerCancel = () => window.removeEventListener('pointercancel', handlePointerCancel);
      window.addEventListener('pointercancel', handlePointerCancel);
    };

    void enqueueCanvasRestore(async () => {
      initializeCanvas();
    }).catch(error => {
      cleanupCanvas?.();
      console.error('Canvas initialization failed', error);
      toast.error('Canvas editor could not be initialized.');
    });

    return () => {
      active = false;
      cleanupCanvas?.();
      cleanupCanvas = null;
    };
  }, [
    enqueueCanvasRestore,
    handleDocumentBoundsChange,
    isApplyingHistoryRef,
    pushSnapshot,
    setActiveTool,
    syncCanvasToYjs,
    fabricRef,
  ]);

  useEffect(() => {
    if (!canvas) return;

    const currentDocumentId = getActiveImageDocumentId(yImage);
    const revision = ++canvasRestoreRevisionRef.current;
    let active = true;
    const savedCanvasData = yImage?.get('canvasData');
    const savedDocumentBounds = yImage?.get('documentBounds');
    setCanvasStateReady(false);
    setSelectedLayer(null);
    setSelectedCanvasObject(null);
    activeImageDataRef.current = undefined;
    activeImagePreviewRef.current = undefined;
    imageLoadRevisionRef.current += 1;
    selectHistoryDocument(currentDocumentId);
    isRestoringCanvasRef.current = true;
    cancelCanvasPointerInteractionsRef.current?.(false);

    enqueueCanvasRestore(async () => {
      const isCurrentCanvas = () =>
        active &&
        revision === canvasRestoreRevisionRef.current &&
        fabricRef.current === canvas;
      if (!isCurrentCanvas()) return;

      try {
        paintLayerRef.current = null;
        canvas.clear();
        canvas.backgroundColor = 'transparent';
        canvas.selection = activeToolRef.current === ToolType.SELECT;
        if (typeof savedCanvasData === 'string') {
          const parsed: unknown = JSON.parse(savedCanvasData);
          if (
            !parsed ||
            typeof parsed !== 'object' ||
            Array.isArray(parsed) ||
            !Array.isArray((parsed as { objects?: unknown }).objects)
          ) {
            throw new Error('Saved canvas data must contain an objects array.');
          }
          await canvas.loadFromJSON(savedCanvasData);
        }

        if (!isCurrentCanvas()) return;
        paintLayerRef.current = canvas.getObjects().find(object =>
          (object as ArtCanvasObject).isPaintLayer,
        ) as ArtPaintLayer | undefined ?? null;

        canvas.renderAll();
        const bounds = getCanvasContentBounds(canvas);
        const explicitBounds = isCanvasBounds(savedDocumentBounds)
          ? { ...savedDocumentBounds }
          : null;
        setDocumentBounds(explicitBounds);
        setContentBounds(bounds);
        setSelectedLayer(null);
        setSelectedCanvasObject(null);
        fitCanvasToBounds(explicitBounds ?? bounds ?? DEFAULT_DOCUMENT_BOUNDS);
        pushSnapshot();
        setCanvasStateReady(true);
      } catch (error) {
        if (!isCurrentCanvas()) return;
        console.error('Canvas restoration failed', error);
        paintLayerRef.current = null;
        canvas.clear();
        canvas.backgroundColor = 'transparent';
        canvas.renderAll();
        const explicitBounds = isCanvasBounds(savedDocumentBounds)
          ? { ...savedDocumentBounds }
          : null;
        setDocumentBounds(explicitBounds);
        setContentBounds(null);
        setSelectedLayer(null);
        setSelectedCanvasObject(null);
        fitCanvasToBounds(explicitBounds ?? DEFAULT_DOCUMENT_BOUNDS);
        pushSnapshot();
        toast.error('Saved canvas data could not be restored; the canvas was cleared.');
        setCanvasStateReady(true);
      } finally {
        if (revision === canvasRestoreRevisionRef.current) {
          isRestoringCanvasRef.current = false;
        }
      }
    });

    return () => {
      active = false;
      if (revision === canvasRestoreRevisionRef.current) {
        canvasRestoreRevisionRef.current += 1;
      }
    };
  }, [
    canvas,
    enqueueCanvasRestore,
    yImage,
    activeDocumentId,
    fitCanvasToBounds,
    selectHistoryDocument,
    pushSnapshot,
    fabricRef,
  ]);

  useEffect(() => {
    if (!canvas || !containerRef.current) return;

    const container = containerRef.current;
    let active = true;
    const resizeCanvas = () => {
      if (!active || fabricRef.current !== canvas) return;
      const { width, height } = container.getBoundingClientRect();
      const viewportWidth = Math.max(1, Math.floor(width));
      const viewportHeight = Math.max(1, Math.floor(height));
      canvas.setDimensions({ width: viewportWidth, height: viewportHeight });
      canvas.setViewportTransform(getFitViewportTransform(
        viewportWidth,
        viewportHeight,
        viewBoundsRef.current,
      ));
      setZoomLevel(Math.round(canvas.getZoom() * 100));
    };

    const resizeObserver = new ResizeObserver(resizeCanvas);
    resizeObserver.observe(container);
    resizeCanvas();
    return () => {
      active = false;
      resizeObserver.disconnect();
    };
  }, [canvas, fabricRef]);

  useEffect(() => {
    if (!canvas) return;
    fitCanvasToBounds(documentBounds ?? contentBoundsRef.current ?? DEFAULT_DOCUMENT_BOUNDS);
  }, [canvas, documentBounds, fitCanvasToBounds]);

  // Spacebar panning listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.code !== 'Space' ||
        e.defaultPrevented ||
        e.isComposing ||
        isKeyboardInteractiveTarget(e.target)
      ) return;
      e.preventDefault();
      if (!e.repeat) setIsSpacePanning(true);
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setIsSpacePanning(false);
      }
    };
    const handleWindowBlur = () => {
      setIsSpacePanning(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, []);

  useEffect(() => {
    const handleClipboardShortcut = (event: KeyboardEvent) => {
      if (
        (!event.ctrlKey && !event.metaKey) ||
        event.altKey ||
        event.shiftKey ||
        event.defaultPrevented ||
        event.isComposing ||
        isKeyboardInteractiveTarget(event.target)
      ) return;

      const key = event.key.toLowerCase();
      if (key === 'c' && selectedCanvasObject) {
        event.preventDefault();
        void handleCopySelection();
      } else if (key === 'x' && selectedCanvasObject) {
        event.preventDefault();
        void handleCopySelection(true);
      } else if (key === 'v' && clipboardObject) {
        event.preventDefault();
        void handlePasteSelection();
      }
    };
    window.addEventListener('keydown', handleClipboardShortcut);
    return () => window.removeEventListener('keydown', handleClipboardShortcut);
  }, [
    clipboardObject,
    handleCopySelection,
    handlePasteSelection,
    selectedCanvasObject,
  ]);

  useEffect(() => {
    setClipboardObject(null);
    setSelectedCanvasObject(null);
    clipboardPasteCountRef.current = 0;
  }, [yImage]);

  useEffect(() => registerEditorHistory({
    canUndo: () => canUndo,
    undo,
    canRedo: () => canRedo,
    redo,
  }), [canRedo, canUndo, redo, undo]);

  // Update canvas tool state
  useEffect(() => {
    const c = fabricRef.current;
    if (!c) return;

    c.skipTargetFind = activeTool !== ToolType.SELECT || isMaskMode;
    if (isMaskMode) {
      c.isDrawingMode = true;
      if (c.freeDrawingBrush) {
        c.freeDrawingBrush.width = toolSettings.brushSize;
        c.freeDrawingBrush.color = toolSettings.maskColor;
      }
      return;
    }

    switch (activeTool) {
      case ToolType.BRUSH:
        c.isDrawingMode = true;
        c.selection = false;
        if (c.freeDrawingBrush) {
          c.freeDrawingBrush.width = toolSettings.brushSize;
          c.freeDrawingBrush.color = toolSettings.brushColor;
        }
        break;

      case ToolType.ERASER:
        c.isDrawingMode = true;
        c.selection = false;
        if (c.freeDrawingBrush) {
          c.freeDrawingBrush.width = toolSettings.eraserSize;
          c.freeDrawingBrush.color = '#0a0a0a';
        }
        break;

      case ToolType.SELECT:
        c.isDrawingMode = false;
        c.selection = true;
        c.defaultCursor = 'default';
        break;

      case ToolType.SELECTION:
        c.isDrawingMode = false;
        c.selection = false;
        c.defaultCursor = 'crosshair';
        break;

      case ToolType.SHAPE:
      case ToolType.TEXT:
      case ToolType.CROP:
      default:
        c.isDrawingMode = false;
        c.selection = false;
        c.defaultCursor = 'crosshair';
        break;
    }
  }, [activeTool, toolSettings, isMaskMode, canvas, fabricRef]);

  // Synchronize base image and Yjs
  useEffect(() => {
    const c = fabricRef.current;
    if (!c || !canvasStateReady || isRestoringCanvasRef.current) return;

    const removeBaseImages = () => {
      c.getObjects('image').forEach(object => {
        if (
          object instanceof FabricImage &&
          (object as FabricImage & { layerName?: string }).layerName === 'Base Background'
        ) {
          c.remove(object);
        }
      });
    };

    const update = () => {
      if (isRestoringCanvasRef.current) return;
      let activeImageData = yImage?.get('baseImageData');
      let isProposalPreview = false;

      if (isReviewMode && activeProposalId) {
        const proposal = (proposals as any)?.get(activeProposalId);
        if (proposal && (proposal.type === 'image_generate' || proposal.type === 'image_inpaint')) {
          activeImageData = proposal.data;
          isProposalPreview = true;
        }
      }

      const imageData = typeof activeImageData === 'string' ? activeImageData : null;
      if (
        imageData === activeImageDataRef.current &&
        isProposalPreview === activeImagePreviewRef.current
      ) {
        return;
      }

      activeImageDataRef.current = imageData;
      activeImagePreviewRef.current = isProposalPreview;
      const revision = ++imageLoadRevisionRef.current;
      if (imageData) {
        FabricImage.fromURL(`data:image/png;base64,${imageData}`).then(loaded => {
          if (revision !== imageLoadRevisionRef.current || fabricRef.current !== c) return;
          const alreadyRestored = c.getObjects('image').some(object =>
            object instanceof FabricImage &&
            object.getSrc() === `data:image/png;base64,${imageData}`,
          );
          if (alreadyRestored) return;
          removeBaseImages();
          loaded.set({
            selectable: false,
            evented: false,
            opacity: isProposalPreview ? 0.85 : 1.0
          });
          (loaded as any).layerName = 'Base Background';
          c.add(loaded);
          c.sendObjectToBack(loaded);
          c.renderAll();
          setContentBounds(getCanvasContentBounds(c));
          fitCanvasToBounds(getCanvasContentBounds(c) ?? DEFAULT_DOCUMENT_BOUNDS);
        });
      } else {
        removeBaseImages();
        setContentBounds(getCanvasContentBounds(c));
      }
    };

    yImage?.observe(update);
    if (yExperimental) yExperimental.observe(update);
    update();

    return () => {
      yImage?.unobserve(update);
      if (yExperimental) yExperimental.unobserve(update);
    };
  }, [yImage, yExperimental, isReviewMode, activeProposalId, proposals, fabricRef, fitCanvasToBounds, canvasStateReady]);

  // Zoom helpers
  const handleZoomIn = () => {
    const c = fabricRef.current;
    if (!c) return;
    let nextZoom = c.viewportTransform[0] * 1.25;
    nextZoom = Math.min(nextZoom, 10);
    const center = new Point(c.getWidth() / 2, c.getHeight() / 2);
    c.zoomToPoint(center, nextZoom);
    setZoomLevel(Math.round(nextZoom * 100));
    c.renderAll();
  };

  const handleZoomOut = () => {
    const c = fabricRef.current;
    if (!c) return;
    let nextZoom = c.viewportTransform[0] / 1.25;
    nextZoom = Math.max(nextZoom, 0.1);
    const center = new Point(c.getWidth() / 2, c.getHeight() / 2);
    c.zoomToPoint(center, nextZoom);
    setZoomLevel(Math.round(nextZoom * 100));
    c.renderAll();
  };

  const handleResetZoom = () => {
    const c = fabricRef.current;
    if (!c) return;
    fitCanvasToBounds(documentBounds ?? contentBoundsRef.current ?? DEFAULT_DOCUMENT_BOUNDS);
    c.renderAll();
  };

  // Export current canvas or mask
  const handleExportImage = () => {
    const c = fabricRef.current;
    if (!c) return;
    const bounds = getCanvasExportBounds(c, documentBounds);
    if (!bounds) {
      toast.error('There is no visible artwork to export.');
      return;
    }
    if (bounds.width > 8192 || bounds.height > 8192) {
      toast.error('Export dimensions cannot exceed 8192 × 8192 pixels.');
      return;
    }

    const previousTransform = [...c.viewportTransform] as [number, number, number, number, number, number];
    try {
      c.setViewportTransform([1, 0, 0, 1, 0, 0]);
      const dataURL = c.toDataURL({
        format: 'png',
        quality: 1,
        multiplier: 1,
        left: bounds.left,
        top: bounds.top,
        width: bounds.width,
        height: bounds.height,
        filter: object => {
          const editorObject = object as typeof object & { isMask?: boolean; isMarquee?: boolean };
          return object.visible !== false && !object.excludeFromExport &&
            !editorObject.isMask && !editorObject.isMarquee;
        },
      });
      if (!dataURL || dataURL === 'data:,') {
        throw new Error('Canvas returned an empty PNG.');
      }
      const link = document.createElement('a');
      link.download = `artifex-export-${bounds.width}x${bounds.height}-${Date.now()}.png`;
      link.href = dataURL;
      link.click();
      toast.success(`Exported ${bounds.width} × ${bounds.height}px PNG.`);
    } catch (error) {
      console.error('Image export failed', error);
      toast.error('Image export failed. Check the browser console for details.');
    } finally {
      c.setViewportTransform(previousTransform);
    }
  };

  return (
    <div className={`flex h-full w-full min-h-0 min-w-0 flex-col overflow-hidden bg-studio-background ${isFocusMode ? 'fixed inset-0 z-50' : ''}`}>
      <DockWorkspace
        storageKey="studio-art-editor-panels:v1"
        defaultLayout={DEFAULT_ART_EDITOR_LAYOUT}
        panels={[
          {
            id: 'layers',
            title: 'Layers',
            icon: Layers,
            content: (
              <div className="h-full min-h-0 overflow-hidden">
                <LayerManager
                  canvas={canvas}
                  documentBounds={documentBounds}
                  contentBounds={contentBounds}
                  onDocumentBoundsChange={handleDocumentBoundsChange}
                  onGenerationBoundsChange={handleGenerationBoundsChange}
                  onLayerSelect={layer => {
                    const layerIndex = layer
                      ? parseInt(layer.id.replace('layer-', ''), 10)
                      : -1;
                    const selectedObject = layerIndex >= 0
                      ? canvas?.getObjects()[layerIndex] ?? null
                      : null;
                    if (selectedObject) {
                      canvas?.setActiveObject(selectedObject);
                      canvas?.requestRenderAll();
                    }
                    setSelectedLayer(selectedObject ? layerIndex : null);
                    setSelectedCanvasObject(selectedObject);
                  }}
                />
              </div>
            ),
          },
          {
            id: 'canvas',
            title: 'Canvas',
            icon: ImageIcon,
            content: (
              <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-studio-background">
                {imageDocumentTabs.length > 1 && (
                  <div
                    role="tablist"
                    aria-label="Open image documents"
                    className="flex min-h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-studio-border bg-studio-panel px-2"
                  >
                    {imageDocumentTabs.map(document => (
                      <button
                        key={document.id}
                        type="button"
                        role="tab"
                        aria-selected={document.id === activeDocumentId}
                        title={document.sourceReference
                          ? `${document.name} · Project reference`
                          : document.name}
                        onClick={() => handleActivateDocument(document.id)}
                        className={`max-w-48 shrink-0 truncate rounded-t px-2 py-1 text-[10px] ${
                          document.id === activeDocumentId
                            ? 'border-b-2 border-studio-accent text-studio-text'
                            : 'text-studio-text-dim hover:bg-studio-hover hover:text-studio-text'
                        }`}
                      >
                        {document.name}
                      </button>
                    ))}
                  </div>
                )}
                <div className="z-10 flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-studio-border bg-studio-header px-3 py-1 shadow-sm">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={undo}
                      disabled={!canUndo}
                      className="rounded p-1.5 text-studio-text hover:bg-studio-hover disabled:opacity-30 transition-all"
                      aria-label="Undo"
                      title="Undo (Ctrl/Cmd+Z)"
                    >
                      <Undo2 size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={redo}
                      disabled={!canRedo}
                      className="rounded p-1.5 text-studio-text hover:bg-studio-hover disabled:opacity-30 transition-all"
                      aria-label="Redo"
                      title="Redo (Ctrl/Cmd+Y or Ctrl/Cmd+Shift+Z)"
                    >
                      <Redo2 size={15} />
                    </button>
                    <div className="mx-1 h-5 w-px bg-studio-border" />
                    <button
                      type="button"
                      onClick={() => void handleCopySelection()}
                      disabled={!selectedCanvasObject}
                      className="rounded p-1.5 text-studio-text hover:bg-studio-hover disabled:opacity-30 transition-all"
                      aria-label="Copy selected object"
                      title="Copy selected object (Ctrl/Cmd+C)"
                    >
                      <Copy size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopySelection(true)}
                      disabled={!selectedCanvasObject}
                      className="rounded p-1.5 text-studio-text hover:bg-studio-hover disabled:opacity-30 transition-all"
                      aria-label="Cut selected object"
                      title="Cut selected object (Ctrl/Cmd+X)"
                    >
                      <Scissors size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePasteSelection()}
                      disabled={!clipboardObject || !canvasStateReady}
                      className="rounded p-1.5 text-studio-text hover:bg-studio-hover disabled:opacity-30 transition-all"
                      aria-label="Paste copied object"
                      title="Paste copied object (Ctrl/Cmd+V)"
                    >
                      <ClipboardPaste size={14} />
                    </button>
                    <div className="mx-1 h-5 w-px bg-studio-border" />
                    <button
                      type="button"
                      disabled
                      aria-label="Inpaint mask unavailable"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-studio-border bg-black/30 text-studio-text-dim"
                      title="Image inpainting is not implemented for the configured backends."
                    >
                      <Paintbrush size={13} />
                    </button>
                  </div>

                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <div className="flex items-center rounded border border-studio-border bg-black/40 px-1.5 py-0.5 font-mono text-xs text-studio-text">
                      <button
                        type="button"
                        onClick={handleZoomOut}
                        className="p-1 hover:text-studio-accent transition-colors"
                        title="Zoom Out"
                      >
                        <ZoomOut size={13} />
                      </button>
                      <span className="w-12 text-center text-[11px] font-bold">{zoomLevel}%</span>
                      <button
                        type="button"
                        onClick={handleZoomIn}
                        className="p-1 hover:text-studio-accent transition-colors"
                        title="Zoom In"
                      >
                        <ZoomIn size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={handleResetZoom}
                        className="ml-1 p-1 text-studio-text-dim hover:text-white transition-colors"
                        title="Reset View"
                      >
                        <RotateCcw size={12} />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsFocusMode(!isFocusMode)}
                      className="rounded-lg border border-studio-border bg-black/40 p-1.5 text-studio-text-dim hover:text-white transition-colors"
                      title={isFocusMode ? 'Exit Canvas Focus Mode' : 'Maximize Canvas (Focus Mode)'}
                    >
                      {isFocusMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                    </button>
                    <button
                      type="button"
                      onClick={handleExportImage}
                      className="flex items-center gap-1 rounded bg-studio-accent px-3 py-1.5 text-xs font-bold text-white shadow-sm transition-all hover:bg-studio-accent/80"
                      aria-label="Export image"
                      title="Export PNG to disk"
                    >
                      <Download size={14} />
                      <span>Export</span>
                    </button>
                  </div>
                </div>

                <div
                  ref={containerRef}
                  className={`studio-canvas-viewport relative min-h-0 min-w-0 flex-1 overflow-hidden ${canvasStateReady ? '' : 'pointer-events-none'}`}
                >
                  <canvas
                    ref={canvasRef}
                    width={CANVAS_SIZE}
                    height={CANVAS_SIZE}
                    className="block"
                  />
                  <div className="pointer-events-none absolute left-3 top-3 rounded border border-studio-border bg-studio-panel/90 px-2.5 py-1 text-[11px] font-medium text-studio-text shadow-md backdrop-blur-sm">
                    {isMaskMode ? (
                      <span className="font-bold uppercase text-red-400">Drawing Inpainting Mask</span>
                    ) : selectedLayer !== null ? (
                      `Active: Layer ${selectedLayer + 1}`
                    ) : (
                      'No layer selected (Select tool)'
                    )}
                  </div>
                </div>
              </div>
            ),
          },
          {
            id: 'tool-options',
            title: 'Tool Options',
            icon: SlidersHorizontal,
            content: (
              <div className="flex h-full min-h-0 flex-col overflow-hidden">
                <div className="shrink-0 border-b border-studio-border p-2">
                  <div className="mb-2 flex items-center gap-2 text-xs font-bold text-studio-text">
                    <Wand2 size={14} className="text-studio-accent" />
                    <span>Tools</span>
                  </div>
                  <ArtToolLookup
                    activeTool={activeTool}
                    onToolSelect={setActiveTool}
                    toolShortcuts={toolShortcuts}
                  />
                </div>
                <div className="min-h-0 flex-1 overflow-hidden">
                  <EditingTools
                    canvas={canvas}
                    activeTool={activeTool as ToolType}
                    toolSettings={toolSettings}
                    onSettingsChange={handleSettingsChange}
                    documentBounds={documentBounds}
                    contentBounds={contentBounds}
                    onDocumentBoundsChange={handleDocumentBoundsChange}
                  />
                </div>
              </div>
            ),
          },
        ]}
      />
    </div>
  );
};

export default ImageEditor;
