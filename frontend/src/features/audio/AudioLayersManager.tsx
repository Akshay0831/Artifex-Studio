import React, { useEffect, useState, useRef } from 'react';
import {
  Plus,
  Trash2,
  Layers,
  Disc,
  Copy,
  Volume2,
  VolumeX,
  Headphones,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import {
  AudioTrackLayer,
  SongZone,
  MidiNote,
  AudioStepRange,
  AUDIO_AUTOMATION_TARGET_CONFIG,
  DRUM_VOICES,
  INSTRUMENT_OPTIONS,
  getInstrumentEditorKind,
  getStringTuning,
  pitchToMidi,
  type InstrumentType,
} from './types';
import { useTranslation } from 'react-i18next';

interface AudioLayersManagerProps {
  layers: AudioTrackLayer[];
  zones: SongZone[];
  selectedLayerIds: string[];
  activeZoneId: string;
  selectionRange: AudioStepRange;
  currentStep: number;
  isPlaying: boolean;
  onSelectLayer: (layerId: string, extendSelection?: boolean) => void;
  onSelectZone: (zoneId: string) => void;
  onUpdateLayer: (layerId: string, updates: Partial<AudioTrackLayer>) => void;
  onAddLayer: (instrumentType: InstrumentType) => void;
  onDeleteLayer: (layerId: string) => void;
  onAddZone: () => void;
  onRenameZone?: (zoneId: string, newName: string) => void;
  onUpdateZones: (zones: SongZone[]) => void;
}

export const AudioLayersManager: React.FC<AudioLayersManagerProps> = ({
  layers,
  zones,
  selectedLayerIds,
  activeZoneId,
  selectionRange,
  currentStep,
  isPlaying,
  onSelectLayer,
  onSelectZone,
  onUpdateLayer,
  onAddLayer,
  onDeleteLayer,
  onAddZone,
  onRenameZone,
  onUpdateZones,
}) => {
  const { t } = useTranslation('audioMixer');
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [renamingZoneId, setRenamingZoneId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState<string>('');
  const [renamingTrackId, setRenamingTrackId] = useState<string | null>(null);
  const [trackRenameValue, setTrackRenameValue] = useState('');
  const cancelTrackRenameRef = useRef(false);
  const [copiedClip, setCopiedClip] = useState<{ layerId: string; notes: MidiNote[] } | null>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const trackRenameInputRef = useRef<HTMLInputElement>(null);
  const zoneHeaderViewportRef = useRef<HTMLDivElement>(null);
  const trackColumnContentRef = useRef<HTMLDivElement>(null);
  const timelineBodyRef = useRef<HTMLDivElement>(null);
  const zoneDragRef = useRef<{
    zoneId: string;
    mode: 'move' | 'resize';
    pointerStartX: number;
    originalStartStep: number;
    originalLengthSteps: number;
  } | null>(null);

  const stepsPerBeat = 4;
  const beatsPerBar = 4;
  const stepsPerBar = stepsPerBeat * beatsPerBar;
  const maxTimelineSteps = zones.reduce(
    (end, zone) => Math.max(end, zone.startStep + zone.lengthSteps),
    128,
  );
  const zoneTimelineSteps = Math.ceil(Math.max(128, maxTimelineSteps) / stepsPerBar) * stepsPerBar;
  const zoneStepWidth = 24;
  const beatWidth = stepsPerBeat * zoneStepWidth;
  const barWidth = stepsPerBar * zoneStepWidth;
  const zoneTimelineWidth = zoneTimelineSteps * zoneStepWidth;
  const barCount = zoneTimelineSteps / stepsPerBar;
  const timelineGridStyle: React.CSSProperties = {
    backgroundImage: [
      'linear-gradient(to right, rgb(var(--studio-accent) / 0.42) 1px, transparent 1px)',
      'linear-gradient(to right, rgb(var(--studio-border) / 0.52) 1px, transparent 1px)',
      'linear-gradient(to right, rgb(var(--studio-border) / 0.22) 1px, transparent 1px)',
    ].join(', '),
    backgroundSize: `${barWidth}px 100%, ${beatWidth}px 100%, ${zoneStepWidth}px 100%`,
    backgroundPosition: 'left top',
  };
  const getMiniNoteY = (layer: AudioTrackLayer, note: MidiNote): number => {
    if (layer.instrument.type === 'drums') {
      const drumIndex = DRUM_VOICES.findIndex(voice =>
        voice.id === note.drumId || voice.pitch === note.note,
      );
      return Math.max(0, drumIndex) / (DRUM_VOICES.length - 1) * 20;
    }
    if (getInstrumentEditorKind(layer.instrument.type) !== 'piano-roll') {
      const tuning = getStringTuning(layer.instrument);
      const stringIndex = note.stringIndex ?? 0;
      return (tuning.length - 1 - stringIndex) / Math.max(1, tuning.length - 1) * 20;
    }
    const midi = pitchToMidi(note.note) ?? 60;
    return Math.max(0, Math.min(1, (84 - midi) / 36)) * 20;
  };

  const handleTimelineScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const timeline = event.currentTarget;
    const header = zoneHeaderViewportRef.current;
    if (header && header.scrollLeft !== timeline.scrollLeft) {
      header.scrollLeft = timeline.scrollLeft;
    }
    if (trackColumnContentRef.current) {
      trackColumnContentRef.current.style.transform = `translate3d(0, -${timeline.scrollTop}px, 0)`;
    }
  };

  const handleTrackColumnWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (
      event.target instanceof HTMLElement &&
      event.target.closest('button, input, select, [contenteditable="true"]')
    ) return;
    const timeline = timelineBodyRef.current;
    if (!timeline) return;
    timeline.scrollTop += event.deltaY;
    timeline.scrollLeft += event.shiftKey ? event.deltaY : event.deltaX;
  };

  const beginZoneDrag = (
    event: React.PointerEvent<HTMLElement>,
    zone: SongZone,
    mode: 'move' | 'resize',
  ) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    zoneDragRef.current = {
      zoneId: zone.id,
      mode,
      pointerStartX: event.clientX,
      originalStartStep: zone.startStep,
      originalLengthSteps: zone.lengthSteps,
    };
  };

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const drag = zoneDragRef.current;
      if (!drag) return;
      const deltaSteps = Math.round((event.clientX - drag.pointerStartX) / zoneStepWidth);
      const nextZones = zones.map(zone => {
        if (zone.id !== drag.zoneId) return zone;
        if (drag.mode === 'resize') {
          return {
            ...zone,
            lengthSteps: Math.max(1, drag.originalLengthSteps + deltaSteps),
          };
        }
        return {
          ...zone,
          startStep: Math.max(0, drag.originalStartStep + deltaSteps),
        };
      });
      onUpdateZones(nextZones);
    };
    const handlePointerUp = () => {
      zoneDragRef.current = null;
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [onUpdateZones, zones]);

  const startRename = (zone: SongZone) => {
    setRenamingZoneId(zone.id);
    setRenameValue(zone.name);
    setTimeout(() => renameInputRef.current?.select(), 50);
  };

  const commitRename = () => {
    if (renamingZoneId && renameValue.trim()) {
      onRenameZone?.(renamingZoneId, renameValue.trim());
    }
    setRenamingZoneId(null);
  };

  useEffect(() => {
    if (renamingTrackId) {
      trackRenameInputRef.current?.focus();
      trackRenameInputRef.current?.select();
    }
  }, [renamingTrackId]);

  const commitTrackRename = () => {
    if (cancelTrackRenameRef.current) {
      cancelTrackRenameRef.current = false;
      setRenamingTrackId(null);
      return;
    }
    if (renamingTrackId && trackRenameValue.trim()) {
      onUpdateLayer(renamingTrackId, { name: trackRenameValue.trim() });
    }
    setRenamingTrackId(null);
  };

  const handleDuplicateZoneClip = (layerId: string, fromZoneId: string, toZoneId: string) => {
    const layer = layers.find(l => l.id === layerId);
    if (!layer) return;
    const notesToCopy = layer.zoneNotes[fromZoneId] || [];
    onUpdateLayer(layerId, {
      zoneNotes: {
        ...layer.zoneNotes,
        [toZoneId]: notesToCopy.map(n => ({
          ...n,
          id: `note-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`
        }))
      }
    });
    toast.success(`Copied clip to target zone`);
  };

  const handleClearZoneClip = (layerId: string, zoneId: string) => {
    const layer = layers.find(l => l.id === layerId);
    if (!layer) return;
    onUpdateLayer(layerId, {
      zoneNotes: {
        ...layer.zoneNotes,
        [zoneId]: []
      }
    });
    toast.success('Cleared zone clip');
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-studio-border/60 bg-studio-panel shadow-2xl">
      {/* Top Song Zones Timeline Header */}
      <div className="flex h-10 shrink-0 items-center border-b border-studio-border bg-studio-header">
        {/* Track Headers Column spacer */}
        <div className="flex w-64 min-w-[16rem] items-center justify-between border-r border-studio-border px-3">
          <div className="flex min-w-0 items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-studio-text">
            <Layers size={13} className="text-studio-accent" />
            <span className="truncate">Tracks ({layers.length})</span>
          </div>
          <div className="ml-2 flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setShowAddMenu(!showAddMenu)}
              className="flex items-center gap-1 rounded bg-studio-accent px-2 py-0.5 text-[10px] font-bold text-white transition-colors hover:bg-studio-accent/80"
              title="Add new audio track layer"
            >
              <Plus size={11} />
              <span>Track</span>
            </button>
            <button
              type="button"
              onClick={onAddZone}
              aria-label={t('editor.addSongSection')}
              title={t('editor.addSongSectionTooltip')}
              className="inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded border border-dashed border-studio-border/60 px-1.5 text-[9px] text-studio-text-dim transition-colors hover:border-studio-accent hover:text-studio-text"
            >
              <Plus size={12} aria-hidden="true" />
              <span>{t('editor.sectionLabel')}</span>
            </button>
          </div>
        </div>

        {/* Zones Timeline Bar */}
        <div ref={zoneHeaderViewportRef} className="h-full min-w-0 flex-1 overflow-hidden">
          <div
            className="audio-timeline-grid relative h-full"
            data-audio-timeline-grid="ruler"
            role="group"
            aria-label="Song timeline ruler"
            style={{ width: zoneTimelineWidth, ...timelineGridStyle }}
          >
            {Array.from({ length: barCount }).map((_, bar) => (
              <div
                key={bar}
                className="absolute inset-y-0"
                data-audio-timeline-bar={bar + 1}
                style={{ left: bar * barWidth, width: barWidth }}
              >
                <span className="absolute left-1 top-0.5 text-[9px] font-bold leading-none text-studio-accent">
                  {bar + 1}
                </span>
                {Array.from({ length: beatsPerBar }).map((_, beat) => (
                  <div
                    key={beat}
                    className={`absolute inset-y-0 border-l ${
                      beat === 0 ? 'border-studio-accent/60' : 'border-studio-border/50'
                    }`}
                    data-audio-timeline-beat={beat + 1}
                    style={{ left: beat * beatWidth }}
                  >
                    <span className="absolute bottom-0.5 left-1 text-[8px] leading-none text-studio-text-dim">
                      {beat + 1}
                    </span>
                  </div>
                ))}
              </div>
            ))}
            {zones.map((zone) => {
              const isSelected = activeZoneId === zone.id;
              const isRenaming = renamingZoneId === zone.id;
              return (
                <div
                  key={zone.id}
                  onPointerDown={event => beginZoneDrag(event, zone, 'move')}
                  onClick={() => onSelectZone(zone.id)}
                  onDoubleClick={() => startRename(zone)}
                  className={`audio-zone-block absolute top-1 h-8 rounded-md px-2 flex items-center justify-between cursor-grab active:cursor-grabbing border group ${
                    isSelected
                      ? 'bg-studio-accent/25 border-studio-accent shadow-[0_0_10px_rgba(99,102,241,0.25)] text-white'
                      : 'bg-studio-panel-darker/40 border-studio-border/50 text-studio-text-dim hover:text-studio-text hover:border-studio-border'
                  }`}
                  style={{
                    left: zone.startStep * zoneStepWidth,
                    width: zone.lengthSteps * zoneStepWidth,
                    backgroundImage: `linear-gradient(135deg, ${zone.color}22 0%, transparent 70%)`,
                  }}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <div className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: zone.color }} />
                    {isRenaming ? (
                      <input
                        ref={renameInputRef}
                        value={renameValue}
                        onChange={e => setRenameValue(e.target.value)}
                        onBlur={commitRename}
                        onKeyDown={e => {
                          if (e.key === 'Enter') commitRename();
                          if (e.key === 'Escape') setRenamingZoneId(null);
                          e.stopPropagation();
                        }}
                        onClick={e => e.stopPropagation()}
                        className="w-20 min-w-0 rounded border border-studio-accent bg-studio-panel px-1 text-[10px] font-bold text-studio-text focus:outline-none"
                        autoFocus
                      />
                    ) : (
                      <span className="text-[10px] font-bold uppercase tracking-wider truncate" title="Drag to move; drag right edge to resize; double-click to rename">
                        {zone.name}
                      </span>
                    )}
                  </div>
                  <div
                    role="separator"
                    aria-label={`Resize ${zone.name}`}
                    onPointerDown={event => beginZoneDrag(event, zone, 'resize')}
                    className="audio-zone-resize absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize border-r border-white/20"
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Track List & Timeline Body */}
      <div className="flex min-h-0 min-w-0 flex-1">
        <div
          onWheel={handleTrackColumnWheel}
          className="w-64 min-w-[16rem] shrink-0 overflow-hidden"
        >
          <div ref={trackColumnContentRef} className="flex flex-col will-change-transform">
            {layers.map((layer) => {
              return (
                <div
                  key={layer.id}
                  onClick={event => onSelectLayer(layer.id, event.shiftKey || event.ctrlKey || event.metaKey)}
                  className={`flex h-16 min-h-[4rem] shrink-0 flex-col justify-between border-b border-studio-border/40 bg-studio-panel-darker px-3 py-2 transition-colors ${
                    selectedLayerIds.includes(layer.id) ? 'bg-studio-accent/10' : 'hover:bg-white/[0.02]'
                  }`}
                  title="Click to select a track; Ctrl/Shift-click to add or remove tracks from the AI/effect target selection."
                >
              {/* Left Column: Track Header Controls */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 min-w-0">
                    <div
                      className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                      style={{ backgroundColor: layer.color }}
                    />
                    {renamingTrackId === layer.id ? (
                      <input
                        ref={trackRenameInputRef}
                        value={trackRenameValue}
                        onChange={event => setTrackRenameValue(event.target.value)}
                        onBlur={commitTrackRename}
                        onClick={event => event.stopPropagation()}
                        onDoubleClick={event => event.stopPropagation()}
                        onKeyDown={event => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                          if (event.key === 'Escape') {
                            cancelTrackRenameRef.current = true;
                            event.currentTarget.blur();
                          }
                        }}
                        aria-label={t('tracks.renameTrack', { track: layer.name })}
                        className="h-6 min-w-0 w-full rounded border border-studio-accent bg-studio-background px-1.5 text-xs font-bold text-studio-text outline-none"
                      />
                    ) : (
                      <span
                        className="cursor-text truncate text-xs font-bold text-studio-text"
                        title={t('tracks.renameTrackTooltip')}
                        onDoubleClick={event => {
                          event.stopPropagation();
                          setRenamingTrackId(layer.id);
                          setTrackRenameValue(layer.name);
                        }}
                      >
                        {layer.name}
                      </span>
                    )}
                  </div>

                  {/* Mute, Solo, Delete */}
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      title={t(layer.muted ? 'tracks.unmuteTrack' : 'tracks.muteTrack', { track: layer.name })}
                      aria-label={t(layer.muted ? 'tracks.unmuteTrack' : 'tracks.muteTrack', { track: layer.name })}
                      aria-pressed={layer.muted}
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateLayer(layer.id, { muted: !layer.muted });
                      }}
                      className={`inline-flex h-6 w-6 items-center justify-center rounded border transition-all ${
                        layer.muted
                          ? 'bg-red-500/30 text-red-300 border-red-500/50'
                          : 'bg-studio-panel text-studio-text-dim border-studio-border/40 hover:text-studio-text'
                      }`}
                    >
                      {layer.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                    </button>
                    <button
                      type="button"
                      title={t(layer.solo ? 'tracks.unsoloTrack' : 'tracks.soloTrack', { track: layer.name })}
                      aria-label={t(layer.solo ? 'tracks.unsoloTrack' : 'tracks.soloTrack', { track: layer.name })}
                      aria-pressed={layer.solo}
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateLayer(layer.id, { solo: !layer.solo });
                      }}
                      className={`inline-flex h-6 w-6 items-center justify-center rounded border transition-all ${
                        layer.solo
                          ? 'bg-amber-400 text-black border-amber-400'
                          : 'bg-studio-panel text-studio-text-dim border-studio-border/40 hover:text-studio-text'
                      }`}
                    >
                      <Headphones size={12} />
                    </button>
                    {layers.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteLayer(layer.id);
                        }}
                        className="p-1 rounded text-studio-text-dim hover:text-red-400"
                        title="Delete Layer"
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Volume & Pan Mini Sliders */}
                <div className="flex items-center gap-2 text-[9px] text-studio-text-dim">
                  <div className="flex-1 flex items-center gap-1">
                    <span>Vol</span>
                    <input
                      type="range"
                      min="-40"
                      max="6"
                      value={layer.volume}
                      onClick={e => e.stopPropagation()}
                      onChange={e => onUpdateLayer(layer.id, { volume: Number(e.target.value) })}
                      className="h-1 flex-1 rounded bg-studio-border accent-studio-accent"
                      title={`Volume ${layer.name}: ${layer.volume} dB`}
                    />
                    <span className="font-mono w-7 text-right">
                      {layer.volume > 0 ? `+${layer.volume}` : layer.volume}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="font-mono text-[8px] bg-studio-accent/20 text-studio-accent px-1 rounded uppercase">
                      {t(`editor.instruments.${layer.instrument.type}`)}
                    </span>
                  </div>
                </div>
                </div>
              );
            })}
          </div>
        </div>

        <div
          ref={timelineBodyRef}
          onScroll={handleTimelineScroll}
          className="min-h-0 min-w-0 flex-1 overflow-auto bg-studio-background custom-scrollbar"
        >
          <div className="min-h-full" style={{ width: zoneTimelineWidth }}>
            {layers.map(layer => {
              return (
                <div
                  key={layer.id}
                  onClick={event => onSelectLayer(layer.id, event.shiftKey || event.ctrlKey || event.metaKey)}
                  data-audio-timeline-grid="track"
                  className={`relative h-16 min-h-[4rem] border-b border-studio-border/40 transition-colors ${
                    selectedLayerIds.includes(layer.id) ? 'bg-studio-accent/10' : 'hover:bg-white/[0.02]'
                  }`}
                  style={timelineGridStyle}
                >
                  {zones.map((zone) => {
                    const zoneNotes = layer.zoneNotes[zone.id] || [];
                    const isCurrentZone = activeZoneId === zone.id;

                    return (
                      <div
                        key={zone.id}
                        onPointerDown={event => beginZoneDrag(event, zone, 'move')}
                        onClick={() => onSelectZone(zone.id)}
                        className={`audio-zone-block group absolute top-2 bottom-2 rounded-lg border p-1 overflow-hidden cursor-grab active:cursor-grabbing transition-all ${
                          isCurrentZone
                            ? 'border-studio-accent/60 bg-studio-accent/15'
                            : 'border-studio-border/30 bg-studio-panel-darker/40 hover:border-studio-border/60'
                        }`}
                        style={{
                          left: zone.startStep * zoneStepWidth,
                          width: zone.lengthSteps * zoneStepWidth,
                        }}
                      >
                      {/* Mini Note Blocks Rendering */}
                      <div className="flex-1 w-full relative">
                        {zone.id === activeZoneId && (
                          <div
                            className="pointer-events-none absolute inset-y-0 z-0 border-x border-studio-accent/60 bg-studio-accent/10"
                            style={{
                              left: `${selectionRange.startStep / zone.lengthSteps * 100}%`,
                              width: `${(selectionRange.endStep - selectionRange.startStep + 1) / zone.lengthSteps * 100}%`,
                            }}
                            title={`Selected steps ${selectionRange.startStep + 1}-${selectionRange.endStep + 1}`}
                          />
                        )}
                        {layer.automation?.filter(lane => lane.zoneId === zone.id && lane.points.length > 0).map(lane => {
                          const stroke = lane.target.startsWith('reverb')
                            ? '#fb7185'
                            : lane.target.startsWith('delay')
                              ? '#38bdf8'
                              : lane.target.startsWith('eq.')
                                ? '#60a5fa'
                                : lane.target.startsWith('compressor')
                                  ? '#34d399'
                                  : lane.target.startsWith('track.')
                                    ? '#c084fc'
                                    : lane.target === 'pitch.transpose'
                                      ? '#facc15'
                                      : lane.target === 'noise.gain'
                                        ? '#fb923c'
                                        : '#a78bfa';
                          const targetConfig = AUDIO_AUTOMATION_TARGET_CONFIG[lane.target];
                          const targetLabel = t(`editor.automation.targets.${targetConfig.labelKey}`);
                          return (
                            <svg
                              key={lane.id}
                              aria-label={`${targetLabel} automation`}
                              className="pointer-events-none absolute inset-0 z-[1] h-full w-full overflow-visible"
                              viewBox={`0 0 ${zone.lengthSteps} 24`}
                              preserveAspectRatio="none"
                            >
                              <title>{`${targetLabel} automation`}</title>
                              <polyline
                                points={lane.points.map(point => {
                                  const normalized = (point.value - targetConfig.min)
                                    / (targetConfig.max - targetConfig.min);
                                  return `${point.step},${22 - normalized * 20}`;
                                }).join(' ')}
                                fill="none"
                                stroke={stroke}
                                strokeWidth="1.5"
                                vectorEffect="non-scaling-stroke"
                              />
                            </svg>
                          );
                        })}
                        {zoneNotes.length > 0 ? (
                          <div className="w-full h-full relative">
                            {zoneNotes.map((note) => {
                              const leftPct = (note.step / zone.lengthSteps) * 100;
                              return (
                                <div
                                  key={note.id}
                                  className="absolute z-[2] h-1.5 rounded-sm"
                                  style={{
                                    left: `${leftPct}%`,
                                    width: `${Math.max(1, note.duration) / zone.lengthSteps * 100}%`,
                                    minWidth: 3,
                                    top: `${getMiniNoteY(layer, note)}px`,
                                    backgroundColor: layer.color,
                                    opacity: 0.8
                                  }}
                                />
                              );
                            })}
                          </div>
                        ) : (
                          <div className="h-full w-full" />
                        )}
                      </div>

                      {/* Playhead Indicator in Active Zone */}
                      {isCurrentZone && isPlaying && (
                        <div
                          className="absolute top-0 bottom-0 w-0.5 bg-red-500 shadow-[0_0_6px_#ef4444] z-10 transition-all duration-75"
                          style={{ left: `${Math.max(0, Math.min(zone.lengthSteps, currentStep - zone.startStep)) / zone.lengthSteps * 100}%` }}
                        />
                      )}

                      {/* Zone Clip Footer with Action Icons */}
                      <div className="flex justify-between items-center text-[8px] font-mono text-studio-text-dim px-0.5 z-20">
                        <span className="truncate">{zoneNotes.length > 0 ? `${zoneNotes.length} notes` : ''}</span>
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 hover:opacity-100 transition-opacity">
                          {zoneNotes.length > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setCopiedClip({ layerId: layer.id, notes: zoneNotes });
                                toast.success(`Copied ${layer.name} clip`);
                              }}
                              className="rounded p-0.5 hover:text-studio-text"
                              title="Copy Clip to Clipboard"
                            >
                              <Copy size={9} />
                            </button>
                          )}
                          {copiedClip && copiedClip.notes.length > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDuplicateZoneClip(layer.id, zone.id, zone.id);
                                onUpdateLayer(layer.id, {
                                  zoneNotes: {
                                    ...layer.zoneNotes,
                                    [zone.id]: copiedClip.notes.map(n => ({
                                      ...n,
                                      id: `note-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`
                                    }))
                                  }
                                });
                                toast.success(`Pasted clip into ${zone.name}`);
                              }}
                              className="rounded p-0.5 text-indigo-400 hover:text-studio-text"
                              title="Paste Copied Clip into this Zone"
                            >
                              <Disc size={9} />
                            </button>
                          )}
                          {zoneNotes.length > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleClearZoneClip(layer.id, zone.id);
                              }}
                              className="p-0.5 rounded hover:text-red-400"
                              title="Clear Clip"
                            >
                              <Trash2 size={9} />
                            </button>
                          )}
                        </div>
                        <span className="font-bold">{zone.name}</span>
                      </div>
                      <div
                        role="separator"
                        aria-label={`Resize ${zone.name}`}
                        onPointerDown={event => beginZoneDrag(event, zone, 'resize')}
                        className="audio-zone-resize absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize border-r border-white/20"
                      />
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Add Track Flyout Modal / Bar */}
      {showAddMenu && (
        <div className="flex flex-col gap-2 border-t border-studio-border bg-studio-panel-darker p-3 animate-in slide-in-from-bottom duration-150">
          <span className="text-xs font-bold uppercase tracking-wider text-studio-text">
            {t('editor.addInstrumentTrack')}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {INSTRUMENT_OPTIONS.map(instrument => (
              <button
                key={instrument.type}
                type="button"
                onClick={() => { onAddLayer(instrument.type); setShowAddMenu(false); }}
                className="flex items-center gap-1.5 rounded border border-studio-border bg-studio-panel px-2 py-1 text-xs text-studio-text-dim transition-colors hover:border-studio-accent hover:text-studio-text"
                title={t('editor.createInstrumentTrackTooltip', {
                  instrument: t(`editor.instruments.${instrument.type}`),
                  editor: t(`editor.editors.${instrument.editor}`),
                })}
              >
                <Layers size={12} className="text-studio-accent" />
                <span>{t(`editor.instruments.${instrument.type}`)}</span>
                <span className="text-[10px] text-studio-text-dim">
                  {t(`editor.editors.${instrument.editor}`)}
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => setShowAddMenu(false)}
              className="rounded border border-studio-border px-2 py-1 text-xs text-studio-text-dim"
              title={t('editor.closeInstrumentMenu')}
            >
              {t('editor.closeInstrumentMenu')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default AudioLayersManager;
