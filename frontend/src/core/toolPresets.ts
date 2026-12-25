export const TOOL_PRESET_DOCUMENT_SCHEMA = 'artifex.tool-preset';
export const TOOL_PRESET_DOCUMENT_VERSION = 1;

export type ToolPresetJsonValue =
  | null
  | boolean
  | number
  | string
  | ToolPresetJsonValue[]
  | { [key: string]: ToolPresetJsonValue };

export type ToolPresetIconV1 =
  | { kind: 'builtin'; iconId: string }
  | { kind: 'data-image'; dataUrl: string };

export interface ToolPresetProviderCapabilityV1 {
  providerProfileId: string;
  operation: string;
  capabilityId: string;
}

export interface ToolPresetV1 {
  schemaVersion: 1;
  presetId: string;
  name: string;
  extensionId: string;
  toolId: string;
  subtoolId: string | null;
  settingsSchemaVersion: 1;
  values: { [key: string]: ToolPresetJsonValue };
  icon: ToolPresetIconV1 | null;
  providerCapability: ToolPresetProviderCapabilityV1 | null;
}

export interface ToolPresetDocumentV1 {
  schema: typeof TOOL_PRESET_DOCUMENT_SCHEMA;
  schemaVersion: 1;
  presets: ToolPresetV1[];
}

export type ToolPresetValidationResult =
  | { ok: true; document: ToolPresetDocumentV1 }
  | { ok: false; error: string };

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CUSTOM_ICON_MAX_BYTES = 64 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every(key => allowed.includes(key));
}

function validateIdentifier(value: unknown, fieldName: string): string | null {
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) {
    return `${fieldName} must be a 1-128 character identifier.`;
  }
  return null;
}

function validateJsonValue(value: unknown): value is ToolPresetJsonValue {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(validateJsonValue);
  if (isRecord(value)) return Object.values(value).every(validateJsonValue);
  return false;
}

function validateIcon(value: unknown): ToolPresetIconV1 | null | string {
  if (value === null) return null;
  if (!isRecord(value) || !hasOnlyKeys(value, ['kind', 'iconId', 'dataUrl'])) {
    return 'icon contains unsupported fields.';
  }

  if (value.kind === 'builtin') {
    const error = validateIdentifier(value.iconId, 'icon.iconId');
    if (error) return error;
    return { kind: 'builtin', iconId: value.iconId as string };
  }

  if (value.kind === 'data-image' && typeof value.dataUrl === 'string') {
    const match = /^data:image\/(png|webp);base64,([A-Za-z0-9+/]+=*)$/.exec(value.dataUrl);
    if (!match) return 'icon.dataUrl must be a PNG or WebP base64 data image.';
    const encodedLength = match[2].length;
    const decodedBytes = Math.floor(encodedLength * 3 / 4) - (
      match[2].endsWith('==') ? 2 : match[2].endsWith('=') ? 1 : 0
    );
    if (decodedBytes > CUSTOM_ICON_MAX_BYTES) {
      return 'icon.dataUrl exceeds the 64 KiB custom-icon limit.';
    }
    return { kind: 'data-image', dataUrl: value.dataUrl };
  }

  return 'icon.kind must be builtin or data-image.';
}

function validateProviderCapability(value: unknown): ToolPresetProviderCapabilityV1 | string | null {
  if (value === null) return null;
  if (!isRecord(value) || !hasOnlyKeys(value, [
    'providerProfileId',
    'operation',
    'capabilityId',
  ])) {
    return 'providerCapability contains unsupported fields.';
  }

  for (const [fieldName, fieldValue] of [
    ['providerProfileId', value.providerProfileId],
    ['operation', value.operation],
    ['capabilityId', value.capabilityId],
  ] as const) {
    const error = validateIdentifier(fieldValue, `providerCapability.${fieldName}`);
    if (error) return error;
  }

  return {
    providerProfileId: value.providerProfileId as string,
    operation: value.operation as string,
    capabilityId: value.capabilityId as string,
  };
}

export function validateToolPresetV1(value: unknown): ToolPresetV1 | string {
  if (!isRecord(value)) return 'Preset must be an object.';
  if (!hasOnlyKeys(value, [
    'schemaVersion',
    'presetId',
    'name',
    'extensionId',
    'toolId',
    'subtoolId',
    'settingsSchemaVersion',
    'values',
    'icon',
    'providerCapability',
  ])) {
    return 'Preset contains unsupported fields.';
  }
  if (value.schemaVersion !== 1) return 'Preset schemaVersion must be 1.';
  if (value.settingsSchemaVersion !== 1) return 'Preset settingsSchemaVersion must be 1.';

  for (const [fieldName, fieldValue] of [
    ['presetId', value.presetId],
    ['extensionId', value.extensionId],
    ['toolId', value.toolId],
  ] as const) {
    const error = validateIdentifier(fieldValue, fieldName);
    if (error) return error;
  }

  if (typeof value.name !== 'string' || value.name.trim().length < 1 || value.name.length > 128) {
    return 'name must contain 1-128 characters.';
  }

  if (value.subtoolId !== null) {
    const error = validateIdentifier(value.subtoolId, 'subtoolId');
    if (error) return error;
  }

  if (!isRecord(value.values) || !validateJsonValue(value.values)) {
    return 'values must be a JSON object.';
  }

  const icon = validateIcon(value.icon);
  if (typeof icon === 'string') return icon;

  const providerCapability = validateProviderCapability(value.providerCapability);
  if (typeof providerCapability === 'string') return providerCapability;

  return {
    schemaVersion: 1,
    presetId: value.presetId as string,
    name: value.name.trim(),
    extensionId: value.extensionId as string,
    toolId: value.toolId as string,
    subtoolId: value.subtoolId as string | null,
    settingsSchemaVersion: 1,
    values: value.values as { [key: string]: ToolPresetJsonValue },
    icon,
    providerCapability,
  };
}

