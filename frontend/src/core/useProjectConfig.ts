import { useCallback, useEffect, useState } from 'react';
import * as Y from 'yjs';
import { useStudioStore } from './useStudioStore';
import { ApiErrorHandler } from '../utils/apiErrorHandler';

/**
 * Hook for managing project settings and cross-modal state.
 */
export const useProjectConfig = () => {
  const {
    yProjectConfig,
    featureMaps,
    extensions,
    sendMessage,
    lastMessage,
  } = useStudioStore();

  const [stylePreset, setStylePreset] = useState(yProjectConfig.get('stylePreset') as string);
  const [autoSyncAudio, setAutoSyncAudio] = useState(yProjectConfig.get('autoSyncAudio') as boolean);
  const [sceneMetadata, setSceneMetadata] = useState<any>((yProjectConfig.get('sceneMetadata') as Y.Map<any>)?.toJSON() || {});
  const [isAnalyzingScene, setIsAnalyzingScene] = useState(false);
  const [sceneAnalysisError, setSceneAnalysisError] = useState<string | null>(null);
  const [sceneAnalysisRevision, setSceneAnalysisRevision] = useState(0);

  useEffect(() => {
    const update = () => {
      setStylePreset(yProjectConfig.get('stylePreset') as string);
      setAutoSyncAudio(yProjectConfig.get('autoSyncAudio') as boolean);
      setSceneMetadata((yProjectConfig.get('sceneMetadata') as Y.Map<any>)?.toJSON() || {});
    };
    yProjectConfig.observeDeep(update);
    return () => yProjectConfig.unobserveDeep(update);
  }, [yProjectConfig]);

  const updateConfig = useCallback((key: string, value: any) => {
    yProjectConfig.set(key, value);
  }, [yProjectConfig]);

  const refinePrompt = useCallback((prompt: string) => {
    sendMessage({
      type: 'refine_prompt',
      prompt,
      style_preset: stylePreset
    });
  }, [sendMessage, stylePreset]);

  const analyzeScene = useCallback(() => {
    const imageData = extensions
      .map(extension => extension.getSceneAnalysisInput?.(featureMaps[extension.stateKey]))
      .find((value): value is string => typeof value === 'string' && value.length > 0);
    if (!imageData) {
      setSceneAnalysisError('Add an image to the canvas before requesting scene analysis.');
      return;
    }

    try {
      sendMessage({
        type: 'analyze_scene',
        image_b64: imageData
      });
      setSceneAnalysisError(null);
      setIsAnalyzingScene(true);
    } catch (error) {
      setSceneAnalysisError(ApiErrorHandler.handleError(error));
      setIsAnalyzingScene(false);
    }
  }, [sendMessage, extensions, featureMaps]);

  // Handle incoming analysis results
  useEffect(() => {
    if (lastMessage?.type === 'scene_analysis_complete') {
      setIsAnalyzingScene(false);
      setSceneAnalysisError(null);
      const analysis = lastMessage.analysis;
      if (typeof analysis !== 'object' || analysis === null || Array.isArray(analysis)) {
        setSceneAnalysisError('Scene analysis returned an invalid response.');
        return;
      }

      const metadataMap = yProjectConfig.get('sceneMetadata');
      if (!(metadataMap instanceof Y.Map)) {
        setSceneAnalysisError('Project scene metadata is unavailable.');
        return;
      }
      Object.entries(analysis).forEach(([key, val]) => {
        metadataMap.set(key, val);
      });
      setSceneAnalysisRevision(revision => revision + 1);

      try {
        extensions.forEach(extension => {
          extension.onSceneAnalysis?.(
            analysis,
            featureMaps[extension.stateKey],
            yProjectConfig,
          );
        });
      } catch (error) {
        setSceneAnalysisError(ApiErrorHandler.handleError(error));
      }
    } else if (lastMessage?.type === 'error' && lastMessage.operation === 'analyze_scene') {
      setIsAnalyzingScene(false);
      setSceneAnalysisError(ApiErrorHandler.handleError(
        typeof lastMessage.message === 'string'
          ? { message: lastMessage.message, request_id: lastMessage.request_id }
          : new Error('Scene analysis failed.'),
      ));
    }
  }, [lastMessage, yProjectConfig, extensions, featureMaps]);

  return {
    stylePreset,
    autoSyncAudio,
    sceneMetadata,
    isAnalyzingScene,
    sceneAnalysisError,
    sceneAnalysisRevision,
    updateConfig,
    refinePrompt,
    analyzeScene
  };
};
