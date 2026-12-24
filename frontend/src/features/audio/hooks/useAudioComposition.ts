import { useState, useEffect, useCallback } from 'react';
import { useStudioStore } from '../../../core/useStudioStore';
import { ApiErrorHandler } from '../../../utils/apiErrorHandler';

export const useAudioComposition = () => {
  const { sendMessage, lastMessage, featureMaps, yExperimental } = useStudioStore();
  const yAudio = featureMaps.audio;
  const [isComposing, setIsComposing] = useState(false);
  const [composingLayerIndex, setComposingLayerIndex] = useState<number | null>(null);
  const [compositionProgress, setCompositionProgress] = useState(0);
  const [lastOutputUrl, setLastOutputUrl] = useState<string | null>(null);
  const [compositionError, setCompositionError] = useState<string | null>(null);

  useEffect(() => {
    if (!lastMessage) return;

    if (lastMessage.type === 'audio_chunk') {
      const { metadata } = lastMessage;
      if (metadata && metadata.progress !== undefined) {
        setCompositionProgress(metadata.progress);
      }
    } else if (lastMessage.type === 'composition_complete') {
      setIsComposing(false);
      setComposingLayerIndex(null);
      setCompositionProgress(100);
      setCompositionError(null);
      
      const worktree = lastMessage.worktree || 'main';
      const resultUrl = lastMessage.result?.output_url;

      if (worktree === 'experimental' && yExperimental && resultUrl) {
        const proposalId = `audio-${Date.now()}`;
        const proposals = yExperimental.get('proposals') as any;
        
        // Find layer name for the index
        const layers = yAudio?.get('layers') as any[] || [];
        const layerName = layers[lastMessage.layer_index]?.name || `Layer ${lastMessage.layer_index}`;

        proposals.set(proposalId, {
          extensionId: 'audio',
          type: 'audio_layer',
          data: resultUrl,
          layerName: layerName,
          confidence: 1.0,
          timestamp: Date.now(),
          source: 'composer'
        });
      } else if (resultUrl) {
        setLastOutputUrl(resultUrl);
      }
    } else if (lastMessage.type === 'error' && lastMessage.operation === 'regenerate_audio') {
      setIsComposing(false);
      setComposingLayerIndex(null);
      setCompositionError(ApiErrorHandler.handleError(
        typeof lastMessage.message === 'string'
          ? { message: lastMessage.message, request_id: lastMessage.request_id }
          : new Error('Audio composition failed. Please try again.'),
      ));
    }
  }, [lastMessage, yExperimental, yAudio]);

  const compose = useCallback((layerIndex: number, seed: number, config: any, worktree: string = 'main') => {
    setIsComposing(true);
    setComposingLayerIndex(layerIndex);
    setCompositionProgress(0);
    setLastOutputUrl(null);
    setCompositionError(null);

    // Extract notes from yAudio
    const notes: Record<string, boolean> = {};
    if (yAudio) {
      yAudio.forEach((val, key) => {
        if (key.startsWith('note_')) {
          notes[key] = val;
        }
      });
    }

    try {
      sendMessage({
        type: 'regenerate_audio',
        layer_index: layerIndex,
        seed: seed,
        config: { ...config, notes },
        worktree
      });
    } catch (error) {
      setIsComposing(false);
      setComposingLayerIndex(null);
      setCompositionError(ApiErrorHandler.handleError(error));
    }
  }, [sendMessage, yAudio]);

  const cancel = useCallback(() => {
    setIsComposing(false);
    setComposingLayerIndex(null);
    setCompositionError(
      'Composition cannot be cancelled yet; the server may continue processing.',
    );
  }, []);

  return {
    isComposing,
    composingLayerIndex,
    compositionProgress,
    lastOutputUrl,
    compositionError,
    compose,
    cancel
  };
};
