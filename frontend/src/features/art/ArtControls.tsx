import React, { useState, useEffect } from 'react';
import {
  ThumbsUp,
  Loader2,
  Globe,
  Wand2,
  Palette,
  Plus,
  X,
  Info,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useStudioStore } from '../../core/useStudioStore';
import { useArtGeneration } from './hooks/useArtGeneration';
import { useWorktree } from '../../core/useWorktree';
import { useProjectConfig } from '../../core/useProjectConfig';
import { useApiKey } from '../../components/ApiKeyManager/ApiKeyContextValue';
import { textGenerationApi } from '../../services/api';
import { ApiErrorHandler } from '../../utils/apiErrorHandler';

import { StudioNativeSelect, StudioToggle, StudioSlider } from '../../core/ui/Controls';
import { SidebarSection } from '../../components/lookup/CollapsibleSidebar';
import { DockSectionStack } from '../../components/layout/DockSectionStack';
import type {
  ImagePaletteSettings,
  ImagePaletteSourceReference,
  PaletteMode,
  ProjectReference,
} from '../../types/api';
import { ProjectReferenceLibrary } from '../../core/projects/ProjectReferenceLibrary';
import { projectsApi } from '../../services/api';
import { ThemedAlert } from '../../components/ui/themed/ThemedAlert';
import { openImageDocument } from './hooks/useImageEditor';

const isValidGenerationDimension = (value: number) =>
  Number.isInteger(value) && value >= 64 && value <= 2048 && value % 8 === 0;

const highResolutionDimensions = (width: number, height: number) => {
  const longestSide = Math.max(width, height);
  if (longestSide >= 1024) return { width, height };

  const scale = 1024 / longestSide;
  const toPixelGrid = (dimension: number) => Math.round((dimension * scale) / 8) * 8;
  return { width: toPixelGrid(width), height: toPixelGrid(height) };
};

const isImagePaletteSourceReference = (
  value: unknown,
): value is ImagePaletteSourceReference => {
  if (!value || typeof value !== 'object') return false;
  return (
    'project_id' in value &&
    typeof value.project_id === 'string' &&
    'reference_id' in value &&
    typeof value.reference_id === 'string' &&
    'sha256' in value &&
    typeof value.sha256 === 'string' &&
    /^[a-f0-9]{64}$/i.test(value.sha256) &&
    'original_filename' in value &&
    typeof value.original_filename === 'string'
  );
};

export const ArtProjectManager: React.FC = () => {
  const { yPrompt, featureMaps, yHistory, activateProject, flushPersistence } = useStudioStore();
  const yImage = featureMaps.image;

  const openImageReference = async (reference: ProjectReference): Promise<boolean> => {
    if (!yImage) throw new Error('The image canvas is not available.');

    const imageBlob = await projectsApi.getReferenceContent(
      reference.project_id,
      reference.id,
    );
    const bitmap = await createImageBitmap(imageBlob);
    try {
      if (bitmap.width < 1 || bitmap.height < 1 || bitmap.width > 8192 || bitmap.height > 8192) {
        throw new Error('Reference image dimensions must be between 1 and 8192 pixels.');
      }
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Could not create an image canvas.');

      context.drawImage(bitmap, 0, 0);
      const imageBase64 = canvas.toDataURL('image/png').split(',')[1];
      if (!imageBase64) throw new Error('Could not encode the reference image.');
      const opened = openImageDocument(yImage, {
        id: `reference:${reference.project_id}:${reference.id}`,
        name: reference.original_filename,
        sourceReference: {
          projectId: reference.project_id,
          referenceId: reference.id,
        },
        baseImageData: imageBase64,
      });
      if (opened) {
        yHistory?.push([{
          type: 'reference',
          label: reference.original_filename,
          preview: `data:image/png;base64,${imageBase64}`,
          timestamp: Date.now(),
          project_id: reference.project_id,
          reference_id: reference.id,
        }]);
      }
    } finally {
      bitmap.close();
    }
    return true;
  };

  const extractImagePalette = async (reference: ProjectReference): Promise<number> => {
    const storedMaxColors = yPrompt?.get('paletteMaxColors');
    const maxColors = typeof storedMaxColors === 'number'
      && Number.isInteger(storedMaxColors)
      && storedMaxColors >= 1
      && storedMaxColors <= 256
      ? storedMaxColors
      : 16;
    const extracted = await projectsApi.extractReferencePalette(
      reference.project_id,
      reference.id,
      maxColors,
    );
    yPrompt?.set('paletteMode', 'fixed');
    yPrompt?.set('paletteColors', extracted.colors);
    yPrompt?.set('paletteSourceReference', extracted.source_reference);
    return extracted.colors.length;
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto custom-scrollbar bg-studio-panel">
      <ProjectReferenceLibrary
        onProjectChange={activateProject}
        onBeforeExport={flushPersistence}
        onUseImageReference={openImageReference}
        onExtractImagePalette={extractImagePalette}
      />
    </div>
  );
};

