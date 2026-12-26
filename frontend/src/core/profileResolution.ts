import type {
  GenerationCapabilityId,
  GenerationProviderInfo,
  ImagePaletteSettings,
  ProviderRecipeV1,
} from '../types/api';

export const PROFILE_RESOLUTION_SCHEMA_VERSION = 1;
export const MAX_GENERATION_PROMPT_LENGTH = 1000;
export const MAX_GENERATION_NEGATIVE_PROMPT_LENGTH = 500;

export interface ProviderRecipeReferenceV1 {
  recipeId: string;
  providerId: string;
  capabilityId: string;
}

export interface ImmutableAssetPipelineSnapshotV1 {
  schemaVersion: 1;
  styleProfileId: string | null;
  rigRecipeId: string | null;
  variantSetId: string | null;
  channelProfileId: string | null;
  paletteId: string | null;
  providerRecipeIds: string[];
  providerRecipes: ProviderRecipeReferenceV1[];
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

export interface ProviderRecipeProvenanceV1 {
  schemaVersion: 1;
  recipeId: string;
  providerId: string;
  capabilityId: string;
  apiContractVersion: string;
  workflowHash: string;
  modelHash: string;
  adapter: {
    adapterId: string;
    adapterHash: string;
    strength: number;
  } | null;
  requiredCustomNodes: Array<{ nodeId: string; version: string }>;
}

export interface GenerationRunSnapshotV2 {
  type: 'generation_run';
  schemaVersion: 2;
  runId: string;
  timestamp: number;
  prompt: string;
  negativePrompt: string;
  seed: number;
  steps: number;
  variationCount: number;
  model: 'sdxl' | 'flux';
  modelOptions: {
    fastMode: boolean;
    ultraDetail: boolean;
  };
  palette: ImagePaletteSettings;
  resolvedProfile: ResolvedRunProfileV1;
  providerRecipe: ProviderRecipeProvenanceV1;
}

export interface CreateGenerationRunSnapshotInputV2 {
  runId: string;
  timestamp: number;
  prompt: string;
  negativePrompt: string;
  seed: number;
  steps: number;
  variationCount: number;
  model: 'sdxl' | 'flux';
  modelOptions: {
    fastMode: boolean;
    ultraDetail: boolean;
  };
  palette: ImagePaletteSettings;
  resolvedProfile: ResolvedRunProfileV1;
  providerRecipe: ProviderRecipeV1;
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
  const providerRecipes = Array.isArray(record.providerRecipes)
    ? record.providerRecipes
      .filter((recipe): recipe is Record<string, unknown> =>
        typeof recipe === 'object' && recipe !== null && !Array.isArray(recipe))
      .filter((recipe): recipe is Record<string, unknown> & ProviderRecipeReferenceV1 =>
        isIdentifier(recipe.recipeId)
        && isIdentifier(recipe.providerId)
        && isIdentifier(recipe.capabilityId))
      .map(recipe => ({
        recipeId: recipe.recipeId,
        providerId: recipe.providerId,
        capabilityId: recipe.capabilityId,
      }))
    : [];

