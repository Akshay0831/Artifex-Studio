import type { Canvas, FabricObject } from 'fabric';

export interface CanvasBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type CanvasViewportTransform = [
  number,
  number,
  number,
  number,
  number,
  number,
];

export const DEFAULT_DOCUMENT_BOUNDS: CanvasBounds = {
  left: 0,
  top: 0,
  width: 512,
  height: 512,
};

export const CANVAS_OBJECT_PROPERTIES = [
  'layerName',
  'isMask',
  'isMarquee',
  'isBackgroundFill',
  'isEraser',
  'isPaintLayer',
];

type EditorFabricObject = FabricObject & {
  isMask?: boolean;
  isMarquee?: boolean;
  isEraser?: boolean;
  isPaintLayer?: boolean;
};

type GroupFabricObject = FabricObject & {
  getObjects?: () => FabricObject[];
};

export function isCanvasBounds(value: unknown): value is CanvasBounds {
  if (!value || typeof value !== 'object') return false;
  const bounds = value as Record<string, unknown>;
  return (
    typeof bounds.left === 'number' &&
    Number.isFinite(bounds.left) &&
    typeof bounds.top === 'number' &&
    Number.isFinite(bounds.top) &&
    typeof bounds.width === 'number' &&
    Number.isFinite(bounds.width) &&
    bounds.width > 0 &&
    typeof bounds.height === 'number' &&
    Number.isFinite(bounds.height) &&
    bounds.height > 0
  );
}

export function getObjectBounds(object: FabricObject): CanvasBounds | null {
  const { left, top, width, height } = object.getBoundingRect();
  if (
    !Number.isFinite(left) ||
    !Number.isFinite(top) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }

  const x = Math.floor(left);
  const y = Math.floor(top);
  return {
    left: x,
    top: y,
    width: Math.max(1, Math.ceil(left + width) - x),
    height: Math.max(1, Math.ceil(top + height) - y),
  };
}

export function unionBounds(boundsList: readonly CanvasBounds[]): CanvasBounds | null {
  if (boundsList.length === 0) return null;

  let minLeft = Number.POSITIVE_INFINITY;
  let minTop = Number.POSITIVE_INFINITY;
  let maxRight = Number.NEGATIVE_INFINITY;
  let maxBottom = Number.NEGATIVE_INFINITY;

  for (const bounds of boundsList) {
    minLeft = Math.min(minLeft, bounds.left);
    minTop = Math.min(minTop, bounds.top);
    maxRight = Math.max(maxRight, bounds.left + bounds.width);
    maxBottom = Math.max(maxBottom, bounds.top + bounds.height);
  }

  const left = Math.floor(minLeft);
  const top = Math.floor(minTop);
  const right = Math.ceil(maxRight);
  const bottom = Math.ceil(maxBottom);

  return {
    left,
    top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
}

export function getObjectsBounds(objects: readonly FabricObject[]): CanvasBounds | null {
  let minLeft = Number.POSITIVE_INFINITY;
  let minTop = Number.POSITIVE_INFINITY;
  let maxRight = Number.NEGATIVE_INFINITY;
  let maxBottom = Number.NEGATIVE_INFINITY;

  for (const object of objects) {
    const editorObject = object as EditorFabricObject;
    if (
      object.visible === false ||
      object.excludeFromExport ||
      editorObject.isMask ||
      editorObject.isMarquee ||
      editorObject.isEraser
    ) {
      continue;
    }

    const paintLayerChildren = editorObject.isPaintLayer
      ? (object as GroupFabricObject).getObjects?.()
      : undefined;
    const boundsObjects = paintLayerChildren
      ? paintLayerChildren.filter(child => !(child as EditorFabricObject).isEraser)
      : [object];

    for (const boundsObject of boundsObjects) {
      const boundsObjectEditor = boundsObject as EditorFabricObject;
      if (
        boundsObject.visible === false ||
        boundsObject.excludeFromExport ||
        boundsObjectEditor.isMask ||
        boundsObjectEditor.isMarquee ||
        boundsObjectEditor.isEraser
      ) {
        continue;
      }

      const objectBounds = getObjectBounds(boundsObject);
      if (!objectBounds) continue;

      minLeft = Math.min(minLeft, objectBounds.left);
      minTop = Math.min(minTop, objectBounds.top);
      maxRight = Math.max(maxRight, objectBounds.left + objectBounds.width);
      maxBottom = Math.max(maxBottom, objectBounds.top + objectBounds.height);
    }
  }

  if (!Number.isFinite(minLeft)) return null;
  const left = Math.floor(minLeft);
  const top = Math.floor(minTop);
  return {
    left,
    top,
    width: Math.max(1, Math.ceil(maxRight) - left),
    height: Math.max(1, Math.ceil(maxBottom) - top),
  };
}

export function getCanvasContentBounds(canvas: Canvas): CanvasBounds | null {
  return getObjectsBounds(canvas.getObjects());
}

export function getCanvasExportBounds(
  canvas: Canvas,
  fixedBounds: CanvasBounds | null,
): CanvasBounds | null {
  return fixedBounds ?? getCanvasContentBounds(canvas);
}

export function getFitViewportTransform(
  viewportWidth: number,
  viewportHeight: number,
  bounds: CanvasBounds,
  padding = 12,
): CanvasViewportTransform {
  const availableWidth = Math.max(1, viewportWidth - padding * 2);
  const availableHeight = Math.max(1, viewportHeight - padding * 2);
  const scale = Math.min(
    availableWidth / bounds.width,
    availableHeight / bounds.height,
  );
  const translateX = (viewportWidth - bounds.width * scale) / 2 - bounds.left * scale;
  const translateY = (viewportHeight - bounds.height * scale) / 2 - bounds.top * scale;

  return [scale, 0, 0, scale, translateX, translateY];
}