export const ArtControls: React.FC = () => {
  const {
    yPrompt,
    featureMaps,
    yHistory,
    yExperimental,
    lastMessage,
  } = useStudioStore();
  const yImage = featureMaps.image;
  const { startReview } = useWorktree();
  const { stylePreset, updateConfig, refinePrompt } = useProjectConfig();
  const { state: apiKeyState } = useApiKey();
  const selectedProfile = apiKeyState.currentProfile
    ? apiKeyState.profiles[apiKeyState.currentProfile]
    : undefined;
  const localTextProfile = selectedProfile &&
    (selectedProfile.api_type === 'ollama' || selectedProfile.api_type === 'lm_studio')
    ? selectedProfile
    : undefined;
  const { 
    isGenerating, 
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
    providerOptions,
    selectProvider,
    generationBounds,
    providerCapabilities,
    providerCapabilitiesLoaded,
    comfyCheckpoints,
    comfyCheckpoint,
    comfyProxyReady,
    comfyConfigurationError,
    comfyCheckpointsLoading,
    refreshComfyCheckpoints,
    selectComfyCheckpoint,
  } = useArtGeneration();
  const supportsBatchGeneration = providerCapabilities.includes('batch_image_generation');
  const selectedProviderUnavailable = providerId !== null
    && !providerOptions.some(provider => provider.provider_id === providerId);

  const [prompt, setPrompt] = useState('');
  const [seed, setSeed] = useState(0);
  const [width, setWidth] = useState('512');
  const [height, setHeight] = useState('512');
  const [paletteMode, setPaletteMode] = useState<PaletteMode>('off');
  const [maxColors, setMaxColors] = useState(16);
  const [paletteColors, setPaletteColors] = useState(['#1B1B1B', '#F4F4F4']);
  const [paletteSourceReference, setPaletteSourceReference] =
    useState<ImagePaletteSourceReference | null>(null);
  const [paletteDither, setPaletteDither] = useState(false);
  const [preserveAlpha, setPreserveAlpha] = useState(true);
  const [targetWorktree, setTargetWorktree] = useState<'main' | 'experimental'>('main');
  const [isRefining, setIsRefining] = useState(false);
  useEffect(() => {
    if (providerCapabilitiesLoaded && providerId && !supportsBatchGeneration && numVariations !== 1) {
      setNumVariations(1);
    }
  }, [providerCapabilitiesLoaded, providerId, supportsBatchGeneration, numVariations, setNumVariations]);
  useEffect(() => {
    if (lastMessage?.type === 'prompt_refined') {
      setPrompt(lastMessage.refined);
      yPrompt?.set('currentPrompt', lastMessage.refined);
      setIsRefining(false);
      toast.success('Prompt expanded!');
    } else if (lastMessage?.type === 'error' && lastMessage.operation === 'refine_prompt') {
      setIsRefining(false);
      toast.error(
        typeof lastMessage.message === 'string'
          ? lastMessage.message
          : 'Prompt enhancement failed.',
      );
    }
  }, [lastMessage, yPrompt]);

  useEffect(() => {
    if (!yPrompt) return;
    const update = () => {
      const p = yPrompt.get('currentPrompt');
      const currentPrompt = typeof p === 'string' ? p : '';
      if (currentPrompt !== prompt) setPrompt(currentPrompt);
      const s = yPrompt.get('currentSeed');
      const currentSeed = typeof s === 'number' ? s : 0;
      if (currentSeed !== seed) setSeed(currentSeed);
      const storedWidth = yPrompt.get('width');
      setWidth(typeof storedWidth === 'number' ? String(storedWidth) : '512');
      const storedHeight = yPrompt.get('height');
      setHeight(typeof storedHeight === 'number' ? String(storedHeight) : '512');
    };
    yPrompt.observe(update);
    update();
    return () => yPrompt.unobserve(update);
  }, [yPrompt, prompt, seed]);

  useEffect(() => {
    if (!yPrompt) return;
    const update = () => {
      const mode = yPrompt.get('paletteMode');
      setPaletteMode(
        mode === 'extract' || mode === 'fixed' || mode === 'maximum' ? mode : 'off',
      );
      const count = yPrompt.get('paletteMaxColors');
      setMaxColors(typeof count === 'number' && count >= 1 && count <= 256 ? count : 16);
      const colors = yPrompt.get('paletteColors');
      if (
        Array.isArray(colors) &&
        colors.length > 0 &&
        colors.length <= 256 &&
        colors.every(color => typeof color === 'string')
      ) {
        setPaletteColors(colors);
      } else {
        setPaletteColors(['#1B1B1B', '#F4F4F4']);
      }
      setPaletteDither(yPrompt.get('paletteDither') === true);
      setPreserveAlpha(yPrompt.get('palettePreserveAlpha') !== false);
      const sourceReference = yPrompt.get('paletteSourceReference');
      setPaletteSourceReference(
        isImagePaletteSourceReference(sourceReference) ? sourceReference : null,
      );
    };
    yPrompt.observe(update);
    update();
    return () => yPrompt.unobserve(update);
  }, [yPrompt]);

  const handleRefine = () => {
    setIsRefining(true);
    if (localTextProfile) {
      const model = localTextProfile.default_model || localTextProfile.models[0];
      if (!model) {
        setIsRefining(false);
        toast.error('The selected local profile has no model. Discover and select a model first.');
        return;
      }

      void textGenerationApi.generate({
        prompt,
        system_prompt: [
          'Rewrite the following as a clear, detailed image-generation prompt.',
          'Preserve the subject and intent. Return only the rewritten prompt.',
          `Style preset: ${stylePreset || 'none'}`,
        ].join('\n'),
        model,
        api_profile_id: localTextProfile.id,
        generation_type: 'text',
        temperature: localTextProfile.temperature ?? 0.3,
      }).then(response => {
        const refined = response.result?.trim();
        if (!refined) throw new Error('The local model returned no text.')
        setPrompt(refined);
        yPrompt?.set('currentPrompt', refined);
        toast.success(`Prompt refined with ${model}.`);
      }).catch(error => {
        toast.error(ApiErrorHandler.handleError(error));
      }).finally(() => setIsRefining(false));
      return;
    }

    try {
      refinePrompt(prompt);
    } catch (error) {
      setIsRefining(false);
      toast.error(ApiErrorHandler.handleError(error));
    }
  };

  const paletteSettings = (): ImagePaletteSettings => ({
    mode: paletteMode,
    colors: paletteMode === 'fixed' ? paletteColors : [],
    max_colors: paletteMode === 'maximum' || paletteMode === 'extract' ? maxColors : null,
    dither: paletteDither,
    preserve_alpha: preserveAlpha,
    source_reference: paletteMode === 'fixed' ? paletteSourceReference : null,
  });

  const updatePaletteColors = (colors: string[]) => {
    setPaletteColors(colors);
    yPrompt?.set('paletteColors', colors);
  };

  const promote = (data: string, settings: ImagePaletteSettings) => {
    if (targetWorktree === 'experimental') {
      const proposalId = `art-${Date.now()}`;
      const proposals = yExperimental.get('proposals') as any;
      proposals.set(proposalId, {
        extensionId: 'art',
        type: 'image_generate',
        data: data,
        confidence: 1.0,
        timestamp: Date.now(),
        source: 'user_experiment',
        generation_settings: { palette: settings },
      });
      toast.success('Added to Experimental Worktree');
      startReview(proposalId);
      return;
    }

    if (!yImage) return;
    yImage.set('baseImageData', data);
    // Clear canvas objects when promoting new base image
    yImage.set('canvasData', JSON.stringify({ version: "5.3.0", objects: [] }));
    yImage.delete('documentBounds');
    yImage.delete('generationBounds');
    toast.success('Promoted to canvas');

    if (yHistory) {
      yHistory.push([{
        type: 'art',
        label: prompt || 'Generated Image',
        preview: `data:image/png;base64,${data}`,
        timestamp: Date.now(),
        generation_settings: { palette: settings },
      }]);
    }
  };

  const handleGenerate = () => {
    if (isGenerating) {
      cancel();
    } else {
      if (!generationBounds) {
        const outputWidth = Number(width);
        const outputHeight = Number(height);
        if (!isValidGenerationDimension(outputWidth) || !isValidGenerationDimension(outputHeight)) {
          toast.error('Output dimensions must be 64–2048 pixels per side and divisible by 8.');
          return;
        }
        yPrompt?.set('width', outputWidth);
        yPrompt?.set('height', outputHeight);
      }
      generate(
        prompt,
        seed,
        (yPrompt?.get('steps') as number) || 20,
        numVariations,
        paletteSettings(),
        targetWorktree,
      );
    }
  };

  const models = [
    { id: 'sdxl', name: 'Stable Diffusion XL' },
    { id: 'flux', name: 'FLUX.1 Schnell' },
  ];

  return (
    <div className="h-full min-h-0 overflow-y-auto custom-scrollbar bg-studio-panel">
      <DockSectionStack storageKey="studio-art-sections:v1">
          {/* Model Selection Section */}
          <SidebarSection title="Models" icon={Globe}>
            <div className="flex flex-col gap-1.5 p-1.5">
              <label className="flex min-w-0 items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-studio-text-dim">
                Model
                <StudioNativeSelect
                  aria-label="Model"
                  value={model}
                  onChange={event => yPrompt?.set('model', event.currentTarget.value)}
                  className="max-w-[68%] rounded px-2 py-1 text-xs font-normal normal-case"
                >
                  {models.map(option => (
                    <option key={option.id} value={option.id}>{option.name}</option>
                  ))}
                </StudioNativeSelect>
              </label>
              <label className="flex min-w-0 items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-studio-text-dim">
                <span className="flex items-center gap-1">
                  Provider
                  <span
                    title="Registered providers are listed here. Endpoint readiness and asset-profile recipe compatibility are checked before generation."
                    role="img"
                    aria-label="Provider readiness help"
                  >
                    <Info size={12} aria-hidden="true" />
                  </span>
                </span>
                <StudioNativeSelect
                  aria-label="Provider"
                  value={providerId ?? ''}
                  disabled={!providerCapabilitiesLoaded || !yPrompt}
                  onChange={event => selectProvider(event.currentTarget.value || null)}
                  className="max-w-[60%] rounded px-2 py-1 text-xs font-normal normal-case"
                >
                  <option value="">Automatic / project profile</option>
                  {providerOptions.map(provider => (
                    <option key={provider.provider_id} value={provider.provider_id}>
                      {provider.provider_id}
                    </option>
                  ))}
                  {selectedProviderUnavailable && (
                    <option value={providerId}>Unavailable: {providerId}</option>
                  )}
                </StudioNativeSelect>
              </label>
            </div>
            {providerId === 'comfy' && (
              <div className="mt-1.5 rounded border border-studio-border bg-studio-panel p-1.5">
                <div className="mb-1 flex items-center justify-between gap-1">
                  <label htmlFor="comfy-checkpoint" className="text-[10px] font-bold uppercase tracking-wider text-studio-text-dim">
                    Checkpoint
                  </label>
                  <button
                    type="button"
                    disabled={comfyCheckpointsLoading}
                    onClick={() => void refreshComfyCheckpoints()}
                    aria-label={comfyCheckpointsLoading ? 'Checking ComfyUI checkpoints' : 'Refresh installed ComfyUI checkpoints'}
                    title={comfyCheckpointsLoading ? 'Checking ComfyUI checkpoints' : 'Refresh installed ComfyUI checkpoints'}
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-studio-border text-studio-text-dim hover:bg-studio-hover disabled:opacity-50"
                  >
                    {comfyCheckpointsLoading
                      ? <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                      : <RefreshCw size={12} aria-hidden="true" />}
                  </button>
                </div>
                <StudioNativeSelect
                  id="comfy-checkpoint"
                  aria-label="Checkpoint"
                  value={comfyCheckpoint ?? ''}
                  disabled={comfyCheckpoints.length === 0}
                  onChange={event => selectComfyCheckpoint(event.currentTarget.value)}
                  className="w-full rounded px-2 py-1 text-xs font-normal normal-case"
                >
                  <option value="">Select checkpoint</option>
                  {comfyCheckpoint && !comfyCheckpoints.includes(comfyCheckpoint) && (
                    <option value={comfyCheckpoint}>Unavailable: {comfyCheckpoint}</option>
                  )}
                  {comfyCheckpoints.map(checkpoint => (
                    <option key={checkpoint} value={checkpoint}>{checkpoint}</option>
                  ))}
                </StudioNativeSelect>
                {comfyCheckpoints.length === 0 && !comfyConfigurationError && (
                  <p className="mt-1 text-[10px] text-studio-text-dim">No checkpoints found.</p>
                )}
                {!comfyProxyReady && comfyConfigurationError && (
                  <p role="alert" className="mt-1 text-[10px] text-red-400">
                    {comfyConfigurationError}
                  </p>
                )}
              </div>
            )}
            {(providerId === null || providerId === 'diffusers') && (model === 'flux' || model === 'sdxl') && (
              <details className="mt-3 rounded border border-studio-border bg-studio-panel">
                <summary
                  className="cursor-pointer list-none px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider text-studio-text-dim hover:bg-studio-hover"
                  title="Options specific to the selected model"
                >
                  Model options
                </summary>
                {model === 'flux' && (
                  <div className="border-t border-blue-900/30 p-2">
                    <StudioToggle label="Ultra Detail" yMap={yPrompt} stateKey="ultra_detail" />
                  </div>
                )}
                {model === 'sdxl' && (
                  <div className="border-t border-orange-900/30 p-2">
                    <StudioToggle label="Fast Mode" yMap={yPrompt} stateKey="fast_mode" />
                  </div>
                )}
              </details>
            )}
          </SidebarSection>

          {/* Generation Controls Section */}
          <SidebarSection title="Generation" icon={Wand2}>
            <div className="flex flex-col gap-2">
              {/* Prompt Enhancement */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] font-bold text-studio-text-dim uppercase tracking-wider">Prompt</label>
                  <button 
                    onClick={handleRefine}
                    disabled={!prompt.trim() || isRefining}
                    aria-label={localTextProfile ? 'Refine prompt with local text model' : 'Expand prompt with built-in style terms'}
                    title={localTextProfile
                      ? `Refine with ${localTextProfile.name}`
                      : 'Expand using built-in preset terms; no AI model is called'}
                    className={`rounded p-1.5 transition-all ${isRefining ? 'bg-studio-accent/20 text-studio-accent animate-pulse' : 'bg-studio-accent/10 text-studio-accent hover:bg-studio-accent hover:text-white'}`}
                  >
                    {isRefining ? <Loader2 size={10} className="animate-spin" /> : <Wand2 size={10} />}
                  </button>
                </div>
                <textarea 
                  value={prompt}
                  onChange={(e) => { setPrompt(e.target.value); yPrompt?.set('currentPrompt', e.target.value); }}
                  placeholder="Art style, details, mood..."
                  className="w-full h-16 bg-black/40 border border-studio-border rounded p-2 text-xs focus:outline-none focus:border-studio-accent resize-none placeholder:italic placeholder:opacity-30"
                />
              </div>

              {/* Style Presets */}
              <div className="flex min-w-0 items-center justify-between gap-2">
                <label htmlFor="art-style-preset" className="text-[10px] font-bold uppercase tracking-wider text-studio-text-dim">
                  Style
                </label>
                <StudioNativeSelect
                  id="art-style-preset"
                  aria-label="Style"
                  value={stylePreset || ''}
                  title="Pixel art adds prompt guidance, defaults to 16 output colors, and raises the longest requested side to 1024px. Selected layer bounds override these dimensions."
                  onChange={event => {
                    const preset = event.currentTarget.value;
                    updateConfig('stylePreset', preset);
                    if (preset !== 'high_res_pixel_art') return;

                    setPaletteMode('maximum');
                    yPrompt?.set('paletteMode', 'maximum');
                    setMaxColors(16);
                    yPrompt?.set('paletteMaxColors', 16);
                    setPaletteDither(false);
                    yPrompt?.set('paletteDither', false);
                    setPreserveAlpha(true);
                    yPrompt?.set('palettePreserveAlpha', true);

                    if (!generationBounds) {
                      const currentWidth = Number(width);
                      const currentHeight = Number(height);
                      if (isValidGenerationDimension(currentWidth) && isValidGenerationDimension(currentHeight)) {
                        const dimensions = highResolutionDimensions(currentWidth, currentHeight);
                        setWidth(String(dimensions.width));
                        setHeight(String(dimensions.height));
                        yPrompt?.set('width', dimensions.width);
                        yPrompt?.set('height', dimensions.height);
                      }
                    }
                  }}
                  className="max-w-[68%] rounded px-2 py-1 text-xs normal-case"
                >
                  <option value="">Default</option>
                  <option value="fantasy">Fantasy</option>
                  <option value="cyberpunk">Cyberpunk</option>
                  <option value="retro">Retro</option>
                  <option value="dark_souls">Dark Souls</option>
                  <option value="high_res_pixel_art">High-res pixel art</option>
                </StudioNativeSelect>
              </div>

              {/* Generation Parameters */}
              {!generationBounds && (
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wider text-studio-text-dim">
                    Width (px)
                    <input
                      type="number"
                      min={64}
                      max={2048}
                      step={8}
                      value={width}
                      onChange={event => {
                        const value = event.currentTarget.value;
                        setWidth(value);
                        const dimension = Number(value);
                        if (isValidGenerationDimension(dimension)) yPrompt?.set('width', dimension);
                      }}
                      className="w-full rounded border border-studio-border bg-black/40 px-2 py-1 text-xs normal-case"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wider text-studio-text-dim">
                    Height (px)
                    <input
                      type="number"
                      min={64}
                      max={2048}
                      step={8}
                      value={height}
                      onChange={event => {
                        const value = event.currentTarget.value;
                        setHeight(value);
                        const dimension = Number(value);
                        if (isValidGenerationDimension(dimension)) yPrompt?.set('height', dimension);
                      }}
                      className="w-full rounded border border-studio-border bg-black/40 px-2 py-1 text-xs normal-case"
                    />
                  </label>
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-studio-text-dim uppercase tracking-wider">Seed</label>
                  <input 
                    type="number" 
                    value={seed}
                    onChange={(e) => { const v = parseInt(e.target.value) || 0; setSeed(v); yPrompt?.set('currentSeed', v); }}
                    className="w-full bg-black/40 border border-studio-border rounded px-2 py-1 text-xs focus:outline-none focus:border-studio-accent"
                  />
                </div>
                <StudioSlider label="Steps" yMap={yPrompt} stateKey="steps" min={10} max={50} className="flex-1" />
              </div>

              <SidebarSection title="Palette" icon={Palette}>
                <div className="flex flex-col gap-1.5 p-1.5">
                  <label className="flex flex-col gap-1 text-[10px] font-bold text-studio-text-dim uppercase tracking-wider">
                    Mode
                    <StudioNativeSelect
                      aria-label="Palette mode"
                      title="Color limits are applied after generation; they do not guarantee the model follows the palette."
                      value={paletteMode}
                      onChange={(event) => {
                        const mode = event.target.value as PaletteMode;
                        setPaletteMode(mode);
                        yPrompt?.set('paletteMode', mode);
                        if (mode !== 'fixed') {
                          setPaletteSourceReference(null);
                          yPrompt?.delete('paletteSourceReference');
                        }
                      }}
                      className="rounded px-2 py-1 text-xs normal-case"
                    >
                      <option value="off">Unrestricted</option>
                      <option value="maximum">Max colors</option>
                      <option value="extract">Extract from output</option>
                      <option value="fixed">Fixed palette</option>
                    </StudioNativeSelect>
                  </label>

                  {(paletteMode === 'maximum' || paletteMode === 'extract') && (
                    <label className="flex items-center justify-between gap-2 text-[10px] font-bold text-studio-text-dim uppercase tracking-wider">
                      {paletteMode === 'extract' ? 'Colors to extract' : 'Max colors'}
                      <input
                        type="number"
                        min={1}
                        max={256}
                        value={maxColors}
                        onChange={(event) => {
                          const count = Math.min(256, Math.max(1, Number(event.target.value) || 1));
                          setMaxColors(count);
                          yPrompt?.set('paletteMaxColors', count);
                        }}
                        className="w-20 rounded border border-studio-border bg-black/40 px-2 py-1 text-xs normal-case"
                      />
                    </label>
                  )}

                  {paletteSourceReference && paletteMode === 'fixed' && (
                    <span
                      className="self-end text-studio-text-dim"
                      title={`Fixed colors extracted from ${paletteSourceReference.original_filename}; the image is not sent to generation.`}
                      role="img"
                      aria-label="Fixed palette source information"
                    >
                      <Info size={12} aria-hidden="true" />
                    </span>
                  )}

                  {paletteMode === 'fixed' && (
                    <div className="flex flex-col gap-2">
                      <label className="text-[10px] font-bold text-studio-text-dim uppercase tracking-wider">
                        Colors
                      </label>
                      {paletteColors.map((color, index) => (
                        <div key={`${index}-${color}`} className="flex items-center gap-2">
                          <input
                            type="color"
                            value={color}
                            aria-label={`Palette color ${index + 1}`}
                            onChange={(event) => {
                              const colors = [...paletteColors];
                              colors[index] = event.target.value.toUpperCase();
                              updatePaletteColors(colors);
                            }}
                            className="h-7 w-10 bg-transparent"
                          />
                          <span className="flex-1 text-[10px] font-mono">{color}</span>
                          <button
                            type="button"
                            aria-label={`Remove palette color ${index + 1}`}
                            disabled={paletteColors.length <= 1}
                            onClick={() => updatePaletteColors(paletteColors.filter((_, item) => item !== index))}
                            className="p-1 text-studio-text-dim hover:text-white disabled:opacity-30"
                          >
                            <X size={12} />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        disabled={paletteColors.length >= 256}
                        onClick={() => updatePaletteColors([...paletteColors, '#FFFFFF'])}
                        aria-label="Add palette color"
                        title="Add palette color"
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-studio-border text-studio-text-dim hover:text-studio-text disabled:opacity-30"
                      >
                        <Plus size={13} aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  {paletteMode !== 'off' && (
                    <>
                      <label className="flex items-center gap-2 text-[10px] text-studio-text-dim">
                        <input
                          type="checkbox"
                          checked={paletteDither}
                          onChange={(event) => {
                            setPaletteDither(event.target.checked);
                            yPrompt?.set('paletteDither', event.target.checked);
                          }}
                        />
                        Dither
                      </label>
                      <label className="flex items-center gap-2 text-[10px] text-studio-text-dim">
                        <input
                          type="checkbox"
                          checked={preserveAlpha}
                          onChange={(event) => {
                            setPreserveAlpha(event.target.checked);
                            yPrompt?.set('palettePreserveAlpha', event.target.checked);
                          }}
                        />
                        Preserve transparency
                      </label>
                    </>
                  )}
                </div>
              </SidebarSection>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-studio-text-dim">
                  Variations
                </span>
                <div role="group" aria-label="Number of output variations" className="flex gap-1">
                  {[1, 4, 9].map(count => (
                    <button
                      key={count}
                      type="button"
                      disabled={providerCapabilitiesLoaded && providerId !== null && !supportsBatchGeneration && count !== 1}
                      aria-pressed={numVariations === count}
                      title={`Generate ${count} variation${count === 1 ? '' : 's'}`}
                      onClick={() => setNumVariations(count)}
                      className={`min-w-7 rounded px-2 py-1 text-[9px] font-bold disabled:cursor-not-allowed disabled:opacity-40 ${
                        numVariations === count
                          ? 'bg-studio-accent text-white'
                          : 'bg-black/20 text-studio-text-dim hover:bg-studio-hover'
                      }`}
                    >
                      {count}
                    </button>
                  ))}
                </div>
              </div>

              {/* Generate and unavailable feature controls */}
              {generationBounds && (
                <p
                  className="rounded border border-studio-border bg-studio-background px-2 py-1 text-[10px] text-studio-text-dim"
                  title="Generation uses these exact selected-layer dimensions instead of the width and height fields."
                >
                  Selected layer: {generationBounds.width} × {generationBounds.height}px
                </p>
              )}
              <button 
                onClick={handleGenerate}
                disabled={!prompt.trim() && !isGenerating}
                className={`py-2 rounded font-bold text-xs transition-all ${isGenerating ? 'bg-red-900/50 text-red-200 border border-red-800' : 'bg-studio-accent text-white hover:bg-studio-accent/80'}`}
              >
                {isGenerating ? 'STOP' : 'GENERATE'}
              </button>
              {generationError && (
                <ThemedAlert variant="destructive" className="p-2 text-xs">{generationError}</ThemedAlert>
              )}
              {generationWarning && (
                <ThemedAlert className="p-2 text-xs">{generationWarning}</ThemedAlert>
              )}
              <label className="flex items-center justify-between text-[9px] font-bold uppercase text-studio-text-dim">
                Output target
                <StudioNativeSelect
                  value={targetWorktree}
                  onChange={event => setTargetWorktree(event.target.value as 'main' | 'experimental')}
                  className="rounded px-2 py-1 text-xs normal-case"
                >
                  <option value="main">Main canvas</option>
                  <option value="experimental">Experimental review</option>
                </StudioNativeSelect>
              </label>
            </div>
          </SidebarSection>

          {(isGenerating || variations.some(Boolean)) && (
            <SidebarSection
              title="Generated Variations"
              icon={ThumbsUp}
              attentionKey={generationRevision > 0 ? generationRevision : undefined}
            >
              <div className="flex flex-col gap-2 flex-1">
                <div className={`grid gap-2 flex-1 overflow-y-auto content-start ${numVariations === 1 ? 'grid-cols-1' : numVariations <= 4 ? 'grid-cols-2' : 'grid-cols-3'}`}>
                  {new Array(numVariations).fill(0).map((_, i) => (
                    <div key={i} className="aspect-square bg-black/40 rounded border border-studio-border relative overflow-hidden flex items-center justify-center">
                      {variations[i] ? (
                        <>
                          <img src={`data:image/png;base64,${variations[i]}`} className="w-full h-full object-contain" alt={`Generated variation ${i + 1}`} />
                          <button
                            type="button"
                            aria-label={`Use generated variation ${i + 1}`}
                            title={`Use variation ${i + 1} on the canvas`}
                            onClick={() => promote(variations[i], variationSettings[i] || paletteSettings())}
                            className="absolute inset-0 bg-black/60 opacity-0 hover:opacity-100 focus-visible:opacity-100 transition-opacity flex items-center justify-center"
                          >
                            <ThumbsUp size={14} className="text-white" />
                          </button>
                        </>
                      ) : isGenerating && <Loader2 size={12} className="animate-spin text-studio-accent" />}
                    </div>
                  ))}
                </div>
              </div>
            </SidebarSection>
          )}
      </DockSectionStack>
    </div>
  );
};
