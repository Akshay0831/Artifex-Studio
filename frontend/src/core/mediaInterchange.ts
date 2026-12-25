export const MEDIA_INTERCHANGE_SCHEMA = 'artifex.media-reference';
export const MEDIA_INTERCHANGE_VERSION = 1;

export type MediaKind = 'image' | 'audio' | 'frame_sequence' | 'video';

export interface MediaDimensionsV1 {
  kind: 'raster';
  width: number;
  height: number;
}

export interface MediaTimebaseV1 {
  kind: 'timebase';
  numerator: number;
  denominator: number;
  durationFrames: number;
}

export interface MediaProvenanceV1 {
  source: 'project-reference' | 'candidate' | 'approved-pack' | 'extension-export';
  sourceId: string;
  sha256: string;
  operationIds: string[];
}

export interface MediaConversionLossV1 {
  lossy: boolean;
  description: string | null;
  droppedFields: string[];
}

export interface NeutralMediaReferenceV1 {
  schema: typeof MEDIA_INTERCHANGE_SCHEMA;
  schemaVersion: 1;
  mediaId: string;
  kind: MediaKind;
  format: string;
  geometry: MediaDimensionsV1 | MediaTimebaseV1;
  colorProfile: string | null;
  provenance: MediaProvenanceV1;
  conversionLoss: MediaConversionLossV1;
}

export type MediaInterchangeResult =
  | { ok: true; media: NeutralMediaReferenceV1 }
  | { ok: false; error: string };

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SHA256_PATTERN = /^[a-fA-F0-9]{64}$/;
const MEDIA_FORMAT_PATTERN = /^[a-z0-9][a-z0-9.+_-]{0,63}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateNeutralMediaReference(value: unknown): MediaInterchangeResult {
  if (!isRecord(value)) return { ok: false, error: 'Media reference must be an object.' };
  if (value.schema !== MEDIA_INTERCHANGE_SCHEMA) {
    return { ok: false, error: `Media reference schema must be ${MEDIA_INTERCHANGE_SCHEMA}.` };
  }
  if (value.schemaVersion !== MEDIA_INTERCHANGE_VERSION) {
    return { ok: false, error: 'Media reference schemaVersion must be 1.' };
  }
  if (typeof value.mediaId !== 'string' || !IDENTIFIER_PATTERN.test(value.mediaId)) {
    return { ok: false, error: 'mediaId must be a valid identifier.' };
  }
  if (!['image', 'audio', 'frame_sequence', 'video'].includes(value.kind as string)) {
    return { ok: false, error: 'Unsupported media kind.' };
  }
  if (typeof value.format !== 'string' || !MEDIA_FORMAT_PATTERN.test(value.format)) {
    return { ok: false, error: 'format must be a bounded lowercase media format.' };
  }

  if (!isRecord(value.geometry)) {
    return { ok: false, error: 'geometry must be an object.' };
  }
  let geometry: MediaDimensionsV1 | MediaTimebaseV1;
  if (value.geometry.kind === 'raster') {
    const width = value.geometry.width;
    const height = value.geometry.height;
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      (width as number) < 1 ||
      (height as number) < 1 ||
      (width as number) > 16384 ||
      (height as number) > 16384
    ) {
      return { ok: false, error: 'Raster dimensions must be 1-16384 pixels.' };
    }
    geometry = { kind: 'raster', width: width as number, height: height as number };
  } else if (value.geometry.kind === 'timebase') {
    const { numerator, denominator, durationFrames } = value.geometry;
    if (
      !Number.isInteger(numerator) ||
      !Number.isInteger(denominator) ||
      !Number.isInteger(durationFrames) ||
      (numerator as number) < 1 ||
      (denominator as number) < 1 ||
      (numerator as number) > 1_000_000 ||
      (denominator as number) > 1_000_000 ||
      (durationFrames as number) < 0 ||
      (durationFrames as number) > 1_000_000_000
    ) {
      return { ok: false, error: 'Invalid rational timebase or duration.' };
    }
    geometry = {
      kind: 'timebase',
      numerator: numerator as number,
      denominator: denominator as number,
      durationFrames: durationFrames as number,
    };
  } else {
    return { ok: false, error: 'Unsupported geometry kind.' };
  }

  if (value.colorProfile !== null && (
    typeof value.colorProfile !== 'string'
    || value.colorProfile.length < 1
    || value.colorProfile.length > 128
  )) {
    return { ok: false, error: 'colorProfile must be null or a bounded string.' };
  }

  if (!isRecord(value.provenance)) {
    return { ok: false, error: 'provenance must be an object.' };
  }
  const provenanceRecord = value.provenance;
  if (
    !['project-reference', 'candidate', 'approved-pack', 'extension-export'].includes(provenanceRecord.source as string)
    || typeof provenanceRecord.sourceId !== 'string'
    || !IDENTIFIER_PATTERN.test(provenanceRecord.sourceId)
    || typeof provenanceRecord.sha256 !== 'string'
    || !SHA256_PATTERN.test(provenanceRecord.sha256)
    || !Array.isArray(provenanceRecord.operationIds)
    || provenanceRecord.operationIds.length > 64
    || !provenanceRecord.operationIds.every(operationId =>
      typeof operationId === 'string' && IDENTIFIER_PATTERN.test(operationId)
    )
  ) {
    return { ok: false, error: 'Invalid provenance metadata.' };
  }

  if (!isRecord(value.conversionLoss)) {
    return { ok: false, error: 'conversionLoss must be an object.' };
  }
  const loss = value.conversionLoss;
  if (
    typeof loss.lossy !== 'boolean'
    || (loss.description !== null && typeof loss.description !== 'string')
    || !Array.isArray(loss.droppedFields)
    || loss.droppedFields.length > 64
    || !loss.droppedFields.every(field => typeof field === 'string' && field.length <= 128)
  ) {
    return { ok: false, error: 'Invalid conversion loss metadata.' };
  }
  if (loss.lossy === false && (loss.description !== null || loss.droppedFields.length !== 0)) {
    return { ok: false, error: 'Lossless conversion must omit description and dropped fields.' };
  }

  return {
    ok: true,
    media: {
      schema: MEDIA_INTERCHANGE_SCHEMA,
      schemaVersion: 1,
      mediaId: value.mediaId,
      kind: value.kind as MediaKind,
      format: value.format,
      geometry,
      colorProfile: value.colorProfile as string | null,
      provenance: {
        source: provenanceRecord.source as MediaProvenanceV1['source'],
        sourceId: provenanceRecord.sourceId,
        sha256: provenanceRecord.sha256,
        operationIds: [...provenanceRecord.operationIds],
      },
      conversionLoss: {
        lossy: loss.lossy,
        description: loss.description as string | null,
        droppedFields: [...loss.droppedFields],
      },
    },
  };
}

