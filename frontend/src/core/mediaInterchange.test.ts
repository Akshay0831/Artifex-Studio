import { describe, expect, it } from 'vitest';
import {
  MEDIA_INTERCHANGE_SCHEMA,
  MEDIA_INTERCHANGE_VERSION,
  convertNeutralMediaReference,
  validateNeutralMediaReference,
} from './mediaInterchange';

const validImage = {
  schema: 'artifex.media-reference',
  schemaVersion: 1,
  mediaId: 'media.hero.base',
  kind: 'image',
  format: 'png',
  geometry: { kind: 'raster', width: 512, height: 512 },
  colorProfile: 'srgb',
  provenance: {
    source: 'approved-pack',
    sourceId: 'pack.hero',
    sha256: 'a'.repeat(64),
    operationIds: ['asset-pack.export.v1'],
  },
  conversionLoss: {
    lossy: false,
    description: null,
    droppedFields: [],
  },
};

describe('A8-C3 neutral media interchange', () => {
  it('accepts a lossless neutral raster reference', () => {
    expect(validateNeutralMediaReference(validImage)).toEqual({
      ok: true,
      media: validImage,
    });
  });

  it('requires rational timebase metadata for audio/video', () => {
    expect(validateNeutralMediaReference({
      ...validImage,
      mediaId: 'media.clip',
      kind: 'audio',
      format: 'wav',
      geometry: { kind: 'timebase', numerator: 1, denominator: 48000, durationFrames: 48000 },
      provenance: { ...validImage.provenance, source: 'project-reference', sourceId: 'reference.clip' },
      conversionLoss: {
        lossy: true,
        description: 'PCM16 quantization',
        droppedFields: ['float32.samples'],
      },
    }).ok).toBe(true);
  });

  it('rejects invalid dimensions and lossy metadata contradictions', () => {
    expect(validateNeutralMediaReference({
      ...validImage,
      geometry: { kind: 'raster', width: 0, height: 512 },
    }).ok).toBe(false);

    expect(validateNeutralMediaReference({
      ...validImage,
      conversionLoss: { lossy: false, description: 'unused', droppedFields: ['unknown'] },
    })).toEqual({
      ok: false,
      error: 'Lossless conversion must omit description and dropped fields.',
    });
  });

  it('rejects unknown schema and incomplete provenance', () => {
    expect(validateNeutralMediaReference({
      ...validImage,
      schemaVersion: 2,
    }).ok).toBe(false);

    expect(validateNeutralMediaReference({
      ...validImage,
      provenance: { ...validImage.provenance, sha256: 'not-a-digest' },
    })).toEqual({
      ok: false,
      error: 'Invalid provenance metadata.',
    });
  });

  it('converts image metadata to video with explicit lossy provenance', () => {
    const converted = convertNeutralMediaReference(validImage, {
      targetKind: 'video',
      targetFormat: 'mp4',
      targetGeometry: { kind: 'timebase', numerator: 1, denominator: 24, durationFrames: 24 },
      targetColorProfile: 'srgb',
      operationId: 'extension.image.to-video.v1',
      lossDescription: 'Static image replicated across a 24-frame video.',
      droppedFields: ['raster.native-static-frame'],
    });

    expect(converted.ok).toBe(true);
    if (!converted.ok) return;
    expect(converted.media).toEqual(expect.objectContaining({
      mediaId: 'media.hero.base.to.video.mp4',
      kind: 'video',
      format: 'mp4',
      provenance: expect.objectContaining({
        source: 'extension-export',
        sourceId: 'media.hero.base',
        sha256: validImage.provenance.sha256,
        operationIds: ['asset-pack.export.v1', 'extension.image.to-video.v1'],
      }),
      conversionLoss: {
        lossy: true,
        description: 'Static image replicated across a 24-frame video.',
        droppedFields: ['raster.native-static-frame'],
      },
    }));
  });

  it('rejects unsupported and underspecified conversions', () => {
    expect(convertNeutralMediaReference(validImage, {
      targetKind: 'audio',
      targetFormat: 'wav',
      targetGeometry: { kind: 'timebase', numerator: 1, denominator: 48000, durationFrames: 48000 },
      targetColorProfile: null,
      operationId: 'extension.image.to-audio.v1',
      lossDescription: null,
      droppedFields: [],
    })).toEqual({
      ok: false,
      error: 'Conversion from image to audio is not supported.',
    });

    expect(convertNeutralMediaReference(validImage, {
      targetKind: 'video',
      targetFormat: 'mp4',
      targetGeometry: { kind: 'timebase', numerator: 1, denominator: 24, durationFrames: 24 },
      targetColorProfile: 'srgb',
      operationId: 'extension.image.to-video.v1',
      lossDescription: null,
      droppedFields: [],
    })).toEqual({
      ok: false,
      error: 'Lossy conversions require an explicit lossDescription.',
    });
  });

  it('round-trips neutral media through a consumer without extension runtime imports', () => {
    const consumer = (value: unknown) => {
      const result = validateNeutralMediaReference(value);
      if (!result.ok) throw new Error(result.error);
      return JSON.parse(JSON.stringify(result.media));
    };

    const converted = convertNeutralMediaReference(validImage, {
      targetKind: 'frame_sequence',
      targetFormat: 'png',
      targetGeometry: { kind: 'timebase', numerator: 1, denominator: 12, durationFrames: 12 },
      targetColorProfile: 'srgb',
      operationId: 'consumer.image.to-frame-sequence.v1',
      lossDescription: 'Static raster exported as 12 PNG sequence frames.',
      droppedFields: ['raster.native-static-frame'],
    });
    expect(converted.ok).toBe(true);
    if (!converted.ok) return;

    const serialized = JSON.stringify(converted.media);
    const roundTripped = consumer(JSON.parse(serialized));
    expect(roundTripped).toEqual(converted.media);

    expect({
      schema: roundTripped.schema,
      schemaVersion: roundTripped.schemaVersion,
    }).toEqual({
      schema: MEDIA_INTERCHANGE_SCHEMA,
      schemaVersion: MEDIA_INTERCHANGE_VERSION,
    });
  });
});
