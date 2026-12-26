import { useState, useCallback, useEffect, useRef } from 'react';
import { Canvas } from 'fabric';
import { toast } from 'react-hot-toast';
import {
  CANVAS_OBJECT_PROPERTIES,
  isCanvasBounds,
  type CanvasBounds,
} from '../canvasBounds';

const IMAGE_DOCUMENTS_KEY = 'imageDocuments';
const IMAGE_DOCUMENTS_VERSION = 1;
const DEFAULT_IMAGE_DOCUMENT_ID = 'canvas';
const EMPTY_CANVAS_DATA = JSON.stringify({ version: '5.3.0', objects: [] });

interface ImageStateMap {
  get(key: string): unknown;
  set(key: string, value: unknown): unknown;
  delete(key: string): unknown;
  doc?: { transact(callback: () => void): unknown } | null;
}

export interface ImageDocumentReference {
  projectId: string;
  referenceId: string;
}

export interface ImageDocumentTab {
  id: string;
  name: string;
  sourceReference: ImageDocumentReference | null;
}

interface ImageDocumentData {
  baseImageData: string | null;
  canvasData: string | null;
  documentBounds: CanvasBounds | null;
  generationBounds: CanvasBounds | null;
}

interface StoredImageDocument extends ImageDocumentTab {
  data: ImageDocumentData | null;
}

interface ImageDocumentsState {
  version: typeof IMAGE_DOCUMENTS_VERSION;
  activeDocumentId: string;
  documents: StoredImageDocument[];
}

function defaultImageDocumentsState(): ImageDocumentsState {
  return {
    version: IMAGE_DOCUMENTS_VERSION,
    activeDocumentId: DEFAULT_IMAGE_DOCUMENT_ID,
    documents: [{
      id: DEFAULT_IMAGE_DOCUMENT_ID,
      name: 'Canvas',
      sourceReference: null,
      data: null,
    }],
  };
}

function parseDocumentReference(value: unknown): ImageDocumentReference | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object') {
    throw new Error('Saved image document reference is invalid.');
  }
  const reference = value as Record<string, unknown>;
  if (
    typeof reference.projectId !== 'string' ||
    !reference.projectId ||
    typeof reference.referenceId !== 'string' ||
    !reference.referenceId
  ) {
    throw new Error('Saved image document reference is invalid.');
  }
  return {
    projectId: reference.projectId,
    referenceId: reference.referenceId,
  };
}

function parseDocumentData(value: unknown): ImageDocumentData | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object') {
    throw new Error('Saved image document data is invalid.');
  }
  const data = value as Record<string, unknown>;
  const baseImageData = data.baseImageData;
  const canvasData = data.canvasData;
  const documentBounds = data.documentBounds;
  const generationBounds = data.generationBounds;
  if (
    (baseImageData !== null && typeof baseImageData !== 'string') ||
    (canvasData !== null && typeof canvasData !== 'string') ||
    (documentBounds !== null && !isCanvasBounds(documentBounds)) ||
    (generationBounds !== null && !isCanvasBounds(generationBounds))
  ) {
    throw new Error('Saved image document data is invalid.');
  }
  return {
    baseImageData,
    canvasData,
    documentBounds: documentBounds === null ? null : { ...documentBounds },
    generationBounds: generationBounds === null ? null : { ...generationBounds },
  };
}

function readImageDocuments(yImage: ImageStateMap): ImageDocumentsState {
  const value = yImage.get(IMAGE_DOCUMENTS_KEY);
  if (value === undefined) return defaultImageDocumentsState();
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Saved image document tabs are invalid.');
  }
  const state = value as Record<string, unknown>;
  if (
    state.version !== IMAGE_DOCUMENTS_VERSION ||
    typeof state.activeDocumentId !== 'string' ||
    !state.activeDocumentId ||
    !Array.isArray(state.documents)
  ) {
    throw new Error('Saved image document tabs use an unsupported format.');
  }
  const ids = new Set<string>();
  const documents = state.documents.map((item): StoredImageDocument => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Saved image document tab is invalid.');
    }
    const document = item as Record<string, unknown>;
    if (
      typeof document.id !== 'string' ||
      !document.id ||
      typeof document.name !== 'string' ||
      !document.name
    ) {
      throw new Error('Saved image document tab is invalid.');
    }
    if (ids.has(document.id)) {
      throw new Error('Saved image document tabs contain duplicate IDs.');
    }
    ids.add(document.id);
    return {
      id: document.id,
      name: document.name,
      sourceReference: parseDocumentReference(document.sourceReference),
      data: parseDocumentData(document.data),
    };
  });
  if (!ids.has(state.activeDocumentId)) {
    throw new Error('The active image document is missing from its tab list.');
  }
  return {
    version: IMAGE_DOCUMENTS_VERSION,
    activeDocumentId: state.activeDocumentId,
    documents,
  };
}

