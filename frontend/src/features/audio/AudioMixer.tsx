import React, { useEffect, useCallback, useState, useRef } from 'react';
import * as Tone from 'tone';
import {
  Play,
  Pause,
  Square,
  Repeat,
  Sliders,
  Music,
  Activity,
  Sparkles,
  Maximize2,
  Minimize2,
  Undo2,
  Redo2,
  Volume2,
  VolumeX,
  Headphones,
} from 'lucide-react';
import * as Y from 'yjs';
import { toast } from 'react-hot-toast';
import { DockWorkspace, type DockLayoutNode } from '../../components/layout/DockWorkspace';
import {
  StudioNativeSelect,
  StudioSegmentedControl,
} from '../../core/ui/Controls';

import { useStudioStore } from '../../core/useStudioStore';
import { useAudioEngine } from './hooks/useAudioEngine';

import {
  AudioTrackLayer,
  AUDIO_AUTOMATION_TARGET_CONFIG,
  AudioStepRange,
  AudioAutomationTarget,
  SongZone,
  MidiNote,
  DEFAULT_AUDIO_LAYERS,
  DEFAULT_SONG_ZONES,
  DEFAULT_FX_CHAIN,
  DEFAULT_MASTER_FX_CHAIN,
  ROOT_NOTES,
  MUSICAL_SCALES,
  INSTRUMENT_OPTIONS,
  getDefaultStringTuning,
  getAudioAutomationBaseValue,
  midiToPitch,
  pitchToMidi,
  normalizeAutomationValue,
  type InstrumentType,
  normalizeAudioEffectsChain,
  normalizeAudioState,
  normalizeMidiNotes
} from './types';
import { useTranslation } from 'react-i18next';
import { registerEditorHistory } from '../../core/KeyboardShortcuts';
import { downloadAudioFile, encodeWav, renderTrackZoneAudio } from './audioExport';

import AudioLayersManager from './AudioLayersManager';
import TrackEffectsInspector from './TrackEffectsInspector';
import PianoRoll from './PianoRoll';
import WaveformDisplay from './WaveformDisplay';
import AiSongRecreator from './AiSongRecreator';
import './audio-editor.css';

const DEFAULT_AUDIO_EDITOR_LAYOUT: DockLayoutNode = {
  kind: 'split',
  axis: 'vertical',
  ratio: 0.55,
  first: { kind: 'panel', panelId: 'arranger' },
  second: { kind: 'panel', panelId: 'track-detail' },
};

const DEFAULT_AUDIO_MIXER_LAYOUT: DockLayoutNode = {
  kind: 'panel',
  panelId: 'arranger',
};

const AUDIO_EDIT_ORIGIN = Symbol('audio-editor');

const formatAutomationValue = (target: AudioAutomationTarget, value: number): string => {
  if (target.endsWith('.wet')) return `${Math.round(value * 100)}%`;
  if (target === 'eq.low' || target === 'eq.mid' || target === 'eq.high'
    || target === 'compressor.threshold') return `${value.toFixed(1)} dB`;
  if (target === 'pitch.transpose') return `${value.toFixed(2)} st`;
  if (target === 'compressor.attack' || target === 'compressor.release') return `${value.toFixed(3)} s`;
  if (target === 'track.volume') return `${value.toFixed(1)} dB`;
  return value.toFixed(2);
};

const normalizeLayerMidiNotes = (
  layer: AudioTrackLayer,
  zones: SongZone[],
): AudioTrackLayer => {
  const zoneById = new Map(zones.map(zone => [zone.id, zone]));
  const zoneNotes = Object.fromEntries(
    Object.entries(layer.zoneNotes).map(([zoneId, notes]) => {
      const stepCount = zoneById.get(zoneId)?.lengthSteps
        ?? notes.reduce((max, note) => Math.max(max, note.step + note.duration), 1);
      return [zoneId, normalizeMidiNotes(notes, stepCount, layer.instrument.type)];
    }),
  );
  return { ...layer, zoneNotes };
};

const normalizeLayersMidiNotes = (
  layers: AudioTrackLayer[],
  zones: SongZone[],
): AudioTrackLayer[] => layers.map(layer => normalizeLayerMidiNotes(layer, zones));

