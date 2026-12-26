import { act, renderHook, waitFor } from '@testing-library/react';
import * as Y from 'yjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AssetPipelineProjectState,
  ImagePaletteSettings,
  ProviderRecipeV1,
} from '../../../types/api';
import { artApi, projectsApi } from '../../../services/api';
import { useStudioStore } from '../../../core/useStudioStore';
import { useArtGeneration } from './useArtGeneration';

vi.mock('../../../services/api', () => ({
  artApi: {
    getGenerationProviders: vi.fn(),
    getComfyCheckpoints: vi.fn().mockResolvedValue({
      checkpoints: [],
      default_checkpoint: null,
      proxy_ready: false,
    }),
  },
  projectsApi: { getAssetPipelineState: vi.fn() },
}));

vi.mock('../../../core/useStudioStore', () => ({
  useStudioStore: vi.fn(),
}));

function providerRecipe(
  recipeId: string,
  providerId: string,
  capabilityId: string,
): ProviderRecipeV1 {
  return {
    schema_version: 1,
    recipe_id: recipeId,
    provider_id: providerId,
    capability_id: capabilityId,
    api_contract_version: '2.0.0',
    workflow_hash: 'a'.repeat(64),
    required_custom_nodes: [{ node_id: 'custom.pixel', version: '1.0.0' }],
    model_hash: 'b'.repeat(64),
    lora: {
      adapter_id: 'adapter.fantasy',
      adapter_hash: 'c'.repeat(64),
      strength: 0.8,
    },
    input_mapping: {
      prompt: '1.text',
      seed: '1.seed',
      width: '2.width',
      height: '2.height',
    },
    output_mapping: { image: '9' },
    hardware_profile: 'local_gpu',
    quality_tier: 'high',
    timeout_seconds: 300,
    retry_count: 2,
    cancellation_policy: 'cancel',
    idempotency_policy: 'caller',
    seed_policy: { mode: 'random', fixed_seed: null },
    dimensions: {
      native_width: 128,
      native_height: 128,
      pixel_size: 1,
      render_scale: 1,
    },
    channel_requirements: ['base_rgb', 'alpha'],
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('useArtGeneration run history', () => {
  it('processes completion once and clears a non-cancellable notice', async () => {
    const yDoc = new Y.Doc();
    const store = {
      yDoc,
      yHistory: yDoc.getArray('history'),
      yPrompt: yDoc.getMap('prompt'),
      yProjectConfig: yDoc.getMap('project_config'),
      featureMaps: { image: yDoc.getMap('image') },
      activeProjectId: null,
      lastMessage: null,
      sendMessage: vi.fn(),
      extensions: [],
      yCollaboration: yDoc.getMap('collaboration'),
      yExperimental: yDoc.getMap('experimental'),
      yReviewMode: yDoc.getMap('review_mode'),
      persistenceReady: true,
      persistenceStatus: 'ready',
      persistenceError: null,
      retryPersistence: vi.fn(),
      flushPersistence: vi.fn(),
      activateProject: vi.fn(),
      connected: true,
      users: {},
      metrics: null,
    } as ReturnType<typeof useStudioStore>;
    vi.mocked(useStudioStore).mockReturnValue(store);
    vi.mocked(artApi.getGenerationProviders).mockResolvedValue([
      { provider_id: 'comfy', capabilities: ['image_generation'] },
    ]);

    const { result, rerender, unmount } = renderHook(() => useArtGeneration());
    await waitFor(() => expect(result.current.providerCapabilitiesLoaded).toBe(true));
    act(() => result.current.setNumVariations(1));
    act(() => result.current.cancel());
    expect(result.current.generationWarning).toContain('cannot be cancelled yet');
    expect(result.current.generationError).toBeNull();

    act(() => {
      store.lastMessage = {
        type: 'generation_complete',
        variation_index: 0,
        result: { image_base64: 'generated-image' },
      };
      rerender();
    });

    await waitFor(() => {
      expect(result.current.variations).toEqual(['generated-image']);
      expect(result.current.generationRevision).toBe(1);
      expect(result.current.generationWarning).toBeNull();
    });

    unmount();
    yDoc.destroy();
  });

  it('stores the resolved profile snapshot in the active project history after dispatch', async () => {
    const yDoc = new Y.Doc();
    const yPrompt = yDoc.getMap('prompt');
    yPrompt.set('model', 'sdxl');
    yPrompt.set('provider_id', 'diffusers');
    yPrompt.set('fast_mode', true);
    yPrompt.set('width', 1024);
    yPrompt.set('height', 768);
    const yProjectConfig = yDoc.getMap('project_config');
    yProjectConfig.set('stylePreset', 'high_res_pixel_art');
    const yHistory = yDoc.getArray('history');
    const sendMessage = vi.fn(() => {
      expect(yHistory.length).toBe(0);
    });
    const store = {
      yDoc,
      yHistory,
      yPrompt,
      yProjectConfig,
      featureMaps: { image: yDoc.getMap('image') },
      activeProjectId: 'project-1',
      lastMessage: null,
      sendMessage,
      extensions: [],
      yCollaboration: yDoc.getMap('collaboration'),
      yExperimental: yDoc.getMap('experimental'),
      yReviewMode: yDoc.getMap('review_mode'),
      persistenceReady: true,
      persistenceStatus: 'ready',
      persistenceError: null,
      retryPersistence: vi.fn(),
      flushPersistence: vi.fn(),
      activateProject: vi.fn(),
      connected: true,
      users: {},
      metrics: null,
    } as ReturnType<typeof useStudioStore>;
    vi.mocked(useStudioStore).mockReturnValue(store);
    vi.mocked(artApi.getGenerationProviders).mockResolvedValue([
      { provider_id: 'comfy', capabilities: ['image_generation', 'batch_image_generation'] },
      { provider_id: 'diffusers', capabilities: ['image_generation', 'batch_image_generation'] },
    ]);
    vi.mocked(projectsApi.getAssetPipelineState).mockResolvedValue({
      schema_version: 1,
      style_profile: { profile_id: 'style.fantasy' },
      provider_recipes: [
        providerRecipe('recipe.comfy', 'comfy', 'image_generation'),
        providerRecipe('recipe.diffusers', 'diffusers', 'text_to_image'),
      ],
    } satisfies AssetPipelineProjectState);

    const palette: ImagePaletteSettings = {
      mode: 'off',
      colors: [],
      max_colors: null,
      dither: false,
      preserve_alpha: true,
      source_reference: null,
    };
    const { result, unmount } = renderHook(() => useArtGeneration());
    await waitFor(() => expect(result.current.providerCapabilitiesLoaded).toBe(true));
    expect(result.current.providerOptions).toEqual([
      { provider_id: 'comfy', capabilities: ['image_generation', 'batch_image_generation'] },
      { provider_id: 'diffusers', capabilities: ['image_generation', 'batch_image_generation'] },
    ]);
    act(() => result.current.selectProvider('diffusers'));
    expect(yPrompt.get('provider_id')).toBe('diffusers');

    act(() => {
      result.current.generate('native-grid sprite', 42, 24, 1, palette);
    });
    await waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());

    expect(yHistory.length).toBe(1);
    expect(yHistory.get(0)).toMatchObject({
      type: 'generation_run',
      schemaVersion: 2,
      prompt: 'native-grid sprite\n\nHigh-resolution pixel art; crisp hard edges, fine readable detail, consistent native pixel grid, clean silhouette, no anti-aliasing.',
      seed: 42,
      steps: 24,
      variationCount: 1,
      model: 'sdxl',
      modelOptions: { fastMode: true, ultraDetail: false },
      resolvedProfile: {
        dimensions: { width: 1024, height: 768 },
        providerRecipeId: 'recipe.diffusers',
        providerId: 'diffusers',
        capabilityId: 'text_to_image',
        credentialsIncluded: false,
      },
      providerRecipe: {
        recipeId: 'recipe.diffusers',
        providerId: 'diffusers',
        capabilityId: 'text_to_image',
        workflowHash: 'a'.repeat(64),
        modelHash: 'b'.repeat(64),
        adapter: {
          adapterId: 'adapter.fantasy',
          adapterHash: 'c'.repeat(64),
          strength: 0.8,
        },
      },
    });
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      prompt: 'native-grid sprite\n\nHigh-resolution pixel art; crisp hard edges, fine readable detail, consistent native pixel grid, clean silhouette, no anti-aliasing.',
      config: expect.objectContaining({
        width: 1024,
        height: 768,
        provider_id: 'diffusers',
        resolved_profile: expect.objectContaining({
          providerRecipeId: 'recipe.diffusers',
          capabilityId: 'text_to_image',
        }),
        provider_recipe: expect.objectContaining({
          recipe_id: 'recipe.diffusers',
          workflow_hash: 'a'.repeat(64),
          model_hash: 'b'.repeat(64),
        }),
      }),
    }));

    unmount();
    yDoc.destroy();
  });

  it('discovers and refreshes Comfy checkpoints, persisting the selected identity in Yjs', async () => {
    const yDoc = new Y.Doc();
    const yPrompt = yDoc.getMap('prompt');
    yPrompt.set('model', 'sdxl');
    yPrompt.set('provider_id', 'comfy');
    vi.mocked(useStudioStore).mockReturnValue({
      yDoc,
      yHistory: yDoc.getArray('history'),
      yPrompt,
      yProjectConfig: yDoc.getMap('project_config'),
      featureMaps: { image: yDoc.getMap('image') },
      activeProjectId: null,
      lastMessage: null,
      sendMessage: vi.fn(),
      extensions: [],
      yCollaboration: yDoc.getMap('collaboration'),
      yExperimental: yDoc.getMap('experimental'),
      yReviewMode: yDoc.getMap('review_mode'),
      persistenceReady: true,
      persistenceStatus: 'ready',
      persistenceError: null,
      retryPersistence: vi.fn(),
      flushPersistence: vi.fn(),
      activateProject: vi.fn(),
      connected: true,
      users: {},
      metrics: null,
    } as ReturnType<typeof useStudioStore>);
    vi.mocked(artApi.getGenerationProviders).mockResolvedValue([
      { provider_id: 'comfy', capabilities: ['image_generation', 'batch_image_generation'] },
    ]);
    vi.mocked(artApi.getComfyCheckpoints)
      .mockResolvedValueOnce({
        checkpoints: ['sd_xl_base_1.0.safetensors', 'models/alternate.safetensors'],
        default_checkpoint: 'sd_xl_base_1.0.safetensors',
        proxy_ready: true,
      })
      .mockResolvedValueOnce({
        checkpoints: ['sd_xl_base_1.0.safetensors', 'models/refreshed.safetensors'],
        default_checkpoint: 'sd_xl_base_1.0.safetensors',
        proxy_ready: true,
      });

    const { result, unmount } = renderHook(() => useArtGeneration());
    await waitFor(() => {
      expect(result.current.comfyCheckpoints).toEqual([
        'sd_xl_base_1.0.safetensors',
        'models/alternate.safetensors',
      ]);
      expect(yPrompt.get('comfy_checkpoint')).toBe('sd_xl_base_1.0.safetensors');
    });

    act(() => result.current.selectComfyCheckpoint('models/alternate.safetensors'));
    expect(yPrompt.get('comfy_checkpoint')).toBe('models/alternate.safetensors');
    act(() => {
      void result.current.refreshComfyCheckpoints();
    });
    await waitFor(() => {
      expect(result.current.comfyCheckpoints).toContain('models/refreshed.safetensors');
    });

    unmount();
    yDoc.destroy();
  });

  it('does not dispatch or record a run when the project changes during profile resolution', async () => {
    const originalDoc = new Y.Doc();
    originalDoc.getMap('prompt').set('provider_id', 'comfy');
    const originalStore = {
      yDoc: originalDoc,
      yHistory: originalDoc.getArray('history'),
      yPrompt: originalDoc.getMap('prompt'),
      yProjectConfig: originalDoc.getMap('project_config'),
      featureMaps: { image: originalDoc.getMap('image') },
      activeProjectId: 'project-1',
      lastMessage: null,
      sendMessage: vi.fn(),
      extensions: [],
      yCollaboration: originalDoc.getMap('collaboration'),
      yExperimental: originalDoc.getMap('experimental'),
      yReviewMode: originalDoc.getMap('review_mode'),
      persistenceReady: true,
      persistenceStatus: 'ready',
      persistenceError: null,
      retryPersistence: vi.fn(),
      flushPersistence: vi.fn(),
      activateProject: vi.fn(),
      connected: true,
      users: {},
      metrics: null,
    } as ReturnType<typeof useStudioStore>;
    const replacementDoc = new Y.Doc();
    const replacementStore = {
      ...originalStore,
      yDoc: replacementDoc,
      yHistory: replacementDoc.getArray('history'),
      yPrompt: replacementDoc.getMap('prompt'),
      yProjectConfig: replacementDoc.getMap('project_config'),
      featureMaps: { image: replacementDoc.getMap('image') },
      yCollaboration: replacementDoc.getMap('collaboration'),
      yExperimental: replacementDoc.getMap('experimental'),
      yReviewMode: replacementDoc.getMap('review_mode'),
      activeProjectId: 'project-2',
    } as ReturnType<typeof useStudioStore>;
    vi.mocked(useStudioStore).mockReturnValue(originalStore);
    vi.mocked(artApi.getGenerationProviders).mockResolvedValue([
      { provider_id: 'comfy', capabilities: ['image_generation'] },
    ]);
    vi.mocked(artApi.getComfyCheckpoints).mockResolvedValue({
      checkpoints: ['sd_xl_base_1.0.safetensors'],
      default_checkpoint: 'sd_xl_base_1.0.safetensors',
      proxy_ready: true,
    });

    let resolveAssetState: (state: AssetPipelineProjectState) => void = () => {
      throw new Error('Asset profile resolver was not initialized.');
    };
    vi.mocked(projectsApi.getAssetPipelineState).mockReturnValue(
      new Promise(resolve => {
        resolveAssetState = resolve;
      }),
    );

    const palette: ImagePaletteSettings = {
      mode: 'off',
      colors: [],
      max_colors: null,
      dither: false,
      preserve_alpha: true,
      source_reference: null,
    };
    const { result, rerender, unmount } = renderHook(() => useArtGeneration());
    await waitFor(() => expect(result.current.providerCapabilitiesLoaded).toBe(true));

    act(() => {
      result.current.generate('native-grid sprite', 42, 24, 1, palette);
    });
    await waitFor(() => {
      expect(projectsApi.getAssetPipelineState).toHaveBeenCalledWith('project-1');
    });

    vi.mocked(useStudioStore).mockReturnValue(replacementStore);
    rerender();
    resolveAssetState({
      schema_version: 1,
      style_profile: { profile_id: 'style.fantasy' },
      provider_recipes: [
        providerRecipe('recipe.comfy', 'comfy', 'image_generation'),
      ],
    });

    await waitFor(() => {
      expect(result.current.generationError).toMatch(/active project changed/i);
      expect(result.current.isGenerating).toBe(false);
    });
    expect(originalStore.sendMessage).not.toHaveBeenCalled();
    expect(originalStore.yHistory.length).toBe(0);
    expect(replacementStore.yHistory.length).toBe(0);

    unmount();
    originalDoc.destroy();
    replacementDoc.destroy();
  });
});
