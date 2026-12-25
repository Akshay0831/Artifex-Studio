import * as Tone from 'tone';
import {
  AUDIO_AUTOMATION_TARGETS,
  AudioAutomationLane,
  AudioAutomationTarget,
  AudioTrackLayer,
  DRUM_VOICES,
  getAudioAutomationBaseValue,
  getAudioAutomationValue,
  MidiNote,
  pitchToMidi,
  SongZone,
} from './types';

interface MidiEvent {
  tick: number;
  order: number;
  bytes: number[];
}

const MIDI_TICKS_PER_STEP = 120;
const MIDI_MAX_VARIABLE_LENGTH = 0x0fffffff;
const MIDI_MAX_TEMPO = 0xffffff;

function encodeVariableLength(value: number): number[] {
  if (
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > MIDI_MAX_VARIABLE_LENGTH
  ) {
    throw new RangeError('MIDI event delta is outside the standard variable-length range.');
  }
  const bytes = [value & 0x7f];
  while (value > 0x7f) {
    value = Math.floor(value / 128);
    bytes.push((value & 0x7f) | 0x80);
  }
  bytes.reverse();
  return bytes;
}

function writeAscii(target: number[], value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    target.push(value.charCodeAt(index));
  }
}

function encodeMidiTrack(notes: MidiNote[], bpm: number, zoneLength: number): number[] {
  if (!Array.isArray(notes)) {
    throw new TypeError('MIDI notes must be provided as an array.');
  }
  if (!Number.isFinite(bpm) || bpm <= 0) {
    throw new RangeError('MIDI tempo must be a finite positive BPM value.');
  }
  if (!Number.isSafeInteger(zoneLength) || zoneLength < 1) {
    throw new RangeError('MIDI zone length must be a positive safe integer.');
  }

  const events: MidiEvent[] = [];
  const microsecondsPerQuarter = Math.round(60_000_000 / bpm);
  if (microsecondsPerQuarter < 1 || microsecondsPerQuarter > MIDI_MAX_TEMPO) {
    throw new RangeError('MIDI tempo cannot be represented by the standard tempo event.');
  }
  events.push({
    tick: 0,
    order: 0,
    bytes: [
      0xff, 0x51, 0x03,
      (microsecondsPerQuarter >> 16) & 0xff,
      (microsecondsPerQuarter >> 8) & 0xff,
      microsecondsPerQuarter & 0xff,
    ],
  });

  for (const note of notes) {
    if (
      !note ||
      typeof note !== 'object' ||
      typeof note.note !== 'string' ||
      !Number.isSafeInteger(note.step) ||
      note.step < 0 ||
      !Number.isSafeInteger(note.duration) ||
      note.duration < 1 ||
      !Number.isFinite(note.velocity) ||
      note.velocity < 0 ||
      note.velocity > 1
    ) {
      throw new RangeError('MIDI note contains an invalid step, duration, or velocity.');
    }
    if (note.step >= zoneLength) continue;
    const pitch = pitchToMidi(note.note);
    if (pitch === null) {
      throw new Error(`Cannot export invalid MIDI pitch: ${note.note}`);
    }
    const startTick = note.step * MIDI_TICKS_PER_STEP;
    const endTick = (note.step + Math.min(note.duration, zoneLength - note.step))
      * MIDI_TICKS_PER_STEP;
    if (!Number.isSafeInteger(startTick) || !Number.isSafeInteger(endTick)) {
      throw new RangeError('MIDI note position exceeds the safe tick range.');
    }
    const velocity = Math.max(1, Math.min(127, Math.round(note.velocity * 127)));
    events.push({ tick: endTick, order: 1, bytes: [0x80, pitch, 0] });
    events.push({ tick: startTick, order: 2, bytes: [0x90, pitch, velocity] });
  }

  events.sort((left, right) => left.tick - right.tick || left.order - right.order);
  const track: number[] = [];
  let previousTick = 0;
  for (const event of events) {
    for (const byte of encodeVariableLength(event.tick - previousTick)) {
      track.push(byte);
    }
    for (const byte of event.bytes) {
      track.push(byte);
    }
    previousTick = event.tick;
  }
  track.push(0x00, 0xff, 0x2f, 0x00);
  return track;
}

