/**
 * Shared Type Definitions for Audio Production & DAW Features
 */

export interface MidiNote {
  id: string;
  note: string; // e.g., "C3", "F#4"
  step: number; // Zero-based 16th-note position within the zone
  duration: number; // in 16th steps (1 = 16th note, 2 = 8th note, 4 = quarter note)
  velocity: number; // 0.0 to 1.0
  drumId?: DrumVoiceId;
  stringIndex?: number;
  fret?: number;
}

export interface SongZone {
  id: string;
  name: string; // "Intro", "Verse", "Chorus", "Drop", "Outro"
  startStep: number;
  lengthSteps: number; // typically 32 steps (2 bars of 4/4)
  color: string;
}

export interface AudioStepRange {
  startStep: number;
  endStep: number;
}

export const AUDIO_AUTOMATION_TARGET_CONFIG = {
  'reverb.wet': { min: 0, max: 1, step: 0.01, defaultValue: 0.75, labelKey: 'reverbWet' },
  'delay.wet': { min: 0, max: 1, step: 0.01, defaultValue: 0.5, labelKey: 'delayWet' },
  'chorus.wet': { min: 0, max: 1, step: 0.01, defaultValue: 0.5, labelKey: 'chorusWet' },
  'eq.low': { min: -12, max: 12, step: 0.1, defaultValue: 3, labelKey: 'eqLow' },
  'eq.mid': { min: -12, max: 12, step: 0.1, defaultValue: 0, labelKey: 'eqMid' },
  'eq.high': { min: -12, max: 12, step: 0.1, defaultValue: 0, labelKey: 'eqHigh' },
  'distortion.wet': { min: 0, max: 1, step: 0.01, defaultValue: 1, labelKey: 'distortionWet' },
  'compressor.threshold': { min: -60, max: 0, step: 0.5, defaultValue: -18, labelKey: 'compressorThreshold' },
  'compressor.ratio': { min: 1, max: 20, step: 0.1, defaultValue: 4, labelKey: 'compressorRatio' },
  'compressor.attack': { min: 0.001, max: 1, step: 0.001, defaultValue: 0.003, labelKey: 'compressorAttack' },
  'compressor.release': { min: 0.01, max: 1, step: 0.01, defaultValue: 0.25, labelKey: 'compressorRelease' },
  'pitch.transpose': { min: -24, max: 24, step: 0.25, defaultValue: 0, labelKey: 'pitchTranspose' },
  'noise.gain': { min: 0, max: 0.25, step: 0.005, defaultValue: 0.05, labelKey: 'noiseGain' },
  'track.volume': { min: -40, max: 6, step: 0.5, defaultValue: 0, labelKey: 'trackVolume' },
  'track.pan': { min: -1, max: 1, step: 0.01, defaultValue: 0, labelKey: 'trackPan' },
} as const;

export type AudioAutomationTarget = keyof typeof AUDIO_AUTOMATION_TARGET_CONFIG;
export const AUDIO_AUTOMATION_TARGETS = Object.keys(
  AUDIO_AUTOMATION_TARGET_CONFIG,
) as AudioAutomationTarget[];

export function normalizeAutomationValue(
  target: AudioAutomationTarget,
  value: number,
): number {
  const { min, max } = AUDIO_AUTOMATION_TARGET_CONFIG[target];
  return Math.max(min, Math.min(max, value));
}

export interface AudioAutomationPoint {
  step: number;
  value: number;
}

export interface AudioAutomationLane {
  id: string;
  zoneId: string;
  target: AudioAutomationTarget;
  points: AudioAutomationPoint[];
}

export function getAudioAutomationValue(
  lane: AudioAutomationLane | undefined,
  step: number,
  baseValue: number,
): number {
  if (!lane || lane.points.length === 0) return baseValue;
  let low = 0;
  let high = lane.points.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (lane.points[middle].step < step) low = middle + 1;
    else high = middle;
  }
  if (low >= lane.points.length) return baseValue;
  const next = lane.points[low];
  if (next.step === step) return next.value;
  if (low === 0) return baseValue;
  const previous = lane.points[low - 1];
  const progress = (step - previous.step) / (next.step - previous.step);
  return previous.value + (next.value - previous.value) * progress;
}

export interface AudioEffectsChain {
  eq: {
    low: number; // -12 to +12 dB
    mid: number; // -12 to +12 dB
    high: number; // -12 to +12 dB
    enabled: boolean;
  };
  reverb: {
    decay: number; // 0.1 to 10 seconds
    wet: number; // 0.0 to 1.0
    enabled: boolean;
  };
  delay: {
    time: string; // "8n", "4n", "16n"
    feedback: number; // 0.0 to 0.9
    wet: number; // 0.0 to 1.0
    enabled: boolean;
  };
  distortion: {
    drive: number; // 0.0 to 1.0
    enabled: boolean;
  };
  chorus: {
    frequency: number; // LFO rate Hz (0.1 to 8)
    depth: number; // 0.0 to 1.0
    wet: number; // 0.0 to 1.0
    enabled: boolean;
  };
  compressor: {
    threshold: number;
    ratio: number;
    attack: number;
    release: number;
    knee: number;
    enabled: boolean;
  };
}

