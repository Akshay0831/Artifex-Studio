import { useState, useCallback, useRef, useEffect } from 'react';
import * as Tone from 'tone';
import {
  AUDIO_AUTOMATION_TARGETS,
  AudioAutomationTarget,
  AudioEffectsChain,
  AudioTrackLayer,
  DEFAULT_MASTER_FX_CHAIN,
  DRUM_VOICES,
  getAudioAutomationBaseValue,
  getAudioAutomationValue,
  pitchToMidi,
  SongZone,
  type DrumVoiceId,
} from '../types';

interface TrackNodes {
  channel: Tone.Channel;
  eq: Tone.EQ3;
  reverb: Tone.Reverb;
  delay: Tone.FeedbackDelay;
  distortion: Tone.Distortion;
  chorus: Tone.Chorus;
  compressor: Tone.Compressor;
  noise: Tone.Noise | null;
  noiseGain: Tone.Gain | null;
  synth: Tone.PolySynth | null;
  drumSynths: Map<DrumVoiceId, Tone.NoiseSynth | Tone.MembraneSynth>;
  meter: Tone.Meter;
}

interface MasterNodes {
  input: Tone.Gain;
  eq: Tone.EQ3;
  reverb: Tone.Reverb;
  delay: Tone.FeedbackDelay;
  distortion: Tone.Distortion;
  chorus: Tone.Chorus;
  compressor: Tone.Compressor;
  limiter: Tone.Limiter;
  meter: Tone.Meter;
}

