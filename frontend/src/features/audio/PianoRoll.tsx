import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  Trash2,
  Wand2,
  Piano,
  Drum,
  Guitar,
  AudioWaveform,
  ArrowUp,
  ArrowDown,
  Activity,
  CheckCircle2,
  Download,
  Upload,
  Scissors,
  Copy,
  ClipboardPaste,
  ChevronLeft,
  ChevronRight,
  Music2,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import {
  MidiNote,
  AudioTrackLayer,
  AudioStepRange,
  SongZone,
  CHROMATIC_NOTES,
  MUSICAL_SCALES,
  ROOT_NOTES,
  DRUM_VOICES,
  getInstrumentEditorKind,
  getStringTuning,
  midiToPitch,
  pitchToMidi,
  STRING_TUNING_PRESETS,
  type DrumVoiceId,
  normalizeMidiNotes,
} from './types';
import { downloadAudioFile, encodeMidiFile } from './audioExport';
import { StudioNativeSelect, StudioSegmentedControl } from '../../core/ui/Controls';
import { useTranslation } from 'react-i18next';

const DRUM_LANES = [
  { name: 'Crash Cymbal', pitch: 'C#3', icon: '💥' },
  { name: 'High Tom', pitch: 'A2', icon: '🪘' },
  { name: 'Mid Tom', pitch: 'G2', icon: '🪘' },
  { name: 'Open Hi-Hat', pitch: 'A#2', icon: '🔔' },
  { name: 'Closed Hi-Hat', pitch: 'F#2', icon: '🔊' },
  { name: 'Hand Clap', pitch: 'D#2', icon: '👏' },
  { name: 'Snare Drum', pitch: 'D2', icon: '💥' },
  { name: '808 Kick', pitch: 'C2', icon: '🥁' },
];

interface PianoRollProps {
  layer: AudioTrackLayer;
  zone: SongZone;
  sections: SongZone[];
  onSelectZone: (zoneId: string) => void;
  onTuningChange: (tuning: string[]) => void;
  songKey?: string;
  songScale?: string;
  currentStep?: number;
  isPlaying?: boolean;
  bpm?: number;
  selectionRange: AudioStepRange;
  onSelectionRangeChange: (range: AudioStepRange) => void;
  onNotesChange: (notes: MidiNote[]) => void;
  onTrackNotesChange: (zoneNotes: Record<string, MidiNote[]>) => void;
  onTrackTonalContextChange: (updates: Pick<AudioTrackLayer, 'key' | 'scale'>) => void;
  onAudition: (pitch: string, drumId?: DrumVoiceId) => void;
}

const STEPS = 32;
const TUNING_PITCHES = Array.from({ length: 84 }, (_, index) => midiToPitch(index + 12));
const getStepCount = (zone: SongZone) => Math.max(1, Math.round(zone.lengthSteps));

interface InstrumentGridProps {
  layer: AudioTrackLayer;
  zone: SongZone;
  sections: SongZone[];
  onSelectZone: (zoneId: string) => void;
  selectionRange: AudioStepRange;
  onSelectionRangeChange: (range: AudioStepRange) => void;
  onNotesChange: (notes: MidiNote[]) => void;
  onAudition: (pitch: string, drumId?: DrumVoiceId) => void;
  onExportMidi: () => void;
}

