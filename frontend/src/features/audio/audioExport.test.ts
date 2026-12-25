import { describe, expect, it, vi } from 'vitest';
import { encodeMidiFile, encodeWav, renderTrackZoneAudio } from './audioExport';
import {
  DEFAULT_AUDIO_LAYERS,
  DEFAULT_SONG_ZONES,
  type MidiNote,
} from './types';

const { toneOffline } = vi.hoisted(() => ({
  toneOffline: vi.fn(async (render: () => Promise<void>) => {
    await render();
    return { get: () => ({}) };
  }),
}));

vi.mock('tone', () => {
  class MockAudioParam {
    setValueAtTime(): void {}
    linearRampToValueAtTime(): void {}
  }

  class MockNode {
    wet = new MockAudioParam();
    low = new MockAudioParam();
    mid = new MockAudioParam();
    high = new MockAudioParam();
    threshold = new MockAudioParam();
    ratio = new MockAudioParam();
    attack = new MockAudioParam();
    release = new MockAudioParam();
    volume = new MockAudioParam();
    pan = new MockAudioParam();
    ready = Promise.resolve();

    chain(): this {
      return this;
    }

    start(): this {
      return this;
    }

    triggerAttackRelease(): void {}
  }

  return {
    Offline: toneOffline,
    getDestination: () => new MockNode(),
    Channel: MockNode,
    EQ3: MockNode,
    Reverb: MockNode,
    FeedbackDelay: MockNode,
    Distortion: MockNode,
    Chorus: MockNode,
    Compressor: MockNode,
    PolySynth: MockNode,
    Synth: class {},
  };
});

type WavAudioBuffer = Pick<
  AudioBuffer,
  'numberOfChannels' | 'length' | 'sampleRate' | 'getChannelData'
>;

const makeNote = (overrides: Partial<MidiNote> = {}): MidiNote => ({
  id: 'note-1',
  note: 'C4',
  step: 0,
  duration: 1,
  velocity: 0.5,
  ...overrides,
});

const makeWavAudioBuffer = (
  channelSamples: Float32Array<ArrayBuffer>[],
  sampleRate = 48_000,
  length = channelSamples[0]?.length ?? 0,
): WavAudioBuffer => ({
  numberOfChannels: channelSamples.length,
  length,
  sampleRate,
  getChannelData: channel => {
    const samples = channelSamples[channel];
    if (!samples) throw new RangeError('Channel is unavailable.');
    return samples;
  },
});

describe('encodeMidiFile', () => {
  it('writes a valid format-0 header, tempo, and note events', () => {
    const data = encodeMidiFile([makeNote()], 120, 4);

    expect([...data.subarray(0, 22)]).toEqual([
      0x4d, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06,
      0x00, 0x00, 0x00, 0x01, 0x01, 0xe0,
      0x4d, 0x54, 0x72, 0x6b, 0x00, 0x00, 0x00, 0x13,
    ]);
    expect([...data.subarray(22)]).toEqual([
      0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20,
      0x00, 0x90, 0x3c, 0x40,
      0x78, 0x80, 0x3c, 0x00,
      0x00, 0xff, 0x2f, 0x00,
    ]);
  });

  it('places note-off before a simultaneous note-on and clips notes to the zone', () => {
    const simultaneous = encodeMidiFile([
      makeNote(),
      makeNote({ id: 'note-2', step: 1 }),
    ], 120, 4);
    expect([...simultaneous.subarray(29, 42)]).toEqual([
      0x00, 0x90, 0x3c, 0x40,
      0x78, 0x80, 0x3c, 0x00,
      0x00, 0x90, 0x3c, 0x40,
      0x78,
    ]);

    const clipped = encodeMidiFile([
      makeNote({ step: 3, duration: 20 }),
      makeNote({ id: 'outside', step: 4 }),
    ], 120, 4);
    expect([...clipped.subarray(29)]).toEqual([
      0x82, 0x68, 0x90, 0x3c, 0x40,
      0x78, 0x80, 0x3c, 0x00,
      0x00, 0xff, 0x2f, 0x00,
    ]);
  });

  it.each([
    ['fractional step', makeNote({ step: 0.5 })],
    ['negative step', makeNote({ step: -1 })],
    ['non-positive duration', makeNote({ duration: 0 })],
    ['non-finite duration', makeNote({ duration: Number.POSITIVE_INFINITY })],
    ['out-of-range velocity', makeNote({ velocity: 1.1 })],
    ['invalid pitch', makeNote({ note: 'H4' })],
  ] satisfies Array<[string, MidiNote]>)('rejects a note with %s', (_case, note) => {
    expect(() => encodeMidiFile([note], 120, 4)).toThrow();
  });

  it('rejects tempos and zone lengths outside MIDI representation limits', () => {
    expect(() => encodeMidiFile([], Number.NaN, 4)).toThrow(/tempo/i);
    expect(() => encodeMidiFile([], 1, 4)).toThrow(/tempo event/i);
    expect(() => encodeMidiFile([], 120, 0)).toThrow(/zone length/i);
    expect(() => encodeMidiFile([], 120, 1.5)).toThrow(/zone length/i);
    const firstUnrepresentableStep = Math.floor(0x0fffffff / 120) + 1;
    expect(() => encodeMidiFile(
      [makeNote({ step: firstUnrepresentableStep })],
      120,
      firstUnrepresentableStep + 1,
    )).toThrow(/delta/i);
  });
});

