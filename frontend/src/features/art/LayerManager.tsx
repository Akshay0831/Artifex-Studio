import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Canvas, type FabricObject } from 'fabric';
import * as fabric from 'fabric';
import { 
  Lock, 
  Unlock, 
  Eye, 
  EyeOff, 
  Trash2,
  ArrowUp,
  ArrowDown,
  Plus,
  Copy,
  Sliders,
  PaintBucket
} from 'lucide-react';
import { Layer, ToolType } from './types';
import { StudioNativeSelect } from '../../core/ui/Controls';
import { toast } from 'react-hot-toast';
import {
  type CanvasBounds,
  getObjectsBounds,
} from './canvasBounds';

interface LayerManagerProps {
  canvas: Canvas | null;
  onLayerSelect?: (layer: Layer | null) => void;
  documentBounds: CanvasBounds | null;
  contentBounds: CanvasBounds | null;
  onDocumentBoundsChange: (bounds: CanvasBounds | null) => void;
  onGenerationBoundsChange: (bounds: CanvasBounds | null) => void;
  selectedTool?: ToolType;
  toolSettings?: any;
}

type BackgroundPattern = 'solid' | 'grid' | 'dots' | 'checkerboard';

function createBackgroundFill(color: string, pattern: BackgroundPattern): string | fabric.Pattern {
  if (pattern === 'solid') return color;

  const tile = document.createElement('canvas');
  const tileSize = pattern === 'checkerboard' ? 32 : 24;
  tile.width = tileSize;
  tile.height = tileSize;

  const context = tile.getContext('2d');
  if (!context) throw new Error('Could not create the background pattern.');

  const colorValue = Number.parseInt(color.slice(1), 16);
  const red = (colorValue >> 16) & 255;
  const green = (colorValue >> 8) & 255;
  const blue = colorValue & 255;
  const contrast = (red * 299 + green * 587 + blue * 114) / 1000 > 128
    ? 'rgba(0, 0, 0, 0.18)'
    : 'rgba(255, 255, 255, 0.18)';

  context.fillStyle = color;
  context.fillRect(0, 0, tileSize, tileSize);
  context.fillStyle = contrast;
  context.strokeStyle = contrast;

  if (pattern === 'checkerboard') {
    context.fillRect(0, 0, tileSize / 2, tileSize / 2);
    context.fillRect(tileSize / 2, tileSize / 2, tileSize / 2, tileSize / 2);
  } else if (pattern === 'grid') {
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(tileSize, 0);
    context.moveTo(0, 0);
    context.lineTo(0, tileSize);
    context.lineWidth = 1;
    context.stroke();
  } else {
    context.beginPath();
    context.arc(tileSize / 2, tileSize / 2, 1.5, 0, Math.PI * 2);
    context.fill();
  }

  return new fabric.Pattern({ source: tile, repeat: 'repeat' });
}

const BLEND_MODES: { label: string; value: GlobalCompositeOperation }[] = [
  { label: 'Normal', value: 'source-over' },
  { label: 'Multiply', value: 'multiply' },
  { label: 'Screen', value: 'screen' },
  { label: 'Overlay', value: 'overlay' },
  { label: 'Darken', value: 'darken' },
  { label: 'Lighten', value: 'lighten' },
  { label: 'Color Dodge', value: 'color-dodge' },
  { label: 'Color Burn', value: 'color-burn' },
  { label: 'Hard Light', value: 'hard-light' },
  { label: 'Soft Light', value: 'soft-light' },
  { label: 'Difference', value: 'difference' },
  { label: 'Exclusion', value: 'exclusion' },
];