export type InstrumentType =
  | 'polysynth'
  | 'monosynth'
  | 'fmsynth'
  | 'drums'
  | 'sampler'
  | 'guitar'
  | 'bass'
  | 'violin'
  | 'woodwind'
  | 'brass';
export type OscillatorWaveform = 'triangle' | 'sawtooth' | 'square' | 'sine';
export type InstrumentEditorKind = 'drum-grid' | 'tablature' | 'fingerboard' | 'piano-roll';

export interface InstrumentOption {
  type: InstrumentType;
  name: string;
  editor: InstrumentEditorKind;
  oscillatorType: OscillatorWaveform;
  envelope: InstrumentConfig['envelope'];
}

export const INSTRUMENT_OPTIONS: readonly InstrumentOption[] = [
  {
    type: 'drums',
    name: 'Drum kit',
    editor: 'drum-grid',
    oscillatorType: 'sine',
    envelope: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.1 },
  },
  {
    type: 'guitar',
    name: 'Guitar',
    editor: 'tablature',
    oscillatorType: 'triangle',
    envelope: { attack: 0.003, decay: 0.18, sustain: 0.08, release: 0.16 },
  },
  {
    type: 'bass',
    name: 'Bass guitar',
    editor: 'tablature',
    oscillatorType: 'triangle',
    envelope: { attack: 0.008, decay: 0.2, sustain: 0.45, release: 0.2 },
  },
  {
    type: 'violin',
    name: 'Violin',
    editor: 'fingerboard',
    oscillatorType: 'sawtooth',
    envelope: { attack: 0.12, decay: 0.22, sustain: 0.8, release: 0.35 },
  },
  {
    type: 'woodwind',
    name: 'Woodwind',
    editor: 'piano-roll',
    oscillatorType: 'sine',
    envelope: { attack: 0.08, decay: 0.18, sustain: 0.72, release: 0.22 },
  },
  {
    type: 'brass',
    name: 'Brass',
    editor: 'piano-roll',
    oscillatorType: 'sawtooth',
    envelope: { attack: 0.06, decay: 0.16, sustain: 0.72, release: 0.24 },
  },
  {
    type: 'monosynth',
    name: 'Mono synth',
    editor: 'piano-roll',
    oscillatorType: 'triangle',
    envelope: { attack: 0.01, decay: 0.3, sustain: 0.4, release: 0.4 },
  },
  {
    type: 'polysynth',
    name: 'Poly synth',
    editor: 'piano-roll',
    oscillatorType: 'sawtooth',
    envelope: { attack: 0.05, decay: 0.4, sustain: 0.5, release: 0.8 },
  },
  {
    type: 'fmsynth',
    name: 'FM synth',
    editor: 'piano-roll',
    oscillatorType: 'sine',
    envelope: { attack: 0.01, decay: 0.3, sustain: 0.5, release: 0.4 },
  },
] as const;

export const DRUM_VOICES = [
  { id: 'crash', label: 'Crash cymbal', pitch: 'C#3', kind: 'noise' },
  { id: 'high-tom', label: 'High tom', pitch: 'A2', kind: 'membrane' },
  { id: 'mid-tom', label: 'Mid tom', pitch: 'G2', kind: 'membrane' },
  { id: 'open-hat', label: 'Open hi-hat', pitch: 'A#2', kind: 'noise' },
  { id: 'closed-hat', label: 'Closed hi-hat', pitch: 'F#2', kind: 'noise' },
  { id: 'clap', label: 'Hand clap', pitch: 'D#2', kind: 'noise' },
  { id: 'snare', label: 'Snare drum', pitch: 'D2', kind: 'noise' },
  { id: 'kick', label: 'Kick', pitch: 'C2', kind: 'membrane' },
] as const;

export type DrumVoiceId = (typeof DRUM_VOICES)[number]['id'];

