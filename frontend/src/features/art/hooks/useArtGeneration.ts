import { useState, useCallback, useEffect } from 'react';
import { useStudioStore } from '../../../core/useStudioStore';
import type { ImagePaletteSettings } from '../../../types/api';
import { ApiErrorHandler } from '../../../utils/apiErrorHandler';
import { projectsApi } from '../../../services/api';
import {
  getProviderGenerationCapabilities,
  resolveRunProfile,
  snapshotFromAssetPipelineState,
} from '../../../core/profileResolution';
import { type CanvasBounds, isCanvasBounds } from '../canvasBounds';

export const useArtGeneration = () => {
  const {
    sendMessage,
    lastMessage,
    yPrompt,
    yProjectConfig,
    featureMaps,
    activeProjectId,
  } = useStudioStore();
  const yImage = featureMaps.image;
  const [isGenerating, setIsGenerating] = useState(false);
  const [variations, setVariations] = useState<string[]>([]);
  const [numVariations, setNumVariations] = useState(4);
  const [model, setModel] = useState('sdxl');
  const [providerId, setProviderId] = useState<string | null>(null);
  const [variationSettings, setVariationSettings] = useState<ImagePaletteSettings[]>([]);
  const [generationRevision, setGenerationRevision] = useState(0);

  const [progress, setProgress] = useState(0);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [generationBounds, setGenerationBounds] = useState<CanvasBounds | null>(null);
  const providerCapabilities = getProviderGenerationCapabilities(providerId);

  useEffect(() => {
    if (!yImage) {
      setGenerationBounds(null);
      return;
    }

    const updateBounds = () => {
      const bounds = yImage.get('generationBounds');
      setGenerationBounds(isCanvasBounds(bounds) ? { ...bounds } : null);
    };

    yImage.observe(updateBounds);
    updateBounds();
    return () => yImage.unobserve(updateBounds);
  }, [yImage]);

  useEffect(() => {
    if (!yPrompt) return;

    const updateModel = () => {
      const selectedModel = yPrompt.get('model');
      setModel(selectedModel === 'flux' ? 'flux' : 'sdxl');
      const selectedProvider = yPrompt.get('provider_id');
      setProviderId(typeof selectedProvider === 'string' ? selectedProvider : null);
    };

    yPrompt.observe(updateModel);
    updateModel();
    return () => yPrompt.unobserve(updateModel);
  }, [yPrompt]);

  const generate = useCallback((
    prompt: string,
    seed: number,
    steps: number,
    count: number,
    palette: ImagePaletteSettings,
    worktree: string = 'main',
  ) => {
    if (generationBounds && (
      generationBounds.width < 64 ||
      generationBounds.height < 64 ||
      generationBounds.width > 2048 ||
      generationBounds.height > 2048 ||
      generationBounds.width % 8 !== 0 ||
      generationBounds.height % 8 !== 0
    )) {
      setGenerationError(
        'Selected layer bounds must be 64–2048 pixels per side and divisible by 8 for generation.',
      );
      return;
    }

    setIsGenerating(true);
    setProgress(0);
    setGenerationError(null);
    setVariations(new Array(count).fill(''));
    setVariationSettings(new Array(count).fill(palette));

    // Extract all config from yPrompt
    const config: any = { steps, model };
    const paletteStateKeys = new Set([
      'paletteMode',
      'paletteMaxColors',
      'paletteColors',
      'paletteDither',
      'palettePreserveAlpha',
      'paletteSourceReference',
    ]);
    if (yPrompt) {
      yPrompt.forEach((val, key) => {
        if (!['currentPrompt', 'currentSeed'].includes(key) && !paletteStateKeys.has(key)) {
          config[key] = val;
        }
      });
    }
    config.palette = palette;
    if (generationBounds) {
      config.width = generationBounds.width;
      config.height = generationBounds.height;
      config.size = `${generationBounds.width}x${generationBounds.height}`;
    }

    void (async () => {
      try {
        let assetSnapshot: unknown = null;
        if (activeProjectId) {
          try {
            assetSnapshot = await projectsApi.getAssetPipelineState(activeProjectId);
          } catch (error) {
            setIsGenerating(false);
            setProgress(0);
            setGenerationError(`Could not resolve the project asset profile: ${ApiErrorHandler.handleError(error)}`);
            return;
          }
        }

        if (assetSnapshot) {
          const snapshot = snapshotFromAssetPipelineState(assetSnapshot);
          if (snapshot.providerRecipeIds.length > 0) {
            const providerRecipeId = typeof yPrompt?.get('provider_recipe_id') === 'string'
              ? yPrompt.get('provider_recipe_id') as string
              : snapshot.providerRecipeIds[0];
            const result = resolveRunProfile({
              applicationStylePreset: yProjectConfig?.get('stylePreset'),
              assetSnapshot: snapshot,
              providerRecipeId,
              seed,
              providerId: providerId ?? snapshot.providerId,
              capabilityId: snapshot.capabilityId,
              width: generationBounds?.width ?? (typeof yPrompt?.get('width') === 'number' ? yPrompt.get('width') : 512),
              height: generationBounds?.height ?? (typeof yPrompt?.get('height') === 'number' ? yPrompt.get('height') : 512),
              postprocessVersion: typeof yPrompt?.get('postprocess_version') === 'string'
                ? yPrompt.get('postprocess_version')
                : 'exact-slot-palette.v1',
            });

            if (!result.ok) {
              setIsGenerating(false);
              setProgress(0);
              setGenerationError(
                `Resolved profile rejected: ${Object.entries(result.fieldErrors)
                  .map(([field, message]) => `${field}: ${message}`)
                  .join(' ')}`,
              );
              return;
            }

            config.resolved_profile = result.resolved;
            config.provider_id = result.resolved.providerId;
            config.width = result.resolved.dimensions.width;
            config.height = result.resolved.dimensions.height;
            config.size = `${config.width}x${config.height}`;
          }
        }

        sendMessage({
          type: 'generate_image',
          prompt,
          seed,
          num_variations: count,
          config,
          worktree
        });
      } catch (error) {
        setIsGenerating(false);
        setProgress(0);
        setGenerationError(ApiErrorHandler.handleError(error));
      }
    })();
  }, [
    sendMessage,
    model,
    yPrompt,
    yProjectConfig,
    generationBounds,
    activeProjectId,
    providerId,
  ]);

  // Update variations and progress when chunks or complete results arrive
  useEffect(() => {
    if (!lastMessage) return;

    if (lastMessage.type === 'generation_progress') {
      setProgress(lastMessage.progress);
      // Optional: partial image preview if backend supports sending it
      if (lastMessage.preview_base64 && lastMessage.variation_index !== undefined) {
        const newVars = [...variations];
        newVars[lastMessage.variation_index] = lastMessage.preview_base64;
        setVariations(newVars);
      }
    } else if (lastMessage.type === 'generation_complete') {
      const idx = lastMessage.variation_index ?? 0;
      const imageBase64 = lastMessage.result?.image_base64;
      if (typeof imageBase64 !== 'string' || !imageBase64) {
        setIsGenerating(false);
        setProgress(0);
        setGenerationError('The image service returned no image data.');
        return;
      }
      const newVars = [...variations];
      newVars[idx] = imageBase64;
      setVariations(newVars);
      
      // If it was a single image or all variations are done, stop loading
      if (variations.filter(v => v !== '').length + 1 >= numVariations) {
        setIsGenerating(false);
        setProgress(100);
        setGenerationRevision(revision => revision + 1);
      }
    } else if (lastMessage.type === 'error' && lastMessage.operation === 'generate_image') {
      setIsGenerating(false);
      setProgress(0);
      setGenerationError(ApiErrorHandler.handleError(
        typeof lastMessage.message === 'string'
          ? { message: lastMessage.message, request_id: lastMessage.request_id }
          : new Error('Image generation failed.'),
      ));
    }
  }, [lastMessage, variations, numVariations]);

  const cancel = useCallback(() => {
    setIsGenerating(false);
    setGenerationError('Generation cannot be cancelled yet; the server may continue processing.');
  }, []);

  return {
    isGenerating,
    progress,
    generationError,
    variations,
    variationSettings,
    generationRevision,
    generate,
    cancel,
    numVariations,
    setNumVariations,
    model,
    providerId,
    generationBounds,
    providerCapabilities,
  };
};
