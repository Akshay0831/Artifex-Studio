import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createToolPresetStore,
  exportToolPresetDocument,
  parseToolPresetDocument,
  parseToolPresetDocumentJson,
  validateToolPresetV1,
  type ToolPresetV1,
} from './toolPresets';

const preset: ToolPresetV1 = {
  schemaVersion: 1,
  presetId: 'art.soft-brush',
  name: 'Soft Brush',
  extensionId: 'art',
  toolId: 'brush',
  subtoolId: null,
  settingsSchemaVersion: 1,
  values: {
    brushSize: 15,
    brushColor: '#000000',
    opacity: 0.8,
  },
  icon: { kind: 'builtin', iconId: 'brush' },
  providerCapability: null,
};

function createMemoryStorage() {
  const entries = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => entries.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      entries.set(key, value);
    }),
  };
}

describe('Core tool preset contract', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('accepts a strict versioned preset and rejects unknown fields', () => {
    expect(validateToolPresetV1(preset)).toEqual(preset);
    expect(validateToolPresetV1({
      ...preset,
      unknownField: true,
    })).toBe('Preset contains unsupported fields.');
  });

  it('rejects future schemas and duplicate preset IDs', () => {
    expect(parseToolPresetDocument({
      schema: 'artifex.tool-preset',
      schemaVersion: 2,
      presets: [],
    })).toEqual({
      ok: false,
      error: 'Preset document schemaVersion must be 1.',
    });

    expect(parseToolPresetDocument({
      schema: 'artifex.tool-preset',
      schemaVersion: 1,
      presets: [preset, preset],
    })).toEqual({
      ok: false,
      error: 'Duplicate presetId: art.soft-brush.',
    });
  });

  it('validates custom icon limits and provider capability identity', () => {
    expect(validateToolPresetV1({
      ...preset,
      icon: {
        kind: 'data-image',
        dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      },
    })).toBe('icon.dataUrl must be a PNG or WebP base64 data image.');

    expect(validateToolPresetV1({
      ...preset,
      providerCapability: {
        providerProfileId: 'provider.main',
        operation: 'mask',
        capabilityId: 'image.selection',
      },
    })).not.toBeTypeOf('string');
  });

  it('round-trips deterministic import/export and performs CRUD', () => {
    const storage = createMemoryStorage();
    const store = createToolPresetStore(storage, 'studio.tool-presets:v1');

    expect(store.load().ok).toBe(true);
    expect(store.upsert(preset).ok).toBe(true);
    expect(store.load()).toEqual({
      ok: true,
      document: {
        schema: 'artifex.tool-preset',
        schemaVersion: 1,
        presets: [preset],
      },
    });

    const exported = store.exportJson();
    expect(exported).toBe(exportToolPresetDocument([preset]));
    expect(parseToolPresetDocumentJson(exported).ok).toBe(true);

    expect(store.remove('art.soft-brush').ok).toBe(true);
    expect(store.load()).toEqual({
      ok: true,
      document: {
        schema: 'artifex.tool-preset',
        schemaVersion: 1,
        presets: [],
      },
    });
  });

  it('reports storage failures and malformed imports without silent fallback', () => {
    const storage = createMemoryStorage();
    storage.setItem.mockImplementation(() => {
      throw new Error('quota');
    });
    const store = createToolPresetStore(storage, 'studio.tool-presets:v1');

    expect(store.save([preset])).toEqual({
      ok: false,
      error: 'Could not save tool presets to storage.',
    });

    expect(store.importJson('{"broken":')).toEqual({
      ok: false,
      error: 'Preset document is not valid JSON.',
    });
  });
});
