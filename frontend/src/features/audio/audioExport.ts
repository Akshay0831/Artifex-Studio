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

function encodeVariableLength(value: number): number[] {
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
  const events: MidiEvent[] = [];
  const microsecondsPerQuarter = Math.round(60_000_000 / Math.max(1, bpm));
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

  notes.forEach(note => {
    if (note.step >= zoneLength) return;
    const pitch = pitchToMidi(note.note);
    if (pitch === null) {
      throw new Error(`Cannot export invalid MIDI pitch: ${note.note}`);
    }
    const startTick = Math.max(0, Math.round(note.step)) * 120;
    const endTick = startTick + Math.max(1, Math.round(note.duration)) * 120;
    const velocity = Math.max(1, Math.min(127, Math.round(note.velocity * 127)));
    events.push({ tick: endTick, order: 1, bytes: [0x80, pitch, 0] });
    events.push({ tick: startTick, order: 2, bytes: [0x90, pitch, velocity] });
  });

  events.sort((left, right) => left.tick - right.tick || left.order - right.order);
  const track: number[] = [];
  let previousTick = 0;
  events.forEach(event => {
    track.push(...encodeVariableLength(event.tick - previousTick), ...event.bytes);
    previousTick = event.tick;
  });
  track.push(0x00, 0xff, 0x2f, 0x00);
  return track;
}

export function encodeMidiFile(notes: MidiNote[], bpm: number, zoneLength: number): Uint8Array {
  const track = encodeMidiTrack(notes, bpm, zoneLength);
  const bytes: number[] = [];
  writeAscii(bytes, 'MThd');
  bytes.push(0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00, 0x01, 0x01, 0xe0);
  writeAscii(bytes, 'MTrk');
  bytes.push(
    (track.length >>> 24) & 0xff,
    (track.length >>> 16) & 0xff,
    (track.length >>> 8) & 0xff,
    track.length & 0xff,
    ...track,
  );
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

export function encodeWav(audioBuffer: AudioBuffer): ArrayBuffer {
  const channels = audioBuffer.numberOfChannels;
  const frames = audioBuffer.length;
  const dataLength = frames * channels * 2;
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
  view.setUint32(24, audioBuffer.sampleRate, true);
  view.setUint32(28, audioBuffer.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, dataLength, true);

  const channelData = Array.from({ length: channels }, (_, channel) =>
    audioBuffer.getChannelData(channel),
  );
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
  const stepDuration = 15 / Math.max(1, bpm);
  const sectionDuration = Math.max(1, zone.lengthSteps) * stepDuration;
  const tailDuration = Math.max(2, layer.fx.reverb.enabled ? layer.fx.reverb.decay + 1 : 2);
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
    const notes = layer.zoneNotes[zone.id] ?? [];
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
        const duration = Math.max(0.01, note.duration * stepDuration);
        const time = note.step * stepDuration;
        if (synth instanceof Tone.NoiseSynth) {
          synth.triggerAttackRelease(duration, time, note.velocity || 0.8);
        } else if (synth instanceof Tone.MembraneSynth && voice) {
          const midi = pitchToMidi(voice.pitch);
          const transpose = getAudioAutomationValue(pitchLane, note.step, 0);
          const pitch = midi === null || transpose === 0
            ? voice.pitch
            : 440 * Math.pow(2, (midi - 69 + transpose) / 12);
          synth.triggerAttackRelease(pitch, duration, time, note.velocity || 0.9);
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
        synth.triggerAttackRelease(
          pitch,
          Math.max(0.01, note.duration * stepDuration),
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