const createNoteId = () => `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

interface PianoNoteDragBase {
  noteId: string;
  pointerStartX: number;
  snapshot: MidiNote[];
  previewNotes: MidiNote[] | null;
}

type PianoNoteDrag = PianoNoteDragBase & (
  | {
    mode: 'move';
    originPitchIndex: number;
    headerHeight: number;
    rowHeight: number;
  }
  | {
    mode: 'resize';
    originalDuration: number;
  }
  | {
    mode: 'draw';
    startStep: number;
    note: string;
  }
);

interface NotePaintCell {
  key: string;
  createNote: () => MidiNote;
  findExisting: (notes: MidiNote[]) => MidiNote | undefined;
  eraseExisting?: boolean;
}

interface ActiveNotePaint {
  baseNotes: MidiNote[];
  mode: 'add' | 'erase';
  additions: MidiNote[];
  removedIds: Set<string>;
  visitedCells: Set<string>;
}

function useNotePainter(
  notes: MidiNote[],
  onNotesChange: (notes: MidiNote[]) => void,
  onCommit?: (mode: ActiveNotePaint['mode'], changedNotes: MidiNote[]) => void,
) {
  const [previewNotes, setPreviewNotes] = useState<MidiNote[] | null>(null);
  const paintRef = useRef<ActiveNotePaint | null>(null);
  const onNotesChangeRef = useRef(onNotesChange);
  const onCommitRef = useRef(onCommit);
  onNotesChangeRef.current = onNotesChange;
  onCommitRef.current = onCommit;

  useEffect(() => {
    const finishPaint = (commit: boolean) => {
      const paint = paintRef.current;
      if (!paint) return;
      if (commit && (paint.additions.length > 0 || paint.removedIds.size > 0)) {
        const nextNotes = paint.mode === 'add'
          ? [...paint.baseNotes, ...paint.additions]
          : paint.baseNotes.filter(note => !paint.removedIds.has(note.id));
        onNotesChangeRef.current(nextNotes);
        onCommitRef.current?.(
          paint.mode,
          paint.mode === 'add'
            ? paint.additions
            : paint.baseNotes.filter(note => paint.removedIds.has(note.id)),
        );
      }
      paintRef.current = null;
      setPreviewNotes(null);
    };

    const handlePointerUp = () => finishPaint(true);
    const handlePointerCancel = () => finishPaint(false);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    return () => {
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
    };
  }, []);

  const updatePreview = (paint: ActiveNotePaint) => {
    setPreviewNotes(paint.mode === 'add'
      ? [...paint.baseNotes, ...paint.additions]
      : paint.baseNotes.filter(note => !paint.removedIds.has(note.id)));
  };

  const begin = (event: React.PointerEvent<HTMLElement>, cell: NotePaintCell) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const existing = cell.findExisting(notes);
    if (existing && !cell.eraseExisting) return;
    event.preventDefault();

    const paint: ActiveNotePaint = {
      baseNotes: notes,
      mode: existing ? 'erase' : 'add',
      additions: [],
      removedIds: new Set(),
      visitedCells: new Set([cell.key]),
    };
    if (existing) paint.removedIds.add(existing.id);
    else paint.additions.push(cell.createNote());
    paintRef.current = paint;
    updatePreview(paint);
  };

  const enter = (event: React.PointerEvent<HTMLElement>, cell: NotePaintCell) => {
    const paint = paintRef.current;
    if (!paint || !(event.buttons & 1) || paint.visitedCells.has(cell.key)) return;
    paint.visitedCells.add(cell.key);
    const existing = cell.findExisting(paint.baseNotes);
    if (paint.mode === 'add') {
      if (existing) return;
      paint.additions.push(cell.createNote());
    } else {
      if (existing) paint.removedIds.add(existing.id);
      else return;
    }
    updatePreview(paint);
  };

  return { previewNotes, begin, enter };
}

const StepSelectionRuler: React.FC<{
  selectionRange: AudioStepRange;
  onSelectionRangeChange: (range: AudioStepRange) => void;
  steps?: number;
}> = ({ selectionRange, onSelectionRangeChange, steps = STEPS }) => {
  const { t } = useTranslation('audioMixer');
  const dragStartRef = useRef<number | null>(null);

  useEffect(() => {
    const finishSelection = () => {
      dragStartRef.current = null;
    };
    window.addEventListener('pointerup', finishSelection);
    window.addEventListener('pointercancel', finishSelection);
    return () => {
      window.removeEventListener('pointerup', finishSelection);
      window.removeEventListener('pointercancel', finishSelection);
    };
  }, []);

  const updateRange = (step: number) => {
    const startStep = dragStartRef.current ?? step;
    onSelectionRangeChange({
      startStep: Math.min(startStep, step),
      endStep: Math.max(startStep, step),
    });
  };

  return (
    <>
      {Array.from({ length: steps }, (_, step) => {
        const selected = step >= selectionRange.startStep && step <= selectionRange.endStep;
        return (
          <button
            key={step}
            type="button"
            aria-label={t('editor.selectStep', { step: step + 1 })}
            aria-pressed={selected}
            onClick={event => {
              if (event.detail === 0) {
                dragStartRef.current = step;
                updateRange(step);
              }
            }}
            onPointerDown={event => {
              if (event.button !== 0) return;
              event.preventDefault();
              dragStartRef.current = step;
              updateRange(step);
            }}
            onPointerEnter={event => {
              if (dragStartRef.current !== null && event.buttons === 1) updateRange(step);
            }}
            className={`min-w-[20px] flex-1 select-none touch-none border-r py-1 text-center font-mono text-[9px] ${
              selected
                ? 'bg-studio-accent/30 text-studio-text'
                : step % 16 === 0
                  ? 'bg-studio-panel text-studio-text'
                  : 'text-studio-text-dim'
            }`}
            title={t('editor.selectStepsTooltip', { step: step + 1 })}
          >
            {step % 4 === 0 ? Math.floor(step / 4) + 1 : ''}
          </button>
        );
      })}
    </>
  );
};

const SectionSelector: React.FC<Pick<InstrumentGridProps, 'zone' | 'sections' | 'onSelectZone'>> = ({
  zone,
  sections,
  onSelectZone,
}) => {
  const { t } = useTranslation('audioMixer');
  return (
    <label className="flex items-center gap-1.5 text-xs" title={t('editor.selectSection')}>
      <span className="text-studio-text-dim">{t('editor.songSection')}</span>
      <StudioNativeSelect
        aria-label={t('editor.songSection')}
        value={zone.id}
        onChange={event => onSelectZone(event.target.value)}
        className="max-w-40 truncate px-2 py-1 text-xs"
      >
        {sections.map(section => (
          <option key={section.id} value={section.id}>{section.name}</option>
        ))}
      </StudioNativeSelect>
    </label>
  );
};

const DrumStepGrid: React.FC<InstrumentGridProps> = ({
  layer,
  zone,
  sections,
  onSelectZone,
  selectionRange,
  onSelectionRangeChange,
  onNotesChange,
  onAudition,
  onExportMidi,
}) => {
  const { t } = useTranslation('audioMixer');
  const steps = getStepCount(zone);
  const notes = useMemo(
    () => normalizeMidiNotes(layer.zoneNotes[zone.id] || [], steps, layer.instrument.type),
    [layer.zoneNotes, layer.instrument.type, zone.id, steps],
  );
  const [velocity, setVelocity] = useState(0.82);
  const notePainter = useNotePainter(notes, onNotesChange);
  const renderNotes = notePainter.previewNotes ?? notes;

  const toggleHit = (drumId: DrumVoiceId, pitch: string, step: number) => {
    const existing = notes.find(note =>
      note.step === step && (note.drumId === drumId || (!note.drumId && note.note === pitch)),
    );
    if (existing) {
      onNotesChange(notes.filter(note => note.id !== existing.id));
      return;
    }
    onNotesChange([...notes, {
      id: createNoteId(),
      note: pitch,
      drumId,
      step,
      duration: 1,
      velocity,
    }]);
    onAudition(pitch, drumId);
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-studio-background text-studio-text">
      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-studio-border bg-studio-panel px-2 py-1">
        <div className="flex min-w-0 items-center gap-2">
          <span title={t('editor.editors.drum-grid')}>
            <Drum size={14} className="text-studio-accent" aria-hidden="true" />
          </span>
          <span className="truncate text-xs font-bold">{t('editor.instruments.drums')}: {layer.name}</span>
          <SectionSelector zone={zone} sections={sections} onSelectZone={onSelectZone} />
        </div>
        <label className="flex items-center gap-2 text-xs text-studio-text-dim" title={t('editor.velocity')}>
          <span>{t('editor.velocity')}</span>
          <input
            type="range"
            min="0.1"
            max="1"
            step="0.05"
            value={velocity}
            onChange={event => setVelocity(Number(event.target.value))}
            className="w-24 accent-studio-accent"
          />
          <span className="w-9 font-mono text-right">{Math.round(velocity * 100)}%</span>
        </label>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onExportMidi}
            className="rounded p-1 text-studio-text-dim hover:text-studio-accent"
            title={t('editor.exportMidi')}
            aria-label={t('editor.exportMidi')}
          >
            <Music2 size={13} />
          </button>
          <button
            type="button"
            disabled={notes.length === 0}
            onClick={() => onNotesChange([])}
            className="rounded p-1 text-studio-text-dim hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-40"
            title={t('editor.clearZone')}
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto custom-scrollbar p-2">
        <div className="min-w-[960px]">
          <div className="grid items-center gap-px" style={{ gridTemplateColumns: `8rem repeat(${steps}, minmax(1.5rem, 1fr))` }}>
            <div className="sticky left-0 z-10 bg-studio-panel-darker px-2 py-1 text-[10px] font-bold text-studio-text-dim">
              {zone.name}
            </div>
            <StepSelectionRuler
              selectionRange={selectionRange}
              onSelectionRangeChange={onSelectionRangeChange}
              steps={steps}
            />
            {DRUM_VOICES.map(voice => (
              <React.Fragment key={voice.id}>
                <div className="sticky left-0 z-10 flex h-9 items-center border-b border-studio-border/50 bg-studio-panel px-2 text-xs font-medium">
                  {t(`editor.drumVoices.${voice.id}`)}
                </div>
                {Array.from({ length: steps }, (_, step) => {
                  const hit = renderNotes.find(note =>
                    note.step === step && (note.drumId === voice.id || (!note.drumId && note.note === voice.pitch)),
                  );
                  const findExisting = (candidateNotes: MidiNote[]) => candidateNotes.find(note =>
                    note.step === step && (note.drumId === voice.id || (!note.drumId && note.note === voice.pitch)),
                  );
                  const paintCell: NotePaintCell = {
                    key: `${voice.id}:${step}`,
                    createNote: () => ({
                      id: createNoteId(),
                      note: voice.pitch,
                      drumId: voice.id,
                      step,
                      duration: 1,
                      velocity,
                    }),
                    findExisting,
                    eraseExisting: true,
                  };
                  return (
                    <button
                      key={step}
                      type="button"
                      aria-label={`${t(`editor.drumVoices.${voice.id}`)}, ${t('editor.step', { step: step + 1 })}`}
                      aria-pressed={Boolean(hit)}
                      onPointerDown={event => {
                        notePainter.begin(event, paintCell);
                        if (!hit) onAudition(voice.pitch, voice.id);
                      }}
                      onPointerEnter={event => notePainter.enter(event, paintCell)}
                      onClick={event => {
                        if (event.detail === 0) toggleHit(voice.id, voice.pitch, step);
                      }}
                      className={`h-9 border-b border-r border-studio-border/40 transition-colors ${
                        hit
                          ? 'bg-studio-accent text-white shadow-inner'
                          : selectionRange.startStep <= step && step <= selectionRange.endStep
                            ? 'bg-studio-accent/15 hover:bg-studio-accent/30'
                          : step % 4 === 0
                            ? 'bg-studio-panel-darker hover:bg-studio-accent/30'
                            : 'bg-studio-panel hover:bg-studio-accent/20'
                      }`}
                      title={`${t(`editor.drumVoices.${voice.id}`)} · ${t('editor.step', { step: step + 1 })}${hit ? ` · ${Math.round(hit.velocity * 100)}%` : ''}`}
                    >
                      {hit && <span className="text-[9px] font-bold">{Math.round(hit.velocity * 100)}</span>}
                    </button>
                  );
                })}
              </React.Fragment>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

const TablatureGrid: React.FC<InstrumentGridProps & { onTuningChange: (tuning: string[]) => void }> = ({
  layer,
  zone,
  sections,
  onSelectZone,
  selectionRange,
  onSelectionRangeChange,
  onTuningChange,
  onNotesChange,
  onAudition,
  onExportMidi,
}) => {
  const { t } = useTranslation('audioMixer');
  const steps = getStepCount(zone);
  const notes = useMemo(
    () => normalizeMidiNotes(layer.zoneNotes[zone.id] || [], steps, layer.instrument.type),
    [layer.zoneNotes, layer.instrument.type, zone.id, steps],
  );
  const [selectedFret, setSelectedFret] = useState(0);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [resizePreviewNotes, setResizePreviewNotes] = useState<MidiNote[] | null>(null);
  const resizeRef = useRef<{
    noteId: string;
    pointerId: number;
    pointerStartX: number;
    stepWidth: number;
    originalDuration: number;
    snapshot: MidiNote[];
    previewNotes: MidiNote[] | null;
  } | null>(null);
  const onNotesChangeRef = useRef(onNotesChange);
  useEffect(() => {
    onNotesChangeRef.current = onNotesChange;
  }, [onNotesChange]);
  const notePainter = useNotePainter(notes, onNotesChange, (mode, paintedNotes) => {
    if (mode === 'add' && paintedNotes[0]) setSelectedNoteId(paintedNotes[0].id);
  });
  const renderNotes = resizePreviewNotes ?? notePainter.previewNotes ?? notes;
  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const drag = resizeRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const deltaSteps = Math.round(
        (event.clientX - drag.pointerStartX) / Math.max(drag.stepWidth, 1),
      );
      const resizedNotes = drag.snapshot.map(note => note.id === drag.noteId
        ? { ...note, duration: Math.max(1, drag.originalDuration + deltaSteps) }
        : note);
      drag.previewNotes = normalizeMidiNotes(
        resizedNotes,
        steps,
        layer.instrument.type,
      );
      setResizePreviewNotes(drag.previewNotes);
    };
    const finishResize = (event: PointerEvent) => {
      const drag = resizeRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (drag.previewNotes) {
        onNotesChangeRef.current(drag.previewNotes);
      }
      resizeRef.current = null;
      setResizePreviewNotes(null);
    };
    const cancelResize = (event: PointerEvent) => {
      if (resizeRef.current?.pointerId !== event.pointerId) return;
      resizeRef.current = null;
      setResizePreviewNotes(null);
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishResize);
    window.addEventListener('pointercancel', cancelResize);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishResize);
      window.removeEventListener('pointercancel', cancelResize);
    };
  }, [layer.instrument.type, steps]);
  const tuning = getStringTuning(layer.instrument);
  const instrumentPresets = layer.instrument.type === 'guitar'
    ? STRING_TUNING_PRESETS.guitar
    : layer.instrument.type === 'bass'
      ? STRING_TUNING_PRESETS.bass
      : STRING_TUNING_PRESETS.violin;
  const positionLabel = layer.instrument.type === 'violin'
    ? t('editor.position')
    : t('editor.fret');
  const tuningValue = instrumentPresets.find(preset =>
    JSON.stringify(preset.strings) === JSON.stringify(tuning),
  )?.id ?? 'custom';

  const fretOnString = (note: MidiNote, stringIndex: number): number | null => {
    if (note.stringIndex !== undefined) {
      return note.stringIndex === stringIndex ? note.fret ?? 0 : null;
    }
    const pitch = pitchToMidi(note.note);
    const openPitch = pitchToMidi(tuning[stringIndex] ?? '');
    if (pitch === null || openPitch === null) return null;
    const fret = pitch - openPitch;
    return fret >= 0 && fret <= 24 ? fret : null;
  };

  const toggleNote = (stringIndex: number, step: number) => {
    const openPitch = pitchToMidi(tuning[stringIndex] ?? '');
    if (openPitch === null) return;
    const pitch = midiToPitch(openPitch + selectedFret);
    const existing = notes.find(note =>
      note.step === step && fretOnString(note, stringIndex) !== null,
    );
    if (existing) {
      if (fretOnString(existing, stringIndex) !== selectedFret) {
        onNotesChange(normalizeMidiNotes(
          notes.map(note => note.id === existing.id
            ? { ...note, note: pitch, stringIndex, fret: selectedFret }
            : note),
          steps,
          layer.instrument.type,
        ));
      }
      setSelectedNoteId(existing.id);
      onAudition(pitch);
      return;
    }
    const newNote: MidiNote = {
      id: createNoteId(),
      note: pitch,
      stringIndex,
      fret: selectedFret,
      step,
      duration: 1,
      velocity: 0.82,
    };
    onNotesChange([...notes, newNote]);
    setSelectedNoteId(newNote.id);
    onAudition(pitch);
  };

  const selectedNote = renderNotes.find(note => note.id === selectedNoteId);

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-studio-background text-studio-text">
      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-studio-border bg-studio-panel px-2 py-1">
        <div className="flex min-w-0 items-center gap-2">
          {layer.instrument.type === 'violin'
            ? <span title={t('editor.editors.fingerboard')}>
                <AudioWaveform size={14} className="text-studio-accent" aria-hidden="true" />
              </span>
            : <span title={t('editor.editors.tablature')}>
                <Guitar size={14} className="text-studio-accent" aria-hidden="true" />
              </span>}
          <span className="truncate text-xs font-bold">{t(`editor.instruments.${layer.instrument.type}`)}: {layer.name}</span>
          <SectionSelector zone={zone} sections={sections} onSelectZone={onSelectZone} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-studio-text-dim">
            <span>{t('editor.tuning')}</span>
            <StudioNativeSelect
              aria-label={t('editor.tuning')}
              value={tuningValue}
              onChange={event => {
                const preset = instrumentPresets.find(item => item.id === event.target.value);
                if (preset) onTuningChange([...preset.strings]);
              }}
              className="max-w-32 px-2 py-1 text-xs"
            >
              {instrumentPresets.map(preset => (
                <option key={preset.id} value={preset.id}>
                  {t(`editor.tunings.${preset.id}`, { defaultValue: preset.name })}
                </option>
              ))}
              <option value="custom">{t('editor.customTuning')}</option>
            </StudioNativeSelect>
          </label>
          <label className="flex items-center gap-1.5 text-xs text-studio-text-dim">
            <span>{positionLabel}</span>
            <input
              type="number"
              min="0"
              max="24"
              value={selectedFret}
              onChange={event => setSelectedFret(Math.max(0, Math.min(24, Number(event.target.value) || 0)))}
              className="w-12 rounded border border-studio-border bg-studio-panel-darker px-1.5 py-1 text-center font-mono text-xs text-studio-text"
            />
          </label>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onExportMidi}
              className="rounded p-1 text-studio-text-dim hover:text-studio-accent"
              title={t('editor.exportMidi')}
              aria-label={t('editor.exportMidi')}
            >
              <Music2 size={13} />
            </button>
            <button
              type="button"
              disabled={notes.length === 0}
              onClick={() => {
                onNotesChange([]);
                setSelectedNoteId(null);
              }}
              className="rounded p-1 text-studio-text-dim hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-40"
              title={t('editor.clearZone')}
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>
      </div>
      {tuningValue === 'custom' && (
        <div className="flex shrink-0 flex-wrap gap-2 border-b border-studio-border bg-studio-panel-darker px-2 py-1">
          {tuning.map((openPitch, stringIndex) => (
            <label key={stringIndex} className="flex items-center gap-1 text-[10px] text-studio-text-dim">
              <span>{t('editor.string', { index: tuning.length - stringIndex })}</span>
              <StudioNativeSelect
                aria-label={t('editor.string', { index: tuning.length - stringIndex })}
                value={openPitch}
                onChange={event => {
                  const next = [...tuning];
                  next[stringIndex] = event.target.value;
                  onTuningChange(next);
                }}
                className="w-16 px-1 py-0.5 font-mono text-xs"
              >
                {TUNING_PITCHES.map(pitch => (
                  <option key={pitch} value={pitch}>{pitch}</option>
                ))}
              </StudioNativeSelect>
            </label>
          ))}
          <span className="self-center text-[10px] text-studio-text-dim">{t('editor.tuningPitchHint')}</span>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto custom-scrollbar p-2">
        <div className="min-w-[960px]">
          <div className="grid items-center gap-px" style={{ gridTemplateColumns: `5rem repeat(${steps}, minmax(1.5rem, 1fr))` }}>
            <div className="sticky left-0 z-10 bg-studio-panel-darker px-2 py-1 text-[10px] font-bold text-studio-text-dim">
              {zone.name}
            </div>
            <StepSelectionRuler
              selectionRange={selectionRange}
              onSelectionRangeChange={onSelectionRangeChange}
              steps={steps}
            />
            {[...tuning.keys()].reverse().map(stringIndex => (
              <React.Fragment key={stringIndex}>
                <div className="sticky left-0 z-10 flex h-10 items-center border-b border-studio-border/50 bg-studio-panel px-2 font-mono text-xs">
                  {tuning[stringIndex]} <span className="ml-1 text-[10px] text-studio-text-dim">({tuning.length - stringIndex})</span>
                </div>
                {Array.from({ length: steps }, (_, step) => {
                  const note = renderNotes.find(item =>
                    item.step === step && fretOnString(item, stringIndex) !== null,
                  );
                  const heldNote = note ? undefined : renderNotes.find(item =>
                    item.step < step
                    && item.step + Math.max(1, item.duration || 1) > step
                    && fretOnString(item, stringIndex) !== null,
                  );
                  const fret = note ? fretOnString(note, stringIndex) : null;
                  const openPitch = pitchToMidi(tuning[stringIndex] ?? '');
                  const targetPitch = openPitch === null ? null : midiToPitch(openPitch + selectedFret);
                  const paintCell: NotePaintCell | null = targetPitch === null ? null : {
                    key: `${stringIndex}:${selectedFret}:${step}`,
                    createNote: () => ({
                      id: createNoteId(),
                      note: targetPitch,
                      stringIndex,
                      fret: selectedFret,
                      step,
                      duration: 1,
                      velocity: 0.82,
                    }),
                    findExisting: candidateNotes => candidateNotes.find(item =>
                      item.step === step && fretOnString(item, stringIndex) !== null,
                    ),
                  };
                  return (
                    <button
                      key={step}
                      type="button"
                      aria-label={`${t('editor.string', { index: tuning.length - stringIndex })}, ${positionLabel} ${selectedFret}, ${t('editor.step', { step: step + 1 })}`}
                      aria-pressed={Boolean(note || heldNote)}
                      onPointerDown={event => {
                        if (!note && paintCell) notePainter.begin(event, paintCell);
                      }}
                      onPointerEnter={event => {
                        if (paintCell) notePainter.enter(event, paintCell);
                      }}
                      onClick={event => {
                        if (event.detail === 0) toggleNote(stringIndex, step);
                        else if (note) {
                          setSelectedNoteId(note.id);
                          onAudition(note.note);
                        }
                      }}
                      onContextMenu={event => {
                        const noteToDelete = note ?? heldNote;
                        if (!noteToDelete) return;
                        event.preventDefault();
                        onNotesChange(notes.filter(item => item.id !== noteToDelete.id));
                      }}
                      className={`relative h-10 border-b border-r border-studio-border/40 transition-colors ${
                        note
                          ? 'z-20 bg-studio-accent text-white'
                          : heldNote
                            ? 'bg-studio-accent/20'
                          : selectionRange.startStep <= step && step <= selectionRange.endStep
                            ? 'bg-studio-accent/15 hover:bg-studio-accent/30'
                          : step % 4 === 0
                            ? 'bg-studio-panel-darker hover:bg-studio-accent/30'
                            : 'bg-studio-panel hover:bg-studio-accent/20'
                      }`}
                      title={note
                        ? `${note.note} · ${t('editor.string', { index: tuning.length - stringIndex })} · ${positionLabel} ${fret} · ${t('editor.step', { step: step + 1 })} · ${t('editor.tabNoteTooltip')}`
                        : heldNote
                          ? t('editor.tabSustainInsertTooltip')
                          : `${t('editor.string', { index: tuning.length - stringIndex })} · ${positionLabel} ${selectedFret} · ${t('editor.step', { step: step + 1 })}`}
                    >
                      {note && (
                        <span
                          className="pointer-events-none absolute left-0.5 top-1 bottom-1 z-10 inline-flex items-center gap-1 overflow-visible rounded bg-studio-accent/80 px-1"
                          style={{
                            width: `calc(${Math.min(steps - step, Math.max(1, note.duration || 1)) * 100}% + ${Math.max(0, Math.min(steps - step, Math.max(1, note.duration || 1)) - 1)}px)`,
                          }}
                        >
                          <span
                            onClick={event => {
                              event.stopPropagation();
                              setSelectedNoteId(note.id);
                              onAudition(note.note);
                            }}
                            className={`pointer-events-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[10px] font-bold ${
                              selectedNoteId === note.id ? 'bg-white text-studio-accent' : 'bg-studio-accent text-white'
                            }`}
                          >
                            {fret}
                          </span>
                          {note.duration > 1 && (
                            <span className="text-[8px] font-mono text-white/90">{note.duration}x</span>
                          )}
                          <span
                            role="separator"
                            aria-orientation="vertical"
                            aria-label={t('editor.resizeNoteTooltip', {
                              note: note.note,
                              step: note.step + 1,
                            })}
                            title={t('editor.resizeNoteTooltip', {
                              note: note.note,
                              step: note.step + 1,
                            })}
                            tabIndex={0}
                            onPointerDown={event => {
                              if (event.button !== 0 || !event.isPrimary) return;
                              event.preventDefault();
                              event.stopPropagation();
                              const cell = event.currentTarget.closest('button');
                              resizeRef.current = {
                                noteId: note.id,
                                pointerId: event.pointerId,
                                pointerStartX: event.clientX,
                                stepWidth: cell?.getBoundingClientRect().width ?? 0,
                                originalDuration: Math.max(1, note.duration || 1),
                                snapshot: notes.map(item => ({ ...item })),
                                previewNotes: null,
                              };
                              setSelectedNoteId(note.id);
                            }}
                            onKeyDown={event => {
                              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                              event.preventDefault();
                              const delta = event.key === 'ArrowRight' ? 1 : -1;
                              onNotesChange(normalizeMidiNotes(
                                notes.map(item => item.id === note.id
                                  ? { ...item, duration: Math.max(1, item.duration + delta) }
                                  : item),
                                steps,
                                layer.instrument.type,
                              ));
                            }}
                            className="pointer-events-auto absolute right-0 top-0 h-full w-1.5 cursor-ew-resize touch-none bg-white/50 hover:bg-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-white"
                          />
                        </span>
                      )}
                    </button>
                  );
                })}
              </React.Fragment>
            ))}
          </div>
        </div>
      </div>
      {selectedNote && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 border-t border-studio-border bg-studio-panel-darker px-2 py-1 text-xs">
          <span className="font-mono font-bold text-studio-accent">{selectedNote.note}</span>
          <label className="flex items-center gap-1 text-studio-text-dim">
            {t('editor.velocity')}
            <input
              type="range"
              min="0.1"
              max="1"
              step="0.05"
              value={selectedNote.velocity}
              onChange={event => onNotesChange(notes.map(note =>
                note.id === selectedNote.id ? { ...note, velocity: Number(event.target.value) } : note,
              ))}
              className="w-24 accent-studio-accent"
            />
          </label>
          {[1, 2, 4, 8, 16].map(duration => (
            <button
              key={duration}
              type="button"
              onClick={() => onNotesChange(normalizeMidiNotes(
                notes.map(note => note.id === selectedNote.id ? { ...note, duration } : note),
                steps,
                layer.instrument.type,
              ))}
              className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                selectedNote.duration === duration ? 'bg-studio-accent text-white' : 'bg-studio-panel text-studio-text-dim'
              }`}
              aria-pressed={selectedNote.duration === duration}
              aria-label={t('editor.noteLengthTooltip', {
                duration,
                target: t('editor.scope.selected'),
              })}
              title={t('editor.noteLengthTooltip', {
                duration,
                target: t('editor.scope.selected'),
              })}
            >
              {duration}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              onNotesChange(notes.filter(note => note.id !== selectedNote.id));
              setSelectedNoteId(null);
            }}
            className="ml-auto text-red-400 hover:text-red-300"
            title={t('editor.deleteSelectedNote')}
          >
            <Trash2 size={13} />
          </button>
        </div>
      )}
    </div>
  );
};

