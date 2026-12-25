export const GENERATIVE_OPERATION_SCHEMA_VERSION = 1;

export type GenerativeMediaOperationId =
  | 'image.inpaint'
  | 'image.outpaint'
  | 'image.generative-fill'
  | 'audio.gap-fill'
  | 'audio.to-midi'
  | 'audio.recreate'
  | 'audio.continue';

export type GenerativeOperationStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'unsupported';

export interface GenerativeOperationRequestV1 {
  schemaVersion: 1;
  operationId: GenerativeMediaOperationId;
  providerProfileId: string;
  capabilityId: string;
  sourceMediaId: string;
  selection: {
    kind: 'raster-bounds' | 'audio-range';
    bounds?: { left: number; top: number; width: number; height: number };
    range?: { startFrames: number; durationFrames: number };
  };
  seed: number | null;
  provenanceOperationId: string;
}

export interface GenerativeOperationEnvelopeV1 {
  schemaVersion: 1;
  jobId: string;
  operationId: GenerativeMediaOperationId;
  status: GenerativeOperationStatus;
  progress: number;
  resultMediaId: string | null;
  error: {
    code: 'unsupported_capability' | 'invalid_selection' | 'provider_failure' | 'cancelled';
    message: string;
  } | null;
  credentialsIncluded: false;
}

export type GenerativeOperationValidation =
  | { ok: true; request: GenerativeOperationRequestV1 }
  | { ok: false; error: string };

export type GenerativeOperationEnvelopeValidation =
  | { ok: true; envelope: GenerativeOperationEnvelopeV1 }
  | { ok: false; error: string };

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const OPERATION_IDS = new Set<GenerativeMediaOperationId>([
  'image.inpaint',
  'image.outpaint',
  'image.generative-fill',
  'audio.gap-fill',
  'audio.to-midi',
  'audio.recreate',
  'audio.continue',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateIdentifier(value: unknown, fieldName: string): string | null {
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) {
    return `${fieldName} must be a valid identifier.`;
  }
  return null;
}

export function validateGenerativeOperationRequest(
  value: unknown,
): GenerativeOperationValidation {
  if (!isRecord(value)) return { ok: false, error: 'Generative operation request must be an object.' };
  if (value.schemaVersion !== GENERATIVE_OPERATION_SCHEMA_VERSION) {
    return { ok: false, error: 'Generative operation schemaVersion must be 1.' };
  }
  if (typeof value.operationId !== 'string' || !OPERATION_IDS.has(value.operationId as GenerativeMediaOperationId)) {
    return { ok: false, error: 'Unsupported generative operation ID.' };
  }

  for (const [fieldName, fieldValue] of [
    ['providerProfileId', value.providerProfileId],
    ['capabilityId', value.capabilityId],
    ['sourceMediaId', value.sourceMediaId],
    ['provenanceOperationId', value.provenanceOperationId],
  ] as const) {
    const error = validateIdentifier(fieldValue, fieldName);
    if (error) return { ok: false, error };
  }

  if (value.seed !== null && (
    typeof value.seed !== 'number'
    || !Number.isInteger(value.seed)
    || value.seed < 0
  )) {
    return { ok: false, error: 'seed must be null or a non-negative integer.' };
  }

  if (!isRecord(value.selection)) {
    return { ok: false, error: 'selection must be an object.' };
  }
  const selection = value.selection;
  if (selection.kind === 'raster-bounds') {
    if (!isRecord(selection.bounds)) {
      return { ok: false, error: 'raster-bounds selection requires bounds.' };
    }
    const { left, top, width, height } = selection.bounds;
    if (
      !Number.isInteger(left) ||
      !Number.isInteger(top) ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      (width as number) < 1 ||
      (height as number) < 1 ||
      (width as number) > 16384 ||
      (height as number) > 16384
    ) {
      return { ok: false, error: 'Raster selection bounds are invalid.' };
    }
  } else if (selection.kind === 'audio-range') {
    if (!isRecord(selection.range)) {
      return { ok: false, error: 'audio-range selection requires range.' };
    }
    const { startFrames, durationFrames } = selection.range;
    if (
      !Number.isInteger(startFrames) ||
      !Number.isInteger(durationFrames) ||
      (startFrames as number) < 0 ||
      (durationFrames as number) < 1 ||
      (durationFrames as number) > 1_000_000_000
    ) {
      return { ok: false, error: 'Audio range is invalid.' };
    }
  } else {
    return { ok: false, error: 'Unsupported selection kind.' };
  }

  const operationId = value.operationId as GenerativeMediaOperationId;
  if (operationId.startsWith('image.') && selection.kind !== 'raster-bounds') {
    return { ok: false, error: 'Image operations require raster-bounds selection.' };
  }
  if (operationId.startsWith('audio.') && selection.kind !== 'audio-range') {
    return { ok: false, error: 'Audio operations require audio-range selection.' };
  }

  return {
    ok: true,
    request: {
      schemaVersion: 1,
      operationId,
      providerProfileId: value.providerProfileId as string,
      capabilityId: value.capabilityId as string,
      sourceMediaId: value.sourceMediaId as string,
      selection: selection as GenerativeOperationRequestV1['selection'],
      seed: value.seed as number | null,
      provenanceOperationId: value.provenanceOperationId as string,
    },
  };
}

export function createUnsupportedGenerativeOperationEnvelope(
  requestValue: unknown,
): GenerativeOperationEnvelopeValidation {
  const requestResult = validateGenerativeOperationRequest(requestValue);
  if (!requestResult.ok) return { ok: false, error: requestResult.error };
  const request = requestResult.request;
  return {
    ok: true,
    envelope: {
      schemaVersion: 1,
      jobId: `job.${request.providerProfileId}.${request.operationId}.${request.sourceMediaId}`,
      operationId: request.operationId,
      status: 'unsupported',
      progress: 0,
      resultMediaId: null,
      error: {
        code: 'unsupported_capability',
        message: `Provider profile '${request.providerProfileId}' does not declare '${request.capabilityId}'.`,
      },
      credentialsIncluded: false,
    },
  };
}