function captureActiveDocumentData(yImage: ImageStateMap): ImageDocumentData {
  const baseImageData = yImage.get('baseImageData');
  const canvasData = yImage.get('canvasData');
  const documentBounds = yImage.get('documentBounds');
  const generationBounds = yImage.get('generationBounds');
  return {
    baseImageData: typeof baseImageData === 'string' ? baseImageData : null,
    canvasData: typeof canvasData === 'string' ? canvasData : null,
    documentBounds: isCanvasBounds(documentBounds) ? { ...documentBounds } : null,
    generationBounds: isCanvasBounds(generationBounds) ? { ...generationBounds } : null,
  };
}

function writeActiveDocumentData(yImage: ImageStateMap, data: ImageDocumentData) {
  if (data.baseImageData === null) yImage.delete('baseImageData');
  else yImage.set('baseImageData', data.baseImageData);
  if (data.canvasData === null) yImage.delete('canvasData');
  else yImage.set('canvasData', data.canvasData);
  if (data.documentBounds === null) yImage.delete('documentBounds');
  else yImage.set('documentBounds', data.documentBounds);
  if (data.generationBounds === null) yImage.delete('generationBounds');
  else yImage.set('generationBounds', data.generationBounds);
}

function transactImageDocumentUpdate(
  yImage: ImageStateMap,
  update: () => void,
) {
  if (yImage.doc) yImage.doc.transact(update);
  else update();
}

export function getActiveImageDocumentId(yImage: ImageStateMap): string {
  return readImageDocuments(yImage).activeDocumentId;
}

export function getImageDocumentTabs(yImage: ImageStateMap): ImageDocumentTab[] {
  return readImageDocuments(yImage).documents.map(({ id, name, sourceReference }) => ({
    id,
    name,
    sourceReference,
  }));
}

export function activateImageDocument(yImage: ImageStateMap, documentId: string) {
  const state = readImageDocuments(yImage);
  if (documentId === state.activeDocumentId) return;
  const target = state.documents.find(document => document.id === documentId);
  if (!target?.data) {
    throw new Error(`Image document '${documentId}' is not available to open.`);
  }
  const current = state.documents.find(document => document.id === state.activeDocumentId);
  if (!current) {
    throw new Error('The active image document is missing from its tab list.');
  }
  current.data = captureActiveDocumentData(yImage);
  const targetData = target.data;
  target.data = null;
  state.activeDocumentId = target.id;
  transactImageDocumentUpdate(yImage, () => {
    yImage.set(IMAGE_DOCUMENTS_KEY, state);
    writeActiveDocumentData(yImage, targetData ?? {
      baseImageData: null,
      canvasData: null,
      documentBounds: null,
      generationBounds: null,
    });
  });
}

