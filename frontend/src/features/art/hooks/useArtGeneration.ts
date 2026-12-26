import { useState, useCallback, useEffect, useRef } from 'react';
import { useStudioStore } from '../../../core/useStudioStore';
import type {
  AssetPipelineProjectState,
  ComfyCheckpointList,
  GenerationProviderInfo,
  ImagePaletteSettings,
  ProviderRecipeV1,
} from '../../../types/api';
import { ApiErrorHandler } from '../../../utils/apiErrorHandler';
import { artApi, projectsApi } from '../../../services/api';
import {
  createGenerationRunSnapshot,
  getProviderGenerationCapabilities,
  MAX_GENERATION_NEGATIVE_PROMPT_LENGTH,
  MAX_GENERATION_PROMPT_LENGTH,
  resolveRunProfile,
  snapshotFromAssetPipelineState,
  type ResolvedRunProfileV1,
} from '../../../core/profileResolution';
import { type CanvasBounds, isCanvasBounds } from '../canvasBounds';

export const applyGenerationStylePreset = (prompt: string, stylePreset: unknown) => {
  if (stylePreset !== 'high_res_pixel_art') return prompt;
  return `${prompt.trim()}\n\nHigh-resolution pixel art; crisp hard edges, fine readable detail, consistent native pixel grid, clean silhouette, no anti-aliasing.`;
};