export function encodeMidiFile(notes: MidiNote[], bpm: number, zoneLength: number): Uint8Array {
  const track = encodeMidiTrack(notes, bpm, zoneLength);
  if (track.length > 0xffffffff) {
    throw new RangeError('MIDI track exceeds the standard chunk-size limit.');
  }
  const bytes: number[] = [];
  writeAscii(bytes, 'MThd');
  bytes.push(0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00, 0x01, 0x01, 0xe0);
  writeAscii(bytes, 'MTrk');
  bytes.push(
    (track.length >>> 24) & 0xff,
    (track.length >>> 16) & 0xff,
    (track.length >>> 8) & 0xff,
    track.length & 0xff,
  );
  for (const byte of track) bytes.push(byte);
  return new Uint8Array(bytes);
}

export function downloadAudioFile(data: BlobPart, fileName: string, mimeType: string): void {
  const url = URL.createObjectURL(new Blob([data], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type WavAudioBuffer = Pick<
  AudioBuffer,
  'numberOfChannels' | 'length' | 'sampleRate' | 'getChannelData'
>;

export function encodeWav(audioBuffer: WavAudioBuffer): ArrayBuffer {
  const channels = audioBuffer.numberOfChannels;
  const frames = audioBuffer.length;
  const sampleRate = audioBuffer.sampleRate;
  const bytesPerSample = 2;
  const maxUint32 = 0xffffffff;

  if (!Number.isSafeInteger(channels) || channels < 1 || channels * bytesPerSample > 0xffff) {
    throw new RangeError('WAV channel count cannot be represented by PCM format fields.');
  }
  if (!Number.isSafeInteger(frames) || frames < 1) {
    throw new RangeError('WAV audio must contain at least one complete frame.');
  }
  if (!Number.isSafeInteger(sampleRate) || sampleRate < 1 || sampleRate > maxUint32) {
    throw new RangeError('WAV sample rate must be a positive 32-bit integer.');
  }

  const blockAlign = channels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataLength = frames * blockAlign;
  if (!Number.isSafeInteger(byteRate) || byteRate > maxUint32) {
    throw new RangeError('WAV byte rate exceeds the PCM format limit.');
  }
  if (!Number.isSafeInteger(dataLength) || dataLength > maxUint32 - 36) {
    throw new RangeError('WAV audio exceeds the RIFF chunk-size limit.');
  }

  const channelData = Array.from({ length: channels }, (_, channel) =>
    audioBuffer.getChannelData(channel),
  );
  for (let channel = 0; channel < channels; channel += 1) {
    const samples = channelData[channel];
    if (samples.length !== frames) {
      throw new RangeError(`WAV channel ${channel} does not match the declared frame count.`);
    }
    for (let frame = 0; frame < frames; frame += 1) {
      if (!Number.isFinite(samples[frame])) {
        throw new RangeError(`WAV channel ${channel} contains a non-finite sample at frame ${frame}.`);
      }
    }
  }

  const wav = new ArrayBuffer(44 + dataLength);
  const view = new DataView(wav);
  const writeText = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };

  writeText(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const sample = Math.max(-1, Math.min(1, channelData[channel][frame]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return wav;
}

function scheduleRenderAutomation(
  target: AudioAutomationTarget,
  value: number,
  nextValue: number,
  time: number,
  stepDuration: number,
  nodes: {
    reverb: Tone.Reverb;
    delay: Tone.FeedbackDelay;
    chorus: Tone.Chorus;
    eq: Tone.EQ3;
    distortion: Tone.Distortion;
    compressor: Tone.Compressor;
    channel: Tone.Channel;
    noiseGain: Tone.Gain | null;
  },
): void {
  let param: {
    setValueAtTime: (value: number, time: number) => unknown;
    linearRampToValueAtTime: (value: number, time: number) => unknown;
  } | null = null;
  switch (target) {
    case 'reverb.wet': param = nodes.reverb.wet; break;
    case 'delay.wet': param = nodes.delay.wet; break;
    case 'chorus.wet': param = nodes.chorus.wet; break;
    case 'eq.low': param = nodes.eq.low; break;
    case 'eq.mid': param = nodes.eq.mid; break;
    case 'eq.high': param = nodes.eq.high; break;
    case 'distortion.wet': param = nodes.distortion.wet; break;
    case 'compressor.threshold': param = nodes.compressor.threshold; break;
    case 'compressor.ratio': param = nodes.compressor.ratio; break;
    case 'compressor.attack': param = nodes.compressor.attack; break;
    case 'compressor.release': param = nodes.compressor.release; break;
    case 'noise.gain': param = nodes.noiseGain?.gain ?? null; break;
    case 'track.volume': param = nodes.channel.volume; break;
    case 'track.pan': param = nodes.channel.pan; break;
    case 'pitch.transpose': return;
  }
  if (!param) return;
  param.setValueAtTime(value, time);
  param.linearRampToValueAtTime(nextValue, time + stepDuration);
}

export async function renderTrackZoneAudio(
  layer: AudioTrackLayer,
  zone: SongZone,
  bpm: number,
): Promise<AudioBuffer> {
  if (!Number.isFinite(bpm) || bpm <= 0) {
    throw new RangeError('Audio render tempo must be a finite positive BPM value.');
  }
  if (!Number.isSafeInteger(zone.lengthSteps) || zone.lengthSteps < 1) {
    throw new RangeError('Audio render zone length must be a positive safe integer.');
  }
  if (!Number.isFinite(layer.fx.reverb.decay) || layer.fx.reverb.decay <= 0) {
    throw new RangeError('Audio render reverb decay must be finite and positive.');
  }

  const stepDuration = 15 / bpm;
  const sectionDuration = zone.lengthSteps * stepDuration;
  const hasReverbAutomation = layer.automation?.some(
    lane => lane.zoneId === zone.id &&
      lane.target === 'reverb.wet' &&
      lane.points.some(point => point.step <= zone.lengthSteps && point.value > 0),
  ) ?? false;
  const tailDuration = Math.max(
    2,
    layer.fx.reverb.enabled || hasReverbAutomation ? layer.fx.reverb.decay + 1 : 2,
  );
  if (!Number.isFinite(sectionDuration + tailDuration)) {
    throw new RangeError('Audio render duration exceeds the supported numeric range.');
  }
  const savedNotes = layer.zoneNotes[zone.id];
  if (savedNotes !== undefined && !Array.isArray(savedNotes)) {
    throw new TypeError('Audio render notes must be provided as an array.');
  }
  const notes = savedNotes ?? [];
  for (const note of notes) {
    if (
      !note ||
      typeof note !== 'object' ||
      typeof note.note !== 'string' ||
      !Number.isSafeInteger(note.step) ||
      note.step < 0 ||
      !Number.isSafeInteger(note.duration) ||
      note.duration < 1 ||
      !Number.isFinite(note.velocity) ||
      note.velocity < 0 ||
      note.velocity > 1
    ) {
      throw new RangeError('Audio render contains an invalid MIDI note.');
    }
    if (note.step >= zone.lengthSteps) continue;
    if (layer.instrument.type === 'drums') {
      const voice = DRUM_VOICES.find(item =>
        item.id === note.drumId || (!note.drumId && item.pitch === note.note),
      );
      if (!voice) throw new Error(`Cannot render invalid drum voice: ${note.drumId ?? note.note}`);
    } else if (pitchToMidi(note.note) === null) {
      throw new Error(`Cannot render invalid MIDI pitch: ${note.note}`);
    }
  }

  const rendered = await Tone.Offline(async () => {
    const channel = new Tone.Channel({
      volume: layer.muted ? -Infinity : layer.volume,
      pan: layer.pan,
    });
    const eq = new Tone.EQ3(
      layer.fx.eq.enabled ? layer.fx.eq.low : 0,
      layer.fx.eq.enabled ? layer.fx.eq.mid : 0,
      layer.fx.eq.enabled ? layer.fx.eq.high : 0,
    );
    const reverb = new Tone.Reverb({
      decay: Math.max(0.1, layer.fx.reverb.decay),
      wet: layer.fx.reverb.enabled ? layer.fx.reverb.wet : 0,
    });
    await reverb.ready;
    const delay = new Tone.FeedbackDelay({
      delayTime: layer.fx.delay.time,
      feedback: layer.fx.delay.feedback,
      wet: layer.fx.delay.enabled ? layer.fx.delay.wet : 0,
    });
    const distortion = new Tone.Distortion({
      distortion: layer.fx.distortion.drive,
      wet: layer.fx.distortion.enabled ? 1 : 0,
    });
    const chorus = new Tone.Chorus({
      frequency: layer.fx.chorus.frequency,
      depth: layer.fx.chorus.depth,
      wet: layer.fx.chorus.enabled ? layer.fx.chorus.wet : 0,
    }).start();
    const compressor = new Tone.Compressor({
      threshold: layer.fx.compressor.threshold,
      ratio: layer.fx.compressor.enabled ? layer.fx.compressor.ratio : 1,
      attack: layer.fx.compressor.attack,
      release: layer.fx.compressor.release,
      knee: layer.fx.compressor.knee,
    });
    const chain = [distortion, chorus, eq, delay, reverb, compressor, channel, Tone.getDestination()];
    const noiseLane = layer.automation?.find(
      lane => lane.zoneId === zone.id && lane.target === 'noise.gain',
    );
    const noise = noiseLane ? new Tone.Noise('white') : null;
    const noiseGain = noiseLane ? new Tone.Gain(0) : null;
    if (noise && noiseGain) {
      noise.connect(noiseGain);
      noiseGain.chain(...chain);
      noise.start(0);
    }

    const renderNodes = { reverb, delay, chorus, eq, distortion, compressor, channel, noiseGain };
    const lanes = layer.automation?.filter(lane => lane.zoneId === zone.id) ?? [];
    for (let targetIndex = 0; targetIndex < AUDIO_AUTOMATION_TARGETS.length; targetIndex += 1) {
      const target = AUDIO_AUTOMATION_TARGETS[targetIndex];
      let lane: AudioAutomationLane | undefined;
      for (let laneIndex = 0; laneIndex < lanes.length; laneIndex += 1) {
        if (lanes[laneIndex].target === target) {
          lane = lanes[laneIndex];
          break;
        }
      }
      if (!lane) continue;
      const baseValue = getAudioAutomationBaseValue(layer, target);
      for (let step = 0; step < zone.lengthSteps; step += 1) {
        scheduleRenderAutomation(
          target,
          getAudioAutomationValue(lane, step, baseValue),
          getAudioAutomationValue(lane, step + 1, baseValue),
          step * stepDuration,
          stepDuration,
          renderNodes,
        );
      }
    }

    const pitchLane = lanes.find(lane => lane.target === 'pitch.transpose');
    if (layer.instrument.type === 'drums') {
      const drumSynths = new Map<string, Tone.NoiseSynth | Tone.MembraneSynth>();
      DRUM_VOICES.forEach(voice => {
        const drumSynth = voice.kind === 'noise'
          ? new Tone.NoiseSynth({
            noise: { type: 'white' },
            envelope: { attack: 0.001, decay: 0.12, sustain: 0, release: 0.01 },
          })
          : new Tone.MembraneSynth({
            pitchDecay: 0.05,
            octaves: 4,
            oscillator: { type: 'sine' },
            envelope: { attack: 0.001, decay: 0.25, sustain: 0.01, release: 0.08 },
          });
        drumSynth.chain(...chain);
        drumSynths.set(voice.id, drumSynth);
      });
      notes.forEach(note => {
        if (note.step >= zone.lengthSteps) return;
        const voice = DRUM_VOICES.find(item =>
          item.id === note.drumId || (!note.drumId && item.pitch === note.note),
        );
        const synth = voice ? drumSynths.get(voice.id) : undefined;
        const durationSteps = Math.min(note.duration, zone.lengthSteps - note.step);
        const time = note.step * stepDuration;
        if (synth instanceof Tone.NoiseSynth) {
          synth.triggerAttackRelease(
            Math.max(0.01, durationSteps * stepDuration),
            time,
            note.velocity || 0.8,
          );
        } else if (synth instanceof Tone.MembraneSynth && voice) {
          const midi = pitchToMidi(voice.pitch);
          const transpose = getAudioAutomationValue(pitchLane, note.step, 0);
          const pitch = midi === null || transpose === 0
            ? voice.pitch
            : 440 * Math.pow(2, (midi - 69 + transpose) / 12);
          synth.triggerAttackRelease(
            pitch,
            Math.max(0.01, durationSteps * stepDuration),
            time,
            note.velocity || 0.9,
          );
        }
      });
    } else {
      const synth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: layer.instrument.oscillatorType },
        envelope: layer.instrument.envelope,
      });
      synth.chain(...chain);
      notes.forEach(note => {
        if (note.step >= zone.lengthSteps) return;
        const midi = pitchToMidi(note.note);
        if (midi === null) throw new Error(`Cannot render invalid MIDI pitch: ${note.note}`);
        const transpose = getAudioAutomationValue(pitchLane, note.step, 0);
        const pitch = transpose === 0
          ? note.note
          : 440 * Math.pow(2, (midi - 69 + transpose) / 12);
        const durationSteps = Math.min(note.duration, zone.lengthSteps - note.step);
        synth.triggerAttackRelease(
          pitch,
          Math.max(0.01, durationSteps * stepDuration),
          note.step * stepDuration,
          note.velocity || 0.8,
        );
      });
    }
  }, sectionDuration + tailDuration, 2);

  const audioBuffer = rendered.get();
  if (!audioBuffer) throw new Error('Offline audio rendering returned no audio buffer.');
  return audioBuffer;
}
