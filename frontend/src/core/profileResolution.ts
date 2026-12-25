export const PROFILE_RESOLUTION_SCHEMA_VERSION = 1;

export interface ImmutableAssetPipelineSnapshotV1 {
  schemaVersion: 1;
  styleProfileId: string | null;
  rigRecipeId: string | null;
  variantSetId: string | null;
  channelProfileId: string | null;
  paletteId: string | null;
  providerRecipeIds: string[];
  seed: number | null;
  providerId: string | null;
  capabilityId: string | null;
}

export interface ResolvedRunProfileV1 {
  schemaVersion: 1;
  styleProfileId: string;
  rigRecipeId: string | null;
  variantSetId: string | null;
  channelProfileId: string | null;
  paletteId: string | null;
  providerRecipeId: string;
  seed: number;
  providerId: string;
  capabilityId: string;
  dimensions: { width: number; height: number };
  postprocessVersion: string;
  credentialsIncluded: false;
}

export type ProfileResolutionResult =
  | { ok: true; resolved: ResolvedRunProfileV1 }
  | { ok: false; fieldErrors: Record<string, string> };

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && IDENTIFIER_PATTERN.test(value);
}

function normalizeSnapshot(value: unknown): ImmutableAssetPipelineSnapshotV1 {
  const record = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const providerRecipeIds = Array.isArray(record.providerRecipeIds)
    ? record.providerRecipeIds.filter(isIdentifier)
    : [];

  return {
    schemaVersion: 1,
    styleProfileId: isIdentifier(record.styleProfileId) ? record.styleProfileId : null,
    rigRecipeId: isIdentifier(record.rigRecipeId) ? record.rigRecipeId : null,
    variantSetId: isIdentifier(record.variantSetId) ? record.variantSetId : null,
    channelProfileId: isIdentifier(record.channelProfileId) ? record.channelProfileId : null,
    paletteId: isIdentifier(record.paletteId) ? record.paletteId : null,
    providerRecipeIds,
    seed: typeof record.seed === 'number' && Number.isInteger(record.seed) && record.seed >= 0
      ? record.seed
      : null,
    providerId: isIdentifier(record.providerId) ? record.providerId : null,
    capabilityId: isIdentifier(record.capabilityId) ? record.capabilityId : null,
  };
}

export interface ProfileResolutionInput {
  applicationStylePreset: unknown;
  assetSnapshot: unknown;
  providerRecipeId: unknown;
  seed: unknown;
  providerId: unknown;
  capabilityId: unknown;
  width: unknown;
  height: unknown;
  postprocessVersion: unknown;
}

export type GenerationCapabilityId =
  | 'image_generation'
  | 'batch_image_generation'
  | 'image_selection';

export function getProviderGenerationCapabilities(
  providerId: string | null,
): readonly GenerationCapabilityId[] {
  if (providerId === 'diffusers' || providerId === 'comfy') {
    return ['image_generation', 'batch_image_generation'];
  }
  return [];
}

export function supportsGenerationCapability(
  providerId: string | null,
  capabilityId: GenerationCapabilityId,
): boolean {
  return getProviderGenerationCapabilities(providerId).includes(capabilityId);
}

export function snapshotFromAssetPipelineState(state: unknown): ImmutableAssetPipelineSnapshotV1 {
  const record = typeof state === 'object' && state !== null && !Array.isArray(state)
    ? state as Record<string, unknown>
    : {};

  const styleProfile = typeof record.style_profile === 'object' && record.style_profile !== null
    ? record.style_profile as Record<string, unknown>
    : null;
  const rigRecipe = typeof record.rig_recipe === 'object' && record.rig_recipe !== null
    ? record.rig_recipe as Record<string, unknown>
    : null;
  const variantSet = typeof record.variant_set === 'object' && record.variant_set !== null
    ? record.variant_set as Record<string, unknown>
    : null;
  const channelProfile = typeof record.channel_profile === 'object' && record.channel_profile !== null
    ? record.channel_profile as Record<string, unknown>
    : null;
  const palette = typeof record.palette === 'object' && record.palette !== null
    ? record.palette as Record<string, unknown>
    : null;
  const providerRecipes = Array.isArray(record.provider_recipes)
    ? record.provider_recipes
      .filter((recipe): recipe is Record<string, unknown> => typeof recipe === 'object' && recipe !== null)
      .filter(recipe => isIdentifier(recipe.recipe_id))
    : [];

  const providerRecipe = providerRecipes[0];
  const seedPolicy = typeof providerRecipe?.seed_policy === 'object' && providerRecipe.seed_policy !== null
    ? providerRecipe.seed_policy as Record<string, unknown>
    : null;
  const fixedSeed = typeof seedPolicy?.fixed_seed === 'number' ? seedPolicy.fixed_seed : null;

  return {
    schemaVersion: 1,
    styleProfileId: isIdentifier(styleProfile?.profile_id) ? styleProfile.profile_id : null,
    rigRecipeId: isIdentifier(rigRecipe?.rig_recipe_id) ? rigRecipe.rig_recipe_id : null,
    variantSetId: isIdentifier(variantSet?.variant_set_id) ? variantSet.variant_set_id : null,
    channelProfileId: isIdentifier(channelProfile?.channel_profile_id) ? channelProfile.channel_profile_id : null,
    paletteId: isIdentifier(palette?.palette_id) ? palette.palette_id : null,
    providerRecipeIds: providerRecipes.map(recipe => recipe.recipe_id as string),
    seed: fixedSeed,
    providerId: isIdentifier(providerRecipe?.provider_id) ? providerRecipe.provider_id : null,
    capabilityId: isIdentifier(providerRecipe?.capability_id) ? providerRecipe.capability_id : null,
  };
}

