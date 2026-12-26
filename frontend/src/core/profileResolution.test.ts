import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { GenerationProviderInfo, ProviderRecipeV1 } from '../types/api';
import {
  createGenerationRunSnapshot,
  getProviderGenerationCapabilities,
  resolveRunProfile,
  snapshotFromAssetPipelineState,
  type CreateGenerationRunSnapshotInputV2,
} from './profileResolution';

function providerRecipe(): ProviderRecipeV1 {
  return {
    schema_version: 1,
    recipe_id: 'recipe.comfy',
    provider_id: 'comfy',
    capability_id: 'image_generation',
    api_contract_version: '2.0.0',
    workflow_hash: 'a'.repeat(64),
    required_custom_nodes: [{ node_id: 'custom.pixel', version: '1.0.0' }],
    model_hash: 'b'.repeat(64),
    lora: {
      adapter_id: 'adapter.fantasy',
      adapter_hash: 'c'.repeat(64),
      strength: 0.8,
    },
    input_mapping: { prompt: '1.text' },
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

function validInput(overrides: Record<string, unknown> = {}) {
  return {
    applicationStylePreset: 'fantasy',
    assetSnapshot: {
      schemaVersion: 1,
      styleProfileId: 'style.fantasy',
      rigRecipeId: 'rig.hero',
      variantSetId: 'variant.default',
      channelProfileId: 'channels.hero',
      paletteId: 'palette.ember',
      providerRecipeIds: ['recipe.comfy'],
      providerRecipes: [{
        recipeId: 'recipe.comfy',
        providerId: 'comfy',
        capabilityId: 'image_generation',
      }],
      seed: 42,
      providerId: 'comfy',
      capabilityId: 'image_generation',
    },
    providerRecipeId: 'recipe.comfy',
    seed: 42,
    providerId: 'comfy',
    capabilityId: 'image_generation',
    width: 512,
    height: 512,
    postprocessVersion: 'exact-slot.v1',
    ...overrides,
  };
}

describe('A11 profile resolution', () => {
  it('derives batch capability from provider declarations and hides unsupported selection', () => {
    const providers: GenerationProviderInfo[] = [
      { provider_id: 'diffusers', capabilities: ['image_generation', 'batch_image_generation'] },
      { provider_id: 'comfy', capabilities: ['image_generation'] },
    ];
    expect(getProviderGenerationCapabilities('diffusers', providers)).toEqual([
      'image_generation',
      'batch_image_generation',
    ]);
    expect(getProviderGenerationCapabilities('comfy', providers)).toEqual(['image_generation']);
    expect(getProviderGenerationCapabilities('unknown', providers)).toEqual([]);
  });

  it('maps backend asset-pipeline state into immutable snapshot IDs', () => {
    const snapshot = snapshotFromAssetPipelineState({
      schema_version: 1,
      style_profile: { profile_id: 'style.fantasy' },
      rig_recipe: { rig_recipe_id: 'rig.hero' },
      variant_set: { variant_set_id: 'variant.default' },
      channel_profile: { channel_profile_id: 'channels.hero' },
      palette: { palette_id: 'palette.ember' },
      provider_recipes: [{
        recipe_id: 'recipe.comfy',
        provider_id: 'comfy',
        capability_id: 'image_generation',
        seed_policy: { mode: 'fixed', fixed_seed: 42 },
      }, {
        recipe_id: 'recipe.diffusers',
        provider_id: 'diffusers',
        capability_id: 'text_to_image',
      }],
    });

    expect(snapshot).toEqual({
      schemaVersion: 1,
      styleProfileId: 'style.fantasy',
      rigRecipeId: 'rig.hero',
      variantSetId: 'variant.default',
      channelProfileId: 'channels.hero',
      paletteId: 'palette.ember',
      providerRecipeIds: ['recipe.comfy', 'recipe.diffusers'],
      providerRecipes: [
        {
          recipeId: 'recipe.comfy',
          providerId: 'comfy',
          capabilityId: 'image_generation',
        },
        {
          recipeId: 'recipe.diffusers',
          providerId: 'diffusers',
          capabilityId: 'text_to_image',
        },
      ],
      seed: 42,
      providerId: 'comfy',
      capabilityId: 'image_generation',
    });
  });

  it('creates one secret-free resolved run profile', () => {
    const result = resolveRunProfile(validInput());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.resolved).toEqual({
      schemaVersion: 1,
      styleProfileId: 'style.fantasy',
      rigRecipeId: 'rig.hero',
      variantSetId: 'variant.default',
      channelProfileId: 'channels.hero',
      paletteId: 'palette.ember',
      providerRecipeId: 'recipe.comfy',
      seed: 42,
      providerId: 'comfy',
      capabilityId: 'image_generation',
      dimensions: { width: 512, height: 512 },
      postprocessVersion: 'exact-slot.v1',
      credentialsIncluded: false,
    });
  });

  it('persists a bounded, allowlisted run snapshot through Yjs history', () => {
    const result = resolveRunProfile(validInput());
    if (!result.ok) throw new Error('Expected a valid resolved run profile.');
    const profileWithSecret = { ...result.resolved, api_key: 'must-not-persist' };
    const recipeWithSecret = { ...providerRecipe(), api_key: 'must-not-persist' };
    const snapshotInput: CreateGenerationRunSnapshotInputV2 = {
      runId: 'run.1',
      timestamp: 123,
      prompt: 'native-grid sprite',
      negativePrompt: '',
      seed: 42,
      steps: 24,
      variationCount: 4,
      model: 'sdxl',
      modelOptions: { fastMode: true, ultraDetail: false },
      palette: {
        mode: 'fixed',
        colors: ['#112233', '#AABBCC'],
        max_colors: null,
        dither: false,
        preserve_alpha: true,
        source_reference: null,
      },
      resolvedProfile: profileWithSecret,
      providerRecipe: recipeWithSecret,
    };
    const snapshot = createGenerationRunSnapshot(snapshotInput);
    const projectDoc = new Y.Doc();
    projectDoc.getArray('history').push([snapshot]);
    const savedUpdate = Y.encodeStateAsUpdate(projectDoc);
    const reopenedDoc = new Y.Doc();
    Y.applyUpdate(reopenedDoc, savedUpdate);

    expect(reopenedDoc.getArray('history').toArray()).toEqual([snapshot]);
    expect(JSON.stringify(snapshot)).not.toContain('must-not-persist');
    expect(snapshot.schemaVersion).toBe(2);
    expect(snapshot.providerRecipe).toMatchObject({
      recipeId: 'recipe.comfy',
      workflowHash: 'a'.repeat(64),
      modelHash: 'b'.repeat(64),
      adapter: {
        adapterId: 'adapter.fantasy',
        adapterHash: 'c'.repeat(64),
      },
      requiredCustomNodes: [{ nodeId: 'custom.pixel', version: '1.0.0' }],
    });
    expect(() => createGenerationRunSnapshot({
      ...snapshotInput,
      providerRecipe: { ...snapshotInput.providerRecipe, provider_id: 'diffusers' },
    })).toThrow(/does not match the resolved run profile/);
    expect(() => createGenerationRunSnapshot({
      ...snapshotInput,
      prompt: 'x'.repeat(1001),
    })).toThrow(/must not exceed 1000 characters/);
    expect(() => createGenerationRunSnapshot({
      ...snapshotInput,
      negativePrompt: 'x'.repeat(501),
    })).toThrow(/must not exceed 500 characters/);

    projectDoc.destroy();
    reopenedDoc.destroy();
  });

  it('reports conflicting provider and capability fields at field paths', () => {
    const result = resolveRunProfile(validInput({
      providerRecipeId: 'recipe.other',
      providerId: 'diffusers',
      capabilityId: 'image_selection',
    }));

    expect(result).toEqual({
      ok: false,
      fieldErrors: {
        providerRecipeId: 'Selected provider recipe is not present in the asset snapshot.',
        providerId: 'No provider recipe is configured for the selected provider.',
        capabilityId: 'Selected capability conflicts with the asset snapshot.',
      },
    });
  });

  it('resolves the configured recipe and capability for an explicitly selected provider', () => {
    const result = resolveRunProfile(validInput({
      assetSnapshot: {
        ...validInput().assetSnapshot,
        providerRecipeIds: ['recipe.comfy', 'recipe.diffusers'],
        providerRecipes: [
          {
            recipeId: 'recipe.comfy',
            providerId: 'comfy',
            capabilityId: 'image_generation',
          },
          {
            recipeId: 'recipe.diffusers',
            providerId: 'diffusers',
            capabilityId: 'text_to_image',
          },
        ],
      },
      providerRecipeId: null,
      providerId: 'diffusers',
      capabilityId: undefined,
    }));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.resolved).toMatchObject({
      providerRecipeId: 'recipe.diffusers',
      providerId: 'diffusers',
      capabilityId: 'text_to_image',
    });
  });

  it('rejects an explicitly selected provider with no configured asset recipe', () => {
    const result = resolveRunProfile(validInput({
      providerRecipeId: null,
      providerId: 'diffusers',
      capabilityId: undefined,
    }));

    expect(result).toMatchObject({
      ok: false,
      fieldErrors: {
        providerId: 'No provider recipe is configured for the selected provider.',
      },
    });
  });

  it('rejects invalid dimensions and missing seed deterministically', () => {
    const result = resolveRunProfile(validInput({
      seed: -1,
      width: 510,
      height: 2049,
    }));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.fieldErrors).toEqual({
      seed: 'A non-negative integer seed is required.',
      width: 'Width must be an integer from 64 to 2048 in multiples of 8.',
      height: 'Height must be an integer from 64 to 2048 in multiples of 8.',
    });
  });
});