export const useArtGeneration = () => {
  const {
    sendMessage,
    lastMessage,
    yDoc,
    yHistory,
    yPrompt,
    yProjectConfig,
    featureMaps,
    activeProjectId,
  } = useStudioStore();
  const activeYDocRef = useRef(yDoc);
  activeYDocRef.current = yDoc;
  const yImage = featureMaps.image;
  const [isGenerating, setIsGenerating] = useState(false);
  const [variations, setVariations] = useState<string[]>([]);
  const [numVariations, setNumVariations] = useState(4);
  const [model, setModel] = useState<'sdxl' | 'flux'>('sdxl');
  const [providerId, setProviderId] = useState<string | null>(null);
  const [providerDeclarations, setProviderDeclarations] = useState<GenerationProviderInfo[]>([]);
  const [providerDeclarationsLoaded, setProviderDeclarationsLoaded] = useState(false);
  const [comfyCheckpoints, setComfyCheckpoints] = useState<string[]>([]);
  const [comfyCheckpoint, setComfyCheckpoint] = useState<string | null>(null);
  const [comfyProxyReady, setComfyProxyReady] = useState(false);
  const [comfyConfigurationError, setComfyConfigurationError] = useState<string | null>(null);
  const [comfyCheckpointsLoading, setComfyCheckpointsLoading] = useState(false);
  const [variationSettings, setVariationSettings] = useState<ImagePaletteSettings[]>([]);
  const [generationRevision, setGenerationRevision] = useState(0);

  const [progress, setProgress] = useState(0);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [generationWarning, setGenerationWarning] = useState<string | null>(null);
  const [generationBounds, setGenerationBounds] = useState<CanvasBounds | null>(null);
  const comfyDiscoveryRequest = useRef(0);
  const lastProcessedMessage = useRef<unknown>(null);
  const providerCapabilities = getProviderGenerationCapabilities(providerId, providerDeclarations);
  const providerOptions = providerDeclarations.filter(provider =>
    provider.capabilities.includes('image_generation'));

  const selectProvider = useCallback((selectedProviderId: string | null) => {
    if (selectedProviderId === null) {
      yPrompt?.delete('provider_id');
      setGenerationError(null);
      return;
    }

    if (!providerDeclarationsLoaded) {
      setGenerationError('Image provider capabilities are still loading. Try again shortly.');
      return;
    }
    const provider = providerDeclarations.find(item => item.provider_id === selectedProviderId);
    if (!provider || !provider.capabilities.includes('image_generation')) {
      setGenerationError(`Image provider "${selectedProviderId}" is not registered for image generation.`);
      return;
    }
    if (!yPrompt) {
      setGenerationError('No active project state is available to save the provider selection.');
      return;
    }

    yPrompt.set('provider_id', selectedProviderId);
    setGenerationError(null);
  }, [providerDeclarations, providerDeclarationsLoaded, yPrompt]);

  const selectComfyCheckpoint = useCallback((selectedCheckpoint: string) => {
    if (!comfyCheckpoints.includes(selectedCheckpoint)) {
      setComfyConfigurationError('Select a checkpoint discovered from the configured ComfyUI instance.');
      return;
    }
    if (!yPrompt) {
      setComfyConfigurationError('No active project state is available to save the Comfy checkpoint.');
      return;
    }
    yPrompt.set('comfy_checkpoint', selectedCheckpoint);
    setComfyConfigurationError(null);
  }, [comfyCheckpoints, yPrompt]);

  const refreshComfyCheckpoints = useCallback(async () => {
    const requestId = ++comfyDiscoveryRequest.current;
    setComfyCheckpointsLoading(true);
    try {
      const result: ComfyCheckpointList = await artApi.getComfyCheckpoints();
      if (requestId !== comfyDiscoveryRequest.current) return;
      if (
        !result
        || !Array.isArray(result.checkpoints)
        || !result.checkpoints.every(checkpoint => typeof checkpoint === 'string')
        || typeof result.proxy_ready !== 'boolean'
      ) {
        throw new Error('The backend returned invalid Comfy checkpoint configuration.');
      }
      setComfyCheckpoints(result.checkpoints);
      setComfyProxyReady(result.proxy_ready);
      setComfyConfigurationError(
        result.proxy_ready
          ? null
          : 'Comfy API v2 proxy is unavailable. Check the backend proxy configuration.',
      );
      const storedCheckpoint = yPrompt?.get('comfy_checkpoint');
      if (
        typeof storedCheckpoint !== 'string'
        && result.default_checkpoint
        && result.checkpoints.includes(result.default_checkpoint)
      ) {
        yPrompt?.set('comfy_checkpoint', result.default_checkpoint);
      }
    } catch (error) {
      if (requestId !== comfyDiscoveryRequest.current) return;
      setComfyConfigurationError(
        `Could not discover Comfy checkpoints: ${ApiErrorHandler.handleError(error)}`,
      );
    } finally {
      if (requestId === comfyDiscoveryRequest.current) {
        setComfyCheckpointsLoading(false);
      }
    }
  }, [yPrompt]);

  useEffect(() => {
    let cancelled = false;
    void artApi.getGenerationProviders().then(providers => {
      if (cancelled) return;
      if (!Array.isArray(providers) || !providers.every(provider =>
        provider !== null
        && typeof provider === 'object'
        && typeof provider.provider_id === 'string'
        && Array.isArray(provider.capabilities)
        && provider.capabilities.every(capability => typeof capability === 'string')
      )) {
        throw new Error('The backend returned invalid generation provider capabilities.');
      }
      setProviderDeclarations(providers);
    }).catch(error => {
      if (cancelled) return;
      setGenerationError(`Could not load image provider capabilities: ${ApiErrorHandler.handleError(error)}`);
    }).finally(() => {
      if (!cancelled) setProviderDeclarationsLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void refreshComfyCheckpoints();
    return () => {
      comfyDiscoveryRequest.current += 1;
    };
  }, [refreshComfyCheckpoints]);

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
      const selectedComfyCheckpoint = yPrompt.get('comfy_checkpoint');
      setComfyCheckpoint(
        typeof selectedComfyCheckpoint === 'string' ? selectedComfyCheckpoint : null,
      );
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
    if (!prompt.trim()) {
      setGenerationError('Generation prompt must not be empty.');
      return;
    }
    const generationPrompt = applyGenerationStylePreset(
      prompt,
      yProjectConfig?.get('stylePreset'),
    );
    if (Array.from(generationPrompt).length > MAX_GENERATION_PROMPT_LENGTH) {
      setGenerationError(
        `Generation prompt must not exceed ${MAX_GENERATION_PROMPT_LENGTH} characters.`,
      );
      return;
    }
    const storedNegativePrompt = yPrompt?.get('negative_prompt');
    const negativePrompt = typeof storedNegativePrompt === 'string'
      ? storedNegativePrompt
      : '';
    if (Array.from(negativePrompt).length > MAX_GENERATION_NEGATIVE_PROMPT_LENGTH) {
      setGenerationError(
        `Negative prompt must not exceed ${MAX_GENERATION_NEGATIVE_PROMPT_LENGTH} characters.`,
      );
      return;
    }

    if (providerId !== null) {
      if (!providerDeclarationsLoaded) {
        setGenerationError('Image provider capabilities are still loading. Try again shortly.');
        return;
      }
      const selectedProvider = providerDeclarations.find(provider => provider.provider_id === providerId);
      if (!selectedProvider) {
        setGenerationError(`Image provider "${providerId}" is not registered by the backend.`);
        return;
      }
      if (!selectedProvider.capabilities.includes('image_generation')) {
        setGenerationError(`Image provider "${providerId}" does not support image generation.`);
        return;
      }
      if (count > 1 && !selectedProvider.capabilities.includes('batch_image_generation')) {
        setGenerationError(`Image provider "${providerId}" does not support batch image generation.`);
        return;
      }
      if (providerId === 'comfy' && model !== 'sdxl') {
        setGenerationError('The built-in Comfy workflow currently supports SDXL only.');
        return;
      }
      if (providerId === 'comfy' && !comfyProxyReady) {
        setGenerationError(
          comfyConfigurationError ?? 'The Comfy API v2 proxy is not ready.',
        );
        return;
      }
      if (providerId === 'comfy' && (!comfyCheckpoint || !comfyCheckpoints.includes(comfyCheckpoint))) {
        setGenerationError('Select an installed Comfy checkpoint before generating.');
        return;
      }
    }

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

    setGenerationWarning(null);
    setIsGenerating(true);
    setProgress(0);
    setGenerationError(null);
    setVariations(new Array(count).fill(''));
    setVariationSettings(new Array(count).fill(palette));
    const requestDocument = yDoc;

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
        let assetSnapshot: AssetPipelineProjectState | null = null;
        let resolvedProfile: ResolvedRunProfileV1 | null = null;
        let runProviderRecipe: ProviderRecipeV1 | null = null;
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
              ? yPrompt.get('provider_recipe_id')
              : null;
            const result = resolveRunProfile({
              applicationStylePreset: yProjectConfig?.get('stylePreset'),
              assetSnapshot: snapshot,
              providerRecipeId,
              seed,
              providerId: providerId ?? snapshot.providerId,
              capabilityId: undefined,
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

            const selectedProvider = providerDeclarations.find(
              provider => provider.provider_id === result.resolved.providerId,
            );
            let providerError: string | null = null;
            if (!providerDeclarationsLoaded) {
              providerError = 'Image provider capabilities are still loading. Try again shortly.';
            } else if (!selectedProvider) {
              providerError = `Image provider "${result.resolved.providerId}" is not registered by the backend.`;
            } else if (!selectedProvider.capabilities.includes('image_generation')) {
              providerError = `Image provider "${result.resolved.providerId}" does not support image generation.`;
            } else if (count > 1 && !selectedProvider.capabilities.includes('batch_image_generation')) {
              providerError = `Image provider "${result.resolved.providerId}" does not support batch image generation.`;
            }
            if (providerError) {
              setIsGenerating(false);
              setProgress(0);
              setGenerationError(providerError);
              return;
            }

            const selectedRecipe = assetSnapshot.provider_recipes.find(
              recipe => recipe.recipe_id === result.resolved.providerRecipeId,
            );
            if (
              !selectedRecipe
              || selectedRecipe.provider_id !== result.resolved.providerId
              || selectedRecipe.capability_id !== result.resolved.capabilityId
            ) {
              setIsGenerating(false);
              setProgress(0);
              setGenerationError('The resolved provider recipe no longer matches the active project profile. Refresh the profile and retry.');
              return;
            }

            config.resolved_profile = result.resolved;
            config.provider_id = result.resolved.providerId;
            config.provider_recipe = selectedRecipe;
            config.width = result.resolved.dimensions.width;
            config.height = result.resolved.dimensions.height;
            config.size = `${config.width}x${config.height}`;
            resolvedProfile = result.resolved;
            runProviderRecipe = selectedRecipe;
          }
        }

        if (activeYDocRef.current !== requestDocument) {
          setIsGenerating(false);
          setProgress(0);
          setGenerationError('The active project changed before generation was submitted. Retry in the active project.');
          return;
        }

        const runSnapshot = activeProjectId && resolvedProfile && runProviderRecipe
          ? createGenerationRunSnapshot({
            runId: crypto.randomUUID(),
            timestamp: Date.now(),
            prompt: generationPrompt,
            negativePrompt,
            seed,
            steps,
            variationCount: count,
            model,
            modelOptions: {
              fastMode: yPrompt?.get('fast_mode') === true,
              ultraDetail: yPrompt?.get('ultra_detail') === true,
            },
            palette,
            resolvedProfile,
            providerRecipe: runProviderRecipe,
          })
          : null;

        sendMessage({
          type: 'generate_image',
          prompt: generationPrompt,
          seed,
          num_variations: count,
          config,
          worktree
        });
        if (runSnapshot) yHistory.push([runSnapshot]);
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
    providerDeclarations,
    providerDeclarationsLoaded,
    comfyCheckpoint,
    comfyCheckpoints,
    comfyProxyReady,
    comfyConfigurationError,
    yDoc,
    yHistory,
  ]);

  // Update variations and progress when chunks or complete results arrive
  useEffect(() => {
    if (!lastMessage) return;
    if (lastProcessedMessage.current === lastMessage) return;
    lastProcessedMessage.current = lastMessage;

    if (lastMessage.type === 'generation_progress') {
      setProgress(lastMessage.progress);
      // Optional: partial image preview if backend supports sending it
      if (lastMessage.preview_base64 && lastMessage.variation_index !== undefined) {
        const newVars = [...variations];
        newVars[lastMessage.variation_index] = lastMessage.preview_base64;
        setVariations(newVars);
      }
    } else if (lastMessage.type === 'generation_complete') {
      setGenerationWarning(null);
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
      setGenerationWarning(null);
      setGenerationError(ApiErrorHandler.handleError(
        typeof lastMessage.message === 'string'
          ? { message: lastMessage.message, request_id: lastMessage.request_id }
          : new Error('Image generation failed.'),
      ));
    }
  }, [lastMessage, variations, numVariations]);

  const cancel = useCallback(() => {
    setIsGenerating(false);
    setGenerationError(null);
    setGenerationWarning('Generation cannot be cancelled yet; the server may continue processing.');
  }, []);

  return {
    isGenerating,
    progress,
    generationError,
    generationWarning,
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
    providerOptions,
    selectProvider,
    comfyCheckpoints,
    comfyCheckpoint,
    comfyProxyReady,
    comfyConfigurationError,
    comfyCheckpointsLoading,
    refreshComfyCheckpoints,
    selectComfyCheckpoint,
    providerCapabilities,
    providerCapabilitiesLoaded: providerDeclarationsLoaded,
  };
};