export function openImageDocument(
  yImage: ImageStateMap,
  document: ImageDocumentTab & { baseImageData: string },
): boolean {
  if (!document.id.trim() || !document.name.trim() || !document.baseImageData) {
    throw new Error('Image document details are incomplete.');
  }
  const sourceReference = parseDocumentReference(document.sourceReference);
  const state = readImageDocuments(yImage);
  if (document.id === state.activeDocumentId) return false;
  let target = state.documents.find(item => item.id === document.id);
  const current = state.documents.find(item => item.id === state.activeDocumentId);
  if (!current) {
    throw new Error('The active image document is missing from its tab list.');
  }
  current.data = captureActiveDocumentData(yImage);
  if (target) {
    if (!target.data) {
      throw new Error('The inactive image document has no saved canvas data.');
    }
  } else {
    target = {
      id: document.id,
      name: document.name,
      sourceReference,
      data: null,
    };
    state.documents.push(target);
    target.data = {
      baseImageData: document.baseImageData,
      canvasData: EMPTY_CANVAS_DATA,
      documentBounds: null,
      generationBounds: null,
    };
  }
  const targetData = target.data;
  target.data = null;
  state.activeDocumentId = target.id;
  transactImageDocumentUpdate(yImage, () => {
    yImage.set(IMAGE_DOCUMENTS_KEY, state);
    writeActiveDocumentData(yImage, targetData ?? {
      baseImageData: null,
      canvasData: null,
      documentBounds: null,
      generationBounds: null,
    });
  });
  return true;
}

export const useActiveImageTool = (yImage: any) => {
  const [activeTool, setActiveToolState] = useState(() => {
    const savedTool = yImage?.get('activeTool');
    return typeof savedTool === 'string' ? savedTool : 'select';
  });

  useEffect(() => {
    if (!yImage) return;
    const updateTool = () => {
      const savedTool = yImage.get('activeTool');
      setActiveToolState(typeof savedTool === 'string' ? savedTool : 'select');
    };
    yImage.observe(updateTool);
    updateTool();
    return () => yImage.unobserve(updateTool);
  }, [yImage]);

  const setActiveTool = useCallback((tool: string) => {
    yImage?.set('activeTool', tool);
    setActiveToolState(tool);
  }, [yImage]);

  return { activeTool, setActiveTool };
};

const MAX_HISTORY_STEPS = 30;

interface CanvasHistory {
  stack: string[];
  index: number;
}