export const PianoRoll: React.FC<PianoRollProps> = ({
  layer,
  zone,
  sections,
  onSelectZone,
  onTuningChange,
  songKey = 'C',
  songScale = 'Minor',
  currentStep = 0,
  isPlaying = false,
  bpm = 120,
  selectionRange,
  onSelectionRangeChange,
  onNotesChange,
  onTrackNotesChange,
  onTrackTonalContextChange,
  onAudition
}) => {
  const { t } = useTranslation('audioMixer');
  const steps = getStepCount(zone);
  const notes = useMemo(
    () => normalizeMidiNotes(layer.zoneNotes[zone.id] || [], steps, layer.instrument.type),
    [layer.zoneNotes, layer.instrument.type, zone.id, steps],
  );
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(new Set());
  const [processingScope, setProcessingScope] = useState<'selected' | 'range' | 'zone' | 'track'>('selected');
  const [octaveFilter, setOctaveFilter] = useState<'all' | 'high' | 'mid' | 'low'>('all');
  const [showVelocityLane, setShowVelocityLane] = useState<boolean>(true);
  const [clipboardNotes, setClipboardNotes] = useState<MidiNote[] | null>(null);
  const [dragPreviewNotes, setDragPreviewNotes] = useState<MidiNote[] | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const keyboardRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<PianoNoteDrag | null>(null);
  const onNotesChangeRef = useRef(onNotesChange);
  onNotesChangeRef.current = onNotesChange;
  const renderNotes = dragPreviewNotes ?? notes;
  const activeKey = layer.key ?? songKey;
  const activeScale = layer.scale ?? songScale;
  const localCurrentStep = Math.max(0, Math.min(steps, currentStep - zone.startStep));

  useEffect(() => {
    setSelectedNoteId(null);
    setSelectedNoteIds(new Set());
  }, [layer.id, zone.id]);

  // Compute in-scale notes for scale highlighting
  const inScaleNotes = useMemo(() => {
    const scaleIntervals = MUSICAL_SCALES[activeScale] || MUSICAL_SCALES['Minor'];
    const rootIndex = ROOT_NOTES.indexOf(activeKey);
    const validPitchClasses = new Set<string>();
    scaleIntervals.forEach(interval => {
      const pitchIdx = (rootIndex + interval) % 12;
      validPitchClasses.add(ROOT_NOTES[pitchIdx]);
    });
    return validPitchClasses;
  }, [activeKey, activeScale]);

  const isDrums = layer.instrument.type === 'drums';

  // Filter notes to display based on octave filter or drum kit
  const displayedNotes = useMemo(() => {
    if (isDrums) return DRUM_LANES.map(d => d.pitch);
    if (octaveFilter === 'high') return CHROMATIC_NOTES.slice(0, 13); // C5 to C4
    if (octaveFilter === 'mid') return CHROMATIC_NOTES.slice(12, 25); // C4 to C3
    if (octaveFilter === 'low') return CHROMATIC_NOTES.slice(24, 37); // C3 to C2
    return CHROMATIC_NOTES.slice(12, 37); // Default 2 octaves
  }, [octaveFilter, isDrums]);

  const isBlackKey = (note: string) => note.includes('#');

  const getPitchClass = (noteStr: string) => noteStr.replace(/[0-9]/g, '');

  const isInScale = (noteStr: string) => {
    const pc = getPitchClass(noteStr);
    return inScaleNotes.has(pc);
  };

  const selectPianoNote = (noteId: string, extendSelection: boolean) => {
    if (!extendSelection) {
      setSelectedNoteId(noteId);
      setSelectedNoteIds(new Set([noteId]));
      return;
    }

    const next = new Set(selectedNoteIds);
    if (next.size === 0 && selectedNoteId) next.add(selectedNoteId);
    if (next.has(noteId)) next.delete(noteId);
    else next.add(noteId);
    const nextActiveId = next.has(noteId) ? noteId : next.values().next().value ?? null;
    setSelectedNoteIds(next);
    setSelectedNoteId(nextActiveId);
  };

  const getProcessingTargetIds = (): Set<string> => {
    if (processingScope === 'selected') {
      const selected = selectedNoteIds.size > 0
        ? selectedNoteIds
        : selectedNoteId
          ? new Set([selectedNoteId])
          : new Set<string>();
      return new Set([...selected].filter(id => notes.some(note => note.id === id)));
    }
    if (processingScope === 'range') {
      return new Set(notes
        .filter(note => note.step >= selectionRange.startStep && note.step <= selectionRange.endStep)
        .map(note => note.id));
    }
    if (processingScope === 'zone') return new Set(notes.map(note => note.id));
    return new Set(Object.values(layer.zoneNotes).flat().map(note => note.id));
  };

  const getProcessingTargetNotes = (): MidiNote[] => {
    if (processingScope === 'track') return Object.values(layer.zoneNotes).flat();
    const targetIds = getProcessingTargetIds();
    return notes.filter(note => targetIds.has(note.id));
  };

  const applyToProcessingTarget = (
    transform: (note: MidiNote) => MidiNote,
  ): { targetedCount: number; activeZoneNotes: MidiNote[] } => {
    if (processingScope === 'track') {
      let targetedCount = 0;
      const nextZoneNotes = Object.fromEntries(
        Object.entries(layer.zoneNotes).map(([zoneId, zoneNotes]) => {
          const transformedNotes = zoneNotes.map(note => {
            targetedCount += 1;
            return transform(note);
          });
          const targetZone = sections.find(item => item.id === zoneId);
          const stepCount = targetZone
            ? getStepCount(targetZone)
            : transformedNotes.reduce((max, note) => Math.max(max, note.step + note.duration), 1);
          return [
            zoneId,
            normalizeMidiNotes(transformedNotes, stepCount, layer.instrument.type),
          ];
        }),
      );
      onTrackNotesChange(nextZoneNotes);
      return { targetedCount, activeZoneNotes: nextZoneNotes[zone.id] || [] };
    }

    const targetIds = getProcessingTargetIds();
    const nextNotes = notes.map(note => {
      if (!targetIds.has(note.id)) return note;
      return transform(note);
    });
    const normalizedNotes = normalizeMidiNotes(nextNotes, steps, layer.instrument.type);
    onNotesChangeRef.current(normalizedNotes);
    return { targetedCount: targetIds.size, activeZoneNotes: normalizedNotes };
  };

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      const grid = gridRef.current;
      if (!drag || !grid) return;
      const stepWidth = grid.scrollWidth / steps;
      const deltaSteps = Math.round((event.clientX - drag.pointerStartX) / Math.max(stepWidth, 1));
      let next: MidiNote[];

      if (drag.mode === 'draw') {
        const endStep = Math.max(0, Math.min(steps - 1, drag.startStep + deltaSteps));
        const note = drag.snapshot.find(item => item.id === drag.noteId);
        if (!note) return;
        const startStep = Math.min(drag.startStep, endStep);
        next = [
          ...drag.snapshot.filter(item => item.id !== drag.noteId),
          {
            ...note,
            step: startStep,
            duration: Math.abs(endStep - drag.startStep) + 1,
          },
        ];
      } else if (drag.mode === 'resize') {
        next = drag.snapshot.map(note => note.id === drag.noteId
          ? { ...note, duration: Math.max(1, drag.originalDuration + deltaSteps) }
          : note);
      } else {
        const bounds = grid.getBoundingClientRect();
        const localY = event.clientY - bounds.top + grid.scrollTop - drag.headerHeight;
        if (keyboardRef.current && keyboardRef.current.scrollTop !== grid.scrollTop) {
          keyboardRef.current.scrollTop = grid.scrollTop;
        }
        const targetRow = Math.max(
          0,
          Math.min(displayedNotes.length - 1, Math.floor(localY / drag.rowHeight)),
        );
        const targetPitchIndex = CHROMATIC_NOTES.indexOf(displayedNotes[targetRow]);
        if (targetPitchIndex === -1) return;
        const pitchDelta = targetPitchIndex - drag.originPitchIndex;
        const targetIds = selectedNoteIds.size > 0 && selectedNoteIds.has(drag.noteId)
          ? selectedNoteIds
          : new Set([drag.noteId]);
        next = drag.snapshot.map(note => {
          if (!targetIds.has(note.id)) return note;
          const nextStep = Math.max(0, Math.min(steps - 1, note.step + deltaSteps));
          const originPitchIndex = CHROMATIC_NOTES.indexOf(note.note);
          const nextPitchIndex = originPitchIndex === -1
            ? drag.originPitchIndex
            : Math.max(0, Math.min(CHROMATIC_NOTES.length - 1, originPitchIndex + pitchDelta));
          const movedNote = {
            ...note,
            step: nextStep,
            note: CHROMATIC_NOTES[nextPitchIndex] || note.note,
          };
          const collidesWithStationaryNote = drag.snapshot.some(other =>
            !targetIds.has(other.id)
            && other.note === movedNote.note
            && other.step === movedNote.step,
          );
          return collidesWithStationaryNote ? note : movedNote;
        });
      }

      drag.previewNotes = normalizeMidiNotes(next, steps, layer.instrument.type);
      setDragPreviewNotes(drag.previewNotes);
    };
    const handlePointerUp = () => {
      const drag = dragRef.current;
      if (!drag) return;
      if (drag.previewNotes) {
        onNotesChangeRef.current(
          normalizeMidiNotes(drag.previewNotes, steps, layer.instrument.type),
        );
      }
      dragRef.current = null;
      setDragPreviewNotes(null);
    };
    const handlePointerCancel = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      setDragPreviewNotes(null);
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
    };
  }, [displayedNotes, layer.instrument.type, selectedNoteIds, steps]);

  useEffect(() => {
    const handleDelete = (event: KeyboardEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        (event.target instanceof HTMLElement &&
          (event.target.isContentEditable || event.target.closest('input, textarea, select, [contenteditable="true"]')))
      ) return;
      if (event.key !== 'Delete' && event.key !== 'Backspace') return;

      const selectedIds = selectedNoteIds.size > 0
        ? selectedNoteIds
        : selectedNoteId
          ? new Set([selectedNoteId])
          : new Set<string>();
      if (selectedIds.size === 0) return;

      const nextNotes = notes.filter(note => !selectedIds.has(note.id));
      if (nextNotes.length === notes.length) return;
      event.preventDefault();
      onNotesChangeRef.current(nextNotes);
      setSelectedNoteId(null);
      setSelectedNoteIds(new Set());
    };

    window.addEventListener('keydown', handleDelete);
    return () => window.removeEventListener('keydown', handleDelete);
  }, [notes, selectedNoteId, selectedNoteIds]);

  // Toggle or add note on grid
  const handleCellClick = (note: string, stepIndex: number) => {
    const existingIndex = notes.findIndex(n => n.note === note && n.step === stepIndex);
    if (existingIndex !== -1) {
      // Remove note
      const next = notes.filter((_, i) => i !== existingIndex);
      onNotesChange(next);
      setSelectedNoteId(null);
      setSelectedNoteIds(new Set());
    } else {
      // Add note
      const newNote: MidiNote = {
        id: `note-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
        note,
        step: stepIndex,
        duration: 1,
        velocity: 0.8
      };

      onNotesChange([...notes, newNote]);
      setSelectedNoteId(newNote.id);
      setSelectedNoteIds(new Set([newNote.id]));
      onAudition(note);
    }
  };

  const handleCellPointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
    note: string,
    stepIndex: number,
  ) => {
    if (
      event.button !== 0 ||
      !event.isPrimary ||
      notes.some(item => item.note === note && item.step === stepIndex)
    ) return;
    event.preventDefault();
    const newNote: MidiNote = {
      id: createNoteId(),
      note,
      step: stepIndex,
      duration: 1,
      velocity: 0.8,
    };
    const previewNotes = normalizeMidiNotes(
      [...notes, newNote],
      steps,
      layer.instrument.type,
    );
    dragRef.current = {
      mode: 'draw',
      noteId: newNote.id,
      pointerStartX: event.clientX,
      startStep: stepIndex,
      note,
      snapshot: previewNotes,
      previewNotes,
    };
    setDragPreviewNotes(previewNotes);
    setSelectedNoteId(newNote.id);
    setSelectedNoteIds(new Set([newNote.id]));
    onAudition(note);
  };

  const handleSustainInsertPointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
    sustainedNote: MidiNote,
  ) => {
    if (!event.altKey || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    event.stopPropagation();
    const duration = Math.min(
      steps - sustainedNote.step,
      Math.max(1, sustainedNote.duration || 1),
    );
    const bounds = event.currentTarget.getBoundingClientRect();
    const stepWidth = bounds.width / duration;
    const offset = Math.floor(
      (event.clientX - bounds.left) / Math.max(stepWidth, 1),
    );
    const step = Math.min(steps - 1, sustainedNote.step + offset);
    if (step <= sustainedNote.step) {
      selectPianoNote(sustainedNote.id, false);
      return;
    }

    const insertedNote: MidiNote = {
      ...sustainedNote,
      id: createNoteId(),
      step,
      duration: 1,
    };
    const nextNotes = normalizeMidiNotes(
      [...notes, insertedNote],
      steps,
      layer.instrument.type,
    );
    onNotesChange(nextNotes);
    setSelectedNoteId(insertedNote.id);
    setSelectedNoteIds(new Set([insertedNote.id]));
    onAudition(insertedNote.note);
  };

  // Note modifications: Transpose
  const handleTranspose = (semitones: number) => {
    const result = applyToProcessingTarget(n => {
      const idx = CHROMATIC_NOTES.indexOf(n.note);
      if (idx === -1) return n;
      const targetIdx = Math.max(0, Math.min(CHROMATIC_NOTES.length - 1, idx + semitones));
      return { ...n, note: CHROMATIC_NOTES[targetIdx] };
    });
    if (result.targetedCount === 0) return;
    toast.success(`Transposed ${semitones > 0 ? `+${semitones}` : semitones} semitones`);
    const auditionNote = result.activeZoneNotes.find(note => note.note);
    if (auditionNote) onAudition(auditionNote.note);
  };

  // Note modifications: Scale Quantize
  const handleScaleQuantize = () => {
    let modifiedCount = 0;
    const result = applyToProcessingTarget(n => {
      if (isInScale(n.note)) return n;
      // Find nearest in-scale note
      const currentIdx = CHROMATIC_NOTES.indexOf(n.note);
      for (let offset = 1; offset <= 3; offset++) {
        if (currentIdx - offset >= 0 && isInScale(CHROMATIC_NOTES[currentIdx - offset])) {
          modifiedCount++;
          return { ...n, note: CHROMATIC_NOTES[currentIdx - offset] };
        }
        if (currentIdx + offset < CHROMATIC_NOTES.length && isInScale(CHROMATIC_NOTES[currentIdx + offset])) {
          modifiedCount++;
          return { ...n, note: CHROMATIC_NOTES[currentIdx + offset] };
        }
      }
      return n;
    });
    if (result.targetedCount === 0) return;
    toast.success(`Quantized ${modifiedCount} off-key notes to ${activeKey} ${activeScale}`);
  };

  // Note modifications: Humanize Velocity
  const handleHumanize = () => {
    const result = applyToProcessingTarget(n => {
      const delta = (Math.random() - 0.5) * 0.25;
      const vel = Math.max(0.3, Math.min(1.0, (n.velocity || 0.8) + delta));
      return { ...n, velocity: Number(vel.toFixed(2)) };
    });
    if (result.targetedCount === 0) return;
    toast.success('Humanized note velocities for organic groove');
  };

  // Preset Generator
  const handleGeneratePreset = () => {
    const presetNotes: MidiNote[] = [];
    const root = activeKey;
    const isDrums = layer.instrument.type === 'drums';
    const isBass = layer.instrument.type === 'monosynth';

    if (isDrums) {
      // 4-on-the-floor beat
      for (let s = 0; s < steps; s += 4) {
        presetNotes.push({ id: `kick-${s}`, note: 'C2', step: s, duration: 1, velocity: 0.95 });
        if (s % 8 === 4) {
          presetNotes.push({ id: `snare-${s}`, note: 'D2', step: s, duration: 1, velocity: 0.85 });
        }
      }
      for (let s = 2; s < steps; s += 4) {
        presetNotes.push({ id: `hat-${s}`, note: 'F#2', step: s, duration: 1, velocity: 0.7 });
      }
    } else if (isBass) {
      // Syncopated root-note bassline
      const bassSteps = [0, 3, 6, 10, 12, 16, 19, 22, 26, 28];
      for (let offset = 0; offset < steps; offset += STEPS) {
        bassSteps.forEach(stepInPhrase => {
          const step = offset + stepInPhrase;
          if (step < steps) {
            presetNotes.push({ id: `bass-${step}`, note: `${root}2`, step, duration: 2, velocity: 0.9 });
          }
        });
      }
    } else {
      // Melodic arpeggio in key
      const rootIndex = ROOT_NOTES.indexOf(root);
      const scaleIntervals = MUSICAL_SCALES[activeScale] || MUSICAL_SCALES.Minor;
      const scaleDegrees = [0, 2, 4, 6, 4, 2, 1, 0];
      for (let offset = 0; offset < steps; offset += scaleDegrees.length * 4) {
        for (let i = 0; i < scaleDegrees.length; i++) {
          const step = offset + i * 4;
          if (step >= steps) break;
          const degree = scaleDegrees[i];
          const interval = scaleIntervals[degree % scaleIntervals.length];
          const semitone = rootIndex + interval;
          const octave = 3 + Math.floor(semitone / 12) + Math.floor(degree / scaleIntervals.length);
          const targetNote = `${ROOT_NOTES[semitone % 12]}${octave}`;
          presetNotes.push({ id: `lead-${step}`, note: targetNote, step, duration: 2, velocity: 0.85 });
        }
      }
    }
    onNotesChange(presetNotes);
    toast.success(`Generated ${layer.instrument.type} pattern in ${activeKey} ${activeScale}`);
  };

  const handleExportPattern = () => {
    const data = JSON.stringify({ layer: layer.name, zone: zone.name, notes }, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${layer.name.toLowerCase().replace(/\s+/g, '-')}-${zone.name.toLowerCase()}-pattern.json`;
    a.click();
    toast.success('Pattern exported to disk');
  };

  const handleExportMidi = () => {
    try {
      const midiData = encodeMidiFile(notes, bpm, zone.lengthSteps);
      const midiBuffer = Uint8Array.from(midiData).buffer;
      const safeName = `${layer.name}-${zone.name}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'midi-pattern';
      downloadAudioFile(midiBuffer, `${safeName}.mid`, 'audio/midi');
      toast.success(t('editor.midiExported'));
    } catch (error) {
      toast.error(t('editor.midiExportFailed', {
        reason: error instanceof Error ? error.message : String(error),
      }));
    }
  };

  const handleImportPattern = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const parsed = JSON.parse(evt.target?.result as string);
        if (Array.isArray(parsed.notes)) {
          onNotesChange(parsed.notes as MidiNote[]);
          toast.success(`Imported ${parsed.notes.length} notes from ${file.name}`);
        } else {
          toast.error('Invalid pattern file: missing notes array');
        }
      } catch {
        toast.error('Failed to parse pattern JSON');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Cut Note (delete + store in clipboard)
  const handleCutNote = () => {
    if (!selectedNoteId) return;
    const note = notes.find(n => n.id === selectedNoteId);
    if (!note) return;
    setClipboardNotes([{ ...note }]);
    onNotesChange(notes.filter(n => n.id !== selectedNoteId));
    setSelectedNoteId(null);
    toast.success(`Cut note ${note.note}`);
  };

  // Copy Note to clipboard
  const handleCopyNote = () => {
    if (!selectedNoteId) return;
    const note = notes.find(n => n.id === selectedNoteId);
    if (!note) return;
    setClipboardNotes([{ ...note }]);
    toast.success(`Copied note ${note.note}`);
  };

  // Paste Note at current or offset step
  const handlePasteNote = () => {
    if (!clipboardNotes || clipboardNotes.length === 0) {
      toast.error('Clipboard is empty');
      return;
    }
    const noteToPaste = clipboardNotes[0];
    const newStep = Math.min(steps - 1, noteToPaste.step + 1);
    const newNote: MidiNote = {
      ...noteToPaste,
      id: `note-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      step: newStep
    };
    onNotesChange([...notes, newNote]);
    setSelectedNoteId(newNote.id);
    onAudition(newNote.note);
    toast.success(`Pasted note ${newNote.note} at step ${newStep + 1}`);
  };

  // Split / Snip note into two equal halves
  const handleSplitNote = () => {
    if (!selectedNoteId) return;
    const note = notes.find(n => n.id === selectedNoteId);
    if (!note || (note.duration || 1) <= 1) {
      toast.error('Note duration is 1 step; cannot be split further');
      return;
    }
    const halfDur = Math.max(1, Math.floor((note.duration || 2) / 2));
    const firstHalf: MidiNote = { ...note, duration: halfDur };
    const secondHalf: MidiNote = {
      ...note,
      id: `note-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      step: Math.min(steps - 1, note.step + halfDur),
      duration: Math.max(1, (note.duration || 2) - halfDur)
    };
    const next = notes.map(n => n.id === note.id ? firstHalf : n).concat(secondHalf);
    onNotesChange(next);
    setSelectedNoteId(secondHalf.id);
    toast.success(`Snipped note ${note.note} into two parts`);
  };

  // Move note left/right by steps
  const handleNudgeNote = (deltaSteps: number) => {
    applyToProcessingTarget(note => {
      const nextStep = Math.max(0, Math.min(steps - 1, note.step + deltaSteps));
      return { ...note, step: nextStep };
    });
  };

  const durationTargetNotes = getProcessingTargetNotes();
  const processingTargetCount = durationTargetNotes.length;
  const processingScopeLabel = processingScope === 'selected'
    ? t('editor.scope.selected')
    : processingScope === 'range'
      ? t('editor.scope.timeRange')
      : processingScope === 'zone'
        ? t('editor.scope.zone')
        : t('editor.scope.track');
  const selectedNote = notes.find(n => n.id === selectedNoteId);
  const editorKind = getInstrumentEditorKind(layer.instrument.type);

  if (editorKind === 'drum-grid') {
    return (
      <DrumStepGrid
        layer={layer}
        zone={zone}
        sections={sections}
        onSelectZone={onSelectZone}
        selectionRange={selectionRange}
        onSelectionRangeChange={onSelectionRangeChange}
        onNotesChange={onNotesChange}
        onAudition={onAudition}
        onExportMidi={handleExportMidi}
      />
    );
  }
  if (editorKind === 'tablature' || editorKind === 'fingerboard') {
    return (
      <TablatureGrid
        layer={layer}
        zone={zone}
        sections={sections}
        onSelectZone={onSelectZone}
        selectionRange={selectionRange}
        onSelectionRangeChange={onSelectionRangeChange}
        onTuningChange={onTuningChange}
        onNotesChange={onNotesChange}
        onAudition={onAudition}
        onExportMidi={handleExportMidi}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-studio-background text-studio-text select-none">
      {/* Hidden file input for pattern import */}
      <input
        ref={importRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleImportPattern}
      />
      {/* Top Piano Roll Toolbar */}
      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-1 border-b border-studio-border bg-studio-panel px-2 py-1">
        {/* Left: Active info & Octave filter */}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span title={t('editor.editors.piano-roll')}>
            <Piano size={13} className="text-studio-accent" aria-hidden="true" />
          </span>
          <span className="max-w-40 truncate text-xs font-bold uppercase tracking-wider text-studio-text">
            {t('editor.editors.piano-roll')}: <span style={{ color: layer.color }}>{layer.name}</span>
          </span>
          <SectionSelector zone={zone} sections={sections} onSelectZone={onSelectZone} />
          <span
            className="rounded border border-studio-border bg-studio-panel-darker px-2 py-0.5 font-mono text-[10px] text-studio-text-dim"
            title={t(layer.key || layer.scale ? 'editor.trackTonalContext' : 'editor.songTonalContext')}
          >
            <strong className="text-studio-accent">{activeKey} {activeScale}</strong>
          </span>

          <label className="flex items-center gap-1 text-[9px] text-studio-text-dim" title={t('editor.trackKeyTooltip')}>
            <span>{t('editor.keyLabel')}</span>
            <StudioNativeSelect
              aria-label={t('editor.trackKeyLabel')}
              value={layer.key ?? ''}
              onChange={event => onTrackTonalContextChange({ key: event.target.value || null, scale: layer.scale })}
              className="max-w-36 rounded px-1.5 py-1 text-[10px]"
            >
              <option value="">{t('editor.songKeyDefault', { key: songKey })}</option>
              {ROOT_NOTES.map(key => <option key={key} value={key}>{key}</option>)}
            </StudioNativeSelect>
          </label>
          <label className="flex items-center gap-1 text-[9px] text-studio-text-dim" title={t('editor.trackScaleTooltip')}>
            <span>{t('editor.scaleLabel')}</span>
            <StudioNativeSelect
              aria-label={t('editor.trackScaleLabel')}
              value={layer.scale ?? ''}
              onChange={event => onTrackTonalContextChange({ key: layer.key, scale: event.target.value || null })}
              className="max-w-40 rounded px-1.5 py-1 text-[10px]"
            >
              <option value="">{t('editor.songScaleDefault', { scale: songScale })}</option>
              {Object.keys(MUSICAL_SCALES).map(scale => <option key={scale} value={scale}>{scale}</option>)}
            </StudioNativeSelect>
          </label>

          <StudioSegmentedControl
            label={t('editor.octaveRange')}
            value={octaveFilter}
            onChange={value => setOctaveFilter(value as 'all' | 'high' | 'mid' | 'low')}
            className="max-w-full"
            options={[
              { id: 'all', label: 'All', title: 'Show all MIDI pitch rows' },
              { id: 'high', label: 'High', title: 'Show high octave rows' },
              { id: 'mid', label: 'Mid', title: 'Show middle octave rows' },
              { id: 'low', label: 'Low', title: 'Show low octave rows' },
            ]}
          />

          <div className="flex items-center gap-1" title={t('editor.scopeHelp')}>
            <span className="whitespace-nowrap text-[9px] text-studio-text-dim">
              {t('editor.scopeLabel')}
            </span>
            <StudioSegmentedControl
              label={t('editor.editTarget')}
              value={processingScope}
              onChange={value => setProcessingScope(value as 'selected' | 'range' | 'zone' | 'track')}
              options={[
                { id: 'selected', label: t('editor.scope.selected'), title: t('editor.scope.selectedTooltip') },
                { id: 'range', label: t('editor.scope.timeRange'), title: t('editor.scope.timeRangeTooltip', {
                  start: selectionRange.startStep + 1,
                  end: selectionRange.endStep + 1,
                }) },
                { id: 'zone', label: t('editor.scope.zone'), title: t('editor.scope.zoneTooltip', { zone: zone.name }) },
                { id: 'track', label: t('editor.scope.track'), title: t('editor.scope.trackTooltip', { track: layer.name }) },
              ]}
            />
          </div>
        </div>

        {/* Right: Musical Operations (Transpose, Quantize, Humanize, Presets) */}
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {/* Transpose */}
          <div className="flex items-center rounded border border-studio-border bg-studio-panel-darker px-1">
            <span className="text-[9px] text-studio-text-dim uppercase font-bold mr-1">Pitch:</span>
            <button
              type="button"
              disabled={processingTargetCount === 0}
              onClick={() => handleTranspose(-1)}
              className="p-1 hover:text-studio-text disabled:cursor-not-allowed disabled:opacity-40"
              title={t('editor.transposeDown')}
            >
              <ArrowDown size={11} />
            </button>
            <button
              type="button"
              disabled={processingTargetCount === 0}
              onClick={() => handleTranspose(1)}
              className="p-1 hover:text-studio-text disabled:cursor-not-allowed disabled:opacity-40"
              title={t('editor.transposeUp')}
            >
              <ArrowUp size={11} />
            </button>
            <button
              type="button"
              disabled={processingTargetCount === 0}
              onClick={() => handleTranspose(12)}
              className="px-1 text-[9px] font-bold hover:text-studio-text disabled:cursor-not-allowed disabled:opacity-40"
              title={t('editor.transposeOctave')}
            >
              +8va
            </button>
          </div>

          {/* Scale Quantize */}
          <button
            type="button"
            disabled={processingTargetCount === 0}
            onClick={handleScaleQuantize}
            className="flex items-center gap-1 rounded border border-studio-border bg-studio-panel-darker px-2 py-1 text-[9px] font-bold text-studio-text-dim hover:border-studio-accent hover:text-studio-text disabled:cursor-not-allowed disabled:opacity-40"
            title={t('editor.quantizeTooltip', { key: activeKey, scale: activeScale })}
          >
            <CheckCircle2 size={11} className="text-emerald-400" />
            <span>{t('editor.quantize')}</span>
          </button>

          {/* Humanize */}
          <button
            type="button"
            disabled={processingTargetCount === 0}
            onClick={handleHumanize}
            className="flex items-center gap-1 rounded border border-studio-border bg-studio-panel-darker px-2 py-1 text-[9px] font-bold text-studio-text-dim hover:border-studio-accent hover:text-studio-text disabled:cursor-not-allowed disabled:opacity-40"
            title={t('editor.humanizeTooltip')}
          >
            <Activity size={11} className="text-amber-400" />
            <span>{t('editor.humanize')}</span>
          </button>

          {/* Pattern Preset */}
          <button
            type="button"
            onClick={handleGeneratePreset}
            title={t('editor.generatePattern')}
            className="flex items-center gap-1 px-2.5 py-1 rounded bg-studio-accent hover:bg-studio-accent/90 text-white text-[9px] font-bold shadow-sm"
          >
            <Wand2 size={11} />
            <span>Preset</span>
          </button>

          {/* Clipboard / Paste Button */}
          {clipboardNotes && clipboardNotes.length > 0 && (
            <button
              type="button"
              onClick={handlePasteNote}
              className="flex items-center gap-1 rounded border border-studio-accent/50 bg-studio-accent/10 px-2 py-1 text-[9px] font-bold text-studio-accent hover:text-studio-text"
                title={t('editor.pasteNoteTooltip', { note: clipboardNotes[0].note })}
            >
              <ClipboardPaste size={11} />
              <span>Paste</span>
            </button>
          )}

          {/* Export Pattern */}
          <button
            type="button"
            onClick={handleExportPattern}
            className="rounded p-1 text-studio-text-dim hover:text-studio-text"
            title={t('editor.exportPattern')}
          >
            <Download size={12} />
          </button>
          <button
            type="button"
            onClick={handleExportMidi}
            className="rounded p-1 text-studio-text-dim hover:text-studio-accent"
            title={t('editor.exportMidi')}
            aria-label={t('editor.exportMidi')}
          >
            <Music2 size={12} />
          </button>

          {/* Import Pattern */}
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="p-1 rounded text-studio-text-dim hover:text-emerald-400"
            title={t('editor.importPattern')}
          >
            <Upload size={12} />
          </button>

          {/* Velocity Lane Toggle */}
          <button
            type="button"
            onClick={() => setShowVelocityLane(v => !v)}
            className={`rounded p-1 transition-all ${showVelocityLane ? 'text-studio-accent' : 'text-studio-text-dim hover:text-studio-text'}`}
            title={t('editor.toggleVelocity')}
            aria-label={t('editor.toggleVelocity')}
          >
            <Activity size={12} />
          </button>

          {/* Clear */}
          <button
            type="button"
            onClick={() => onNotesChange([])}
            className="p-1 text-studio-text-dim hover:text-red-400"
            title={t('editor.clearZone')}
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      {/* Main Piano Roll Grid Viewport */}
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div className="flex w-24 min-w-[6rem] shrink-0 flex-col border-r border-studio-border bg-studio-panel">
          {/* Left Piano Keyboard / Drum Kit (Audition Keys) */}
          <div
            ref={keyboardRef}
            onScroll={event => {
              const grid = gridRef.current;
              if (grid && grid.scrollTop !== event.currentTarget.scrollTop) {
                grid.scrollTop = event.currentTarget.scrollTop;
              }
            }}
            className="audio-sync-vertical-scrollbar min-h-0 flex-1 overflow-y-auto"
          >
            <div className="sticky top-0 z-20 h-4 shrink-0 border-b border-studio-border bg-studio-panel-darker" />
          {displayedNotes.map((note) => {
            const isBlack = isBlackKey(note);
            const inScale = isInScale(note);
            const drumLane = isDrums ? DRUM_LANES.find(d => d.pitch === note) : null;

            return (
              <button
                key={note}
                type="button"
                onClick={() => onAudition(note)}
                className={`flex h-5 shrink-0 w-full items-center justify-between border-b border-studio-border px-1.5 font-mono text-[9px] transition-colors ${
                  isBlack
                    ? 'bg-studio-panel-darker text-studio-text-dim hover:bg-studio-accent hover:text-white'
                    : 'bg-studio-panel text-studio-text hover:bg-studio-accent hover:text-white'
                } ${!isDrums && inScale ? 'border-l-2 border-l-studio-accent' : ''}`}
                title={`Audition ${drumLane ? drumLane.name : note}`}
              >
                {drumLane ? (
                  <span className="truncate flex items-center gap-1 text-[8px] font-bold">
                    <span>{drumLane.icon}</span>
                    <span className="truncate">{drumLane.name}</span>
                  </span>
                ) : (
                  <>
                    <span>{note}</span>
                    {inScale && <span className="w-1 h-1 rounded-full bg-studio-accent" />}
                  </>
                )}
              </button>
            );
          })}
          </div>
          {showVelocityLane && (
            <div className="flex h-8 shrink-0 items-center justify-center border-t border-studio-border/60 bg-studio-panel-darker">
              <span className="rotate-[-90deg] whitespace-nowrap text-[8px] font-bold uppercase tracking-wider text-studio-text-dim">
                {t('editor.velocity')}
              </span>
            </div>
          )}
        </div>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <div className="min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-hidden custom-scrollbar">
            <div
              className="relative flex h-full min-h-0 min-w-[640px] flex-col"
              style={{ width: `max(100%, ${steps * 20}px)` }}
            >
        {/* Section-length MIDI grid */}
        <div
          ref={gridRef}
          onScroll={event => {
            const keyboard = keyboardRef.current;
            if (keyboard && keyboard.scrollTop !== event.currentTarget.scrollTop) {
              keyboard.scrollTop = event.currentTarget.scrollTop;
            }
          }}
          className="audio-sync-vertical-scrollbar relative flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto bg-studio-background"
        >
          {/* Step Timeline Header */}
          <div className="sticky top-0 z-20 flex h-4 shrink-0 border-b border-studio-border bg-studio-panel-darker">
            <StepSelectionRuler
              selectionRange={selectionRange}
              onSelectionRangeChange={onSelectionRangeChange}
              steps={steps}
            />
          </div>

          {/* Grid Rows for each pitch */}
          {displayedNotes.map((note) => {
            const inScale = isInScale(note);
            const isBlack = isBlackKey(note);

            return (
              <div
                key={note}
                className={`relative flex h-5 shrink-0 border-b ${
                  isBlack ? 'bg-studio-panel-darker/60 border-studio-border/40' : 'bg-studio-panel/60 border-studio-border/40'
                } ${inScale ? '' : 'opacity-60'}`}
              >
                {Array.from({ length: steps }).map((_, stepIdx) => {
                  const isBeat = stepIdx % 4 === 0;
                  const activeNote = renderNotes.find(n => n.note === note && n.step === stepIdx);
                  const isSelected = activeNote && (
                    activeNote.id === selectedNoteId || selectedNoteIds.has(activeNote.id)
                  );

                  return (
                    <div
                      key={stepIdx}
                      onPointerDown={event => handleCellPointerDown(event, note, stepIdx)}
                      onClick={event => {
                        if (event.detail === 0) handleCellClick(note, stepIdx);
                      }}
                      title={t('editor.drawNoteTooltip', {
                        note,
                        step: stepIdx + 1,
                      })}
                      className={`relative flex-1 min-w-[20px] select-none touch-none border-r cursor-pointer transition-colors ${
                        isBeat ? 'border-studio-border/60' : 'border-studio-border/30'
                      } ${stepIdx >= selectionRange.startStep && stepIdx <= selectionRange.endStep ? 'bg-studio-accent/10' : ''} hover:bg-studio-accent/20`}
                    >
                      {activeNote && (
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            if (e.detail === 0) {
                              selectPianoNote(activeNote.id, e.shiftKey);
                              onAudition(activeNote.note);
                            }
                          }}
                          onPointerDown={(e) => {
                            if (e.altKey) {
                              handleSustainInsertPointerDown(e, activeNote);
                              return;
                            }
                            e.preventDefault();
                            e.stopPropagation();
                            selectPianoNote(activeNote.id, e.shiftKey);
                            const originPitchIndex = CHROMATIC_NOTES.indexOf(activeNote.note);
                            dragRef.current = {
                              mode: 'move',
                              noteId: activeNote.id,
                              pointerStartX: e.clientX,
                              originPitchIndex,
                              headerHeight: gridRef.current?.children.item(0)?.getBoundingClientRect().height ?? 16,
                              rowHeight: gridRef.current?.children.item(1)?.getBoundingClientRect().height || 20,
                              snapshot: notes.map(note => ({ ...note })),
                              previewNotes: null,
                            };
                            onAudition(activeNote.note);
                          }}
                          className={`audio-piano-note absolute top-0.5 bottom-0.5 left-0.5 rounded-sm shadow-md flex items-center justify-between px-1 text-[7px] font-bold text-white transition-all z-10 cursor-pointer ${
                            isSelected ? 'ring-2 ring-white scale-95 shadow-[0_0_8px_rgba(255,255,255,0.5)]' : ''
                          }`}
                          title={t('editor.pianoNoteMoveTooltip', { note: activeNote.note })}
                          style={{
                            width: `calc(${Math.min(steps - stepIdx, (activeNote.duration || 1)) * 100}% - 2px)`,
                            backgroundColor: layer.color,
                            opacity: activeNote.velocity ? Math.max(0.4, activeNote.velocity) : 0.8
                          }}
                        >
                          <span>{activeNote.velocity && Math.round(activeNote.velocity * 100)}</span>
                          {activeNote.duration > 1 && (
                            <span className="text-[6px] font-mono opacity-80">{activeNote.duration}x</span>
                          )}
                          <button
                            type="button"
                            aria-label={t('editor.resizeNoteTooltip', {
                              note: activeNote.note,
                              step: activeNote.step + 1,
                            })}
                            title={t('editor.resizeNoteTooltip', {
                              note: activeNote.note,
                              step: activeNote.step + 1,
                            })}
                            onClick={event => event.stopPropagation()}
                            onPointerDown={event => {
                              event.preventDefault();
                              event.stopPropagation();
                              selectPianoNote(activeNote.id, false);
                              dragRef.current = {
                                mode: 'resize',
                                noteId: activeNote.id,
                                pointerStartX: event.clientX,
                                originalDuration: Math.max(1, activeNote.duration || 1),
                                snapshot: notes.map(item => ({ ...item })),
                                previewNotes: null,
                              };
                            }}
                            className="absolute right-0 top-0 z-20 h-full w-1.5 cursor-ew-resize touch-none bg-white/50 hover:bg-white"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}

        </div>

      {/* Velocity Lane — bar chart of per-step note velocities */}
      {showVelocityLane && (
        <div className="relative flex h-8 min-h-8 max-h-8 w-full shrink-0 border-t border-studio-border/60 bg-studio-background">
            <div className="flex h-full min-h-0 w-full items-end">
              {Array.from({ length: steps }).map((_, stepIdx) => {
                const isBeat = stepIdx % 4 === 0;
                const isBarStart = stepIdx % 16 === 0;
                // Find notes that start on this step
                const stepNotes = renderNotes.filter(n => n.step === stepIdx);
                const maxVel = stepNotes.reduce((mx, n) => Math.max(mx, n.velocity || 0), 0);
                const isSelected = stepNotes.some(n =>
                  n.id === selectedNoteId || selectedNoteIds.has(n.id),
                );

                return (
                  <div
                    key={stepIdx}
                    className={`flex-1 min-w-[20px] h-full flex flex-col items-center justify-end px-px border-r ${
                      isBarStart ? 'border-studio-border' : isBeat ? 'border-studio-border/70' : 'border-studio-border/30'
                    } ${stepIdx >= selectionRange.startStep && stepIdx <= selectionRange.endStep ? 'bg-studio-accent/10' : ''} relative group cursor-pointer`}
                    onClick={() => {
                      const firstNote = stepNotes[0];
                      if (firstNote) setSelectedNoteId(firstNote.id);
                    }}
                    title={stepNotes.length > 0 ? `Step ${stepIdx + 1}: ${stepNotes.length} note(s), vel ${Math.round(maxVel * 100)}%` : `Step ${stepIdx + 1}: empty`}
                  >
                    {maxVel > 0 && (
                      <div
                        className={`w-full rounded-t-sm transition-all ${
                          isSelected ? 'opacity-100' : 'opacity-70 group-hover:opacity-90'
                        }`}
                        style={{
                          height: `${maxVel * 100}%`,
                          backgroundColor: isSelected ? '#fff' : layer.color,
                          minHeight: 2
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
        </div>
      )}
          {isPlaying && (
            <div
              className="pointer-events-none absolute bottom-0 top-4 z-30 w-0.5 bg-red-500 shadow-[0_0_8px_#ef4444] transition-[left] duration-75"
              style={{ left: `${(localCurrentStep / steps) * 100}%` }}
            />
          )}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Selected Note Detail Toolbar */}
      {selectedNote && (
        <div className="h-7 bg-studio-panel-darker border-t border-studio-border px-3 flex items-center justify-between text-xs animate-in slide-in-from-bottom duration-150">
          <div className="flex items-center gap-3">
            <span className="text-[10px] font-bold uppercase tracking-wider text-studio-accent">
              Selected Note: <strong>{selectedNote.note}</strong> (Step {selectedNote.step + 1})
            </span>
            <div className="flex items-center gap-1 text-[10px]">
              <span className="text-studio-text-dim">Velocity:</span>
              <input
                type="range"
                min="0.2"
                max="1.0"
                step="0.05"
                value={selectedNote.velocity}
                onChange={e => {
                  const vel = Number(e.target.value);
                  const next = notes.map(n => n.id === selectedNote.id ? { ...n, velocity: vel } : n);
                  onNotesChange(next);
                }}
                className="h-1.5 w-20 rounded bg-studio-border accent-studio-accent"
              />
              <span className="font-mono text-studio-text w-8 text-right">
                {Math.round(selectedNote.velocity * 100)}%
              </span>
            </div>

            {/* Note Duration Selector */}
            <div className="flex items-center gap-1 text-[10px] ml-2">
              <span
                className="text-studio-text-dim"
                title={t('editor.noteLengthScopeTooltip', { target: processingScopeLabel })}
              >
                Length:
              </span>
              {[1, 2, 4, 8, 16].map(dur => (
                <button
                  key={dur}
                  type="button"
                  disabled={processingTargetCount === 0}
                  aria-pressed={
                    durationTargetNotes.length > 0
                    && durationTargetNotes.every(note => (note.duration || 1) === dur)
                  }
                  onClick={() => applyToProcessingTarget(note => ({ ...note, duration: dur }))}
                  className={`px-1.5 py-0.5 rounded text-[8px] font-mono font-bold transition-all ${
                    durationTargetNotes.length > 0
                    && durationTargetNotes.every(note => (note.duration || 1) === dur)
                      ? 'bg-studio-accent text-white'
                      : 'bg-studio-panel-darker text-studio-text-dim hover:text-studio-text'
                  } disabled:cursor-not-allowed disabled:opacity-40`}
                  title={t('editor.noteLengthTooltip', {
                    duration: dur,
                    target: processingScopeLabel,
                  })}
                >
                  {dur === 1 ? '1/16' : dur === 2 ? '1/8' : dur === 4 ? '1/4' : dur === 8 ? '1/2' : '1 Bar'}
                </button>
              ))}
            </div>
          </div>

          {/* Nudge, Split, Cut, Copy, Delete Toolbar Controls */}
          <div className="flex items-center gap-1.5 ml-2">
            {/* Nudge Left/Right */}
            <div className="flex items-center rounded border border-studio-border bg-studio-panel-darker px-1">
              <span className="text-[8px] text-studio-text-dim uppercase font-bold mr-1">Move:</span>
              <button
                type="button"
                onClick={() => handleNudgeNote(-1)}
                className="p-1 hover:text-studio-text"
                title="Nudge Note Left 1 Step"
              >
                <ChevronLeft size={11} />
              </button>
              <button
                type="button"
                onClick={() => handleNudgeNote(1)}
                className="p-1 hover:text-studio-text"
                title="Nudge Note Right 1 Step"
              >
                <ChevronRight size={11} />
              </button>
            </div>

            {/* Split / Snip */}
            <button
              type="button"
              onClick={handleSplitNote}
              className="flex items-center gap-1 rounded border border-studio-border bg-studio-panel-darker px-1.5 py-0.5 text-[9px] font-bold text-studio-text-dim hover:text-amber-300"
              title="Snip / Split note into two shorter segments"
            >
              <Scissors size={10} />
              <span>Snip</span>
            </button>

            {/* Copy */}
            <button
              type="button"
              onClick={handleCopyNote}
              className="rounded p-1 text-studio-text-dim hover:text-studio-text"
              title="Copy Note"
            >
              <Copy size={11} />
            </button>

            {/* Cut */}
            <button
              type="button"
              onClick={handleCutNote}
              className="p-1 rounded text-studio-text-dim hover:text-amber-400"
              title="Cut Note"
            >
              <Scissors size={11} />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              const next = notes.filter(n => n.id !== selectedNote.id);
              onNotesChange(next);
              setSelectedNoteId(null);
            }}
            aria-label={t('editor.deleteSelectedNote')}
            title={t('editor.deleteSelectedNote')}
            className="rounded p-1 text-red-400 hover:bg-red-400/10 hover:text-red-300"
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}
    </div>
  );
};

export default PianoRoll;