export function parseToolPresetDocument(value: unknown): ToolPresetValidationResult {
  if (!isRecord(value) || !hasOnlyKeys(value, ['schema', 'schemaVersion', 'presets'])) {
    return { ok: false, error: 'Preset document contains unsupported fields.' };
  }
  if (value.schema !== TOOL_PRESET_DOCUMENT_SCHEMA) {
    return { ok: false, error: `Preset document schema must be ${TOOL_PRESET_DOCUMENT_SCHEMA}.` };
  }
  if (value.schemaVersion !== TOOL_PRESET_DOCUMENT_VERSION) {
    return { ok: false, error: 'Preset document schemaVersion must be 1.' };
  }
  if (!Array.isArray(value.presets) || value.presets.length > 256) {
    return { ok: false, error: 'presets must contain 0-256 entries.' };
  }

  const presets: ToolPresetV1[] = [];
  const presetIds = new Set<string>();
  for (const candidate of value.presets) {
    const preset = validateToolPresetV1(candidate);
    if (typeof preset === 'string') return { ok: false, error: preset };
    if (presetIds.has(preset.presetId)) {
      return { ok: false, error: `Duplicate presetId: ${preset.presetId}.` };
    }
    presetIds.add(preset.presetId);
    presets.push(preset);
  }

  return {
    ok: true,
    document: {
      schema: TOOL_PRESET_DOCUMENT_SCHEMA,
      schemaVersion: 1,
      presets,
    },
  };
}

export function parseToolPresetDocumentJson(json: string): ToolPresetValidationResult {
  if (json.length > 1024 * 1024) {
    return { ok: false, error: 'Preset document exceeds the 1 MiB import limit.' };
  }
  try {
    return parseToolPresetDocument(JSON.parse(json));
  } catch {
    return { ok: false, error: 'Preset document is not valid JSON.' };
  }
}

export function exportToolPresetDocument(presets: readonly ToolPresetV1[]): string {
  const document: ToolPresetDocumentV1 = {
    schema: TOOL_PRESET_DOCUMENT_SCHEMA,
    schemaVersion: 1,
    presets: [...presets],
  };
  const result = parseToolPresetDocument(document);
  if (!result.ok) throw new Error(result.error);
  return JSON.stringify(result.document);
}

export interface ToolPresetStore {
  load(): ToolPresetValidationResult;
  save(presets: readonly ToolPresetV1[]): ToolPresetValidationResult;
  upsert(preset: ToolPresetV1): ToolPresetValidationResult;
  remove(presetId: string): ToolPresetValidationResult;
  exportJson(): string;
  importJson(json: string): ToolPresetValidationResult;
}

export function createToolPresetStore(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  storageKey: string,
): ToolPresetStore {
  const load = (): ToolPresetValidationResult => {
    try {
      const saved = storage.getItem(storageKey);
      if (saved === null) {
        return parseToolPresetDocument({
          schema: TOOL_PRESET_DOCUMENT_SCHEMA,
          schemaVersion: 1,
          presets: [],
        });
      }
      return parseToolPresetDocumentJson(saved);
    } catch {
      return { ok: false, error: 'Could not read tool presets from storage.' };
    }
  };

  const save = (presets: readonly ToolPresetV1[]): ToolPresetValidationResult => {
    const result = parseToolPresetDocument({
      schema: TOOL_PRESET_DOCUMENT_SCHEMA,
      schemaVersion: 1,
      presets,
    });
    if (!result.ok) return result;
    try {
      storage.setItem(storageKey, JSON.stringify(result.document));
    } catch {
      return { ok: false, error: 'Could not save tool presets to storage.' };
    }
    return result;
  };

  return {
    load,
    save,
    upsert(preset: ToolPresetV1) {
      const result = validateToolPresetV1(preset);
      if (typeof result === 'string') return { ok: false, error: result };
      const loaded = load();
      if (!loaded.ok) return loaded;
      const presets = loaded.document.presets.filter(item => item.presetId !== result.presetId);
      return save([...presets, result]);
    },
    remove(presetId: string) {
      const loaded = load();
      if (!loaded.ok) return loaded;
      return save(loaded.document.presets.filter(item => item.presetId !== presetId));
    },
    exportJson() {
      const loaded = load();
      if (!loaded.ok) throw new Error(loaded.error);
      return exportToolPresetDocument(loaded.document.presets);
    },
    importJson(json: string) {
      const imported = parseToolPresetDocumentJson(json);
      if (!imported.ok) return imported;
      return save(imported.document.presets);
    },
  };
}