export function resolveRunProfile(input: ProfileResolutionInput): ProfileResolutionResult {
  const snapshot = normalizeSnapshot(input.assetSnapshot);
  const fieldErrors: Record<string, string> = {};

  const styleProfileId = snapshot.styleProfileId
    ?? (
      typeof input.applicationStylePreset === 'string'
      && IDENTIFIER_PATTERN.test(input.applicationStylePreset)
        ? input.applicationStylePreset
        : null
    );

  const providerRecipeId = typeof input.providerRecipeId === 'string'
    ? input.providerRecipeId
    : snapshot.providerRecipeIds[0] ?? null;
  const seedProvided = input.seed !== undefined && input.seed !== null;
  const seed = typeof input.seed === 'number'
    && Number.isInteger(input.seed)
    && input.seed >= 0
    ? input.seed
    : seedProvided
      ? null
      : snapshot.seed;
  const providerId = typeof input.providerId === 'string'
    ? input.providerId
    : snapshot.providerId;
  const capabilityId = typeof input.capabilityId === 'string'
    ? input.capabilityId
    : snapshot.capabilityId;

  if (!styleProfileId) fieldErrors['styleProfileId'] = 'A style profile ID is required.';
  if (!providerRecipeId) fieldErrors['providerRecipeId'] = 'A provider recipe ID is required.';
  if (seed === null) fieldErrors.seed = 'A non-negative integer seed is required.';
  if (!providerId) fieldErrors.providerId = 'A provider ID is required.';
  if (!capabilityId) fieldErrors.capabilityId = 'A capability ID is required.';

  if (typeof input.providerRecipeId === 'string'
    && snapshot.providerRecipeIds.length > 0
    && snapshot.providerRecipeIds.includes(input.providerRecipeId) === false) {
    fieldErrors.providerRecipeId = 'Selected provider recipe is not present in the asset snapshot.';
  }

  if (typeof input.providerId === 'string'
    && snapshot.providerId !== null
    && snapshot.providerId !== input.providerId) {
    fieldErrors.providerId = 'Selected provider conflicts with the asset snapshot.';
  }

  if (typeof input.capabilityId === 'string'
    && snapshot.capabilityId !== null
    && snapshot.capabilityId !== input.capabilityId) {
    fieldErrors.capabilityId = 'Selected capability conflicts with the asset snapshot.';
  }

  const width = typeof input.width === 'number' ? input.width : 0;
  const height = typeof input.height === 'number' ? input.height : 0;
  if (!Number.isInteger(width) || width < 64 || width > 2048 || width % 8 !== 0) {
    fieldErrors.width = 'Width must be an integer from 64 to 2048 in multiples of 8.';
  }
  if (!Number.isInteger(height) || height < 64 || height > 2048 || height % 8 !== 0) {
    fieldErrors.height = 'Height must be an integer from 64 to 2048 in multiples of 8.';
  }

  if (typeof input.postprocessVersion !== 'string'
    || !IDENTIFIER_PATTERN.test(input.postprocessVersion)) {
    fieldErrors.postprocessVersion = 'A valid postprocess version is required.';
  }

  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };

  return {
    ok: true,
    resolved: {
      schemaVersion: PROFILE_RESOLUTION_SCHEMA_VERSION,
      styleProfileId: styleProfileId!,
      rigRecipeId: snapshot.rigRecipeId,
      variantSetId: snapshot.variantSetId,
      channelProfileId: snapshot.channelProfileId,
      paletteId: snapshot.paletteId,
      providerRecipeId: providerRecipeId!,
      seed: seed!,
      providerId: providerId!,
      capabilityId: capabilityId!,
      dimensions: { width, height },
      postprocessVersion: input.postprocessVersion as string,
      credentialsIncluded: false,
    },
  };
}
