import { useState, useCallback, useEffect, useRef } from 'react';
import { Canvas } from 'fabric';
import { toast } from 'react-hot-toast';
import { CANVAS_OBJECT_PROPERTIES } from '../canvasBounds';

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

export const useImageEditor = (yImage: any) => {
  const fabricRef = useRef<Canvas | null>(null);
  const { activeTool, setActiveTool } = useActiveImageTool(yImage);

  const historyStackRef = useRef<string[]>([]);
  const historyIndexRef = useRef<number>(-1);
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

  const resetHistory = useCallback(() => {
    historyRevisionRef.current += 1;
    historyStackRef.current = [];
    historyIndexRef.current = -1;
    updateUndoRedoState();
  }, [updateUndoRedoState]);

  const pushSnapshot = useCallback(() => {
    if (!fabricRef.current || isApplyingHistoryRef.current) return;
    try {
      const jsonStr = JSON.stringify(fabricRef.current.toObject(CANVAS_OBJECT_PROPERTIES));
      // Discard any redo states ahead of current index
      const newStack = historyStackRef.current.slice(0, historyIndexRef.current + 1);
      newStack.push(jsonStr);

      if (newStack.length > MAX_HISTORY_STEPS) {
        newStack.shift();
      }

      historyStackRef.current = newStack;
      historyIndexRef.current = newStack.length - 1;
      updateUndoRedoState();
    } catch (e) {
      console.warn('Failed to snapshot canvas state', e);
    }
  }, [updateUndoRedoState]);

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
  }, [enqueueCanvasRestore, syncCanvasToYjs, updateUndoRedoState]);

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
    undo,
    redo,
    canUndo,
    canRedo,
  };
};
