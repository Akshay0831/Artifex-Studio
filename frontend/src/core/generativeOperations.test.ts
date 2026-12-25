import { describe, expect, it } from 'vitest';
import {
  createUnsupportedGenerativeOperationEnvelope,
  validateGenerativeOperationRequest,
} from './generativeOperations';

const validImageRequest = {
  schemaVersion: 1,
  operationId: 'image.inpaint',
  providerProfileId: 'provider.none',
  capabilityId: 'image.inpaint',
  sourceMediaId: 'media.hero.base',
  selection: {
    kind: 'raster-bounds',
    bounds: { left: 10, top: 20, width: 128, height: 96 },
  },
  seed: 42,
  provenanceOperationId: 'operation.inpaint.request.v1',
};

describe('A8-C4 generative operation envelope', () => {
  it('validates image and audio selections as modality-specific typed requests', () => {
    expect(validateGenerativeOperationRequest(validImageRequest).ok).toBe(true);
    expect(validateGenerativeOperationRequest({
      ...validImageRequest,
      operationId: 'audio.gap-fill',
      sourceMediaId: 'media.song.section',
      selection: {
        kind: 'audio-range',
        range: { startFrames: 48000, durationFrames: 24000 },
      },
    }).ok).toBe(true);
  });

  it('rejects mismatched modality selections and invalid bounds', () => {
    expect(validateGenerativeOperationRequest({
      ...validImageRequest,
      selection: { kind: 'audio-range', range: { startFrames: 0, durationFrames: 1 } },
    })).toEqual({
      ok: false,
      error: 'Image operations require raster-bounds selection.',
    });

    expect(validateGenerativeOperationRequest({
      ...validImageRequest,
      selection: {
        kind: 'raster-bounds',
        bounds: { left: 0, top: 0, width: 0, height: 96 },
      },
    }).ok).toBe(false);
  });

  it('returns a typed unsupported envelope with no credentials or fake result', () => {
    expect(createUnsupportedGenerativeOperationEnvelope(validImageRequest)).toEqual({
      ok: true,
      envelope: {
        schemaVersion: 1,
        jobId: 'job.provider.none.image.inpaint.media.hero.base',
        operationId: 'image.inpaint',
        status: 'unsupported',
        progress: 0,
        resultMediaId: null,
        error: {
          code: 'unsupported_capability',
          message: "Provider profile 'provider.none' does not declare 'image.inpaint'.",
        },
        credentialsIncluded: false,
      },
    });
  });
});
