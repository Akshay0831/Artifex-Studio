import React, { useState, useEffect, useRef } from 'react';
import * as fabric from 'fabric';
import { Canvas, FabricImage, FabricObject, IText } from 'fabric';
import { 
  Brush, 
  Eraser, 
  MousePointer2, 
  Square, 
  Type, 
  Crop, 
  Sliders, 
  Circle,
  Triangle,
  BoxSelect
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { ToolType, ToolSettings, ShapeType } from './types';
import { StudioNativeSelect } from '../../core/ui/Controls';
import { type CanvasBounds, getObjectBounds } from './canvasBounds';
import {
  createToolPresetStore,
  type ToolPresetIconV1,
  type ToolPresetV1,
} from '../../core/toolPresets';
import {
  findToolSubtoolByShortcut,
  resolveToolSubtools,
  type ToolSubtoolDefinition,
} from '../../core/toolSubtools';

interface EditingToolsProps {
  canvas: Canvas | null;
  activeTool: ToolType;
  toolSettings: ToolSettings;
  onSettingsChange: (settings: Partial<ToolSettings>) => void;
  documentBounds: CanvasBounds | null;
  contentBounds: CanvasBounds | null;
  onDocumentBoundsChange: (bounds: CanvasBounds | null) => void;
}

const BUILTIN_ART_TOOL_PRESETS: ToolPresetV1[] = [
  {
    schemaVersion: 1,
    presetId: 'art.built-in.soft-brush',
    name: 'Soft Brush',
    extensionId: 'art',
    toolId: ToolType.BRUSH,
    subtoolId: null,
    settingsSchemaVersion: 1,
    values: { brushSize: 15, brushColor: '#000000', opacity: 0.8, blendMode: 'source-over' },
    icon: { kind: 'builtin', iconId: 'brush' },
    providerCapability: null,
  },
  {
    schemaVersion: 1,
    presetId: 'art.built-in.hard-brush',
    name: 'Hard Brush',
    extensionId: 'art',
    toolId: ToolType.BRUSH,
    subtoolId: null,
    settingsSchemaVersion: 1,
    values: { brushSize: 25, brushColor: '#000000', opacity: 1, blendMode: 'source-over' },
    icon: { kind: 'builtin', iconId: 'brush' },
    providerCapability: null,
  },
  {
    schemaVersion: 1,
    presetId: 'art.built-in.fine-eraser',
    name: 'Fine Eraser',
    extensionId: 'art',
    toolId: ToolType.ERASER,
    subtoolId: null,
    settingsSchemaVersion: 1,
    values: { eraserSize: 8, opacity: 1, blendMode: 'destination-out' },
    icon: { kind: 'builtin', iconId: 'eraser' },
    providerCapability: null,
  },
];

const BUILTIN_PRESET_SEED_KEY = 'studio-art-tool-presets-seeded:v1';

const ART_SHAPE_SUBTOOLS: ToolSubtoolDefinition[] = [
  { subtoolId: 'rectangle', toolId: 'shape', name: 'Rectangle', shortcut: '1', enabled: true },
  { subtoolId: 'circle', toolId: 'shape', name: 'Circle', shortcut: '2', enabled: true },
  { subtoolId: 'triangle', toolId: 'shape', name: 'Triangle', shortcut: '3', enabled: true },
];

const EditingTools: React.FC<EditingToolsProps> = ({ 
  canvas, 
  activeTool, 
  toolSettings,
  onSettingsChange,
  documentBounds,
  contentBounds,
  onDocumentBoundsChange,
}) => {
  const [fontSize, setFontSize] = useState<number>(24);
  const [fontFamily, setFontFamily] = useState<string>('sans-serif');
  const [cropWidth, setCropWidth] = useState<number>(512);
  const [cropHeight, setCropHeight] = useState<number>(512);
  const [cropLeft, setCropLeft] = useState<number>(0);
  const [cropTop, setCropTop] = useState<number>(0);

  // Adjustment values for active object or base image
  const [brightness, setBrightness] = useState<number>(0);
  const [contrast, setContrast] = useState<number>(0);
  const [saturation, setSaturation] = useState<number>(0);
  const [blur, setBlur] = useState<number>(0);
  const [hasFilterTarget, setHasFilterTarget] = useState(false);
  const pendingFilterChangeRef = useRef<{ canvas: Canvas; target: FabricObject } | null>(null);
  const presetStoreRef = useRef(createToolPresetStore(
    window.localStorage,
    'studio-art-tool-presets:v1',
  ));
  const [presets, setPresets] = useState<ToolPresetV1[]>([]);
  const [presetName, setPresetName] = useState('');
  const [presetIcon, setPresetIcon] = useState<ToolPresetIconV1 | null>(null);
  const currentBounds = documentBounds ?? contentBounds;
  const currentBoundsLeft = currentBounds?.left;
  const currentBoundsTop = currentBounds?.top;
  const currentBoundsWidth = currentBounds?.width;
  const currentBoundsHeight = currentBounds?.height;
  const selectedShape = toolSettings.shapeType ?? ShapeType.RECTANGLE;
  const shapeSubtoolRegistry = resolveToolSubtools('shape', ART_SHAPE_SUBTOOLS);

  useEffect(() => {
    if (!canvas) return;
    return () => {
      const pending = pendingFilterChangeRef.current;
      if (!pending || pending.canvas !== canvas) return;
      pendingFilterChangeRef.current = null;
      pending.canvas.fire('object:modified', { target: pending.target });
    };
  }, [canvas]);

  useEffect(() => {
    if (!canvas) {
      setHasFilterTarget(false);
      return;
    }

    const updateFilterTarget = () => {
      const activeObject = canvas.getActiveObject();
      const hasTarget = Boolean(
        activeObject &&
        activeObject.type === 'image' &&
        typeof (activeObject as FabricImage).applyFilters === 'function'
      );
      setHasFilterTarget(hasTarget);

      if (!hasTarget || !activeObject) {
        setBrightness(0);
        setContrast(0);
        setSaturation(0);
        setBlur(0);
        return;
      }

      const filters = (activeObject as FabricImage).filters ?? [];
      const readFilterValue = (type: string, property: string) => {
        const filter = filters.find(candidate => candidate.type === type);
        const value = filter ? Reflect.get(filter, property) : undefined;
        return typeof value === 'number' ? value : 0;
      };

      setBrightness(readFilterValue('Brightness', 'brightness'));
      setContrast(readFilterValue('Contrast', 'contrast'));
      setSaturation(readFilterValue('Saturation', 'saturation'));
      setBlur(readFilterValue('Blur', 'blur'));
    };

    updateFilterTarget();
    canvas.on('selection:created', updateFilterTarget);
    canvas.on('selection:updated', updateFilterTarget);
    canvas.on('selection:cleared', updateFilterTarget);
    canvas.on('object:modified', updateFilterTarget);

    return () => {
      canvas.off('selection:created', updateFilterTarget);
      canvas.off('selection:updated', updateFilterTarget);
      canvas.off('selection:cleared', updateFilterTarget);
      canvas.off('object:modified', updateFilterTarget);
    };
  }, [canvas]);

  useEffect(() => {
    if (
      currentBoundsLeft === undefined ||
      currentBoundsTop === undefined ||
      currentBoundsWidth === undefined ||
      currentBoundsHeight === undefined
    ) return;
    setCropWidth(currentBoundsWidth);
    setCropHeight(currentBoundsHeight);
    setCropLeft(currentBoundsLeft);
    setCropTop(currentBoundsTop);
  }, [currentBoundsLeft, currentBoundsTop, currentBoundsWidth, currentBoundsHeight]);

  useEffect(() => {
    const store = presetStoreRef.current;
    let result = store.load();
    if (!result.ok) {
      toast.error(result.error);
      return;
    }

    if (window.localStorage.getItem(BUILTIN_PRESET_SEED_KEY) !== '1') {
      result = store.save([...BUILTIN_ART_TOOL_PRESETS, ...result.document.presets]);
      if (result.ok) {
        window.localStorage.setItem(BUILTIN_PRESET_SEED_KEY, '1');
      } else {
        toast.error(result.error);
        return;
      }
    }

    const loaded = store.load();
    if (loaded.ok) setPresets(loaded.document.presets);
  }, []);

  useEffect(() => {
    if (activeTool !== ToolType.SHAPE) return;
    const registry = resolveToolSubtools('shape', ART_SHAPE_SUBTOOLS);
    if (!registry.ok) return;

    const handleSubtoolShortcut = (event: KeyboardEvent) => {
      if (
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        event.target instanceof Element &&
          event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
      ) {
        return;
      }
      const subtool = findToolSubtoolByShortcut(registry.subtools, event.key);
      if (!subtool) return;
      event.preventDefault();
      const shapeType = subtool.subtoolId === 'circle'
        ? ShapeType.CIRCLE
        : subtool.subtoolId === 'triangle'
          ? ShapeType.TRIANGLE
          : ShapeType.RECTANGLE;
      onSettingsChange({ shapeType });
    };

    document.addEventListener('keydown', handleSubtoolShortcut);
    return () => document.removeEventListener('keydown', handleSubtoolShortcut);
  }, [activeTool, onSettingsChange]);

  // Place text at the Fabric scene coordinate, not the viewport coordinate.
  useEffect(() => {
    if (!canvas || activeTool !== ToolType.TEXT) return;

    const handleCanvasClick = (opt: any) => {
      const target = canvas.searchPossibleTargets(
        canvas.getObjects(),
        canvas.getScenePoint(opt.e),
      ).target;
      if (target instanceof IText) {
        canvas.setActiveObject(target);
        target.enterEditing(opt.e);
        return;
      }
      const point = canvas.getScenePoint(opt.e);
      const text = new IText('Double-click to edit', {
        left: point.x,
        top: point.y,
        fontSize,
        fontFamily,
        fill: toolSettings.brushColor,
        selectable: true,
        editable: true,
      });
      (text as any).layerName = `Text: ${text.text?.slice(0, 10)}...`;
      canvas.add(text);
      canvas.setActiveObject(text);
      canvas.renderAll();
      toast.success('Text placed. Start typing to edit; click it again later to resume editing.');
    };

    canvas.on('mouse:down', handleCanvasClick);
    return () => {
      canvas.off('mouse:down', handleCanvasClick);
    };
  }, [canvas, activeTool, fontSize, fontFamily, toolSettings.brushColor]);

  // Apply real Fabric filters to active image object
  const commitImageFilterChange = () => {
    const pending = pendingFilterChangeRef.current;
    if (!pending) return;
    pendingFilterChangeRef.current = null;
    pending.canvas.fire('object:modified', { target: pending.target });
  };

  const applyImageFilters = (
    b: number,
    c: number,
    s: number,
    bl: number,
    deferCommit = false,
  ) => {
    if (!canvas) return;
    const activeObj = canvas.getActiveObject() || canvas.getObjects().find(o => o.type === 'image');
    if (!activeObj || !(activeObj as any).applyFilters) {
      toast.error('Select an image layer to apply filters');
      return;
    }

    const filters: any[] = [];
    if (b !== 0 && (fabric as any).filters?.Brightness) {
      filters.push(new (fabric as any).filters.Brightness({ brightness: b }));
    }
    if (c !== 0 && (fabric as any).filters?.Contrast) {
      filters.push(new (fabric as any).filters.Contrast({ contrast: c }));
    }
    if (s !== 0 && (fabric as any).filters?.Saturation) {
      filters.push(new (fabric as any).filters.Saturation({ saturation: s }));
    }
    if (bl > 0 && (fabric as any).filters?.Blur) {
      filters.push(new (fabric as any).filters.Blur({ blur: bl }));
    }

    (activeObj as any).filters = filters;
    (activeObj as any).applyFilters();
    canvas.renderAll();
    if (deferCommit) {
      const pending = pendingFilterChangeRef.current;
      if (pending && (pending.canvas !== canvas || pending.target !== activeObj)) {
        commitImageFilterChange();
      }
      pendingFilterChangeRef.current = { canvas, target: activeObj };
    } else {
      commitImageFilterChange();
      canvas.fire('object:modified', { target: activeObj as FabricObject });
    }
  };

  const filterEditEndHandlers = {
    onPointerUp: commitImageFilterChange,
    onPointerCancel: commitImageFilterChange,
    onKeyUp: commitImageFilterChange,
    onBlur: commitImageFilterChange,
  };

  // Canvas Crop Execution
  const applyCanvasCrop = () => {
    if (!canvas) return;
    if (!Number.isFinite(cropLeft) || !Number.isFinite(cropTop) ||
      !Number.isInteger(cropWidth) || !Number.isInteger(cropHeight) ||
      cropWidth < 1 || cropHeight < 1 || cropWidth > 8192 || cropHeight > 8192) {
      toast.error('Enter finite canvas coordinates and whole-number dimensions between 1 and 8192 pixels.');
      return;
    }

    onDocumentBoundsChange({
      left: Math.round(cropLeft),
      top: Math.round(cropTop),
      width: cropWidth,
      height: cropHeight,
    });
    toast.success(`Fixed document bounds set to ${cropWidth}x${cropHeight}`);
  };

  // Marquee Selection Operations
  const cropToMarquee = () => {
    if (!canvas) return;
    const marqueeObj = canvas.getObjects().find(o => (o as any).isMarquee);
    if (!marqueeObj) {
      toast.error('Draw a marquee selection first');
      return;
    }
    const bounds = getObjectBounds(marqueeObj);
    if (!bounds) {
      toast.error('Could not read the selection bounds');
      return;
    }
    const { left, top, width, height } = bounds;

    if (width < 10 || height < 10) {
      toast.error('Marquee selection is too small to crop');
      return;
    }

    canvas.remove(marqueeObj);
    onDocumentBoundsChange({ left, top, width, height });
    canvas.renderAll();
    toast.success(`Canvas cropped to ${width}x${height}`);
  };

  const clearMarquee = () => {
    if (!canvas) return;
    const marqueeObjs = canvas.getObjects().filter(o => (o as any).isMarquee);
    marqueeObjs.forEach(o => canvas.remove(o));
    canvas.renderAll();
    toast.success('Selection cleared');
  };

  const handleSettingsChange = <K extends keyof ToolSettings>(
    key: K,
    value: ToolSettings[K],
  ) => {
    onSettingsChange({ [key]: value } as Pick<ToolSettings, K>);
  };

  const saveCurrentPreset = () => {
    const name = presetName.trim();
    if (!name) {
      toast.error('Enter a preset name');
      return;
    }

    let values: Record<string, number | string> = {};
    if (activeTool === ToolType.BRUSH || activeTool === ToolType.PENCIL) {
      values = {
        brushSize: toolSettings.brushSize,
        brushColor: toolSettings.brushColor,
        opacity: toolSettings.opacity,
        blendMode: toolSettings.blendMode,
      };
    } else if (activeTool === ToolType.ERASER) {
      values = {
        eraserSize: toolSettings.eraserSize,
        opacity: toolSettings.opacity,
        blendMode: toolSettings.blendMode,
      };
    } else if (activeTool === ToolType.SHAPE) {
      values = {
        shapeType: toolSettings.shapeType ?? ShapeType.RECTANGLE,
        fillColor: toolSettings.fillColor,
        strokeColor: toolSettings.strokeColor,
        strokeWidth: toolSettings.strokeWidth,
      };
    } else if (activeTool === ToolType.TEXT) {
      values = {
        fontSize: fontSize,
        fontFamily: fontFamily,
        brushColor: toolSettings.brushColor,
      };
    } else {
      toast.error('The active tool has no saveable preset settings');
      return;
    }

    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'preset';
    const preset: ToolPresetV1 = {
      schemaVersion: 1,
      presetId: `art.${activeTool}.${slug}`,
      name,
      extensionId: 'art',
      toolId: activeTool,
      subtoolId: null,
      settingsSchemaVersion: 1,
      values,
      icon: presetIcon,
      providerCapability: null,
    };

    const result = presetStoreRef.current.upsert(preset);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    setPresets(result.document.presets);
    setPresetName('');
    setPresetIcon(null);
    toast.success(`Preset saved: ${name}`);
  };

  const applyPreset = (preset: ToolPresetV1) => {
    if (preset.providerCapability) {
      toast.error('Provider-bound AI presets are not implemented');
      return;
    }
    if (preset.toolId !== activeTool) {
      toast.error('This preset belongs to a different tool');
      return;
    }

    if (activeTool === ToolType.BRUSH || activeTool === ToolType.PENCIL) {
      onSettingsChange({
        ...(typeof preset.values.brushSize === 'number' ? { brushSize: preset.values.brushSize } : {}),
        ...(typeof preset.values.brushColor === 'string' ? { brushColor: preset.values.brushColor } : {}),
        ...(typeof preset.values.opacity === 'number' ? { opacity: preset.values.opacity } : {}),
        ...(typeof preset.values.blendMode === 'string'
          ? { blendMode: preset.values.blendMode as GlobalCompositeOperation }
          : {}),
      });
    } else if (activeTool === ToolType.ERASER) {
      onSettingsChange({
        ...(typeof preset.values.eraserSize === 'number'
          ? { eraserSize: preset.values.eraserSize }
          : {}),
        ...(typeof preset.values.opacity === 'number' ? { opacity: preset.values.opacity } : {}),
        ...(typeof preset.values.blendMode === 'string'
          ? { blendMode: preset.values.blendMode as GlobalCompositeOperation }
          : {}),
      });
    } else if (activeTool === ToolType.SHAPE) {
      onSettingsChange({
        ...(typeof preset.values.shapeType === 'string'
          ? { shapeType: preset.values.shapeType as ShapeType }
          : {}),
        ...(typeof preset.values.fillColor === 'string' ? { fillColor: preset.values.fillColor } : {}),
        ...(typeof preset.values.strokeColor === 'string' ? { strokeColor: preset.values.strokeColor } : {}),
        ...(typeof preset.values.strokeWidth === 'number'
          ? { strokeWidth: preset.values.strokeWidth }
          : {}),
      });
    } else if (activeTool === ToolType.TEXT) {
      if (typeof preset.values.fontSize === 'number') setFontSize(preset.values.fontSize);
      if (typeof preset.values.fontFamily === 'string') setFontFamily(preset.values.fontFamily);
      if (typeof preset.values.brushColor === 'string') {
        onSettingsChange({ brushColor: preset.values.brushColor });
      }
    }
    toast.success(`Preset applied: ${preset.name}`);
  };

  const removePreset = (presetId: string) => {
    const result = presetStoreRef.current.remove(presetId);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    setPresets(result.document.presets);
    toast.success('Preset removed');
  };

  const exportPresets = () => {
    try {
      const json = presetStoreRef.current.exportJson();
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'art-tool-presets.json';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not export tool presets');
    }
  };

  const importPresets = async (file: File) => {
    try {
      const result = presetStoreRef.current.importJson(await file.text());
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setPresets(result.document.presets);
      toast.success(`Imported ${result.document.presets.length} tool presets`);
    } catch {
      toast.error('Could not read the preset file');
    }
  };

  const handlePresetIconChange = (file: File) => {
    if (!['image/png', 'image/webp'].includes(file.type)) {
      toast.error('Custom preset icons must be PNG or WebP');
      return;
    }
    if (file.size > 64 * 1024) {
      toast.error('Custom preset icons must be 64 KiB or smaller');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setPresetIcon({ kind: 'data-image', dataUrl: reader.result });
    };
    reader.onerror = () => toast.error('Could not read the custom preset icon');
    reader.readAsDataURL(file);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-3 text-studio-text custom-scrollbar">
      {/* Title */}
      <div className="flex items-center gap-2 border-b border-studio-border pb-2.5">
        {activeTool === ToolType.BRUSH || activeTool === ToolType.PENCIL ? (
          <Brush size={16} className="text-studio-accent" />
        ) : activeTool === ToolType.ERASER ? (
          <Eraser size={16} className="text-studio-accent" />
        ) : activeTool === ToolType.SHAPE ? (
          <Square size={16} className="text-studio-accent" />
        ) : activeTool === ToolType.TEXT ? (
          <Type size={16} className="text-studio-accent" />
        ) : activeTool === ToolType.CROP ? (
          <Crop size={16} className="text-studio-accent" />
        ) : activeTool === ToolType.SELECTION ? (
          <BoxSelect size={16} className="text-studio-accent" />
        ) : (
          <MousePointer2 size={16} className="text-studio-accent" />
        )}
        <h2 className="text-xs font-bold uppercase tracking-wider text-studio-text">
          {activeTool.charAt(0).toUpperCase() + activeTool.slice(1)} Settings
        </h2>
      </div>

      {(activeTool === ToolType.BRUSH ||
        activeTool === ToolType.PENCIL ||
        activeTool === ToolType.ERASER ||
        activeTool === ToolType.SHAPE ||
        activeTool === ToolType.TEXT) && (
        <section aria-label="Tool Presets" className="space-y-2 border-b border-studio-border pb-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[10px] font-bold uppercase tracking-wider text-studio-text-dim">
              Tool Presets
            </h3>
            <div className="flex gap-1">
              <button
                type="button"
                onClick={exportPresets}
                className="rounded border border-studio-border px-1.5 py-1 text-[10px] text-studio-text-dim hover:bg-studio-hover"
              >
                Export
              </button>
              <label className="cursor-pointer rounded border border-studio-border px-1.5 py-1 text-[10px] text-studio-text-dim hover:bg-studio-hover">
                Import
                <input
                  aria-label="Import tool presets"
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={event => {
                    const file = event.target.files?.[0];
                    if (file) void importPresets(file);
                    event.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>

          <div className="flex gap-1">
            <input
              aria-label="Preset name"
              type="text"
              value={presetName}
              maxLength={128}
              onChange={event => setPresetName(event.target.value)}
              placeholder="Preset name"
              className="min-w-0 flex-1 rounded border border-studio-border bg-studio-input-bg px-2 py-1 text-xs text-studio-text"
            />
            <button
              type="button"
              onClick={saveCurrentPreset}
              className="rounded bg-studio-accent px-2 py-1 text-[10px] font-bold text-white hover:bg-studio-accent/90"
            >
              Save
            </button>
          </div>

          <label className="flex items-center gap-2 text-[10px] text-studio-text-dim">
            Custom icon
            <input
              aria-label="Custom preset icon"
              type="file"
              accept="image/png,image/webp"
              className="min-w-0 flex-1 text-[10px]"
              onChange={event => {
                const file = event.target.files?.[0];
                if (file) handlePresetIconChange(file);
                event.target.value = '';
              }}
            />
          </label>

          <div className="grid grid-cols-2 gap-1">
            {presets
              .filter(preset =>
                preset.toolId === activeTool ||
                (activeTool === ToolType.PENCIL && preset.toolId === ToolType.BRUSH),
              )
              .map(preset => (
                <div
                  key={preset.presetId}
                  className="flex items-center gap-1 rounded border border-studio-border bg-studio-panel p-1"
                >
                  <button
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="min-w-0 flex-1 truncate text-left text-[10px] text-studio-text hover:text-studio-accent"
                  >
                    {preset.name}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${preset.name} preset`}
                    onClick={() => removePreset(preset.presetId)}
                    className="px-1 text-[11px] text-red-400 hover:text-red-300"
                  >
                    ×
                  </button>
                </div>
              ))}
          </div>
        </section>
      )}

      {/* SELECTION MARQUEE CONTROLS */}
      {activeTool === ToolType.SELECTION && (
        <div className="space-y-3">
          <p className="text-[11px] text-studio-text-dim">
            Click and drag on the canvas to draw a rectangular selection marquee.
          </p>

          <div className="flex flex-col gap-2 pt-2">
            <button
              type="button"
              onClick={cropToMarquee}
              className="w-full py-1.5 rounded bg-studio-accent text-white font-bold text-xs hover:bg-studio-accent/90 transition-all flex items-center justify-center gap-1.5"
            >
              <Crop size={13} />
              <span>Crop Canvas to Selection</span>
            </button>

            <button
              type="button"
              onClick={clearMarquee}
              className="w-full py-1 text-[10px] text-studio-text-dim border border-studio-border rounded hover:bg-studio-hover"
            >
              Clear Marquee
            </button>
          </div>
        </div>
      )}

      {/* BRUSH & PENCIL CONTROLS */}
      {(activeTool === ToolType.BRUSH || activeTool === ToolType.PENCIL) && (
        <div className="space-y-3">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[10px] text-studio-text-dim uppercase">Brush Size</span>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={1}
                max={100}
                value={toolSettings.brushSize}
                onChange={e => handleSettingsChange('brushSize', Number(e.target.value))}
                className="flex-1 accent-studio-accent h-1.5 bg-black/40 rounded appearance-none"
              />
              <output className="w-8 text-right font-mono text-xs">{toolSettings.brushSize}px</output>
            </div>
          </label>

          <label className="flex items-center justify-between text-xs">
            <span className="text-[10px] text-studio-text-dim uppercase">Brush Color</span>
            <input
              type="color"
              value={toolSettings.brushColor}
              onChange={e => handleSettingsChange('brushColor', e.target.value)}
              className="h-7 w-12 rounded border border-studio-border bg-transparent cursor-pointer"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[10px] text-studio-text-dim uppercase">Opacity</span>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={toolSettings.opacity}
                onChange={e => handleSettingsChange('opacity', Number(e.target.value))}
                className="flex-1 accent-studio-accent h-1.5 bg-black/40 rounded appearance-none"
              />
              <output className="w-8 text-right font-mono text-xs">{Math.round(toolSettings.opacity * 100)}%</output>
            </div>
          </label>
        </div>
      )}

      {/* ERASER CONTROLS */}
      {activeTool === ToolType.ERASER && (
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-[10px] text-studio-text-dim uppercase">Eraser Size</span>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={1}
              max={150}
              value={toolSettings.eraserSize}
              onChange={e => handleSettingsChange('eraserSize', Number(e.target.value))}
              className="flex-1 accent-studio-accent h-1.5 bg-black/40 rounded appearance-none"
            />
            <output className="w-8 text-right font-mono text-xs">{toolSettings.eraserSize}px</output>
          </div>
        </label>
      )}

      {/* TEXT TOOL CONTROLS */}
      {activeTool === ToolType.TEXT && (
        <div className="space-y-3">
          <p className="text-[11px] text-studio-accent font-medium">Click anywhere on canvas to place text.</p>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[10px] text-studio-text-dim uppercase">Font Size</span>
            <input
              type="number"
              min={8}
              max={120}
              value={fontSize}
              onChange={e => setFontSize(Number(e.target.value))}
              className="bg-black/40 border border-studio-border rounded px-2 py-1 text-xs text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
              <span className="text-[10px] text-studio-text-dim uppercase">Font Family</span>
              <StudioNativeSelect
              value={fontFamily}
              onChange={e => setFontFamily(e.target.value)}
              className="bg-black/40 border border-studio-border rounded px-2 py-1 text-xs text-white"
            >
              <option value="sans-serif">Sans Serif</option>
              <option value="serif">Serif</option>
              <option value="monospace">Monospace</option>
              <option value="cursive">Cursive</option>
              <option value="impact">Impact</option>
            </StudioNativeSelect>
          </label>
          <label className="flex items-center justify-between text-xs">
            <span className="text-[10px] text-studio-text-dim uppercase">Text Color</span>
            <input
              type="color"
              value={toolSettings.brushColor}
              onChange={e => handleSettingsChange('brushColor', e.target.value)}
              className="h-7 w-12 rounded border border-studio-border bg-transparent cursor-pointer"
            />
          </label>
        </div>
      )}

      {/* SHAPE TOOL CONTROLS */}
      {activeTool === ToolType.SHAPE && (
        <div className="space-y-3">
          <span className="text-[10px] text-studio-text-dim uppercase font-bold">Select Shape to Add</span>
          <div className="grid grid-cols-3 gap-2">
            {shapeSubtoolRegistry.ok && shapeSubtoolRegistry.subtools.map(subtool => {
              const shapeType = subtool.subtoolId === 'circle'
                ? ShapeType.CIRCLE
                : subtool.subtoolId === 'triangle'
                  ? ShapeType.TRIANGLE
                  : ShapeType.RECTANGLE;
              const Icon = subtool.subtoolId === 'circle'
                ? Circle
                : subtool.subtoolId === 'triangle'
                  ? Triangle
                  : Square;
              return (
                <button
                  key={subtool.subtoolId}
                  type="button"
                  title={`Choose ${subtool.name}, then drag on the canvas to size it. Shortcut ${subtool.shortcut}`}
                  aria-label={`${subtool.name} ${subtool.shortcut}`}
                  aria-pressed={selectedShape === shapeType}
                  onClick={() => onSettingsChange({ shapeType })}
                  disabled={!subtool.enabled}
                  className={`p-2 border rounded flex flex-col items-center gap-1 text-xs ${
                    selectedShape === shapeType ? 'bg-studio-accent text-white border-studio-accent' : 'bg-black/30 border-studio-border hover:bg-studio-hover'
                  } disabled:opacity-40`}
                >
                  <Icon size={16} />
                  <span className="text-[10px]">{subtool.name}</span>
                  <span className="text-[9px] opacity-70">{subtool.shortcut}</span>
                </button>
              );
            })}
          </div>
          <p className="text-[10px] text-studio-text-dim">Drag on the canvas to draw the selected shape.</p>

          <label className="flex items-center justify-between text-xs">
            <span className="text-[10px] text-studio-text-dim uppercase">Fill Color</span>
            <input
              type="color"
              value={toolSettings.fillColor}
              onChange={e => handleSettingsChange('fillColor', e.target.value)}
              className="h-7 w-12 rounded border border-studio-border bg-transparent cursor-pointer"
            />
          </label>
          <label className="flex items-center justify-between text-xs">
            <span className="text-[10px] text-studio-text-dim uppercase">Stroke Color</span>
            <input
              type="color"
              value={toolSettings.strokeColor}
              onChange={e => handleSettingsChange('strokeColor', e.target.value)}
              className="h-7 w-12 rounded border border-studio-border bg-transparent cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[10px] text-studio-text-dim uppercase">Stroke Width ({toolSettings.strokeWidth}px)</span>
            <input
              type="range"
              min={0}
              max={20}
              value={toolSettings.strokeWidth}
              onChange={e => handleSettingsChange('strokeWidth', Number(e.target.value))}
              className="accent-studio-accent h-1.5 bg-black/40 rounded appearance-none"
            />
          </label>
        </div>
      )}

      {/* CROP TOOL CONTROLS */}
      {activeTool === ToolType.CROP && (
        <div className="space-y-3">
          <span className="text-[10px] text-studio-text-dim uppercase font-bold">Resize / Crop Canvas</span>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[10px] text-studio-text-dim">Left (px)</span>
              <input
                type="number"
                value={cropLeft}
                onChange={e => setCropLeft(Number(e.target.value))}
                className="bg-studio-input-bg border border-studio-border rounded px-2 py-1 text-xs text-studio-text"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[10px] text-studio-text-dim">Top (px)</span>
              <input
                type="number"
                value={cropTop}
                onChange={e => setCropTop(Number(e.target.value))}
                className="bg-studio-input-bg border border-studio-border rounded px-2 py-1 text-xs text-studio-text"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[10px] text-studio-text-dim">Width (px)</span>
              <input
                type="number"
                min={1}
                max={8192}
                value={cropWidth}
                onChange={e => setCropWidth(Number(e.target.value))}
                className="bg-studio-input-bg border border-studio-border rounded px-2 py-1 text-xs text-studio-text"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[10px] text-studio-text-dim">Height (px)</span>
              <input
                type="number"
                min={1}
                max={8192}
                value={cropHeight}
                onChange={e => setCropHeight(Number(e.target.value))}
                className="bg-studio-input-bg border border-studio-border rounded px-2 py-1 text-xs text-studio-text"
              />
            </label>
          </div>
          <div className="flex gap-2">
            {[512, 768, 1024].map(size => (
              <button
                key={size}
                type="button"
                onClick={() => { setCropWidth(size); setCropHeight(size); setCropLeft(0); setCropTop(0); }}
                className="flex-1 py-1 bg-black/30 border border-studio-border rounded text-[10px] hover:bg-studio-hover"
              >
                {size}x{size}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={applyCanvasCrop}
            className="w-full py-1.5 bg-studio-accent text-white font-bold text-xs rounded hover:bg-studio-accent/80 transition-all shadow-sm"
          >
            Set Document Bounds
          </button>
          <button
            type="button"
            onClick={() => onDocumentBoundsChange(null)}
            disabled={!documentBounds}
            className="w-full rounded border border-studio-border py-1.5 text-[10px] text-studio-text-dim hover:bg-studio-hover disabled:cursor-not-allowed disabled:opacity-40"
          >
            Use automatic content bounds
          </button>
          <p className="text-[10px] leading-relaxed text-studio-text-dim">
            {documentBounds
              ? `Fixed export bounds: ${documentBounds.width} × ${documentBounds.height}px.`
              : currentBounds
                ? `Automatic content bounds: ${currentBounds.width} × ${currentBounds.height}px.`
                : 'No artwork yet; export dimensions will follow the first layer.'}
          </p>
        </div>
      )}

      {/* IMAGE ADJUSTMENTS SECTION */}
      <fieldset
        disabled={!hasFilterTarget}
        aria-disabled={!hasFilterTarget}
        className="art-image-adjustments border-t border-studio-border pt-3 space-y-3"
      >
        <div className="flex items-center gap-1.5 text-[10px] font-bold text-studio-text-dim uppercase tracking-wider">
          <Sliders size={13} className="text-studio-accent" />
          <span>Color & Filter Adjustments</span>
        </div>
        {!hasFilterTarget && (
          <p className="text-[10px] leading-relaxed text-studio-text-dim">
            Select an image layer to enable adjustments.
          </p>
        )}

        <label className="flex flex-col gap-1 text-xs">
          <div className="flex justify-between text-[10px]">
            <span className="text-studio-text-dim uppercase">Brightness</span>
            <span className="font-mono">{brightness}</span>
          </div>
          <input
            type="range"
            min={-1}
            max={1}
            step={0.05}
            value={brightness}
            onChange={e => {
              const val = Number(e.target.value);
              setBrightness(val);
              applyImageFilters(val, contrast, saturation, blur, true);
            }}
            {...filterEditEndHandlers}
            className="accent-studio-accent h-1.5 bg-black/40 rounded appearance-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <div className="flex justify-between text-[10px]">
            <span className="text-studio-text-dim uppercase">Contrast</span>
            <span className="font-mono">{contrast}</span>
          </div>
          <input
            type="range"
            min={-1}
            max={1}
            step={0.05}
            value={contrast}
            onChange={e => {
              const val = Number(e.target.value);
              setContrast(val);
              applyImageFilters(brightness, val, saturation, blur, true);
            }}
            {...filterEditEndHandlers}
            className="accent-studio-accent h-1.5 bg-black/40 rounded appearance-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <div className="flex justify-between text-[10px]">
            <span className="text-studio-text-dim uppercase">Saturation</span>
            <span className="font-mono">{saturation}</span>
          </div>
          <input
            type="range"
            min={-1}
            max={1}
            step={0.05}
            value={saturation}
            onChange={e => {
              const val = Number(e.target.value);
              setSaturation(val);
              applyImageFilters(brightness, contrast, val, blur, true);
            }}
            {...filterEditEndHandlers}
            className="accent-studio-accent h-1.5 bg-black/40 rounded appearance-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <div className="flex justify-between text-[10px]">
            <span className="text-studio-text-dim uppercase">Blur</span>
            <span className="font-mono">{blur}</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={blur}
            onChange={e => {
              const val = Number(e.target.value);
              setBlur(val);
              applyImageFilters(brightness, contrast, saturation, val, true);
            }}
            {...filterEditEndHandlers}
            className="accent-studio-accent h-1.5 bg-black/40 rounded appearance-none"
          />
        </label>

        <button
          type="button"
          onClick={() => {
            setBrightness(0);
            setContrast(0);
            setSaturation(0);
            setBlur(0);
            applyImageFilters(0, 0, 0, 0);
          }}
          className="w-full py-1 text-[10px] text-studio-text-dim border border-studio-border rounded hover:bg-studio-hover"
        >
          Reset All Adjustments
        </button>
      </fieldset>
    </div>
  );
};

export default EditingTools;