export const STRING_TUNING_PRESETS = {
  guitar: [
    { id: 'standard', name: 'Standard', strings: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
    { id: 'drop-d', name: 'Drop D', strings: ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
    { id: 'open-g', name: 'Open G', strings: ['D2', 'G2', 'D3', 'G3', 'B3', 'D4'] },
  ],
  bass: [
    { id: 'standard', name: 'Standard', strings: ['E1', 'A1', 'D2', 'G2'] },
    { id: 'drop-d', name: 'Drop D', strings: ['D1', 'A1', 'D2', 'G2'] },
    { id: 'five-string', name: '5-string', strings: ['B0', 'E1', 'A1', 'D2', 'G2'] },
  ],
  violin: [
    { id: 'standard', name: 'Violin', strings: ['G3', 'D4', 'A4', 'E5'] },
    { id: 'viola', name: 'Viola', strings: ['C3', 'G3', 'D4', 'A4'] },
    { id: 'cello', name: 'Cello', strings: ['C2', 'G2', 'D3', 'A3'] },
  ],
} as const;

const NOTE_OFFSETS: Record<string, number> = {
  C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5,
  'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11,
};
const MIDI_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function pitchToMidi(pitch: string): number | null {
  const match = /^([A-G]#?)(-?\d+)$/.exec(pitch);
  if (!match) return null;
  const midi = (Number(match[2]) + 1) * 12 + NOTE_OFFSETS[match[1]];
  return Number.isInteger(midi) && midi >= 0 && midi <= 127 ? midi : null;
}

export function midiToPitch(midi: number): string {
  const pitchClass = ((Math.round(midi) % 12) + 12) % 12;
  const octave = Math.floor(Math.round(midi) / 12) - 1;
  return `${MIDI_NOTE_NAMES[pitchClass]}${octave}`;
}

export function getInstrumentEditorKind(type: InstrumentType): InstrumentEditorKind {
  return INSTRUMENT_OPTIONS.find(option => option.type === type)?.editor ?? 'piano-roll';
}

export function getDefaultStringTuning(type: InstrumentType): readonly string[] {
  if (type === 'guitar') return STRING_TUNING_PRESETS.guitar[0].strings;
  if (type === 'bass') return STRING_TUNING_PRESETS.bass[0].strings;
  if (type === 'violin') return STRING_TUNING_PRESETS.violin[0].strings;
  return [];
}

export function getStringTuning(layer: InstrumentConfig): readonly string[] {
  if (layer.tuning?.length) return layer.tuning;
  return getDefaultStringTuning(layer.type);
}

export interface InstrumentConfig {
  type: InstrumentType;
  oscillatorType: OscillatorWaveform;
  tuning?: string[];
  envelope: {
    attack: number;
    decay: number;
    sustain: number;
    release: number;
  };
}

export interface AudioTrackLayer {
  id: string;
  name: string;
  color: string;
  key: string | null;
  scale: string | null;
  muted: boolean;
  solo: boolean;
  volume: number; // dB (-60 to +6)
  pan: number; // -1 to +1
  instrument: InstrumentConfig;
  fx: AudioEffectsChain;
  zoneNotes: Record<string, MidiNote[]>; // map of zoneId -> MidiNote[]
  automation?: AudioAutomationLane[];
}

export function getAudioAutomationBaseValue(
  layer: AudioTrackLayer,
  target: AudioAutomationTarget,
): number {
  switch (target) {
    case 'reverb.wet':
      return layer.fx.reverb.enabled ? layer.fx.reverb.wet : 0;
    case 'delay.wet':
      return layer.fx.delay.enabled ? layer.fx.delay.wet : 0;
    case 'chorus.wet':
      return layer.fx.chorus.enabled ? layer.fx.chorus.wet : 0;
    case 'eq.low':
      return layer.fx.eq.enabled ? layer.fx.eq.low : 0;
    case 'eq.mid':
      return layer.fx.eq.enabled ? layer.fx.eq.mid : 0;
    case 'eq.high':
      return layer.fx.eq.enabled ? layer.fx.eq.high : 0;
    case 'distortion.wet':
      return layer.fx.distortion.enabled ? 1 : 0;
    case 'compressor.threshold':
      return layer.fx.compressor.threshold;
    case 'compressor.ratio':
      return layer.fx.compressor.enabled ? layer.fx.compressor.ratio : 1;
    case 'compressor.attack':
      return layer.fx.compressor.attack;
    case 'compressor.release':
      return layer.fx.compressor.release;
    case 'pitch.transpose':
    case 'noise.gain':
      return 0;
    case 'track.volume':
      return layer.volume;
    case 'track.pan':
      return layer.pan;
  }
}

export function applyAudioAutomationRange(
  layer: AudioTrackLayer,
  zone: SongZone,
  target: AudioAutomationTarget,
  range: AudioStepRange,
  value: number,
): AudioTrackLayer {
  const lastStep = Math.max(0, Math.round(zone.lengthSteps) - 1);
  const startStep = Math.max(0, Math.min(lastStep, Math.round(range.startStep)));
  const endStep = Math.max(startStep, Math.min(lastStep, Math.round(range.endStep)));
  const baseValue = getAudioAutomationBaseValue(layer, target);
  const lanes = [...(layer.automation ?? [])];
  const laneIndex = lanes.findIndex(lane =>
    lane.zoneId === zone.id && lane.target === target,
  );
  const existingLane = laneIndex >= 0 ? lanes[laneIndex] : undefined;
  const pointByStep = new Map<number, number>();

  existingLane?.points
    .filter(point => point.step < startStep - 1 || point.step > endStep)
    .forEach(point => pointByStep.set(point.step, point.value));
  if (startStep > 0) {
    pointByStep.set(
      startStep - 1,
      getAudioAutomationValue(existingLane, startStep - 1, baseValue),
    );
  }
  const normalizedValue = normalizeAutomationValue(target, value);
  pointByStep.set(startStep, normalizedValue);
  pointByStep.set(endStep, normalizedValue);
  pointByStep.set(
    endStep + 1,
    getAudioAutomationValue(existingLane, endStep + 1, baseValue),
  );

  const nextLane: AudioAutomationLane = {
    id: existingLane?.id ?? `automation-${zone.id}-${target}`,
    zoneId: zone.id,
    target,
    points: [...pointByStep.entries()]
      .sort(([left], [right]) => left - right)
      .map(([step, pointValue]) => ({ step, value: pointValue })),
  };
  if (laneIndex >= 0) lanes[laneIndex] = nextLane;
  else lanes.push(nextLane);

  return { ...layer, automation: lanes };
}

export interface SongProject {
  title: string;
  bpm: number;
  key: string;
  scale: string;
  timeSignature: string;
  zones: SongZone[];
  layers: AudioTrackLayer[];
  activeLayerId: string;
  activeZoneId: string;
}

// Chromatic notes across 3 full musical octaves (C2 to C5: 37 notes)
export const CHROMATIC_NOTES = [
  'C5', 'B4', 'A#4', 'A4', 'G#4', 'G4', 'F#4', 'F4', 'E4', 'D#4', 'D4', 'C#4',
  'C4', 'B3', 'A#3', 'A3', 'G#3', 'G3', 'F#3', 'F3', 'E3', 'D#3', 'D3', 'C#3',
  'C3', 'B2', 'A#2', 'A2', 'G#2', 'G2', 'F#2', 'F2', 'E2', 'D#2', 'D2', 'C#2', 'C2'
];

export const MUSICAL_SCALES: Record<string, number[]> = {
  'Major': [0, 2, 4, 5, 7, 9, 11],
  'Minor': [0, 2, 3, 5, 7, 8, 10],
  'Harmonic Minor': [0, 2, 3, 5, 7, 8, 11],
  'Pentatonic Major': [0, 2, 4, 7, 9],
  'Pentatonic Minor': [0, 3, 5, 7, 10],
  'Dorian': [0, 2, 3, 5, 7, 9, 10],
  'Blues': [0, 3, 5, 6, 7, 10]
};

export const ROOT_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const DEFAULT_SONG_ZONES: SongZone[] = [
  { id: 'zone-intro', name: 'Intro', startStep: 0, lengthSteps: 32, color: '#38bdf8' },
  { id: 'zone-verse', name: 'Verse', startStep: 32, lengthSteps: 32, color: '#818cf8' },
  { id: 'zone-chorus', name: 'Chorus', startStep: 64, lengthSteps: 32, color: '#f43f5e' },
  { id: 'zone-outro', name: 'Outro', startStep: 96, lengthSteps: 32, color: '#10b981' },
];

export const DEFAULT_FX_CHAIN: AudioEffectsChain = {
  eq: { low: 0, mid: 0, high: 0, enabled: true },
  reverb: { decay: 2.0, wet: 0.25, enabled: true },
  delay: { time: '8n', feedback: 0.3, wet: 0.2, enabled: false },
  distortion: { drive: 0.0, enabled: false },
  chorus: { frequency: 1.5, depth: 0.5, wet: 0.0, enabled: false },
  compressor: { threshold: -18, ratio: 4, attack: 0.003, release: 0.25, knee: 30, enabled: false },
};

export const DEFAULT_MASTER_FX_CHAIN: AudioEffectsChain = {
  eq: { low: 0, mid: 0, high: 0, enabled: false },
  reverb: { decay: 2.0, wet: 0, enabled: false },
  delay: { time: '8n', feedback: 0, wet: 0, enabled: false },
  distortion: { drive: 0, enabled: false },
  chorus: { frequency: 1.5, depth: 0.5, wet: 0, enabled: false },
  compressor: { threshold: -14, ratio: 3.5, attack: 0.003, release: 0.25, knee: 30, enabled: true },
};

export const DEFAULT_AUDIO_LAYERS: AudioTrackLayer[] = [
  {
    id: 'layer-drums',
    name: 'Drum Kit',
    color: '#f43f5e',
    key: null,
    scale: null,
    muted: false,
    solo: false,
    volume: 0,
    pan: 0,
    instrument: {
      type: 'drums',
      oscillatorType: 'sine',
      envelope: { attack: 0.001, decay: 0.2, sustain: 0.0, release: 0.1 }
    },
    fx: { ...DEFAULT_FX_CHAIN, distortion: { drive: 0.15, enabled: true } },
    zoneNotes: {}
  },
  {
    id: 'layer-bass',
    name: '808 Sub Bass',
    color: '#818cf8',
    key: null,
    scale: null,
    muted: false,
    solo: false,
    volume: -2,
    pan: 0,
    instrument: {
      type: 'monosynth',
      oscillatorType: 'triangle',
      envelope: { attack: 0.01, decay: 0.3, sustain: 0.4, release: 0.4 }
    },
    fx: { ...DEFAULT_FX_CHAIN, eq: { low: 4, mid: -1, high: -3, enabled: true } },
    zoneNotes: {}
  },
  {
    id: 'layer-chords',
    name: 'Chord Synth',
    color: '#38bdf8',
    key: null,
    scale: null,
    muted: false,
    solo: false,
    volume: -4,
    pan: -0.2,
    instrument: {
      type: 'polysynth',
      oscillatorType: 'sawtooth',
      envelope: { attack: 0.05, decay: 0.4, sustain: 0.5, release: 0.8 }
    },
    fx: { ...DEFAULT_FX_CHAIN, reverb: { decay: 3.5, wet: 0.4, enabled: true }, delay: { time: '8n', feedback: 0.35, wet: 0.25, enabled: true } },
    zoneNotes: {}
  },
  {
    id: 'layer-melody',
    name: 'Lead Synth',
    color: '#10b981',
    key: null,
    scale: null,
    muted: false,
    solo: false,
    volume: -1,
    pan: 0.2,
    instrument: {
      type: 'polysynth',
      oscillatorType: 'square',
      envelope: { attack: 0.005, decay: 0.15, sustain: 0.3, release: 0.4 }
    },
    fx: { ...DEFAULT_FX_CHAIN, delay: { time: '16n', feedback: 0.4, wet: 0.3, enabled: true } },
    zoneNotes: {}
  }
];

export interface NormalizedAudioState {
  layers: AudioTrackLayer[];
  zones: SongZone[];
  repaired: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMidiNote(value: unknown): value is MidiNote {
  return isRecord(value)
    && typeof value.id === 'string'
    && value.id.length > 0
    && typeof value.note === 'string'
    && typeof value.step === 'number'
    && Number.isInteger(value.step)
    && value.step >= 0
    && typeof value.duration === 'number'
    && Number.isFinite(value.duration)
    && value.duration > 0
    && typeof value.velocity === 'number'
    && Number.isFinite(value.velocity)
    && value.velocity >= 0
    && value.velocity <= 1
    && (value.drumId === undefined || DRUM_VOICES.some(voice => voice.id === value.drumId))
    && (value.stringIndex === undefined || (
      typeof value.stringIndex === 'number'
      && Number.isInteger(value.stringIndex)
      && value.stringIndex >= 0
      && value.stringIndex < 7
    ))
    && (value.fret === undefined || (
      typeof value.fret === 'number'
      && Number.isInteger(value.fret)
      && value.fret >= 0
      && value.fret <= 24
    ));
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function normalizeMidiNotes(
  notes: MidiNote[],
  stepCount: number,
  instrumentType?: InstrumentType,
): MidiNote[] {
  const steps = Math.max(1, Math.round(stepCount));
  const normalized = notes.map(note => ({
    ...note,
    step: Math.max(0, Math.round(note.step)),
    duration: Math.max(1, Math.round(note.duration)),
  }));
  const lanes = new Map<string, number[]>();

  normalized.forEach((note, index) => {
    const drumVoice = note.drumId
      ? DRUM_VOICES.find(voice => voice.id === note.drumId)
      : undefined;
    const lane = note.drumId || instrumentType === 'drums'
      ? `drum:${drumVoice?.pitch ?? note.note}`
      : note.stringIndex !== undefined
        ? `string:${note.stringIndex}`
        : note.note;
    const laneNotes = lanes.get(lane);
    if (laneNotes) laneNotes.push(index);
    else lanes.set(lane, [index]);
  });

  const discarded = new Set<number>();
  for (const laneNotes of lanes.values()) {
    laneNotes.sort((left, right) =>
      normalized[left].step - normalized[right].step || left - right,
    );
    const uniqueSteps: number[] = [];

    for (let index = 0; index < laneNotes.length;) {
      const currentIndex = laneNotes[index];
      let end = index + 1;
      while (
        end < laneNotes.length
        && normalized[laneNotes[end]].step === normalized[currentIndex].step
      ) {
        const duplicateIndex = laneNotes[end];
        const duplicate = normalized[duplicateIndex];
        const current = normalized[currentIndex];
        normalized[currentIndex] = {
          ...current,
          duration: Math.max(current.duration, duplicate.duration),
          velocity: Math.max(current.velocity, duplicate.velocity),
        };
        discarded.add(duplicateIndex);
        end += 1;
      }
      uniqueSteps.push(currentIndex);
      index = end;
    }

    uniqueSteps.forEach((currentIndex, index) => {
      const current = normalized[currentIndex];
      const nextStep = index + 1 < uniqueSteps.length
        ? normalized[uniqueSteps[index + 1]].step
        : steps;
      const maxDuration = current.step >= steps
        ? 1
        : Math.max(1, Math.min(steps - current.step, nextStep - current.step));
      normalized[currentIndex] = {
        ...current,
        duration: instrumentType === 'drums' || current.drumId
          ? 1
          : Math.min(current.duration, maxDuration),
      };
    });
  }

  return normalized.filter((_, index) => !discarded.has(index));
}

export function normalizeAudioEffectsChain(
  value: unknown,
  fallback: AudioEffectsChain = DEFAULT_FX_CHAIN,
): { chain: AudioEffectsChain; repaired: boolean } {
  const fxValue = isRecord(value) ? value : {};
  const eqValue = isRecord(fxValue.eq) ? fxValue.eq : {};
  const reverbValue = isRecord(fxValue.reverb) ? fxValue.reverb : {};
  const delayValue = isRecord(fxValue.delay) ? fxValue.delay : {};
  const distortionValue = isRecord(fxValue.distortion) ? fxValue.distortion : {};
  const chorusValue = isRecord(fxValue.chorus) ? fxValue.chorus : {};
  const compressorValue = isRecord(fxValue.compressor) ? fxValue.compressor : {};

  return {
    chain: {
      eq: {
        low: numberOr(eqValue.low, fallback.eq.low),
        mid: numberOr(eqValue.mid, fallback.eq.mid),
        high: numberOr(eqValue.high, fallback.eq.high),
        enabled: typeof eqValue.enabled === 'boolean' ? eqValue.enabled : fallback.eq.enabled
      },
      reverb: {
        decay: Math.max(0.1, numberOr(reverbValue.decay, fallback.reverb.decay)),
        wet: Math.max(0, Math.min(1, numberOr(reverbValue.wet, fallback.reverb.wet))),
        enabled: typeof reverbValue.enabled === 'boolean' ? reverbValue.enabled : fallback.reverb.enabled
      },
      delay: {
        time: typeof delayValue.time === 'string' ? delayValue.time : fallback.delay.time,
        feedback: Math.max(0, Math.min(0.9, numberOr(delayValue.feedback, fallback.delay.feedback))),
        wet: Math.max(0, Math.min(1, numberOr(delayValue.wet, fallback.delay.wet))),
        enabled: typeof delayValue.enabled === 'boolean' ? delayValue.enabled : fallback.delay.enabled
      },
      distortion: {
        drive: Math.max(0, Math.min(1, numberOr(distortionValue.drive, fallback.distortion.drive))),
        enabled: typeof distortionValue.enabled === 'boolean' ? distortionValue.enabled : fallback.distortion.enabled
      },
      chorus: {
        frequency: Math.max(0.1, Math.min(8, numberOr(chorusValue.frequency, fallback.chorus.frequency))),
        depth: Math.max(0, Math.min(1, numberOr(chorusValue.depth, fallback.chorus.depth))),
        wet: Math.max(0, Math.min(1, numberOr(chorusValue.wet, fallback.chorus.wet))),
        enabled: typeof chorusValue.enabled === 'boolean' ? chorusValue.enabled : fallback.chorus.enabled
      },
      compressor: {
        threshold: Math.max(-60, Math.min(0, numberOr(compressorValue.threshold, fallback.compressor.threshold))),
        ratio: Math.max(1, Math.min(20, numberOr(compressorValue.ratio, fallback.compressor.ratio))),
        attack: Math.max(0.001, Math.min(1, numberOr(compressorValue.attack, fallback.compressor.attack))),
        release: Math.max(0.01, Math.min(1, numberOr(compressorValue.release, fallback.compressor.release))),
        knee: Math.max(0, Math.min(40, numberOr(compressorValue.knee, fallback.compressor.knee))),
        enabled: typeof compressorValue.enabled === 'boolean'
          ? compressorValue.enabled
          : fallback.compressor.enabled,
      }
    },
    repaired: value !== undefined && value !== null && !isRecord(value)
  };
}

function cloneLayer(layer: AudioTrackLayer): AudioTrackLayer {
  return {
    ...layer,
    instrument: {
      ...layer.instrument,
      tuning: layer.instrument.tuning ? [...layer.instrument.tuning] : undefined,
      envelope: { ...layer.instrument.envelope }
    },
    fx: normalizeAudioEffectsChain(layer.fx, DEFAULT_FX_CHAIN).chain,
    zoneNotes: Object.fromEntries(
      Object.entries(layer.zoneNotes).map(([zoneId, notes]) => [zoneId, notes.map(note => ({ ...note }))])
    ),
    automation: layer.automation?.map(lane => ({
      ...lane,
      points: lane.points.map(point => ({ ...point })),
    })) ?? [],
  };
}

function isAutomationTarget(value: unknown): value is AudioAutomationTarget {
  return typeof value === 'string'
    && AUDIO_AUTOMATION_TARGETS.some(target => target === value);
}

function normalizeAutomationLanes(
  value: unknown,
  zones: SongZone[],
): { lanes: AudioAutomationLane[]; repaired: boolean } {
  if (value === undefined || value === null) return { lanes: [], repaired: false };
  if (!Array.isArray(value)) return { lanes: [], repaired: true };

  let repaired = false;
  const zoneById = new Map(zones.map(zone => [zone.id, zone]));
  const lanes: AudioAutomationLane[] = [];

  value.forEach((rawLane, laneIndex) => {
    if (!isRecord(rawLane) || typeof rawLane.id !== 'string'
      || typeof rawLane.zoneId !== 'string'
      || !isAutomationTarget(rawLane.target)
      || !Array.isArray(rawLane.points)
      || !zoneById.has(rawLane.zoneId)) {
      repaired = true;
      return;
    }

    const target = rawLane.target;
    const zone = zoneById.get(rawLane.zoneId);
    if (!zone) {
      repaired = true;
      return;
    }
    const pointByStep = new Map<number, number>();
    rawLane.points.slice(0, 4096).forEach(rawPoint => {
      if (!isRecord(rawPoint) || typeof rawPoint.step !== 'number'
        || !Number.isFinite(rawPoint.step) || typeof rawPoint.value !== 'number'
        || !Number.isFinite(rawPoint.value)) {
        repaired = true;
        return;
      }
      const step = Math.max(0, Math.min(zone.lengthSteps, Math.round(rawPoint.step)));
      const pointValue = normalizeAutomationValue(target, rawPoint.value);
      if (step !== rawPoint.step || pointValue !== rawPoint.value) repaired = true;
      if (pointByStep.has(step)) repaired = true;
      pointByStep.set(step, pointValue);
    });
    if (rawLane.points.length > 4096) repaired = true;

    const points = [...pointByStep.entries()]
      .sort(([left], [right]) => left - right)
      .map(([step, pointValue]) => ({ step, value: pointValue }));
    lanes.push({
      id: rawLane.id || `automation-${laneIndex + 1}`,
      zoneId: rawLane.zoneId,
      target,
      points,
    });
  });

  return { lanes, repaired };
}

export function normalizeAudioState(rawLayers: unknown, rawZones: unknown): NormalizedAudioState {
  let repaired = false;
  const defaultZones = DEFAULT_SONG_ZONES.map(zone => ({ ...zone }));
  const zones: SongZone[] = [];
  const zoneIds = new Set<string>();

  if (Array.isArray(rawZones)) {
    rawZones.forEach((value, index) => {
      if (!isRecord(value)) {
        repaired = true;
        return;
      }

      const fallback = defaultZones.find(zone => zone.id === value.id) || defaultZones[index] || defaultZones[0];
      let id = typeof value.id === 'string' && value.id.trim()
        ? value.id
        : `zone-recovered-${index + 1}`;
      if (zoneIds.has(id)) {
        const recoveredId = `zone-recovered-${index + 1}`;
        id = recoveredId;
        let suffix = 2;
        while (zoneIds.has(id)) {
          id = `${recoveredId}-${suffix}`;
          suffix += 1;
        }
        repaired = true;
      }
      zoneIds.add(id);

      const zone: SongZone = {
        id,
        name: typeof value.name === 'string' && value.name.trim() ? value.name : fallback.name,
        startStep: Math.max(0, Math.round(numberOr(value.startStep, fallback.startStep))),
        lengthSteps: Math.max(1, Math.round(numberOr(value.lengthSteps, fallback.lengthSteps))),
        color: typeof value.color === 'string' ? value.color : fallback.color
      };
      if (
        zone.id !== value.id
        || zone.name !== value.name
        || zone.startStep !== value.startStep
        || zone.lengthSteps !== value.lengthSteps
        || zone.color !== value.color
      ) repaired = true;
      zones.push(zone);
    });
  } else if (rawZones !== undefined && rawZones !== null) {
    repaired = true;
  }
  if (zones.length === 0) {
    zones.push(...defaultZones);
    if (rawZones !== undefined && rawZones !== null) repaired = true;
  }
  const zoneById = new Map(zones.map(zone => [zone.id, zone]));

  const layers: AudioTrackLayer[] = [];
  const layerIds = new Set<string>();
  const defaultLayers = DEFAULT_AUDIO_LAYERS.map(cloneLayer);

  if (Array.isArray(rawLayers)) {
    rawLayers.forEach((value, index) => {
      if (!isRecord(value)) {
        repaired = true;
        return;
      }

      const fallback = defaultLayers.find(layer => layer.id === value.id) || defaultLayers[index] || defaultLayers[0];
      let id = typeof value.id === 'string' && value.id.trim()
        ? value.id
        : `layer-recovered-${index + 1}`;
      if (layerIds.has(id)) {
        const recoveredId = `layer-recovered-${index + 1}`;
        id = recoveredId;
        let suffix = 2;
        while (layerIds.has(id)) {
          id = `${recoveredId}-${suffix}`;
          suffix += 1;
        }
        repaired = true;
      }
      layerIds.add(id);

      const instrumentValue = isRecord(value.instrument) ? value.instrument : {};
      const envelopeValue = isRecord(instrumentValue.envelope) ? instrumentValue.envelope : {};
      const instrumentType = instrumentValue.type;
      const oscillatorType = instrumentValue.oscillatorType;
      const type: InstrumentType = instrumentType === 'polysynth' || instrumentType === 'monosynth'
        || instrumentType === 'fmsynth' || instrumentType === 'drums' || instrumentType === 'sampler'
        || instrumentType === 'guitar' || instrumentType === 'bass' || instrumentType === 'violin'
        || instrumentType === 'woodwind' || instrumentType === 'brass'
        ? instrumentType
        : fallback.instrument.type;
      const supportsTuning = type === 'guitar' || type === 'bass' || type === 'violin';
      const rawTuning = instrumentValue.tuning;
      const validTuning = Array.isArray(rawTuning)
        && supportsTuning
        && rawTuning.length > 0
        && rawTuning.length <= 7
        && rawTuning.every(pitch => typeof pitch === 'string' && pitchToMidi(pitch) !== null);
      const tuning = validTuning
        ? rawTuning.filter((pitch): pitch is string => typeof pitch === 'string')
        : getDefaultStringTuning(type).length > 0
          ? [...getDefaultStringTuning(type)]
          : undefined;
      const instrument: InstrumentConfig = {
        type,
        oscillatorType: oscillatorType === 'triangle' || oscillatorType === 'sawtooth'
          || oscillatorType === 'square' || oscillatorType === 'sine'
          ? oscillatorType
          : fallback.instrument.oscillatorType,
        ...(supportsTuning && tuning ? { tuning } : {}),
        envelope: {
          attack: Math.max(0, numberOr(envelopeValue.attack, fallback.instrument.envelope.attack)),
          decay: Math.max(0, numberOr(envelopeValue.decay, fallback.instrument.envelope.decay)),
          sustain: Math.max(0, Math.min(1, numberOr(envelopeValue.sustain, fallback.instrument.envelope.sustain))),
          release: Math.max(0, numberOr(envelopeValue.release, fallback.instrument.envelope.release))
        }
      };

      const { chain: fx, repaired: chainRepaired } = normalizeAudioEffectsChain(value.fx, fallback.fx);
      const fxRepaired = !isRecord(value.fx) || chainRepaired;
      const { lanes: automation, repaired: automationRepaired } = normalizeAutomationLanes(
        value.automation,
        zones,
      );

      const zoneNotes: Record<string, MidiNote[]> = {};
      if (isRecord(value.zoneNotes)) {
        Object.entries(value.zoneNotes).forEach(([zoneId, rawNotes]) => {
          if (!Array.isArray(rawNotes)) {
            repaired = true;
            return;
          }
          const validNotes = rawNotes.filter((note): note is MidiNote => {
            const valid = isMidiNote(note);
            if (!valid) repaired = true;
            return valid;
          });
          const steps = zoneById.get(zoneId)?.lengthSteps
            ?? validNotes.reduce((max, note) => Math.max(max, note.step + note.duration), 1);
          const normalizedNotes = normalizeMidiNotes(validNotes, steps, type);
          if (
            normalizedNotes.length !== validNotes.length
            || normalizedNotes.some((note, noteIndex) =>
              note.step !== validNotes[noteIndex].step
              || note.duration !== validNotes[noteIndex].duration
              || note.velocity !== validNotes[noteIndex].velocity,
            )
          ) repaired = true;
          zoneNotes[zoneId] = normalizedNotes;
        });
      } else if (value.zoneNotes !== undefined) {
        repaired = true;
      }

      const layer: AudioTrackLayer = {
        id,
        name: typeof value.name === 'string' && value.name.trim() ? value.name : fallback.name,
        color: typeof value.color === 'string' ? value.color : fallback.color,
        key: typeof value.key === 'string' && ROOT_NOTES.includes(value.key) ? value.key : null,
        scale: typeof value.scale === 'string' && Object.prototype.hasOwnProperty.call(MUSICAL_SCALES, value.scale)
          ? value.scale
          : null,
        muted: typeof value.muted === 'boolean' ? value.muted : fallback.muted,
        solo: typeof value.solo === 'boolean' ? value.solo : fallback.solo,
        volume: Math.max(-60, Math.min(6, numberOr(value.volume, fallback.volume))),
        pan: Math.max(-1, Math.min(1, numberOr(value.pan, fallback.pan))),
        instrument,
        fx,
        zoneNotes,
        automation
      };
      if (
        layer.id !== value.id
        || layer.name !== value.name
        || layer.color !== value.color
        || (value.key !== undefined && layer.key !== value.key)
        || (value.scale !== undefined && layer.scale !== value.scale)
        || layer.muted !== value.muted
        || layer.solo !== value.solo
        || layer.volume !== value.volume
        || layer.pan !== value.pan
        || !isRecord(value.instrument)
        || (instrumentValue.type !== undefined && type !== instrumentValue.type)
        || (rawTuning !== undefined && (!validTuning || !supportsTuning))
        || fxRepaired
        || automationRepaired
        || !isRecord(value.zoneNotes)
      ) repaired = true;
      layers.push(layer);
    });
  } else if (rawLayers !== undefined && rawLayers !== null) {
    repaired = true;
  }
  if (layers.length === 0) {
    layers.push(...defaultLayers);
    if (rawLayers !== undefined && rawLayers !== null) repaired = true;
  }

  return { layers, zones, repaired };
}