const AudioMixer: React.FC = () => {
  const { t } = useTranslation('audioMixer');
  const { featureMaps } = useStudioStore();
  const yAudio = featureMaps.audio;

  // Song Parameters
  const [bpm, setBpm] = useState<number>(120);
  const [songKey, setSongKey] = useState<string>('D');
  const [songScale, setScale] = useState<string>('Minor');

  // Layers & Zones State
  const [layers, setLayers] = useState<AudioTrackLayer[]>(DEFAULT_AUDIO_LAYERS);
  const [zones, setZones] = useState<SongZone[]>(DEFAULT_SONG_ZONES);
  const [masterFx, setMasterFx] = useState(DEFAULT_MASTER_FX_CHAIN);
  const [renderedAudio, setRenderedAudio] = useState<{
    buffer: AudioBuffer;
    layerId: string;
    zoneId: string;
    bpm: number;
  } | null>(null);
  const [isRenderingAudio, setIsRenderingAudio] = useState(false);
  const [audioHistory, setAudioHistory] = useState({ canUndo: false, canRedo: false });
  const audioUndoManagerRef = useRef<Y.UndoManager | null>(null);
  const [activeLayerId, setActiveLayerId] = useState<string>(DEFAULT_AUDIO_LAYERS[0].id);
  const [selectedLayerIds, setSelectedLayerIds] = useState<string[]>([DEFAULT_AUDIO_LAYERS[0].id]);
  const [activeZoneId, setActiveZoneId] = useState<string>(DEFAULT_SONG_ZONES[0].id);
  const [selectionRange, setSelectionRange] = useState<AudioStepRange>({ startStep: 0, endStep: 31 });
  const [automationTarget, setAutomationTarget] = useState<AudioAutomationTarget>('reverb.wet');
  const [automationValue, setAutomationValue] = useState(0.75);

  // Layout View Tabs
  const [workspaceView, setWorkspaceView] = useState<'arranger' | 'mixer'>('arranger');
  const [activeBottomTab, setActiveBottomTab] = useState<'piano-roll' | 'automation' | 'fx' | 'song-fx' | 'waveform'>('piano-roll');
  const [showAiDrawer, setShowAiDrawer] = useState<boolean>(false);
  const [isFocusMode, setIsFocusMode] = useState<boolean>(false);

  // Web Audio Engine Hook
  const {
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
    trackNodesMap
  } = useAudioEngine(bpm, masterFx);

  const handleSelectLayer = useCallback((layerId: string, extendSelection = false) => {
    setActiveLayerId(layerId);
    setSelectedLayerIds(current => {
      if (!extendSelection) return [layerId];
      const next = current.includes(layerId)
        ? current.filter(id => id !== layerId)
        : [...current, layerId];
      return next.length > 0 ? next : [layerId];
    });
  }, []);

  // Per-track VU meter levels (rAF loop)
  const [vuLevels, setVuLevels] = useState<Record<string, number>>({});
  const [masterLevel, setMasterLevel] = useState<number>(0);
  const vuRafRef = useRef<number | null>(null);
  const hasWarnedAudioRepairRef = useRef(false);

  const transactAudioEdit = useCallback((update: (audio: NonNullable<typeof yAudio>) => void) => {
    if (!yAudio || !yAudio.doc) return;
    yAudio.doc.transact(() => update(yAudio), AUDIO_EDIT_ORIGIN);
  }, [yAudio]);

  useEffect(() => {
    if (!yAudio || !yAudio.doc) return;

    const manager = new Y.UndoManager(yAudio, {
      captureTimeout: 500,
      trackedOrigins: new Set([AUDIO_EDIT_ORIGIN]),
    });
    audioUndoManagerRef.current = manager;
    const updateHistory = () => {
      setAudioHistory({ canUndo: manager.canUndo(), canRedo: manager.canRedo() });
    };
    manager.on('stack-item-added', updateHistory);
    manager.on('stack-item-popped', updateHistory);
    manager.on('stack-cleared', updateHistory);
    updateHistory();

    const unregisterHistory = registerEditorHistory({
      canUndo: () => manager.canUndo(),
      undo: () => { manager.undo(); },
      canRedo: () => manager.canRedo(),
      redo: () => { manager.redo(); },
    });

    return () => {
      unregisterHistory();
      manager.off('stack-item-added', updateHistory);
      manager.off('stack-item-popped', updateHistory);
      manager.off('stack-cleared', updateHistory);
      manager.destroy();
      if (audioUndoManagerRef.current === manager) audioUndoManagerRef.current = null;
    };
  }, [yAudio]);

  // Spacebar play/pause shortcut
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.closest('input, textarea, select, [contenteditable="true"]'))
      ) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay(layers, zones, activeZoneId);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [togglePlay, layers, zones, activeZoneId]);

  // VU meter animation loop — reads Tone.Meter values per track
  useEffect(() => {
    const tick = () => {
      const next: Record<string, number> = {};
      trackNodesMap.forEach((nodes, layerId) => {
        const val = nodes.meter.getValue();
        next[layerId] = typeof val === 'number' ? Math.max(0, Math.min(1, val)) : 0;
      });
      setVuLevels(next);
      // Master meter
      if (masterMeter) {
        const mv = masterMeter.getValue();
        setMasterLevel(typeof mv === 'number' ? Math.max(0, Math.min(1, mv)) : 0);
      }
      vuRafRef.current = requestAnimationFrame(tick);
    };
    vuRafRef.current = requestAnimationFrame(tick);
    return () => {
      if (vuRafRef.current !== null) cancelAnimationFrame(vuRafRef.current);
    };
  }, [trackNodesMap, masterMeter]);

  // Sync state to Yjs
  const syncToYjs = useCallback((newLayers: AudioTrackLayer[], newZones?: SongZone[]) => {
    transactAudioEdit(audio => {
      audio.set('layers', newLayers);
      if (newZones) audio.set('zones', newZones);
    });
  }, [transactAudioEdit]);

  // Sync Yjs to local state on external changes
  useEffect(() => {
    if (!yAudio) return;
    const update = () => {
      const storedBpm = yAudio.get('bpm') as number;
      if (storedBpm && storedBpm !== bpm) {
        setBpm(storedBpm);
        Tone.getTransport().bpm.value = storedBpm;
      }
      const storedKey = yAudio.get('key') as string;
      if (storedKey) setSongKey(storedKey);
      const storedScale = yAudio.get('scale') as string;
      if (storedScale) setScale(storedScale);
      setMasterFx(normalizeAudioEffectsChain(yAudio.get('masterFx'), DEFAULT_MASTER_FX_CHAIN).chain);
      const audioState = normalizeAudioState(yAudio.get('layers'), yAudio.get('zones'));
      setLayers(audioState.layers);
      setZones(audioState.zones);
      if (!audioState.layers.some(layer => layer.id === activeLayerId)) {
        setActiveLayerId(audioState.layers[0].id);
      }
      setSelectedLayerIds(current => {
        const valid = current.filter(id => audioState.layers.some(layer => layer.id === id));
        return valid.length > 0 ? valid : [audioState.layers[0].id];
      });
      if (!audioState.zones.some(zone => zone.id === activeZoneId)) {
        setActiveZoneId(audioState.zones[0].id);
      }
      if (audioState.repaired && !hasWarnedAudioRepairRef.current) {
        hasWarnedAudioRepairRef.current = true;
        toast(
          'Saved audio data needed repair. Invalid values were normalized, and duplicate or overlapping MIDI notes were merged or shortened; edit the affected tracks to save the repaired version.',
          { icon: '⚠️', duration: 7000 }
        );
      }
    };
    yAudio.observe(update);
    update();
    return () => yAudio.unobserve(update);
  }, [yAudio, bpm, activeLayerId, activeZoneId]);

  useEffect(() => {
    if (!isPlaying || loopCurrentZoneOnly) return;
    const playingZone = zones[activeZoneIndex];
    if (playingZone && playingZone.id !== activeZoneId) setActiveZoneId(playingZone.id);
  }, [activeZoneIndex, activeZoneId, isPlaying, loopCurrentZoneOnly, zones]);

  // Active layer and zone objects
  const activeLayer = layers.find(l => l.id === activeLayerId) || layers[0];
  const activeZone = zones.find(z => z.id === activeZoneId) || zones[0];
  const waveformBuffer = renderedAudio?.layerId === activeLayer.id
    && renderedAudio.zoneId === activeZone.id
    && renderedAudio.bpm === bpm
    ? renderedAudio.buffer
    : null;
  const activeZoneStepCount = Math.max(1, Math.round(activeZone.lengthSteps));
  const displayedTimeStep = loopCurrentZoneOnly
    ? Math.max(0, currentStep - activeZone.startStep)
    : currentStep;
  const elapsedSeconds = Math.floor((displayedTimeStep * 15) / bpm);
  const transportTime = `${Math.floor(elapsedSeconds / 60)}:${String(elapsedSeconds % 60).padStart(2, '0')}`;

  const handleRenderSectionWav = async () => {
    if (isPlaying || isRenderingAudio) return;
    setIsRenderingAudio(true);
    try {
      const buffer = await renderTrackZoneAudio(activeLayer, activeZone, bpm);
      setRenderedAudio({
        buffer,
        layerId: activeLayer.id,
        zoneId: activeZone.id,
        bpm,
      });
      const safeName = `${activeLayer.name}-${activeZone.name}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'track-section';
      downloadAudioFile(encodeWav(buffer), `${safeName}.wav`, 'audio/wav');
      toast.success(t('editor.renderSectionWavComplete', {
        track: activeLayer.name,
        section: activeZone.name,
      }));
    } catch (error) {
      toast.error(t('editor.renderSectionWavFailed', {
        reason: error instanceof Error ? error.message : String(error),
      }));
    } finally {
      setIsRenderingAudio(false);
    }
  };

  useEffect(() => {
    const lastStep = activeZoneStepCount - 1;
    setSelectionRange(current => {
      const startStep = Math.min(current.startStep, lastStep);
      const endStep = Math.max(startStep, Math.min(current.endStep, lastStep));
      return startStep === current.startStep && endStep === current.endStep
        ? current
        : { startStep, endStep };
    });
  }, [activeZone.id, activeZoneStepCount]);

  const handleCreateAutomation = () => {
    const startStep = Math.max(0, Math.min(selectionRange.startStep, activeZone.lengthSteps - 1));
    const endStep = Math.max(startStep, Math.min(selectionRange.endStep, activeZone.lengthSteps - 1));
    const rangeLength = endStep - startStep + 1;
    const targetLayers = new Set(selectedLayerIds);
    const nextLayers = layers.map(layer => {
      if (!targetLayers.has(layer.id)) return layer;
      const baseValue = getAudioAutomationBaseValue(layer, automationTarget);
      const nextPoints = rangeLength === 1
        ? [{ step: startStep, value: normalizeAutomationValue(automationTarget, automationValue) }, { step: endStep + 1, value: baseValue }]
        : rangeLength === 2
          ? [{ step: startStep, value: normalizeAutomationValue(automationTarget, automationValue) }, { step: endStep, value: baseValue }]
          : [
              { step: startStep, value: baseValue },
              { step: startStep + 1, value: normalizeAutomationValue(automationTarget, automationValue) },
              { step: endStep - 1, value: normalizeAutomationValue(automationTarget, automationValue) },
              { step: endStep, value: baseValue },
            ];
      const lanes = [...(layer.automation ?? [])];
      const laneIndex = lanes.findIndex(lane =>
        lane.zoneId === activeZone.id && lane.target === automationTarget,
      );
      const existingLane = laneIndex >= 0 ? lanes[laneIndex] : null;
      const pointByStep = new Map<number, number>();
      existingLane?.points
        .filter(point => point.step < startStep || point.step > endStep)
        .forEach(point => pointByStep.set(point.step, point.value));
      nextPoints.forEach(point => pointByStep.set(point.step, point.value));
      const points = [...pointByStep.entries()]
        .sort(([left], [right]) => left - right)
        .map(([step, value]) => ({ step, value }));
      const nextLane = {
        id: existingLane?.id ?? `automation-${activeZone.id}-${automationTarget}`,
        zoneId: activeZone.id,
        target: automationTarget,
        points,
      };
      if (laneIndex >= 0) lanes[laneIndex] = nextLane;
      else lanes.push(nextLane);
      return { ...layer, automation: lanes };
    });
    setLayers(nextLayers);
    setRenderedAudio(null);
    syncToYjs(nextLayers);
    toast.success(t('editor.automation.applied', {
      tracks: targetLayers.size,
      section: activeZone.name,
    }));
  };

  // Update a specific layer
  const handleUpdateLayer = (layerId: string, updates: Partial<AudioTrackLayer>) => {
    const nextLayers = layers.map(l => {
      if (l.id === layerId) {
        let updated = { ...l, ...updates };
        if (updates.zoneNotes !== undefined || updates.instrument !== undefined) {
          updated = normalizeLayerMidiNotes(updated, zones);
        }
        initOrUpdateLayerNodes(updated);
        return updated;
      }
      return l;
    });
    setLayers(nextLayers);
    setRenderedAudio(null);
    syncToYjs(nextLayers);
  };

  const handleTuningChange = (tuning: string[]) => {
    const zoneNotes = Object.fromEntries(
      Object.entries(activeLayer.zoneNotes).map(([zoneId, notes]) => [
        zoneId,
        notes.map(note => {
          if (note.stringIndex === undefined || note.fret === undefined) return note;
          const openPitch = pitchToMidi(tuning[note.stringIndex] ?? '');
          return openPitch === null
            ? note
            : { ...note, note: midiToPitch(openPitch + note.fret) };
        }),
      ]),
    );
    handleUpdateLayer(activeLayer.id, {
      instrument: { ...activeLayer.instrument, tuning },
      zoneNotes,
    });
  };

  // Update notes for active layer and zone
  const handleNotesChange = (newNotes: MidiNote[]) => {
    handleUpdateLayer(activeLayerId, {
      zoneNotes: {
        ...activeLayer.zoneNotes,
        [activeZoneId]: newNotes,
      },
    });
  };

  // Add new Audio Track Layer
  const handleAddLayer = (instrumentType: InstrumentType) => {
    const instrumentPreset = INSTRUMENT_OPTIONS.find(option => option.type === instrumentType);
    if (!instrumentPreset) {
      toast.error('This instrument is not available');
      return;
    }
    const id = `layer-${Date.now()}`;
    const colors = ['#f43f5e', '#818cf8', '#38bdf8', '#10b981', '#f59e0b', '#ec4899', '#a855f7'];
    const color = colors[layers.length % colors.length];
    const instrumentName = t(`editor.instruments.${instrumentType}`);
    let sameInstrumentCount = layers.filter(layer => layer.instrument.type === instrumentType).length + 1;
    let name = `${instrumentName} ${sameInstrumentCount}`;
    while (layers.some(layer => layer.name === name)) {
      sameInstrumentCount += 1;
      name = `${instrumentName} ${sameInstrumentCount}`;
    }
    const tuning = getDefaultStringTuning(instrumentType);

    const newLayer: AudioTrackLayer = {
      id,
      name,
      color,
      muted: false,
      solo: false,
      volume: -3,
      pan: 0,
      instrument: {
        type: instrumentPreset.type,
        oscillatorType: instrumentPreset.oscillatorType,
        ...(tuning.length > 0 ? { tuning: [...tuning] } : {}),
        envelope: { ...instrumentPreset.envelope }
      },
      fx: DEFAULT_FX_CHAIN,
      key: null,
      scale: null,
      zoneNotes: {}
    };

    const nextLayers = [...layers, newLayer];
    setLayers(nextLayers);
    setRenderedAudio(null);
    handleSelectLayer(id);
    syncToYjs(nextLayers);
    initOrUpdateLayerNodes(newLayer);
    toast.success(`${t('tracks.add')}: ${name}`);
  };

  // Delete Audio Track Layer
  const handleDeleteLayer = (layerId: string) => {
    if (layers.length <= 1) {
      toast.error('Cannot delete the last remaining track');
      return;
    }
    const nextLayers = layers.filter(l => l.id !== layerId);
    setLayers(nextLayers);
    setRenderedAudio(null);
    if (activeLayerId === layerId) {
      handleSelectLayer(nextLayers[0].id);
    } else {
      setSelectedLayerIds(current => current.filter(id => id !== layerId));
    }
    syncToYjs(nextLayers);
    toast.success('Track removed');
  };

  // Add Song Zone
  const handleAddZone = () => {
    const zoneNames = ['Intro', 'Verse', 'Chorus', 'Bridge', 'Drop', 'Outro', 'Solo'];
    const nextIdx = zones.length;
    const name = zoneNames[nextIdx % zoneNames.length] || `Section ${nextIdx + 1}`;
    const colors = ['#38bdf8', '#818cf8', '#f43f5e', '#10b981', '#f59e0b', '#ec4899'];
    const nextStartStep = zones.reduce(
      (end, zone) => Math.max(end, zone.startStep + zone.lengthSteps),
      0,
    );
    const newZone: SongZone = {
      id: `zone-${Date.now()}`,
      name,
      startStep: nextStartStep,
      lengthSteps: 32,
      color: colors[zones.length % colors.length]
    };
    const nextZones = [...zones, newZone];
    setZones(nextZones);
    setRenderedAudio(null);
    setActiveZoneId(newZone.id);
    syncToYjs(layers, nextZones);
    toast.success(t('editor.songSectionAdded', { name }));
  };

  // Rename Zone
  const handleRenameZone = (zoneId: string, newName: string) => {
    const nextZones = zones.map(z => z.id === zoneId ? { ...z, name: newName } : z);
    setZones(nextZones);
    setRenderedAudio(null);
    syncToYjs(layers, nextZones);
    toast.success(t('editor.songSectionRenamed', { name: newName }));
  };

  const handleUpdateZones = (nextZones: SongZone[]) => {
    setZones(nextZones);
    setRenderedAudio(null);
    syncToYjs(layers, nextZones);
  };

  const handleUpdateMasterFx = (nextFx: typeof masterFx) => {
    setMasterFx(nextFx);
    transactAudioEdit(audio => audio.set('masterFx', nextFx));
  };

  const handleBpmChange = (nextBpm: number) => {
    setBpm(nextBpm);
    Tone.getTransport().bpm.value = nextBpm;
    transactAudioEdit(audio => audio.set('bpm', nextBpm));
  };

  const handleSongKeyChange = (key: string) => {
    setSongKey(key);
    transactAudioEdit(audio => audio.set('key', key));
  };

  const handleSongScaleChange = (scale: string) => {
    setScale(scale);
    transactAudioEdit(audio => audio.set('scale', scale));
  };

  const handleSongTonalContextChange = (key: string, scale: string) => {
    setSongKey(key);
    setScale(scale);
    transactAudioEdit(audio => {
      audio.set('key', key);
      audio.set('scale', scale);
    });
  };

  return (
    <div className={`flex h-full w-full flex-col select-none overflow-hidden bg-studio-background text-studio-text ${isFocusMode ? 'fixed inset-0 z-50' : ''}`}>
      {/* TOP MASTER TRANSPORT & SETTINGS BAR (44px) */}
      <div className="z-20 flex h-11 shrink-0 items-center justify-between border-b border-studio-border bg-studio-header px-3 shadow-sm">
        {/* Left: Transport Controls & Playhead Info */}
        <div className="flex items-center gap-3">
          {/* Play & Stop Buttons */}
          <div className="flex rounded-lg border border-studio-border bg-studio-panel-darker p-1 shadow-inner">
            <button
              type="button"
              onClick={() => togglePlay(layers, zones, activeZoneId)}
              className={`p-1.5 rounded-md transition-all ${
                isPlaying ? 'bg-studio-accent text-white shadow-md' : 'text-studio-text-dim hover:text-studio-text'
              }`}
              title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
            >
              {isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
            </button>
            <button
              type="button"
              onClick={stop}
              className="p-1.5 rounded-md text-studio-text-dim hover:text-red-400 transition-all"
              title="Stop"
            >
              <Square size={16} fill="currentColor" />
            </button>
          </div>

          {/* Loop Zone Toggle */}
          <button
            type="button"
            onClick={() => setLoopCurrentZoneOnly(!loopCurrentZoneOnly)}
            aria-label={loopCurrentZoneOnly ? 'Loop current zone' : 'Play full song'}
            aria-pressed={loopCurrentZoneOnly}
            className={`flex items-center justify-center rounded border p-1.5 transition-colors ${
              loopCurrentZoneOnly
                ? 'bg-studio-accent/20 border-studio-accent text-studio-accent'
                : 'border-studio-border bg-studio-panel text-studio-text-dim hover:text-studio-text'
            }`}
            title={loopCurrentZoneOnly ? 'Loop current zone' : 'Play full song'}
          >
            <Repeat size={12} />
          </button>

          {/* Step Indicator + Master VU */}
          <div className="flex flex-col font-mono text-[9px] leading-tight">
            <span className="text-studio-accent font-bold">
              {isPlaying
                ? `STEP ${Math.max(1, Math.min(activeZoneStepCount, currentStep - activeZone.startStep + 1))}/${activeZoneStepCount} • ${activeZone.name.toUpperCase()}`
                : 'TRANSPORT STOPPED'}
            </span>
            <span className="text-studio-text-dim">
              TIME: {transportTime}
            </span>
          </div>

          {/* Master VU strip in transport bar */}
          <div className="flex items-center gap-1 ml-1">
            <span className="text-[8px] font-bold uppercase tracking-widest text-studio-text-dim">OUT</span>
            <div className="flex gap-px h-5">
              {Array.from({ length: 12 }).map((_, i) => {
                const threshold = i / 12;
                const lit = masterLevel > threshold;
                const color = i >= 10 ? 'bg-red-500' : i >= 8 ? 'bg-amber-400' : 'bg-emerald-500';
                return (
                  <div
                    key={i}
                    className={`w-1.5 h-full rounded-sm transition-all duration-75 ${lit ? color : 'bg-white/[0.06]'}`}
                  />
                );
              })}
            </div>
          </div>
        </div>

        {/* Center: BPM, Musical Key & Scale */}
        <div className="flex items-center gap-2">
          {/* BPM */}
          <div className="flex items-center gap-1.5 rounded-lg border border-studio-border bg-studio-panel-darker px-2.5 py-1 text-xs">
            <span className="text-[10px] text-studio-text-dim font-bold uppercase">BPM</span>
            <input
              type="number"
              min={40}
              max={240}
              value={bpm}
              title="Set tempo in beats per minute"
              onChange={e => {
                const b = Math.min(240, Math.max(40, parseInt(e.target.value) || 120));
                handleBpmChange(b);
              }}
              className="w-11 bg-transparent text-xs font-mono text-studio-accent font-bold text-center focus:outline-none"
            />
          </div>

          {/* Key */}
          <div className="flex items-center gap-1 rounded-lg border border-studio-border bg-studio-panel-darker px-2 py-1 text-xs">
            <span className="text-[10px] text-studio-text-dim font-bold uppercase">Key</span>
            <StudioNativeSelect
              value={songKey}
              onChange={e => handleSongKeyChange(e.target.value)}
              className="w-12 px-1 py-1 font-mono text-xs font-bold text-studio-accent"
              title="Set the song key"
            >
              {ROOT_NOTES.map(k => (
                <option key={k} value={k}>{k}</option>
              ))}
            </StudioNativeSelect>
          </div>

          {/* Scale */}
          <div className="flex items-center gap-1 rounded-lg border border-studio-border bg-studio-panel-darker px-2 py-1 text-xs">
            <span className="text-[10px] text-studio-text-dim font-bold uppercase">Scale</span>
            <StudioNativeSelect
              value={songScale}
              onChange={e => handleSongScaleChange(e.target.value)}
              className="min-w-32 px-2 py-1 font-mono text-xs font-bold text-studio-accent"
              title="Set the song scale"
            >
              {Object.keys(MUSICAL_SCALES).map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </StudioNativeSelect>
          </div>
        </div>

        {/* Right: View Switcher, AI Co-Producer Drawer Toggle & Full-Screen Focus */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5 border-r border-studio-border pr-2">
            <button
              type="button"
              onClick={() => audioUndoManagerRef.current?.undo()}
              disabled={!audioHistory.canUndo}
              aria-label={t('editor.history.undo')}
              title={t('editor.history.undoTooltip')}
              className="rounded p-1.5 text-studio-text-dim transition-colors hover:bg-studio-hover hover:text-studio-text disabled:cursor-not-allowed disabled:opacity-30"
            >
              <Undo2 size={14} />
            </button>
            <button
              type="button"
              onClick={() => audioUndoManagerRef.current?.redo()}
              disabled={!audioHistory.canRedo}
              aria-label={t('editor.history.redo')}
              title={t('editor.history.redoTooltip')}
              className="rounded p-1.5 text-studio-text-dim transition-colors hover:bg-studio-hover hover:text-studio-text disabled:cursor-not-allowed disabled:opacity-30"
            >
              <Redo2 size={14} />
            </button>
          </div>

          {/* Arranger vs Mixer View Toggle */}
          <StudioSegmentedControl
            label="Workspace view"
            value={workspaceView}
            onChange={value => setWorkspaceView(value as 'arranger' | 'mixer')}
            options={[
              { id: 'arranger', label: 'Arranger', icon: Music, title: 'Show the song arranger and track lanes' },
              { id: 'mixer', label: 'Mixer', icon: Sliders, title: 'Show the console mixer' },
            ]}
          />

          {/* AI Co-Producer Drawer Button */}
          <button
            type="button"
            onClick={() => setShowAiDrawer(!showAiDrawer)}
            aria-label={t('editor.openMidiTemplates')}
            title={t('editor.openMidiTemplates')}
            className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-bold transition-all ${
              showAiDrawer
                ? 'bg-studio-accent-orange text-white border-studio-accent-orange shadow-md'
                : 'bg-studio-panel border-studio-border text-studio-text-dim hover:text-studio-text hover:border-studio-accent'
            }`}
          >
            <Sparkles size={13} />
          </button>

          {/* Focus Mode Toggle */}
          <button
            type="button"
            onClick={() => setIsFocusMode(!isFocusMode)}
            className="rounded-lg border border-studio-border bg-studio-panel p-1.5 text-studio-text-dim hover:text-studio-text"
            title={isFocusMode ? 'Exit Focus Mode' : 'Maximize Workspace (Focus Mode)'}
          >
            {isFocusMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </div>

      {/* AI CO-PRODUCER COLLAPSIBLE DRAWER */}
      {showAiDrawer && (
        <div className="animate-in slide-in-from-top border-b border-studio-border bg-studio-panel p-2 duration-200">
          <AiSongRecreator
            layers={layers}
            zones={zones}
            selectedLayerIds={selectedLayerIds}
            selectionRange={selectionRange}
            songKey={songKey}
            songScale={songScale}
            bpm={bpm}
            activeLayerId={activeLayerId}
            activeZoneId={activeZoneId}
            onUpdateLayers={nextLayers => {
              const normalizedLayers = normalizeLayersMidiNotes(nextLayers, zones);
              setLayers(normalizedLayers);
              syncToYjs(normalizedLayers);
            }}
            onKeyChange={handleSongTonalContextChange}
            onBpmChange={handleBpmChange}
          />
        </div>
      )}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <DockWorkspace
          key={workspaceView}
          storageKey={workspaceView === 'mixer'
            ? 'studio-audio-mixer-panels:v1'
            : 'studio-audio-editor-panels:v1'}
          defaultLayout={workspaceView === 'mixer'
            ? DEFAULT_AUDIO_MIXER_LAYOUT
            : DEFAULT_AUDIO_EDITOR_LAYOUT}
          panels={[
            {
              id: 'arranger',
              title: workspaceView === 'arranger' ? 'Song Arranger' : 'Console Mixer',
              icon: Sliders,
              content: <div className="h-full min-h-0 min-w-0 flex overflow-hidden">
        {workspaceView === 'arranger' ? (
          <AudioLayersManager
            layers={layers}
            zones={zones}
            selectedLayerIds={selectedLayerIds}
            activeZoneId={activeZoneId}
            selectionRange={selectionRange}
            currentStep={currentStep}
            isPlaying={isPlaying}
            onSelectLayer={handleSelectLayer}
            onSelectZone={setActiveZoneId}
            onUpdateLayer={handleUpdateLayer}
            onAddLayer={handleAddLayer}
            onDeleteLayer={handleDeleteLayer}
            onAddZone={handleAddZone}
            onRenameZone={handleRenameZone}
            onUpdateZones={handleUpdateZones}
          />
        ) : (
          /* Console Mixer View */
          <div className="flex flex-1 items-stretch gap-2 overflow-x-auto bg-studio-background p-3 custom-scrollbar">
            {/* Master Channel Strip */}
            <div className="flex w-20 min-w-[5rem] flex-col gap-2 rounded-xl border border-studio-border/80 bg-studio-panel-darker p-2 shadow-xl">
              <div className="text-[8px] font-bold uppercase tracking-widest text-studio-text-dim text-center border-b border-studio-border/40 pb-1">
                MASTER
              </div>
              {/* Master VU */}
              <div className="flex justify-center gap-0.5 flex-1">
                {[0, 1].map(ch => (
                  <div key={ch} className="flex flex-col-reverse gap-px w-2.5">
                    {Array.from({ length: 16 }).map((_, i) => {
                      const threshold = i / 16;
                      const lit = masterLevel > threshold;
                      const color = i >= 14 ? 'bg-red-500' : i >= 11 ? 'bg-amber-400' : 'bg-emerald-500';
                      return (
                        <div
                          key={i}
                          className={`h-1 rounded-sm transition-all duration-75 ${lit ? color : 'bg-white/[0.06]'}`}
                        />
                      );
                    })}
                  </div>
                ))}
              </div>
              <div className="text-[8px] font-mono text-center text-emerald-400 font-bold">
                {masterLevel > 0 ? `${Math.round(masterLevel * 100)}%` : '—'}
              </div>
            </div>

            {/* Per-Track Channel Strips */}
            {layers.map((layer) => {
              const level = vuLevels[layer.id] || 0;
              const isActive = activeLayerId === layer.id;
              return (
                <div
                  key={layer.id}
                  onClick={() => handleSelectLayer(layer.id)}
                  className={`flex w-20 min-w-[5rem] cursor-pointer flex-col gap-1.5 rounded-xl border bg-studio-panel-darker p-2 shadow-xl transition-all ${
                    isActive
                      ? 'border-studio-accent ring-1 ring-studio-accent/30'
                      : 'border-studio-border/50 hover:border-studio-border'
                  }`}
                >
                  {/* Color Tag + Name */}
                  <div
                    className="h-1 rounded-full"
                    style={{ backgroundColor: layer.color }}
                  />
                  <div className="text-[8px] font-bold text-studio-text truncate text-center leading-tight">
                    {layer.name}
                  </div>

                  {/* Instrument Badge */}
                  <div
                    className="text-[7px] font-mono font-bold uppercase text-center px-1 py-0.5 rounded"
                    style={{ backgroundColor: `${layer.color}25`, color: layer.color }}
                  >
                    {t(`editor.instruments.${layer.instrument.type}`)}
                  </div>

                  {/* LED VU Meter */}
                  <div className="flex justify-center gap-0.5 flex-1">
                    {[0, 1].map(ch => (
                      <div key={ch} className="flex flex-col-reverse gap-px w-2">
                        {Array.from({ length: 16 }).map((_, i) => {
                          const threshold = i / 16;
                          const lit = level > threshold && !layer.muted;
                          const color = i >= 14 ? 'bg-red-500' : i >= 11 ? 'bg-amber-400' : layer.muted ? 'bg-gray-600' : 'bg-emerald-500';
                          return (
                            <div
                              key={i}
                              className={`h-1 rounded-sm transition-all duration-75 ${lit ? color : 'bg-white/[0.05]'}`}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>

                  {/* Pan Control */}
                  <div className="flex flex-col items-center gap-0.5 rounded border border-studio-border/50 bg-studio-panel px-1 py-0.5">
                    <div className="flex justify-between w-full text-[7px] text-studio-text-dim font-mono">
                      <span>L</span>
                      <span className="font-bold text-studio-accent">
                        {layer.pan === 0 ? 'C' : layer.pan > 0 ? `R${Math.round(layer.pan * 100)}` : `L${Math.round(Math.abs(layer.pan) * 100)}`}
                      </span>
                      <span>R</span>
                    </div>
                    <input
                      type="range"
                      min="-1"
                      max="1"
                      step="0.05"
                      value={layer.pan}
                      onChange={e => handleUpdateLayer(layer.id, { pan: Number(e.target.value) })}
                      onClick={e => e.stopPropagation()}
                      className="h-1 w-full cursor-pointer rounded bg-studio-border accent-studio-accent"
                      title={`Pan: ${layer.pan}`}
                    />
                  </div>

                  {/* Vertical Fader */}
                  <div className="flex flex-col items-center gap-1 py-1">
                    <input
                      type="range"
                      min="-40"
                      max="6"
                      value={layer.volume}
                      onChange={e => handleUpdateLayer(layer.id, { volume: Number(e.target.value) })}
                      onClick={e => e.stopPropagation()}
                      className="h-16 accent-studio-accent cursor-pointer"
                      style={{ writingMode: 'vertical-lr', direction: 'rtl' }}
                      title={`${layer.volume > 0 ? '+' : ''}${layer.volume} dB`}
                    />
                    <span className="font-mono text-[8px] font-bold text-studio-text-dim">
                      {layer.volume > 0 ? `+${layer.volume}` : layer.volume}
                    </span>
                  </div>

                  {/* Mute & Solo */}
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={e => { e.stopPropagation(); handleUpdateLayer(layer.id, { muted: !layer.muted }); }}
                      aria-label={t(layer.muted ? 'tracks.unmuteTrack' : 'tracks.muteTrack', { track: layer.name })}
                      aria-pressed={layer.muted}
                      title={t(layer.muted ? 'tracks.unmuteTrack' : 'tracks.muteTrack', { track: layer.name })}
                      className={`flex-1 py-0.5 rounded text-[8px] font-bold border transition-all ${
                        layer.muted
                          ? 'bg-red-500/40 text-red-200 border-red-500/60'
                          : 'bg-studio-panel text-studio-text-dim border-studio-border/40 hover:text-studio-text'
                      }`}
                    >
                      {layer.muted ? <VolumeX size={12} className="mx-auto" /> : <Volume2 size={12} className="mx-auto" />}
                    </button>
                    <button
                      type="button"
                      onClick={e => { e.stopPropagation(); handleUpdateLayer(layer.id, { solo: !layer.solo }); }}
                      aria-label={t(layer.solo ? 'tracks.unsoloTrack' : 'tracks.soloTrack', { track: layer.name })}
                      aria-pressed={layer.solo}
                      title={t(layer.solo ? 'tracks.unsoloTrack' : 'tracks.soloTrack', { track: layer.name })}
                      className={`flex-1 py-0.5 rounded text-[8px] font-bold border transition-all ${
                        layer.solo
                          ? 'bg-amber-400 text-black border-amber-400'
                          : 'bg-studio-panel text-studio-text-dim border-studio-border/40 hover:text-studio-text'
                      }`}
                    >
                      <Headphones size={12} className="mx-auto" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
              </div>
            },
            ...(workspaceView === 'arranger' ? [{
              id: 'track-detail',
              title: 'Track Detail',
              icon: Sliders,
              content: <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-studio-panel">
        {/* Detail Tabs Bar */}
        <div className="flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-1 border-b border-studio-border bg-studio-panel-darker px-2 py-1">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-studio-text-dim">
            {activeBottomTab === 'song-fx'
              ? t('editor.songMasterEffects')
              : activeBottomTab === 'automation'
                ? t('editor.automation.title')
                : t('editor.trackInspector')}
            </span>
          <span className="max-w-40 truncate text-xs font-bold" style={{ color: activeBottomTab === 'song-fx' ? undefined : activeLayer.color }}>
            {activeBottomTab === 'song-fx'
              ? t('editor.completeSong')
              : activeBottomTab === 'automation'
                ? `${selectedLayerIds.length} ${t('editor.automation.selectedTracks')}`
                : activeLayer.name}
            </span>
          </div>

        {/* Inspector tabs keep track inserts separate from the post-mix song bus. */}
          <StudioSegmentedControl
          label={t('editor.trackDetailView')}
            value={activeBottomTab}
          onChange={value => setActiveBottomTab(value as 'piano-roll' | 'automation' | 'fx' | 'song-fx' | 'waveform')}
            options={[
            { id: 'piano-roll', label: t('editor.tabMidi'), icon: Music, title: t('editor.tabMidiTooltip') },
            { id: 'automation', label: t('editor.tabAutomation'), icon: Activity, title: t('editor.tabAutomationTooltip') },
            { id: 'fx', label: t('editor.tabTrackFx'), icon: Sliders, title: t('editor.tabTrackFxTooltip') },
            { id: 'song-fx', label: t('editor.tabSongFx'), icon: Activity, title: t('editor.tabSongFxTooltip') },
            { id: 'waveform', label: t('editor.tabWaveform'), icon: Activity, title: t('editor.tabWaveformTooltip') },
            ]}
          />
        </div>

        {/* Tab 1: MIDI Piano Roll */}
        {activeBottomTab === 'piano-roll' && (
          <div className="flex-1 min-h-0 overflow-hidden">
            <PianoRoll
              layer={activeLayer}
              zone={activeZone}
              sections={zones}
              onSelectZone={setActiveZoneId}
              onTuningChange={handleTuningChange}
              songKey={songKey}
              songScale={songScale}
              currentStep={currentStep}
              isPlaying={isPlaying}
              bpm={bpm}
              selectionRange={selectionRange}
              onSelectionRangeChange={setSelectionRange}
              onNotesChange={handleNotesChange}
              onTrackNotesChange={zoneNotes => handleUpdateLayer(activeLayer.id, { zoneNotes })}
              onTrackTonalContextChange={updates => handleUpdateLayer(activeLayer.id, updates)}
              onAudition={(pitch, drumId) => playAuditionNote(activeLayer, pitch, drumId)}
            />
          </div>
        )}

        {activeBottomTab === 'automation' && (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-studio-background p-3 text-studio-text">
            <div className="flex items-center gap-2 text-xs">
              <Activity size={14} className="text-studio-accent" />
              <span className="font-semibold">{t('editor.automation.scope', {
                section: activeZone.name,
                start: selectionRange.startStep + 1,
                end: selectionRange.endStep + 1,
              })}</span>
            </div>
            <p className="max-w-3xl text-[11px] leading-relaxed text-studio-text-dim">
              {t('editor.automation.description')}
            </p>
            <div className="grid max-w-2xl grid-cols-[auto_minmax(9rem,1fr)] items-center gap-3">
              <label htmlFor="audio-automation-target" className="text-xs text-studio-text-dim">
                {t('editor.automation.parameter')}
              </label>
              <StudioNativeSelect
                id="audio-automation-target"
                value={automationTarget}
                onChange={event => {
                  const target = event.target.value as AudioAutomationTarget;
                  setAutomationTarget(target);
                  setAutomationValue(AUDIO_AUTOMATION_TARGET_CONFIG[target].defaultValue);
                }}
                className="min-w-0 px-2 py-1 text-xs"
              >
                <optgroup label={t('editor.automation.groups.effects')}>
                  <option value="reverb.wet">{t('editor.automation.targets.reverbWet')}</option>
                  <option value="delay.wet">{t('editor.automation.targets.delayWet')}</option>
                  <option value="chorus.wet">{t('editor.automation.targets.chorusWet')}</option>
                  <option value="distortion.wet">{t('editor.automation.targets.distortionWet')}</option>
                </optgroup>
                <optgroup label={t('editor.automation.groups.equalizer')}>
                  <option value="eq.low">{t('editor.automation.targets.eqLow')}</option>
                  <option value="eq.mid">{t('editor.automation.targets.eqMid')}</option>
                  <option value="eq.high">{t('editor.automation.targets.eqHigh')}</option>
                </optgroup>
                <optgroup label={t('editor.automation.groups.compressor')}>
                  <option value="compressor.threshold">{t('editor.automation.targets.compressorThreshold')}</option>
                  <option value="compressor.ratio">{t('editor.automation.targets.compressorRatio')}</option>
                  <option value="compressor.attack">{t('editor.automation.targets.compressorAttack')}</option>
                  <option value="compressor.release">{t('editor.automation.targets.compressorRelease')}</option>
                </optgroup>
                <optgroup label={t('editor.automation.groups.track')}>
                  <option value="track.volume">{t('editor.automation.targets.trackVolume')}</option>
                  <option value="track.pan">{t('editor.automation.targets.trackPan')}</option>
                  <option value="pitch.transpose">{t('editor.automation.targets.pitchTranspose')}</option>
                  <option value="noise.gain">{t('editor.automation.targets.noiseGain')}</option>
                </optgroup>
              </StudioNativeSelect>
              <label htmlFor="audio-automation-value" className="text-xs text-studio-text-dim">
                {t('editor.automation.targetValue')}
              </label>
              <div className="flex min-w-0 items-center gap-2">
                <input
                  id="audio-automation-value"
                  type="range"
                  min={AUDIO_AUTOMATION_TARGET_CONFIG[automationTarget].min}
                  max={AUDIO_AUTOMATION_TARGET_CONFIG[automationTarget].max}
                  step={AUDIO_AUTOMATION_TARGET_CONFIG[automationTarget].step}
                  value={automationValue}
                  onChange={event => setAutomationValue(Number(event.target.value))}
                  className="h-1.5 min-w-0 flex-1 accent-studio-accent"
                  title={t('editor.automation.targetValueTooltip', {
                    target: t(`editor.automation.targets.${AUDIO_AUTOMATION_TARGET_CONFIG[automationTarget].labelKey}`),
                  })}
                />
                <span className="w-16 text-right font-mono text-xs">{formatAutomationValue(automationTarget, automationValue)}</span>
              </div>
            </div>
            <button
              type="button"
              disabled={selectedLayerIds.length === 0}
              onClick={handleCreateAutomation}
              className="flex w-fit items-center gap-2 rounded border border-studio-accent/60 bg-studio-accent/15 px-3 py-1.5 text-xs font-semibold text-studio-text transition-colors hover:bg-studio-accent/25 disabled:cursor-not-allowed disabled:opacity-40"
              title={t('editor.automation.applyTooltip')}
            >
              <Activity size={13} />
              {t('editor.automation.apply', { count: selectedLayerIds.length })}
            </button>
          </div>
        )}

        {/* Tab 2: Track Effects Rack */}
        {activeBottomTab === 'fx' && (
          <div className="flex-1 min-h-0 overflow-hidden">
            <TrackEffectsInspector
              fx={activeLayer.fx}
              trackName={activeLayer.name}
              scopeLabel={t('editor.trackInsertEffects')}
              scopeDescription={t('editor.trackInsertDescription')}
              onFxChange={(newFx) => handleUpdateLayer(activeLayer.id, { fx: newFx })}
            />
          </div>
        )}

        {activeBottomTab === 'song-fx' && (
          <div className="flex-1 min-h-0 overflow-hidden">
            <TrackEffectsInspector
              fx={masterFx}
              defaultFx={DEFAULT_MASTER_FX_CHAIN}
              trackName={t('editor.completeSong')}
              scopeLabel={t('editor.songMasterEffects')}
              scopeDescription={t('editor.songMasterDescription')}
              onFxChange={handleUpdateMasterFx}
            />
          </div>
        )}

        {/* Tab 4: Waveform Timeline */}
        {activeBottomTab === 'waveform' && (
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-2">
            <div className="flex shrink-0 items-center justify-between gap-2">
              <span className="min-w-0 truncate text-xs text-studio-text-dim">
                {t('editor.renderSectionWavScope', {
                  track: activeLayer.name,
                  section: activeZone.name,
                })}
              </span>
              <button
                type="button"
                onClick={handleRenderSectionWav}
                disabled={isPlaying || isRenderingAudio}
                className="flex shrink-0 items-center gap-1.5 rounded border border-studio-accent/60 bg-studio-accent/15 px-2 py-1 text-xs font-semibold text-studio-text hover:bg-studio-accent/25 disabled:cursor-not-allowed disabled:opacity-40"
                title={t('editor.renderSectionWavTooltip')}
              >
                <Music size={13} />
                {isRenderingAudio
                  ? t('editor.renderingSectionWav')
                  : t('editor.renderSectionWav')}
              </button>
            </div>
            <WaveformDisplay
              currentStep={Math.max(0, currentStep - activeZone.startStep)}
              isPlaying={isPlaying}
              totalSteps={activeZone.lengthSteps}
              channelNames={[activeLayer.name]}
              channelColors={[activeLayer.color]}
              audioBuffer={waveformBuffer}
            />
          </div>
        )}
              </div>
            },
            ] : []),
          ]}
        />
      </div>
    </div>
  );
};

export default AudioMixer;