function scheduleAutomationValue(
  nodes: TrackNodes,
  target: AudioAutomationTarget,
  value: number,
  nextValue: number,
  time: number,
  stepDuration: number,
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

export const useAudioEngine = (
  initialBpm: number = 120,
  masterFx: AudioEffectsChain = DEFAULT_MASTER_FX_CHAIN,
) => {
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentStep, setCurrentStep] = useState<number>(0);
  const [activeZoneIndex, setActiveZoneIndex] = useState<number>(0);
  const [loopCurrentZoneOnly, setLoopCurrentZoneOnly] = useState<boolean>(true);
  const [masterMeter, setMasterMeter] = useState<Tone.Meter | null>(null);
  const trackNodesMap = useRef<Map<string, TrackNodes>>(new Map());
  const masterNodesRef = useRef<MasterNodes | null>(null);
  const repeatIdRef = useRef<number | null>(null);

  const updateMasterNodes = useCallback((fx: AudioEffectsChain) => {
    const nodes = masterNodesRef.current;
    if (!nodes) return;
    nodes.eq.low.value = fx.eq.enabled ? fx.eq.low : 0;
    nodes.eq.mid.value = fx.eq.enabled ? fx.eq.mid : 0;
    nodes.eq.high.value = fx.eq.enabled ? fx.eq.high : 0;
    nodes.reverb.decay = Math.max(0.1, fx.reverb.decay);
    nodes.reverb.wet.value = fx.reverb.enabled ? fx.reverb.wet : 0;
    nodes.delay.set({ delayTime: fx.delay.time });
    nodes.delay.feedback.value = fx.delay.feedback;
    nodes.delay.wet.value = fx.delay.enabled ? fx.delay.wet : 0;
    nodes.distortion.distortion = fx.distortion.enabled ? fx.distortion.drive : 0;
    nodes.chorus.frequency.value = fx.chorus.frequency;
    nodes.chorus.depth = fx.chorus.depth;
    nodes.chorus.wet.value = fx.chorus.enabled ? fx.chorus.wet : 0;
    nodes.compressor.threshold.value = fx.compressor.threshold;
    nodes.compressor.ratio.value = fx.compressor.enabled ? fx.compressor.ratio : 1;
    nodes.compressor.attack.value = fx.compressor.attack;
    nodes.compressor.release.value = fx.compressor.release;
    nodes.compressor.knee.value = fx.compressor.knee;
  }, []);

  useEffect(() => {
    if (!masterNodesRef.current) {
      const input = new Tone.Gain();
      const eq = new Tone.EQ3(0, 0, 0);
      const reverb = new Tone.Reverb({ decay: 2, wet: 0 });
      const delay = new Tone.FeedbackDelay({ delayTime: '8n', feedback: 0, wet: 0 });
      const distortion = new Tone.Distortion({ distortion: 0 });
      const chorus = new Tone.Chorus({ frequency: 1.5, depth: 0.5, wet: 0 }).start();
      const compressor = new Tone.Compressor({ threshold: -14, ratio: 3.5 });
      const limiter = new Tone.Limiter(-0.5);
      const meter = new Tone.Meter({ normalRange: true });
      input.chain(distortion, chorus, eq, delay, reverb, compressor, limiter, meter, Tone.getDestination());
      masterNodesRef.current = {
        input, eq, reverb, delay, distortion, chorus, compressor, limiter, meter
      };
      setMasterMeter(meter);
    }

    const trackNodes = trackNodesMap.current;

    return () => {
      if (repeatIdRef.current !== null) {
        Tone.getTransport().clear(repeatIdRef.current);
      }
      trackNodes.forEach(nodes => {
        nodes.synth?.dispose();
        nodes.drumSynths.forEach(synth => synth.dispose());
        nodes.noise?.stop();
        nodes.noise?.dispose();
        nodes.noiseGain?.dispose();
        nodes.distortion.dispose();
        nodes.chorus.dispose();
        nodes.compressor.dispose();
        nodes.eq.dispose();
        nodes.delay.dispose();
        nodes.reverb.dispose();
        nodes.channel.dispose();
        nodes.meter.dispose();
      });
      trackNodes.clear();
      const masterNodes = masterNodesRef.current;
      if (masterNodes) {
        masterNodes.input.dispose();
        masterNodes.distortion.dispose();
        masterNodes.chorus.dispose();
        masterNodes.eq.dispose();
        masterNodes.delay.dispose();
        masterNodes.reverb.dispose();
        masterNodes.compressor.dispose();
        masterNodes.limiter.dispose();
        masterNodes.meter.dispose();
        masterNodesRef.current = null;
        setMasterMeter(null);
      }
    };
  }, []);

  useEffect(() => {
    Tone.getTransport().bpm.value = initialBpm;
  }, [initialBpm]);

  useEffect(() => {
    updateMasterNodes(masterFx);
  }, [masterFx, updateMasterNodes]);

  // Setup or update audio nodes for a layer
  const initOrUpdateLayerNodes = useCallback((layer: AudioTrackLayer) => {
    let nodes = trackNodesMap.current.get(layer.id);
    if (!nodes) {
      const channel = new Tone.Channel({
        volume: layer.muted ? -Infinity : layer.volume,
        pan: layer.pan
      });
      const meter = new Tone.Meter({ normalRange: true });
      const eq = new Tone.EQ3(
        layer.fx.eq.enabled ? layer.fx.eq.low : 0,
        layer.fx.eq.enabled ? layer.fx.eq.mid : 0,
        layer.fx.eq.enabled ? layer.fx.eq.high : 0,
      );
      const reverb = new Tone.Reverb({ decay: layer.fx.reverb.decay, wet: layer.fx.reverb.enabled ? layer.fx.reverb.wet : 0 });
      const delay = new Tone.FeedbackDelay({ delayTime: layer.fx.delay.time, feedback: layer.fx.delay.feedback, wet: layer.fx.delay.enabled ? layer.fx.delay.wet : 0 });
      const distortion = new Tone.Distortion({ distortion: layer.fx.distortion.enabled ? layer.fx.distortion.drive : 0 });
      const chorusFx = layer.fx.chorus ?? { frequency: 1.5, depth: 0.5, wet: 0, enabled: false };
      const chorus = new Tone.Chorus({ frequency: chorusFx.frequency, depth: chorusFx.depth, wet: chorusFx.enabled ? chorusFx.wet : 0 }).start();
      const compressor = new Tone.Compressor({
        threshold: layer.fx.compressor.threshold,
        ratio: layer.fx.compressor.enabled ? layer.fx.compressor.ratio : 1,
        attack: layer.fx.compressor.attack,
        release: layer.fx.compressor.release,
        knee: layer.fx.compressor.knee,
      });

      const synth = layer.instrument.type === 'drums'
        ? null
        : new Tone.PolySynth(Tone.Synth, {
          oscillator: { type: layer.instrument.oscillatorType },
          envelope: layer.instrument.envelope
        });
      const drumSynths = new Map<DrumVoiceId, Tone.NoiseSynth | Tone.MembraneSynth>();

      // Chain: Synth -> Distortion -> Chorus -> EQ -> Delay -> Reverb -> Channel -> Meter -> Destination
      const effectsChain = [
        distortion,
        chorus,
        eq,
        delay,
        reverb,
        compressor,
        channel,
        meter,
        masterNodesRef.current?.input ?? Tone.getDestination(),
      ];
      const hasNoiseAutomation = layer.automation?.some(lane => lane.target === 'noise.gain') ?? false;
      const noise = hasNoiseAutomation ? new Tone.Noise('white') : null;
      const noiseGain = hasNoiseAutomation ? new Tone.Gain(0) : null;
      if (noise && noiseGain) {
        noise.connect(noiseGain);
        noiseGain.chain(...effectsChain);
        noise.start();
      }
      if (synth) synth.chain(...effectsChain);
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
        drumSynth.chain(...effectsChain);
        drumSynths.set(voice.id, drumSynth);
      });

      nodes = {
        channel, eq, reverb, delay, distortion, chorus, compressor,
        noise, noiseGain, synth, drumSynths, meter,
      };
      trackNodesMap.current.set(layer.id, nodes);
    } else {
      // Update parameters in real time
      nodes.channel.volume.value = layer.muted ? -Infinity : layer.volume;
      nodes.channel.pan.value = layer.pan;
      nodes.eq.low.value = layer.fx.eq.enabled ? layer.fx.eq.low : 0;
      nodes.eq.mid.value = layer.fx.eq.enabled ? layer.fx.eq.mid : 0;
      nodes.eq.high.value = layer.fx.eq.enabled ? layer.fx.eq.high : 0;
      nodes.reverb.decay = Math.max(0.1, layer.fx.reverb.decay);
      nodes.reverb.wet.value = layer.fx.reverb.enabled ? layer.fx.reverb.wet : 0;
      nodes.delay.set({ delayTime: layer.fx.delay.time });
      nodes.delay.feedback.value = layer.fx.delay.feedback;
      nodes.delay.wet.value = layer.fx.delay.enabled ? layer.fx.delay.wet : 0;
      nodes.distortion.distortion = layer.fx.distortion.drive;
      nodes.distortion.wet.value = layer.fx.distortion.enabled ? 1 : 0;
      if (layer.fx.chorus) {
        nodes.chorus.frequency.value = layer.fx.chorus.frequency;
        nodes.chorus.depth = layer.fx.chorus.depth;
        nodes.chorus.wet.value = layer.fx.chorus.enabled ? layer.fx.chorus.wet : 0;
      }
      nodes.compressor.threshold.value = layer.fx.compressor.threshold;
      nodes.compressor.ratio.value = layer.fx.compressor.enabled ? layer.fx.compressor.ratio : 1;
      nodes.compressor.attack.value = layer.fx.compressor.attack;
      nodes.compressor.release.value = layer.fx.compressor.release;
      nodes.compressor.knee.value = layer.fx.compressor.knee;

      const hasNoiseAutomation = layer.automation?.some(lane => lane.target === 'noise.gain') ?? false;
      if (hasNoiseAutomation && !nodes.noise && !nodes.noiseGain) {
        nodes.noise = new Tone.Noise('white');
        nodes.noiseGain = new Tone.Gain(0);
        nodes.noise.connect(nodes.noiseGain);
        nodes.noiseGain.chain(
          nodes.distortion,
          nodes.chorus,
          nodes.eq,
          nodes.delay,
          nodes.reverb,
          nodes.compressor,
          nodes.channel,
          nodes.meter,
          masterNodesRef.current?.input ?? Tone.getDestination(),
        );
        nodes.noise.start();
      } else if (!hasNoiseAutomation && nodes.noise && nodes.noiseGain) {
        nodes.noise.stop();
        nodes.noise.dispose();
        nodes.noiseGain.dispose();
        nodes.noise = null;
        nodes.noiseGain = null;
      }
    }
  }, []);

  // Audition a note for a specific layer
  const playAuditionNote = useCallback(async (
    layer: AudioTrackLayer,
    pitch: string,
    drumId?: DrumVoiceId,
  ) => {
    if (Tone.getContext().state !== 'running') {
      await Tone.start();
    }
    initOrUpdateLayerNodes(layer);
    const nodes = trackNodesMap.current.get(layer.id);
    if (nodes) {
      if (layer.instrument.type === 'drums') {
        const voice = DRUM_VOICES.find(item => item.id === drumId || item.pitch === pitch);
        const drumSynth = voice ? nodes.drumSynths.get(voice.id) : undefined;
        if (drumSynth instanceof Tone.NoiseSynth) {
          drumSynth.triggerAttackRelease('16n');
        } else if (drumSynth instanceof Tone.MembraneSynth && voice) {
          drumSynth.triggerAttackRelease(voice.pitch, '16n');
        }
      } else if (nodes.synth) {
        nodes.synth.triggerAttackRelease(pitch, '16n');
      }
    }
  }, [initOrUpdateLayerNodes]);

  // Toggle playback for layers and zones
  const togglePlay = useCallback(async (
    layers: AudioTrackLayer[],
    zones: SongZone[],
    activeZoneId: string
  ) => {
    if (Tone.getContext().state !== 'running') {
      await Tone.start();
    }

    const transport = Tone.getTransport();

    if (isPlaying) {
      transport.stop();
      if (repeatIdRef.current !== null) {
        transport.clear(repeatIdRef.current);
        repeatIdRef.current = null;
      }
      setIsPlaying(false);
      setCurrentStep(0);
      return;
    }

    // Ensure all layer audio nodes are initialized
    layers.forEach(layer => initOrUpdateLayerNodes(layer));

    const activeZone = zones.find(z => z.id === activeZoneId) || zones[0];
    const songEndStep = zones.reduce(
      (end, zone) => Math.max(end, zone.startStep + zone.lengthSteps),
      0,
    );
    const loopStartStep = activeZone.startStep;
    const loopEndStep = activeZone.startStep + activeZone.lengthSteps;

    let stepCounter = loopCurrentZoneOnly ? loopStartStep : 0;
    repeatIdRef.current = transport.scheduleRepeat((time) => {
      const globalStep = stepCounter;
      setCurrentStep(globalStep);
      const stepDuration = 15 / Tone.getTransport().bpm.value;
      const activeZones = loopCurrentZoneOnly
        ? [activeZone]
        : zones.filter(zone =>
            globalStep >= zone.startStep &&
            globalStep < zone.startStep + zone.lengthSteps
          );
      const currentZoneIdx = zones.findIndex(zone => activeZones.some(active => active.id === zone.id));
      if (currentZoneIdx >= 0) setActiveZoneIndex(currentZoneIdx);

      // Trigger notes for each layer
      layers.forEach(layer => {
        if (layer.muted) return;
        const nodes = trackNodesMap.current.get(layer.id);
        if (!nodes) return;
        for (let targetIndex = 0; targetIndex < AUDIO_AUTOMATION_TARGETS.length; targetIndex += 1) {
          const target = AUDIO_AUTOMATION_TARGETS[targetIndex];
          const baseValue = getAudioAutomationBaseValue(layer, target);
          let value = baseValue;
          let nextValue = baseValue;
          for (let zoneIndex = 0; zoneIndex < activeZones.length; zoneIndex += 1) {
            const currentZone = activeZones[zoneIndex];
            const localStep = globalStep - currentZone.startStep;
            const automation = layer.automation;
            if (!automation) continue;
            for (let laneIndex = 0; laneIndex < automation.length; laneIndex += 1) {
              const lane = automation[laneIndex];
              if (lane.zoneId !== currentZone.id || lane.target !== target) continue;
              value = getAudioAutomationValue(lane, localStep, baseValue);
              nextValue = getAudioAutomationValue(lane, localStep + 1, baseValue);
            }
          }
          scheduleAutomationValue(nodes, target, value, nextValue, time, stepDuration);
        }
        activeZones.forEach(currentZone => {
          const localStep = globalStep - currentZone.startStep;
          const zoneNotes = layer.zoneNotes[currentZone.id] || [];
          const notesOnStep = zoneNotes.filter(n => n.step === localStep);
          let pitchTranspose = 0;
          for (let laneIndex = 0; laneIndex < (layer.automation?.length ?? 0); laneIndex += 1) {
            const lane = layer.automation?.[laneIndex];
            if (lane?.zoneId === currentZone.id && lane.target === 'pitch.transpose') {
              pitchTranspose = getAudioAutomationValue(lane, localStep, 0);
            }
          }
          notesOnStep.forEach(n => {
            const dur = n.duration === 1 ? '16n'
              : n.duration === 2 ? '8n'
              : n.duration === 4 ? '4n'
              : n.duration === 8 ? '2n'
              : n.duration >= 16 ? '1m'
              : `${n.duration * 0.125}s`;

            if (layer.instrument.type === 'drums') {
              const voice = DRUM_VOICES.find(item =>
                item.id === n.drumId || (!n.drumId && item.pitch === n.note),
              );
              const drumSynth = voice ? nodes.drumSynths.get(voice.id) : undefined;
              if (drumSynth instanceof Tone.NoiseSynth) {
                drumSynth.triggerAttackRelease(dur, time, n.velocity || 0.8);
              } else if (drumSynth instanceof Tone.MembraneSynth && voice) {
                const drumMidi = pitchToMidi(voice.pitch);
                const drumPitch = drumMidi === null || pitchTranspose === 0
                  ? voice.pitch
                  : 440 * Math.pow(2, (drumMidi - 69 + pitchTranspose) / 12);
                drumSynth.triggerAttackRelease(drumPitch, dur, time, n.velocity || 0.9);
              }
            } else if (nodes.synth) {
              const midiPitch = pitchToMidi(n.note);
              const pitch = midiPitch === null || pitchTranspose === 0
                ? n.note
                : 440 * Math.pow(2, (midiPitch - 69 + pitchTranspose) / 12);
              nodes.synth.triggerAttackRelease(pitch, dur, time, n.velocity || 0.8);
            }
          });
        });
      });

      stepCounter = loopCurrentZoneOnly
        ? (stepCounter + 1 >= loopEndStep ? loopStartStep : stepCounter + 1)
        : (stepCounter + 1 >= songEndStep ? 0 : stepCounter + 1);
    }, '16n');

    transport.start();
    setIsPlaying(true);
  }, [isPlaying, loopCurrentZoneOnly, initOrUpdateLayerNodes]);

  const stop = useCallback(() => {
    const transport = Tone.getTransport();
    transport.stop();
    if (repeatIdRef.current !== null) {
      transport.clear(repeatIdRef.current);
      repeatIdRef.current = null;
    }
    setIsPlaying(false);
    setCurrentStep(0);
  }, []);

  return {
    isPlaying,
    currentStep,
    activeZoneIndex,
    loopCurrentZoneOnly,
    setLoopCurrentZoneOnly,
    togglePlay,
    stop,
    playAuditionNote,
    initOrUpdateLayerNodes,
    masterMeter,
    trackNodesMap: trackNodesMap.current
  };
};