  return {
    schemaVersion: 1,
    styleProfileId: isIdentifier(record.styleProfileId) ? record.styleProfileId : null,
    rigRecipeId: isIdentifier(record.rigRecipeId) ? record.rigRecipeId : null,
    variantSetId: isIdentifier(record.variantSetId) ? record.variantSetId : null,
    channelProfileId: isIdentifier(record.channelProfileId) ? record.channelProfileId : null,
    paletteId: isIdentifier(record.paletteId) ? record.paletteId : null,
    providerRecipeIds,
    providerRecipes,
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

export type { GenerationCapabilityId } from '../types/api';

export function getProviderGenerationCapabilities(
  providerId: string | null,
  providers: readonly GenerationProviderInfo[] = [],
): readonly GenerationCapabilityId[] {
  if (providerId === null) return [];
  return providers.find(provider => provider.provider_id === providerId)?.capabilities ?? [];
}

export function supportsGenerationCapability(
  providerId: string | null,
  capabilityId: GenerationCapabilityId,
  providers: readonly GenerationProviderInfo[] = [],
): boolean {
  return getProviderGenerationCapabilities(providerId, providers).includes(capabilityId);
}

export function createGenerationRunSnapshot(
  input: CreateGenerationRunSnapshotInputV2,
): GenerationRunSnapshotV2 {
  if (!input.prompt.trim()) throw new Error('Generation prompt must not be empty.');
  if (Array.from(input.prompt).length > MAX_GENERATION_PROMPT_LENGTH) {
    throw new RangeError(`Generation prompt must not exceed ${MAX_GENERATION_PROMPT_LENGTH} characters.`);
  }
  if (Array.from(input.negativePrompt).length > MAX_GENERATION_NEGATIVE_PROMPT_LENGTH) {
    throw new RangeError(
      `Negative prompt must not exceed ${MAX_GENERATION_NEGATIVE_PROMPT_LENGTH} characters.`,
    );
  }

  const resolved = input.resolvedProfile;
  const recipe = input.providerRecipe;
  if (
    recipe.recipe_id !== resolved.providerRecipeId
    || recipe.provider_id !== resolved.providerId
    || recipe.capability_id !== resolved.capabilityId
  ) {
    throw new Error('Provider recipe does not match the resolved run profile.');
  }
  const sourceReference = input.palette.source_reference;
  return {
    type: 'generation_run',
    schemaVersion: 2,
    runId: input.runId,
    timestamp: input.timestamp,
    prompt: input.prompt,
    negativePrompt: input.negativePrompt,
    seed: input.seed,
    steps: input.steps,
    variationCount: input.variationCount,
    model: input.model,
    modelOptions: {
      fastMode: input.modelOptions.fastMode,
      ultraDetail: input.modelOptions.ultraDetail,
    },
    palette: {
      mode: input.palette.mode,
      colors: [...input.palette.colors],
      max_colors: input.palette.max_colors,
      dither: input.palette.dither,
      preserve_alpha: input.palette.preserve_alpha,
      source_reference: sourceReference ? {
        project_id: sourceReference.project_id,
        reference_id: sourceReference.reference_id,
        sha256: sourceReference.sha256,
        original_filename: sourceReference.original_filename,
      } : null,
    },
    providerRecipe: {
      schemaVersion: 1,
      recipeId: recipe.recipe_id,
      providerId: recipe.provider_id,
      capabilityId: recipe.capability_id,
      apiContractVersion: recipe.api_contract_version,
      workflowHash: recipe.workflow_hash,
      modelHash: recipe.model_hash,
      adapter: recipe.lora ? {
        adapterId: recipe.lora.adapter_id,
        adapterHash: recipe.lora.adapter_hash,
        strength: recipe.lora.strength,
      } : null,
      requiredCustomNodes: recipe.required_custom_nodes.map(node => ({
        nodeId: node.node_id,
        version: node.version,
      })),
    },
    resolvedProfile: {
      schemaVersion: 1,
      styleProfileId: resolved.styleProfileId,
      rigRecipeId: resolved.rigRecipeId,
      variantSetId: resolved.variantSetId,
      channelProfileId: resolved.channelProfileId,
      paletteId: resolved.paletteId,
      providerRecipeId: resolved.providerRecipeId,
      seed: resolved.seed,
      providerId: resolved.providerId,
      capabilityId: resolved.capabilityId,
      dimensions: {
        width: resolved.dimensions.width,
        height: resolved.dimensions.height,
      },
      postprocessVersion: resolved.postprocessVersion,
      credentialsIncluded: false,
    },
  };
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
      .filter((recipe): recipe is Record<string, unknown> & {
        recipe_id: string;
        provider_id: string;
        capability_id: string;
      } =>
        isIdentifier(recipe.recipe_id)
        && isIdentifier(recipe.provider_id)
        && isIdentifier(recipe.capability_id))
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
    providerRecipeIds: providerRecipes.map(recipe => recipe.recipe_id),
    providerRecipes: providerRecipes.map(recipe => ({
      recipeId: recipe.recipe_id,
      providerId: recipe.provider_id,
      capabilityId: recipe.capability_id,
    })),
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

  const requestedRecipeId = typeof input.providerRecipeId === 'string'
    ? input.providerRecipeId
    : null;
  const requestedProviderId = typeof input.providerId === 'string'
    ? input.providerId
    : null;
  const selectedRecipe = requestedRecipeId
    ? snapshot.providerRecipes.find(recipe => recipe.recipeId === requestedRecipeId)
    : requestedProviderId
      ? snapshot.providerRecipes.find(recipe => recipe.providerId === requestedProviderId)
      : snapshot.providerRecipes[0];
  const providerRecipeId = requestedRecipeId
    ?? selectedRecipe?.recipeId
    ?? snapshot.providerRecipeIds[0]
    ?? null;
  const seedProvided = input.seed !== undefined && input.seed !== null;
  const seed = typeof input.seed === 'number'
    && Number.isInteger(input.seed)
    && input.seed >= 0
    ? input.seed
    : seedProvided
      ? null
      : snapshot.seed;
  const providerId = requestedProviderId ?? selectedRecipe?.providerId ?? snapshot.providerId;
  const capabilityId = typeof input.capabilityId === 'string'
    ? input.capabilityId
    : selectedRecipe?.capabilityId ?? snapshot.capabilityId;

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

  if (requestedProviderId !== null && snapshot.providerRecipes.length > 0) {
    if (!selectedRecipe) {
      fieldErrors.providerId = snapshot.providerRecipes.some(
        recipe => recipe.providerId === requestedProviderId,
      )
        ? 'Selected provider recipe conflicts with the asset snapshot.'
        : 'No provider recipe is configured for the selected provider.';
    } else if (selectedRecipe.providerId !== requestedProviderId) {
      fieldErrors.providerId = 'Selected provider conflicts with the selected provider recipe.';
    }
  } else if (requestedProviderId !== null
    && snapshot.providerId !== null
    && snapshot.providerId !== requestedProviderId) {
    fieldErrors.providerId = 'Selected provider conflicts with the asset snapshot.';
  }

  if (typeof input.capabilityId === 'string' && selectedRecipe
    && selectedRecipe.capabilityId !== input.capabilityId) {
    fieldErrors.capabilityId = 'Selected capability conflicts with the selected provider recipe.';
  } else if (typeof input.capabilityId === 'string'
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