export const useImageEditor = (yImage: any, documentId = DEFAULT_IMAGE_DOCUMENT_ID) => {
  const fabricRef = useRef<Canvas | null>(null);
  const { activeTool, setActiveTool } = useActiveImageTool(yImage);

  const historyStackRef = useRef<string[]>([]);
  const historyIndexRef = useRef<number>(-1);
  const historyByDocumentRef = useRef(new Map<string, CanvasHistory>());
  const historyOwnerRef = useRef(yImage);
  const activeHistoryDocumentIdRef = useRef(documentId);
  const isApplyingHistoryRef = useRef<boolean>(false);
  const historyRevisionRef = useRef(0);
  const canvasRestoreQueueRef = useRef<Promise<void>>(Promise.resolve());

  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  const enqueueCanvasRestore = useCallback((restore: () => Promise<void>) => {
    const operation = canvasRestoreQueueRef.current.then(restore, restore);
    canvasRestoreQueueRef.current = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }, []);

  const updateUndoRedoState = useCallback(() => {
    setCanUndo(!isApplyingHistoryRef.current && historyIndexRef.current > 0);
    setCanRedo(
      !isApplyingHistoryRef.current &&
      historyIndexRef.current < historyStackRef.current.length - 1,
    );
  }, []);

  const saveCurrentHistory = useCallback(() => {
    historyByDocumentRef.current.set(activeHistoryDocumentIdRef.current, {
      stack: historyStackRef.current,
      index: historyIndexRef.current,
    });
  }, []);

  const selectHistoryDocument = useCallback((nextDocumentId: string) => {
    if (historyOwnerRef.current !== yImage) {
      historyByDocumentRef.current.clear();
      historyStackRef.current = [];
      historyIndexRef.current = -1;
      historyOwnerRef.current = yImage;
    } else {
      saveCurrentHistory();
    }

    historyRevisionRef.current += 1;
    activeHistoryDocumentIdRef.current = nextDocumentId;
    const history = historyByDocumentRef.current.get(nextDocumentId);
    historyStackRef.current = history?.stack ?? [];
    historyIndexRef.current = history?.index ?? -1;
    updateUndoRedoState();
    return historyStackRef.current.length > 0;
  }, [saveCurrentHistory, updateUndoRedoState, yImage]);

  const resetHistory = useCallback(() => {
    historyRevisionRef.current += 1;
    historyStackRef.current = [];
    historyIndexRef.current = -1;
    saveCurrentHistory();
    updateUndoRedoState();
  }, [saveCurrentHistory, updateUndoRedoState]);

  const pushSnapshot = useCallback(() => {
    if (!fabricRef.current || isApplyingHistoryRef.current) return;
    try {
      const jsonStr = JSON.stringify(fabricRef.current.toObject(CANVAS_OBJECT_PROPERTIES));
      if (historyStackRef.current[historyIndexRef.current] === jsonStr) return;
      // Discard any redo states ahead of current index
      const newStack = historyStackRef.current.slice(0, historyIndexRef.current + 1);
      newStack.push(jsonStr);

      if (newStack.length > MAX_HISTORY_STEPS) {
        newStack.shift();
      }

      historyStackRef.current = newStack;
      historyIndexRef.current = newStack.length - 1;
      saveCurrentHistory();
      updateUndoRedoState();
    } catch (e) {
      console.warn('Failed to snapshot canvas state', e);
    }
  }, [saveCurrentHistory, updateUndoRedoState]);

  const syncCanvasToYjs = useCallback(() => {
    if (!fabricRef.current) return;
    const canvasJson = fabricRef.current.toObject(CANVAS_OBJECT_PROPERTIES);
    const currentYjsData = yImage?.get('canvasData') as string;
    const nextYjsData = JSON.stringify(canvasJson);
    
    if (nextYjsData !== currentYjsData) {
      yImage?.set('canvasData', nextYjsData);
    }
  }, [yImage]);

  const restoreSnapshot = useCallback((
    targetIndex: number,
    action: 'undo' | 'redo',
  ) => {
    const canvas = fabricRef.current;
    if (
      !canvas ||
      isApplyingHistoryRef.current ||
      targetIndex < 0 ||
      targetIndex >= historyStackRef.current.length
    ) return;

    const revision = historyRevisionRef.current;
    const targetSnapshot = historyStackRef.current[targetIndex];
    const currentSnapshot = historyStackRef.current[historyIndexRef.current];
    try {
      JSON.parse(targetSnapshot);
      JSON.parse(currentSnapshot);
    } catch (error) {
      console.error(`Invalid canvas ${action} snapshot`, error);
      toast.error('Canvas history is invalid; the current canvas was not changed.');
      return;
    }

    isApplyingHistoryRef.current = true;
    updateUndoRedoState();

    const isCurrentRestore = () =>
      historyRevisionRef.current === revision &&
      fabricRef.current === canvas;
    void enqueueCanvasRestore(async () => {
      try {
        if (!isCurrentRestore()) return;
        try {
          await canvas.loadFromJSON(targetSnapshot);
          if (!isCurrentRestore()) return;
          canvas.renderAll();
          syncCanvasToYjs();
          historyIndexRef.current = targetIndex;
          saveCurrentHistory();
        } catch (error) {
          if (isCurrentRestore()) {
            try {
              await canvas.loadFromJSON(currentSnapshot);
              if (isCurrentRestore()) canvas.renderAll();
            } catch (rollbackError) {
              console.error('Canvas history rollback failed', rollbackError);
            }
          }
          throw error;
        }
      } catch (error) {
        if (isCurrentRestore()) {
          console.error(`Error restoring ${action} snapshot`, error);
          toast.error('Canvas history restore failed. Reload the project if the canvas looks incorrect.');
        }
      } finally {
        isApplyingHistoryRef.current = false;
        updateUndoRedoState();
      }
    });
  }, [enqueueCanvasRestore, saveCurrentHistory, syncCanvasToYjs, updateUndoRedoState]);

  const undo = useCallback(() => {
    restoreSnapshot(historyIndexRef.current - 1, 'undo');
  }, [restoreSnapshot]);

  const redo = useCallback(() => {
    restoreSnapshot(historyIndexRef.current + 1, 'redo');
  }, [restoreSnapshot]);

  return {
    fabricRef,
    isApplyingHistoryRef,
    enqueueCanvasRestore,
    activeTool,
    setActiveTool,
    syncCanvasToYjs,
    pushSnapshot,
    resetHistory,
    selectHistoryDocument,
    undo,
    redo,
    canUndo,
    canRedo,
  };
};