const LayerManager: React.FC<LayerManagerProps> = ({
  canvas,
  onLayerSelect,
  documentBounds,
  contentBounds,
  onDocumentBoundsChange,
  onGenerationBoundsChange,
}) => {
  const [layers, setLayers] = useState<Layer[]>([]);
  const [selectedLayerIndex, setSelectedLayerIndex] = useState<number | null>(null);
  const [editingLayerId, setEditingLayerId] = useState<string | null>(null);
  const [tempLayerName, setTempLayerName] = useState('');
  const [isBackgroundFillOpen, setIsBackgroundFillOpen] = useState(false);
  const [backgroundColor, setBackgroundColor] = useState('#FFFFFF');
  const [backgroundPattern, setBackgroundPattern] = useState<BackgroundPattern>('solid');
  const [backgroundWidth, setBackgroundWidth] = useState(512);
  const [backgroundHeight, setBackgroundHeight] = useState(512);
  const pendingOpacityChangeRef = useRef<{ canvas: Canvas; target: FabricObject } | null>(null);

  const existingBounds = documentBounds ?? contentBounds;
  const existingBoundsWidth = existingBounds?.width;
  const existingBoundsHeight = existingBounds?.height;

  const commitPendingOpacityChange = useCallback(() => {
    const pending = pendingOpacityChangeRef.current;
    if (!pending) return;
    pendingOpacityChangeRef.current = null;
    pending.canvas.fire('object:modified', { target: pending.target });
  }, []);

  const notifyObjectModified = (target: FabricObject) => {
    canvas?.fire('object:modified', { target });
  };

  useEffect(() => () => {
    commitPendingOpacityChange();
  }, [canvas, commitPendingOpacityChange]);

  useEffect(() => {
    if (existingBoundsWidth === undefined || existingBoundsHeight === undefined) return;
    setBackgroundWidth(existingBoundsWidth);
    setBackgroundHeight(existingBoundsHeight);
  }, [existingBoundsWidth, existingBoundsHeight]);

  // Sync state from Fabric canvas objects
  const updateLayersFromCanvas = useCallback(() => {
    if (!canvas) return;
    const canvasLayers: Layer[] = [];
    const objects = canvas.getObjects().filter(object =>
      !(object as fabric.FabricObject & { isTransient?: boolean }).isTransient,
    );
    const activeObjects = canvas.getActiveObjects();

    objects.forEach((obj, index) => {
      const isSelected = activeObjects.includes(obj);
      canvasLayers.push({
        id: `layer-${index}`,
        name: (obj as any).layerName || `Layer ${index + 1}`,
        visible: obj.visible !== false,
        locked: !obj.selectable,
        opacity: typeof obj.opacity === 'number' ? obj.opacity : 1,
        blendMode: (obj.globalCompositeOperation as string) || 'source-over',
        selected: isSelected,
      });
    });

    setLayers(canvasLayers);

    const activeIndex = activeObjects.length > 0
      ? objects.indexOf(activeObjects[0])
      : -1;
    setSelectedLayerIndex(activeIndex !== -1 ? activeIndex : null);
    onGenerationBoundsChange(getObjectsBounds(activeObjects));
  }, [canvas, onGenerationBoundsChange]);

  useEffect(() => {
    if (!canvas) return;

    updateLayersFromCanvas();
    canvas.on('object:added', updateLayersFromCanvas);
    canvas.on('object:modified', updateLayersFromCanvas);
    canvas.on('object:removed', updateLayersFromCanvas);
    canvas.on('selection:created', updateLayersFromCanvas);
    canvas.on('selection:updated', updateLayersFromCanvas);
    canvas.on('selection:cleared', updateLayersFromCanvas);

    return () => {
      canvas.off('object:added', updateLayersFromCanvas);
      canvas.off('object:modified', updateLayersFromCanvas);
      canvas.off('object:removed', updateLayersFromCanvas);
      canvas.off('selection:created', updateLayersFromCanvas);
      canvas.off('selection:updated', updateLayersFromCanvas);
      canvas.off('selection:cleared', updateLayersFromCanvas);
    };
  }, [canvas, updateLayersFromCanvas]);

  // Create a new blank vector rectangle layer
  const createLayer = () => {
    if (!canvas) return;
    const rect = new fabric.Rect({
      width: 120,
      height: 120,
      fill: `#${Math.floor(Math.random() * 16777215).toString(16).padStart(6, '0')}`,
      left: 100,
      top: 100,
      opacity: 1,
    });
    (rect as any).layerName = `Layer ${canvas.getObjects().length + 1}`;
    canvas.add(rect);
    canvas.setActiveObject(rect);
    canvas.renderAll();
  };

  const createBackgroundFillLayer = () => {
    if (!canvas) return;

    const bounds = existingBounds ?? {
      left: 0,
      top: 0,
      width: Math.round(backgroundWidth),
      height: Math.round(backgroundHeight),
    };
    if (
      !Number.isInteger(bounds.width) ||
      !Number.isInteger(bounds.height) ||
      !Number.isFinite(bounds.left) ||
      !Number.isFinite(bounds.top) ||
      bounds.width < 1 ||
      bounds.height < 1 ||
      bounds.width > 8192 ||
      bounds.height > 8192
    ) {
      toast.error('Background dimensions must be between 1 and 8192 pixels.');
      return;
    }

    try {
      const background = new fabric.Rect({
        left: bounds.left,
        top: bounds.top,
        originX: 'left',
        originY: 'top',
        width: bounds.width,
        height: bounds.height,
        fill: createBackgroundFill(backgroundColor, backgroundPattern),
        strokeWidth: 0,
        selectable: true,
        evented: true,
        opacity: 1,
      });
      (background as any).layerName = 'Background Fill';
      (background as any).isBackgroundFill = true;
      canvas.add(background);
      canvas.sendObjectToBack(background);
      if (!existingBounds) onDocumentBoundsChange(bounds);
      canvas.renderAll();
      setIsBackgroundFillOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not create the background fill.');
    }
  };

  const selectLayerByIndex = (index: number, extendSelection = false) => {
    if (!canvas) return;
    const objects = canvas.getObjects();
    const targetObj = objects[index];
    if (!targetObj) return;

    const activeObjects = canvas.getActiveObjects();
    const selectedObjects = extendSelection
      ? activeObjects.includes(targetObj)
        ? activeObjects.filter(object => object !== targetObj)
        : [...activeObjects, targetObj]
      : [targetObj];

    if (selectedObjects.length === 0) {
      canvas.discardActiveObject();
    } else if (selectedObjects.length === 1) {
      canvas.setActiveObject(selectedObjects[0]);
    } else {
      canvas.setActiveObject(new fabric.ActiveSelection(selectedObjects, { canvas }));
    }

    canvas.renderAll();
    setSelectedLayerIndex(selectedObjects.length > 0
      ? objects.indexOf(selectedObjects[0])
      : null);
    if (onLayerSelect) {
      const firstIndex = selectedObjects.length > 0
        ? objects.indexOf(selectedObjects[0])
        : -1;
      onLayerSelect(firstIndex >= 0 ? layers[firstIndex] || null : null);
    }
  };

  const toggleLayerVisibility = (index: number) => {
    if (!canvas) return;
    const objects = canvas.getObjects();
    const obj = objects[index];
    if (obj) {
      obj.set({ visible: !obj.visible });
      canvas.renderAll();
      updateLayersFromCanvas();
      notifyObjectModified(obj);
    }
  };

  const toggleLayerLock = (index: number) => {
    if (!canvas) return;
    const objects = canvas.getObjects();
    const obj = objects[index];
    if (obj) {
      const isLocked = !obj.selectable;
      obj.set({ selectable: isLocked, evented: isLocked });
      canvas.renderAll();
      updateLayersFromCanvas();
      notifyObjectModified(obj);
    }
  };

  const deleteLayerByIndex = (index: number) => {
    if (!canvas) return;
    const objects = canvas.getObjects();
    const obj = objects[index];
    if (obj) {
      canvas.remove(obj);
      canvas.renderAll();
      setSelectedLayerIndex(null);
      if (onLayerSelect) onLayerSelect(null);
      updateLayersFromCanvas();
    }
  };

  const duplicateLayerByIndex = async (index: number) => {
    if (!canvas) return;
    const objects = canvas.getObjects();
    const obj = objects[index];
    if (!obj) return;

    try {
      const cloned = await obj.clone();
      cloned.set({
        left: (cloned.left || 0) + 20,
        top: (cloned.top || 0) + 20,
        evented: true,
      });
      (cloned as any).layerName = `${(obj as any).layerName || `Layer ${index + 1}`} Copy`;
      canvas.add(cloned);
      canvas.setActiveObject(cloned);
      canvas.renderAll();
      updateLayersFromCanvas();
    } catch (e) {
      console.warn('Layer duplicate error', e);
    }
  };

  const moveLayer = (index: number, direction: 'up' | 'down') => {
    if (!canvas) return;
    const objects = canvas.getObjects();
    const obj = objects[index];
    if (!obj) return;

    if (direction === 'up' && index < objects.length - 1) {
      canvas.bringObjectForward(obj);
    } else if (direction === 'down' && index > 0) {
      canvas.sendObjectBackwards(obj);
    } else {
      return;
    }
    canvas.renderAll();
    updateLayersFromCanvas();
    notifyObjectModified(obj);
  };

  const setLayerOpacity = (index: number, opacityVal: number) => {
    if (!canvas) return;
    const objects = canvas.getObjects();
    const obj = objects[index];
    if (obj) {
      const pending = pendingOpacityChangeRef.current;
      if (pending && (pending.canvas !== canvas || pending.target !== obj)) {
        commitPendingOpacityChange();
      }
      obj.set({ opacity: opacityVal });
      canvas.renderAll();
      updateLayersFromCanvas();
      pendingOpacityChangeRef.current = { canvas, target: obj };
    }
  };

  const layerOpacityEditEndHandlers = {
    onPointerUp: commitPendingOpacityChange,
    onPointerCancel: commitPendingOpacityChange,
    onKeyUp: commitPendingOpacityChange,
    onBlur: commitPendingOpacityChange,
  };

  const setLayerBlendMode = (index: number, mode: GlobalCompositeOperation) => {
    if (!canvas) return;
    const objects = canvas.getObjects();
    const obj = objects[index];
    if (obj) {
      obj.set({ globalCompositeOperation: mode });
      canvas.renderAll();
      updateLayersFromCanvas();
      notifyObjectModified(obj);
    }
  };

  const saveLayerName = (index: number) => {
    if (!canvas || !editingLayerId) return;
    const objects = canvas.getObjects();
    const obj = objects[index];
    if (obj && tempLayerName.trim()) {
      const nextName = tempLayerName.trim();
      if ((obj as any).layerName !== nextName) {
        (obj as any).layerName = nextName;
        notifyObjectModified(obj);
      }
      setEditingLayerId(null);
      updateLayersFromCanvas();
    } else {
      setEditingLayerId(null);
    }
  };

  const activeLayer = selectedLayerIndex !== null ? layers[selectedLayerIndex] : null;
  const activeObjects = canvas?.getActiveObjects() ?? [];
  const selectedBounds = getObjectsBounds(activeObjects);

  return (
    <div className="w-full h-full bg-studio-background flex flex-col text-studio-text select-none">
      <div className="flex items-center justify-between gap-2 border-b border-studio-border bg-studio-header p-1.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setIsBackgroundFillOpen(open => !open)}
            aria-expanded={isBackgroundFillOpen}
            className="rounded p-1 text-studio-text-dim transition-colors hover:bg-studio-hover hover:text-studio-text"
            title="Create a background fill layer"
            aria-label="Create a background fill layer"
          >
            <PaintBucket size={15} />
          </button>
          <button
            type="button"
            onClick={createLayer}
            className="rounded p-1 text-studio-accent transition-colors hover:bg-studio-hover"
            title="Create new layer"
            aria-label="Create new layer"
          >
            <Plus size={16} />
          </button>
        </div>
        <span
          className="rounded-full border border-studio-border bg-studio-panel px-1.5 py-0.5 text-[10px] text-studio-text-dim"
          aria-label={`${layers.length} layers`}
          title={`${layers.length} layers`}
        >
          {layers.length}
        </span>
      </div>

      {isBackgroundFillOpen && (
        <div className="flex flex-col gap-2 border-b border-studio-border bg-studio-panel p-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="background-fill-color" className="text-[10px] font-medium text-studio-text">
              Fill color
            </label>
            <input
              id="background-fill-color"
              type="color"
              value={backgroundColor}
              onChange={event => setBackgroundColor(event.target.value.toUpperCase())}
              className="h-7 w-10 cursor-pointer rounded border border-studio-border bg-transparent"
            />
          </div>
          <label className="flex flex-col gap-1 text-[10px] text-studio-text-dim">
            Pattern
            <StudioNativeSelect
              aria-label="Background fill pattern"
              value={backgroundPattern}
              onChange={event => setBackgroundPattern(event.target.value as BackgroundPattern)}
              className="text-xs"
            >
              <option value="solid">Solid color</option>
              <option value="grid">Grid</option>
              <option value="dots">Dots</option>
              <option value="checkerboard">Checkerboard</option>
            </StudioNativeSelect>
          </label>
          {existingBounds ? (
            <p className="text-[10px] leading-relaxed text-studio-text-dim">
              Uses current document bounds: {existingBounds.width} × {existingBounds.height}px.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[10px] text-studio-text-dim">
                Width
                <input
                  type="number"
                  min={1}
                  max={8192}
                  value={backgroundWidth}
                  onChange={event => setBackgroundWidth(Number(event.target.value))}
                  className="w-full rounded border border-studio-border bg-studio-input-bg px-2 py-1 text-xs text-studio-text"
                />
              </label>
              <label className="flex flex-col gap-1 text-[10px] text-studio-text-dim">
                Height
                <input
                  type="number"
                  min={1}
                  max={8192}
                  value={backgroundHeight}
                  onChange={event => setBackgroundHeight(Number(event.target.value))}
                  className="w-full rounded border border-studio-border bg-studio-input-bg px-2 py-1 text-xs text-studio-text"
                />
              </label>
            </div>
          )}
          <button
            type="button"
            onClick={createBackgroundFillLayer}
            disabled={!canvas}
            className="rounded bg-studio-accent px-2 py-1.5 text-[10px] font-bold text-white hover:bg-studio-accent/80 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Add background fill
          </button>
        </div>
      )}

      {/* Layer List - rendered in reverse stack order (top layer at top) */}
      <div className="flex-1 overflow-y-auto custom-scrollbar p-1 space-y-1">
        {layers.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-8 text-center text-xs text-studio-text-dim">
            <span>No layers on canvas</span>
            <button
              onClick={createLayer}
              className="mt-2 text-[11px] text-studio-accent hover:underline"
              type="button"
            >
              Add a layer to start
            </button>
          </div>
        ) : (
          layers
            .map((layer, index) => ({ layer, index }))
            .reverse()
            .map(({ layer, index }) => {
              const isSelected = layer.selected;
              return (
                <div
                  key={layer.id}
                  onClick={event => selectLayerByIndex(index, event.shiftKey)}
                  className={`flex items-center justify-between p-2 rounded border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-studio-panel-selected border-studio-accent shadow-sm'
                      : 'bg-studio-panel border-studio-border hover:bg-studio-hover'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {/* Visibility */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleLayerVisibility(index);
                      }}
                      className="p-1 text-studio-text-dim hover:text-studio-text rounded"
                      title={layer.visible ? 'Hide layer' : 'Show layer'}
                    >
                      {layer.visible ? <Eye size={13} /> : <EyeOff size={13} className="text-red-400" />}
                    </button>

                    {/* Lock */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleLayerLock(index);
                      }}
                      className="p-1 text-studio-text-dim hover:text-studio-text rounded"
                      title={layer.locked ? 'Unlock layer' : 'Lock layer'}
                    >
                      {layer.locked ? <Lock size={13} className="text-amber-400" /> : <Unlock size={13} />}
                    </button>

                    {/* Name */}
                    {editingLayerId === layer.id ? (
                      <input
                        type="text"
                        value={tempLayerName}
                        onChange={(e) => setTempLayerName(e.target.value)}
                        onBlur={() => saveLayerName(index)}
                        onKeyDown={(e) => e.key === 'Enter' && saveLayerName(index)}
                        className="flex-1 bg-black/50 border border-studio-accent rounded px-1.5 py-0.5 text-xs text-white outline-none"
                        autoFocus
                        onClick={(e) => e.stopPropagation()}
                      />
                    ) : (
                      <span
                        className="text-xs font-medium truncate flex-1 hover:underline"
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setEditingLayerId(layer.id);
                          setTempLayerName(layer.name);
                        }}
                        title="Double-click to rename"
                      >
                        {layer.name}
                      </span>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1 shrink-0 ml-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        moveLayer(index, 'up');
                      }}
                      disabled={index === layers.length - 1}
                      className="p-1 text-studio-text-dim hover:text-studio-text disabled:opacity-20"
                      title="Move up"
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        moveLayer(index, 'down');
                      }}
                      disabled={index === 0}
                      className="p-1 text-studio-text-dim hover:text-studio-text disabled:opacity-20"
                      title="Move down"
                    >
                      <ArrowDown size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        duplicateLayerByIndex(index);
                      }}
                      className="p-1 text-studio-text-dim hover:text-studio-text"
                      title="Duplicate layer"
                    >
                      <Copy size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteLayerByIndex(index);
                      }}
                      className="p-1 text-studio-text-dim hover:text-red-400"
                      title="Delete layer"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })
        )}
      </div>

      {/* Selected Layer Properties Inspector */}
      {activeLayer && selectedLayerIndex !== null && (
        <div className="border-t border-studio-border bg-studio-panel p-3 flex flex-col gap-2.5">
          <div className="flex items-center gap-1.5 text-[10px] font-bold text-studio-text-dim uppercase tracking-wider">
            <Sliders size={12} />
            <span>Layer Properties: {activeLayer.name}</span>
          </div>
          {canvas && selectedBounds && (
            <div className="flex items-center justify-between gap-2 text-[10px] text-studio-text-dim">
              <span>Selected bounds: {selectedBounds.width} × {selectedBounds.height}px</span>
              <button
                type="button"
                onClick={() => onDocumentBoundsChange(selectedBounds)}
                className="rounded border border-studio-border px-1.5 py-1 text-studio-text hover:bg-studio-hover disabled:cursor-not-allowed disabled:opacity-40"
                title="Use the selected layers' combined bounds as the document/export boundary"
              >
                Set bounds
              </button>
            </div>
          )}

          {/* Opacity slider */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-studio-text-dim uppercase">Opacity</span>
              <span className="font-mono">{Math.round(activeLayer.opacity * 100)}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              value={Math.round(activeLayer.opacity * 100)}
              onChange={(e) => setLayerOpacity(selectedLayerIndex, Number(e.target.value) / 100)}
              {...layerOpacityEditEndHandlers}
              className="w-full accent-studio-accent h-1.5 bg-black/40 rounded appearance-none cursor-pointer"
            />
          </div>

          {/* Blend Mode dropdown */}
          <div className="flex flex-col gap-1">
            <span className="text-[10px] text-studio-text-dim uppercase">Blend Mode</span>
            <StudioNativeSelect
              value={activeLayer.blendMode}
              onChange={(e) => setLayerBlendMode(selectedLayerIndex, e.target.value as GlobalCompositeOperation)}
              className="w-full rounded border border-studio-border px-2 py-1 text-xs focus:outline-none"
            >
              {BLEND_MODES.map((bm) => (
                <option key={bm.value} value={bm.value}>
                  {bm.label}
                </option>
              ))}
            </StudioNativeSelect>
          </div>
        </div>
      )}
    </div>
  );
};

export default LayerManager;