export interface MediaConversionRequestV1 {
  targetKind: MediaKind;
  targetFormat: string;
  targetGeometry: MediaDimensionsV1 | MediaTimebaseV1;
  targetColorProfile: string | null;
  operationId: string;
  lossDescription: string | null;
  droppedFields: string[];
}

export type MediaConversionResult =
  | { ok: true; media: NeutralMediaReferenceV1 }
  | { ok: false; error: string };

function isCompatibleConversion(sourceKind: MediaKind, targetKind: MediaKind): boolean {
  if (sourceKind === 'image') return targetKind === 'frame_sequence' || targetKind === 'video';
  if (sourceKind === 'frame_sequence') return targetKind === 'video';
  if (sourceKind === 'video') return targetKind === 'frame_sequence';
  return false;
}

export function convertNeutralMediaReference(
  sourceValue: unknown,
  request: MediaConversionRequestV1,
): MediaConversionResult {
  const sourceResult = validateNeutralMediaReference(sourceValue);
  if (!sourceResult.ok) return sourceResult;
  const source = sourceResult.media;

  if (!isCompatibleConversion(source.kind, request.targetKind)) {
    return {
      ok: false,
      error: `Conversion from ${source.kind} to ${request.targetKind} is not supported.`,
    };
  }
  if (!IDENTIFIER_PATTERN.test(request.operationId)) {
    return { ok: false, error: 'operationId must be a valid identifier.' };
  }
  if (!MEDIA_FORMAT_PATTERN.test(request.targetFormat)) {
    return { ok: false, error: 'targetFormat must be a bounded lowercase media format.' };
  }
  if (
    request.targetGeometry.kind === 'raster'
      ? !Number.isInteger(request.targetGeometry.width)
        || !Number.isInteger(request.targetGeometry.height)
        || request.targetGeometry.width < 1
        || request.targetGeometry.height < 1
        || request.targetGeometry.width > 16384
        || request.targetGeometry.height > 16384
      : !Number.isInteger(request.targetGeometry.numerator)
        || !Number.isInteger(request.targetGeometry.denominator)
        || !Number.isInteger(request.targetGeometry.durationFrames)
        || request.targetGeometry.numerator < 1
        || request.targetGeometry.denominator < 1
        || request.targetGeometry.durationFrames < 0
  ) {
    return { ok: false, error: 'Target geometry is invalid.' };
  }

  if (
    request.targetColorProfile !== null
    && (
      typeof request.targetColorProfile !== 'string'
      || request.targetColorProfile.length < 1
      || request.targetColorProfile.length > 128
    )
  ) {
    return { ok: false, error: 'targetColorProfile must be null or a bounded string.' };
  }

  if (!Array.isArray(request.droppedFields)
    || request.droppedFields.length > 64
    || !request.droppedFields.every(field => typeof field === 'string' && field.length <= 128)) {
    return { ok: false, error: 'Dropped fields are invalid.' };
  }

  if (request.lossDescription !== null
    && (typeof request.lossDescription !== 'string'
      || request.lossDescription.length < 1
      || request.lossDescription.length > 512)) {
    return { ok: false, error: 'lossDescription must be null or 1-512 characters.' };
  }

  const geometryChanged = JSON.stringify(source.geometry) !== JSON.stringify(request.targetGeometry);
  const formatChanged = source.format !== request.targetFormat;
  const colorChanged = source.colorProfile !== request.targetColorProfile;
  const kindChanged = source.kind !== request.targetKind;
  const lossy = geometryChanged || formatChanged || colorChanged || kindChanged;

  if (!lossy && (request.lossDescription !== null || request.droppedFields.length > 0)) {
    return {
      ok: false,
      error: 'Loss metadata cannot be supplied for a lossless conversion.',
    };
  }
  if (lossy && request.lossDescription === null) {
    return {
      ok: false,
      error: 'Lossy conversions require an explicit lossDescription.',
    };
  }

  const media: NeutralMediaReferenceV1 = {
    ...source,
    mediaId: `${source.mediaId}.to.${request.targetKind}.${request.targetFormat}`,
    kind: request.targetKind,
    format: request.targetFormat,
    geometry: request.targetGeometry,
    colorProfile: request.targetColorProfile,
    provenance: {
      source: 'extension-export',
      sourceId: source.mediaId,
      sha256: source.provenance.sha256,
      operationIds: [...source.provenance.operationIds, request.operationId],
    },
    conversionLoss: {
      lossy,
      description: lossy ? request.lossDescription : null,
      droppedFields: lossy ? [...request.droppedFields] : [],
    },
  };

  return validateNeutralMediaReference(media);
}