describe('encodeWav', () => {
  it('writes a valid stereo PCM header and interleaved little-endian samples', () => {
    const data = encodeWav(makeWavAudioBuffer([
      new Float32Array([-1, 0.5]),
      new Float32Array([1, -0.5]),
    ]));
    const view = new DataView(data);
    const bytes = new Uint8Array(data);

    expect(data.byteLength).toBe(52);
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(44);
    expect(String.fromCharCode(...bytes.subarray(8, 12))).toBe('WAVE');
    expect(String.fromCharCode(...bytes.subarray(12, 16))).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48_000);
    expect(view.getUint32(28, true)).toBe(192_000);
    expect(view.getUint16(32, true)).toBe(4);
    expect(view.getUint16(34, true)).toBe(16);
    expect(String.fromCharCode(...bytes.subarray(36, 40))).toBe('data');
    expect(view.getUint32(40, true)).toBe(8);
    expect([...bytes.subarray(44)]).toEqual([
      0x00, 0x80, 0xff, 0x7f,
      0xff, 0x3f, 0x00, 0xc0,
    ]);
  });

  it('clips finite samples to the signed 16-bit PCM range', () => {
    const data = encodeWav(makeWavAudioBuffer([
      new Float32Array([-2, 2]),
    ]));
    const view = new DataView(data);

    expect(view.getInt16(44, true)).toBe(-32768);
    expect(view.getInt16(46, true)).toBe(32767);
  });

  it('rejects malformed audio metadata, samples, and RIFF sizes', () => {
    expect(() => encodeWav(makeWavAudioBuffer([]))).toThrow(/channel count/i);
    expect(() => encodeWav(makeWavAudioBuffer([new Float32Array(0)]))).toThrow(/frame/i);
    expect(() => encodeWav(makeWavAudioBuffer([new Float32Array([0])], 0))).toThrow(/sample rate/i);
    expect(() => encodeWav(makeWavAudioBuffer(
      [new Float32Array([0])],
      0xffffffff,
    ))).toThrow(/byte rate/i);
    expect(() => encodeWav(makeWavAudioBuffer(
      [new Float32Array([0]), new Float32Array([0])],
      48_000,
      Math.floor((0xffffffff - 36) / 4) + 1,
    ))).toThrow(/RIFF/i);
    expect(() => encodeWav(makeWavAudioBuffer([
      new Float32Array([Number.NaN]),
    ]))).toThrow(/non-finite sample/i);
    expect(() => encodeWav(makeWavAudioBuffer(
      [new Float32Array([0])],
      48_000,
      2,
    ))).toThrow(/frame count/i);
  });
});

describe('renderTrackZoneAudio input validation', () => {
  it('rejects invalid tempo, zone length, reverb tail, and notes before rendering', async () => {
    const layer = DEFAULT_AUDIO_LAYERS[1];
    const zone = DEFAULT_SONG_ZONES[0];

    await expect(renderTrackZoneAudio(layer, zone, Number.NaN)).rejects.toThrow(/tempo/i);
    await expect(renderTrackZoneAudio(
      layer,
      { ...zone, lengthSteps: 0 },
      120,
    )).rejects.toThrow(/zone length/i);
    await expect(renderTrackZoneAudio(
      { ...layer, fx: { ...layer.fx, reverb: { ...layer.fx.reverb, decay: Number.POSITIVE_INFINITY } } },
      zone,
      120,
    )).rejects.toThrow(/reverb decay/i);
    await expect(renderTrackZoneAudio({
      ...layer,
      zoneNotes: { [zone.id]: [makeNote({ note: 'H4' })] },
    }, zone, 120)).rejects.toThrow(/invalid MIDI pitch/i);
  });

  it('includes the reverb decay tail when wet automation enables a disabled effect', async () => {
    toneOffline.mockClear();
    const zone = { ...DEFAULT_SONG_ZONES[0], lengthSteps: 8 };
    const layer = DEFAULT_AUDIO_LAYERS[1];
    const decay = 4;
    const automatedLayer = {
      ...layer,
      fx: {
        ...layer.fx,
        reverb: { ...layer.fx.reverb, decay, enabled: false },
      },
    };

    await renderTrackZoneAudio(automatedLayer, zone, 120);
    expect(toneOffline).toHaveBeenCalledWith(expect.any(Function), 3, 2);

    toneOffline.mockClear();
    await renderTrackZoneAudio({
      ...automatedLayer,
      automation: [{
        id: 'empty-reverb-wet',
        zoneId: zone.id,
        target: 'reverb.wet' as const,
        points: [],
      }],
    }, zone, 120);
    expect(toneOffline).toHaveBeenCalledWith(expect.any(Function), 3, 2);

    toneOffline.mockClear();
    await renderTrackZoneAudio({
      ...automatedLayer,
      automation: [{
        id: 'reverb-wet',
        zoneId: zone.id,
        target: 'reverb.wet' as const,
        points: [{ step: 0, value: 1 }, { step: zone.lengthSteps, value: 1 }],
      }],
    }, zone, 120);

    expect(toneOffline).toHaveBeenCalledWith(expect.any(Function), 1 + decay + 1, 2);
  });
});
