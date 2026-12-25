import { describe, expect, it } from 'vitest';
import {
  getProviderGenerationCapabilities,
  resolveRunProfile,
  snapshotFromAssetPipelineState,
} from './profileResolution';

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
    expect(getProviderGenerationCapabilities('diffusers')).toEqual([
      'image_generation',
      'batch_image_generation',
    ]);
    expect(getProviderGenerationCapabilities('comfy')).toContain('image_generation');
    expect(getProviderGenerationCapabilities('unknown')).toEqual([]);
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
      }],
    });

    expect(snapshot).toEqual({
      schemaVersion: 1,
      styleProfileId: 'style.fantasy',
      rigRecipeId: 'rig.hero',
      variantSetId: 'variant.default',
      channelProfileId: 'channels.hero',
      paletteId: 'palette.ember',
      providerRecipeIds: ['recipe.comfy'],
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
        providerId: 'Selected provider conflicts with the asset snapshot.',
        capabilityId: 'Selected capability conflicts with the asset snapshot.',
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
