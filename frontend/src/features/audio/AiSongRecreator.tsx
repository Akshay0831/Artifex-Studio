import React, { useMemo, useState } from 'react';
import { Activity, ChevronDown, GitMerge, Info, Music, Sparkles, Wand2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import {
  AudioTrackLayer,
  AudioStepRange,
  SongZone,
  MidiNote,
  DRUM_VOICES,
  getStringTuning,
  midiToPitch,
  MUSICAL_SCALES,
  pitchToMidi,
  ROOT_NOTES
} from './types';
import { useApiKey } from '../../components/ApiKeyManager/ApiKeyContextValue';
import { textGenerationApi } from '../../services/api';
import { ApiErrorHandler } from '../../utils/apiErrorHandler';
import { StudioNativeSelect } from '../../core/ui/Controls';
import { useTranslation } from 'react-i18next';

export interface AiSongRecreatorProps {
  layers: AudioTrackLayer[];
  zones: SongZone[];
  selectedLayerIds: string[];
  selectionRange: AudioStepRange;
  songKey: string;
  songScale: string;
  bpm: number;
  activeLayerId: string;
  activeZoneId: string;
  onUpdateLayers: (newLayers: AudioTrackLayer[]) => void;
  onKeyChange: (key: string, scale: string) => void;
  onBpmChange: (bpm: number) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDrumVoiceId(value: unknown): value is MidiNote['drumId'] {
  return typeof value === 'string' && DRUM_VOICES.some(voice => voice.id === value);
}

interface AiEditValidationMessages {
  invalidTrack: string;
  duplicateTrack: string;
  unknownTrack: string;
  tooManyNotes: string;
  invalidNote: string;
  invalidDrum: (track: string) => string;
  invalidPitch: string;
  invalidTab: (track: string) => string;
  mismatchedTab: (track: string) => string;
  noTracks: string;
}

type GeneratedNoteMode = 'add' | 'replace';

function applyGeneratedNotesToRange(
  existing: MidiNote[],
  generated: MidiNote[],
  startStep: number,
  endStep: number,
  mode: GeneratedNoteMode,
): MidiNote[] {
  if (mode === 'add') {
    const suffix = Date.now();
    return [
      ...existing,
      ...generated.map((note, index) => ({ ...note, id: `${note.id}-added-${suffix}-${index}` })),
    ];
  }

  const outsideRange = existing.filter(note =>
    note.step < startStep
    || note.step > endStep
    || note.step + note.duration - 1 > endStep,
  );
  return [...outsideRange, ...generated];
}

function parseGeneratedNotes(
  value: unknown,
  layers: AudioTrackLayer[],
  selectedLayerIds: string[],
  range: AudioStepRange,
  messages: AiEditValidationMessages,
): Map<string, MidiNote[]> {
  if (!isRecord(value) || !Array.isArray(value.tracks)) {
    throw new Error(messages.invalidTrack);
  }
  const selectedIds = new Set(selectedLayerIds);
  const notesByTrack = new Map<string, MidiNote[]>();

  value.tracks.forEach(rawTrack => {
    if (!isRecord(rawTrack) || typeof rawTrack.trackId !== 'string'
      || !selectedIds.has(rawTrack.trackId) || !Array.isArray(rawTrack.notes)) {
      throw new Error(messages.invalidTrack);
    }
    if (notesByTrack.has(rawTrack.trackId)) {
      throw new Error(messages.duplicateTrack);
    }
    const layer = layers.find(item => item.id === rawTrack.trackId);
    if (!layer) throw new Error(messages.unknownTrack);
    if (rawTrack.notes.length > 512) {
      throw new Error(messages.tooManyNotes);
    }

    const notes = rawTrack.notes.map(rawNote => {
      if (!isRecord(rawNote) || typeof rawNote.note !== 'string'
        || typeof rawNote.step !== 'number' || !Number.isInteger(rawNote.step)
        || rawNote.step < range.startStep || rawNote.step > range.endStep
        || typeof rawNote.duration !== 'number' || !Number.isInteger(rawNote.duration)
        || rawNote.duration < 1 || rawNote.duration > 32
        || rawNote.step + rawNote.duration - 1 > range.endStep
        || typeof rawNote.velocity !== 'number' || !Number.isFinite(rawNote.velocity)
        || rawNote.velocity < 0 || rawNote.velocity > 1) {
        throw new Error(messages.invalidNote);
      }

      const note: MidiNote = {
        id: `ai-note-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        note: rawNote.note,
        step: rawNote.step,
        duration: rawNote.duration,
        velocity: rawNote.velocity,
      };
      if (layer.instrument.type === 'drums') {
        const voice = DRUM_VOICES.find(item =>
          item.id === rawNote.drumId || item.pitch === rawNote.note,
        );
        if (!voice || (rawNote.drumId !== undefined && !isDrumVoiceId(rawNote.drumId))) {
          throw new Error(messages.invalidDrum(layer.name));
        }
        note.drumId = voice.id;
        note.note = voice.pitch;
      } else {
        if (pitchToMidi(rawNote.note) === null) {
          throw new Error(messages.invalidPitch);
        }
        if (layer.instrument.type === 'guitar' || layer.instrument.type === 'bass'
          || layer.instrument.type === 'violin') {
          const tuning = getStringTuning(layer.instrument);
          if (typeof rawNote.stringIndex !== 'number' || !Number.isInteger(rawNote.stringIndex)
            || rawNote.stringIndex < 0 || rawNote.stringIndex >= tuning.length
            || typeof rawNote.fret !== 'number' || !Number.isInteger(rawNote.fret)
            || rawNote.fret < 0 || rawNote.fret > 24) {
            throw new Error(messages.invalidTab(layer.name));
          }
          const openPitch = pitchToMidi(tuning[rawNote.stringIndex]);
          if (openPitch === null || midiToPitch(openPitch + rawNote.fret) !== rawNote.note) {
            throw new Error(messages.mismatchedTab(layer.name));
          }
          note.stringIndex = rawNote.stringIndex;
          note.fret = rawNote.fret;
        }
      }
      return note;
    });
    notesByTrack.set(rawTrack.trackId, notes);
  });

  if (notesByTrack.size === 0) {
    throw new Error(messages.noTracks);
  }
  return notesByTrack;
}

export const AiSongRecreator: React.FC<AiSongRecreatorProps> = ({
  layers,
  zones,
  selectedLayerIds,
  selectionRange,
  songKey,
  songScale,
  bpm,
  activeLayerId,
  activeZoneId,
  onUpdateLayers,
  onKeyChange,
  onBpmChange
}) => {
  const { t } = useTranslation('audioMixer');
  const { state: apiKeyState, setCurrentProfile } = useApiKey();
  const [editPrompt, setEditPrompt] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatedNoteMode, setGeneratedNoteMode] = useState<GeneratedNoteMode>('add');
  const localProfiles = useMemo(
    () => Object.values(apiKeyState.profiles).filter(profile =>
      profile.api_type === 'ollama' || profile.api_type === 'lm_studio',
    ),
    [apiKeyState.profiles],
  );
  const selectedProfile = localProfiles.find(profile => profile.id === apiKeyState.currentProfile) ?? null;
  const selectedModel = selectedProfile?.default_model || selectedProfile?.models[0] || '';
  const activeLayer = layers.find(l => l.id === activeLayerId) || layers[0];
  const activeZone = zones.find(z => z.id === activeZoneId) || zones[0];
  const hasActiveZone = zones.some(zone => zone.id === activeZoneId);
  const melodyLayer = layers.find(l =>
    l.id.includes('melody') || l.name.toLowerCase().includes('lead') || l.name.toLowerCase().includes('melody'),
  );
  const chordLayer = layers.find(l =>
    l.id.includes('chord') || l.name.toLowerCase().includes('chord') || l.name.toLowerCase().includes('pad'),
  );
  const hasSelectedChordTarget = Boolean(chordLayer && selectedLayerIds.includes(chordLayer.id));
  const hasMelodyInRange = Boolean(hasActiveZone && melodyLayer?.zoneNotes[activeZoneId]?.some(note =>
    note.step >= selectionRange.startStep && note.step <= selectionRange.endStep,
  ));

  const handleAiEdit = async () => {
    if (!hasActiveZone) {
      toast.error(t('editor.aiEdit.chooseSection'));
      return;
    }
    if (!selectedProfile || !selectedModel) {
      toast.error(t('editor.aiEdit.chooseProfile'));
      return;
    }
    if (!editPrompt.trim()) {
      toast.error(t('editor.aiEdit.enterPrompt'));
      return;
    }
    if (selectedLayerIds.length === 0) {
      toast.error(t('editor.aiEdit.chooseTracks'));
      return;
    }

    const startStep = Math.max(0, Math.min(selectionRange.startStep, activeZone.lengthSteps - 1));
    const endStep = Math.max(startStep, Math.min(selectionRange.endStep, activeZone.lengthSteps - 1));
    const selectedLayers = layers.filter(layer => selectedLayerIds.includes(layer.id));
    const selectionContext = selectedLayers.map(layer => ({
      trackId: layer.id,
      name: layer.name,
      instrument: layer.instrument.type,
      tuning: layer.instrument.tuning
        ?? (layer.instrument.type === 'guitar'
          || layer.instrument.type === 'bass'
          || layer.instrument.type === 'violin'
          ? getStringTuning(layer.instrument)
          : undefined),
      drumVoices: layer.instrument.type === 'drums' ? DRUM_VOICES : undefined,
      notes: (layer.zoneNotes[activeZone.id] || [])
        .filter(note => note.step >= startStep && note.step <= endStep)
        .map(note => ({
          step: note.step,
          note: note.note,
          duration: note.duration,
          velocity: note.velocity,
          drumId: note.drumId,
          stringIndex: note.stringIndex,
          fret: note.fret,
        })),
    }));

    setIsGenerating(true);
    try {
      const response = await textGenerationApi.generate({
        api_profile_id: selectedProfile.id,
        model: selectedModel,
        temperature: selectedProfile.temperature ?? 0.4,
        system_prompt: [
          'You edit MIDI note data for a DAW. Return only valid JSON with this shape:',
          '{"tracks":[{"trackId":"exact selected track id","notes":[{"step":0,"note":"C4","duration":2,"velocity":0.8,"drumId":"kick","stringIndex":0,"fret":3}]}]}',
          `Only return notes for the provided selected tracks and steps ${startStep}-${endStep} inclusive.`,
          'Steps are local to the section. Omit optional drumId/stringIndex/fret fields when not applicable.',
          'For drums, use the provided drum voices and pitch. For string instruments, note, stringIndex, and fret must agree with the provided tuning.',
          generatedNoteMode === 'add'
            ? 'The application mode is add: return only new notes and do not reproduce the existing notes.'
            : 'The application mode is replace: return the complete desired note set for the selected range.',
          'Never include markdown, prose, or edits outside the requested selection.',
        ].join(' '),
        prompt: JSON.stringify({
          instruction: editPrompt.trim(),
          applicationMode: generatedNoteMode,
          song: { bpm, key: songKey, scale: songScale },
          section: { id: activeZone.id, name: activeZone.name },
          range: { startStep, endStep },
          selectedTracks: selectionContext,
        }),
      });
      if (typeof response.result !== 'string' || response.result.trim().length === 0) {
        throw new Error(t('editor.aiEdit.missingResult'));
      }

      const resultText = response.result.trim();
      const jsonText = resultText.startsWith('```')
        ? resultText.slice(resultText.indexOf('\n') + 1, resultText.lastIndexOf('```')).trim()
        : resultText;
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        throw new Error(t('editor.aiEdit.invalidJson'));
      }
      const generatedNotes = parseGeneratedNotes(
        parsed,
        layers,
        selectedLayerIds,
        { startStep, endStep },
        {
          invalidTrack: t('editor.aiEdit.invalidTrack'),
          duplicateTrack: t('editor.aiEdit.duplicateTrack'),
          unknownTrack: t('editor.aiEdit.unknownTrack'),
          tooManyNotes: t('editor.aiEdit.tooManyNotes'),
          invalidNote: t('editor.aiEdit.invalidNote'),
          invalidDrum: track => t('editor.aiEdit.invalidDrum', { track }),
          invalidPitch: t('editor.aiEdit.invalidPitch'),
          invalidTab: track => t('editor.aiEdit.invalidTab', { track }),
          mismatchedTab: track => t('editor.aiEdit.mismatchedTab', { track }),
          noTracks: t('editor.aiEdit.noTracks'),
        },
      );
      const nextLayers = layers.map(layer => {
        const replacement = generatedNotes.get(layer.id);
        if (!replacement) return layer;
        const existingNotes = layer.zoneNotes[activeZone.id] || [];
        return {
          ...layer,
          zoneNotes: {
            ...layer.zoneNotes,
            [activeZone.id]: applyGeneratedNotesToRange(
              existingNotes,
              replacement,
              startStep,
              endStep,
              generatedNoteMode,
            ),
          },
        };
      });
      onUpdateLayers(nextLayers);
      toast.success(t('editor.aiEdit.updated', {
        count: generatedNotes.size,
        start: startStep + 1,
        end: endStep + 1,
      }));
    } catch (error) {
      toast.error(ApiErrorHandler.handleError(error));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRecreateSong = () => {
    if (zones.length === 0 || layers.length === 0) {
      toast.error(t('editor.patternTools.chooseSection'));
      return;
    }
    if (!window.confirm(t('editor.patternTools.replaceAllConfirm'))) return;

    const root = songKey;
    const scaleIntervals = MUSICAL_SCALES[songScale] || MUSICAL_SCALES.Minor;
    const rootIndex = ROOT_NOTES.indexOf(root);
    const progression = [0, 5, 2, 6].map(degree => {
      const pitch = rootIndex + scaleIntervals[degree % scaleIntervals.length];
      return `${ROOT_NOTES[pitch % ROOT_NOTES.length]}${2 + Math.floor(pitch / ROOT_NOTES.length)}`;
    });
    const updatedLayers = layers.map(layer => {
        const nextZoneNotes: Record<string, MidiNote[]> = {};

        zones.forEach((zone, zIdx) => {
          const zoneNotes: MidiNote[] = [];
          const steps = Math.max(1, Math.round(zone.lengthSteps));
          const isDrums = layer.instrument.type === 'drums';
          const isBass = layer.instrument.type === 'monosynth';
          const isChords = layer.instrument.type === 'polysynth' && layer.id.includes('chord');
          const isLead = layer.id.includes('melody') || layer.name.toLowerCase().includes('lead');

          if (isDrums) {
            // Drum arrangement: builds intensity from Intro -> Chorus
            const kickPattern = zIdx === 0 ? [0, 8, 16, 24] : [0, 4, 8, 12, 16, 20, 24, 28];
            for (let offset = 0; offset < steps; offset += 32) {
              kickPattern.forEach(stepInPhrase => {
                const step = offset + stepInPhrase;
                if (step < steps) {
                  zoneNotes.push({ id: `ai-kick-${zone.id}-${step}`, note: 'C2', step, duration: 1, velocity: 0.95 });
                }
              });
            }
            if (zIdx > 0) {
              // Snares on beats 2 & 4
              for (let offset = 0; offset < steps; offset += 32) {
                [4, 12, 20, 28].forEach(stepInPhrase => {
                  const step = offset + stepInPhrase;
                  if (step < steps) {
                    zoneNotes.push({ id: `ai-snare-${zone.id}-${step}`, note: 'D2', step, duration: 1, velocity: 0.85 });
                  }
                });
              }
              // 16th-note hats
              for (let s = 2; s < steps; s += 2) {
                zoneNotes.push({ id: `ai-hat-${zone.id}-${s}`, note: 'F#2', step: s, duration: 1, velocity: s % 4 === 0 ? 0.75 : 0.5 });
              }
            }
          } else if (isBass) {
            // Driving bassline following progression
            const bassPitches = progression.flatMap(pitch => [pitch, pitch]);
            const bassPattern = [0, 3, 6, 8, 12, 16, 19, 22, 24, 28];
            for (let offset = 0; offset < steps; offset += 32) {
              bassPattern.forEach((stepInPhrase, idx) => {
                const step = offset + stepInPhrase;
                if (step < steps) {
                  const pitch = bassPitches[(offset / 32 * bassPattern.length + idx) % bassPitches.length];
                  zoneNotes.push({
                    id: `ai-bass-${zone.id}-${step}`,
                    note: pitch,
                    step,
                    duration: Math.min(2, steps - step),
                    velocity: 0.9,
                  });
                }
              });
            }
          } else if (isChords) {
            // Lush triads every 8 steps
            const chordTones = [
              [`${root}3`, `D#3`, `G3`],
              [`A#2`, `D3`, `F3`],
              [`F3`, `G#3`, `C4`],
              [`C3`, `D#3`, `G3`]
            ];
            for (let s = 0; s < steps; s += 8) {
              const chord = chordTones[Math.floor(s / 8) % chordTones.length];
              chord.forEach((pitch, pIdx) => {
                zoneNotes.push({
                  id: `ai-chord-${zone.id}-${s}-${pIdx}`,
                  note: pitch,
                  step: s,
                  duration: Math.min(6, steps - s),
                  velocity: 0.7,
                });
              });
            }
          } else if (isLead) {
            // Melodic lead riff in Chorus and Verse
            if (zIdx >= 1) {
              const melodyMotif = [`${root}4`, `D#4`, `F4`, `G4`, `A#4`, `G4`, `F4`, `D#4`];
              const melodyPattern = [0, 4, 6, 10, 14, 16, 20, 24];
              for (let offset = 0; offset < steps; offset += 32) {
                melodyPattern.forEach((stepInPhrase, idx) => {
                  const step = offset + stepInPhrase;
                  if (step < steps) {
                    zoneNotes.push({
                      id: `ai-lead-${zone.id}-${step}`,
                      note: melodyMotif[idx % melodyMotif.length],
                      step,
                      duration: Math.min(2, steps - step),
                      velocity: 0.85,
                    });
                  }
                });
              }
            }
          }

          nextZoneNotes[zone.id] = zoneNotes;
        });

        return {
          ...layer,
          zoneNotes: nextZoneNotes
        };
    });

    onUpdateLayers(updatedLayers);
    toast.success(t('editor.patternTools.templateCreated'));
  };

  // Generate Pattern for Selected Track & Zone only
  const handleGenerateSelectedZone = () => {
    if (!hasActiveZone) {
      toast.error(t('editor.patternTools.chooseSection'));
      return;
    }

    const root = songKey;
    const isDrums = activeLayer.instrument.type === 'drums';
    const isBass = activeLayer.instrument.type === 'monosynth';
    const steps = Math.max(1, Math.round(activeZone.lengthSteps));
    const zoneNotes: MidiNote[] = [];

    if (isDrums) {
      for (let s = 0; s < steps; s += 4) {
        zoneNotes.push({ id: `ai-d-${s}`, note: 'C2', step: s, duration: 1, velocity: 0.9 });
        if (s % 8 === 4) zoneNotes.push({ id: `ai-s-${s}`, note: 'D2', step: s, duration: 1, velocity: 0.85 });
      }
    } else if (isBass) {
      const phraseSteps = [0, 4, 8, 12, 16, 20, 24, 28];
      for (let offset = 0; offset < steps; offset += 32) {
        phraseSteps.forEach(stepInPhrase => {
          const step = offset + stepInPhrase;
          if (step < steps) {
            zoneNotes.push({ id: `ai-b-${step}`, note: `${root}2`, step, duration: Math.min(3, steps - step), velocity: 0.9 });
          }
        });
      }
    } else {
      const phraseSteps = [0, 6, 12, 16, 22, 28];
      for (let offset = 0; offset < steps; offset += 32) {
        phraseSteps.forEach(stepInPhrase => {
          const step = offset + stepInPhrase;
          if (step < steps) {
            zoneNotes.push({ id: `ai-m-${step}`, note: `${root}3`, step, duration: Math.min(2, steps - step), velocity: 0.8 });
          }
        });
      }
    }

    const startStep = Math.max(0, Math.min(selectionRange.startStep, activeZone.lengthSteps - 1));
    const endStep = Math.max(startStep, Math.min(selectionRange.endStep, activeZone.lengthSteps - 1));
    const selectedPattern = zoneNotes
      .filter(note => note.step >= startStep && note.step <= endStep)
      .map(note => ({
        ...note,
        duration: Math.min(note.duration, endStep - note.step + 1),
      }));
    const nextLayers = layers.map(l => {
      if (l.id === activeLayer.id) {
        const existingNotes = l.zoneNotes[activeZone.id] || [];
        return {
          ...l,
          zoneNotes: {
            ...l.zoneNotes,
            [activeZone.id]: applyGeneratedNotesToRange(
              existingNotes,
              selectedPattern,
              startStep,
              endStep,
              generatedNoteMode,
            )
          }
        };
      }
      return l;
    });

    onUpdateLayers(nextLayers);
    toast.success(t('editor.patternTools.patternCreated', {
      track: activeLayer.name,
      start: startStep + 1,
      end: endStep + 1,
      mode: t(generatedNoteMode === 'add' ? 'editor.aiEdit.addNotes' : 'editor.aiEdit.replaceRange'),
    }));
  };

  // Harmonize from Melody: read lead melody notes → generate chord triads in chord track
  const handleHarmonizeFromMelody = () => {
    if (!hasActiveZone) {
      toast.error(t('editor.patternTools.chooseSection'));
      return;
    }

    if (!melodyLayer) {
      toast.error(t('editor.patternTools.noMelodyTrack'));
      return;
    }
    if (!chordLayer) {
      toast.error(t('editor.patternTools.noChordTrack'));
      return;
    }
    if (!selectedLayerIds.includes(chordLayer.id)) {
      toast.error(t('editor.patternTools.selectChordTrack'));
      return;
    }

    const startStep = Math.max(0, Math.min(selectionRange.startStep, activeZone.lengthSteps - 1));
    const endStep = Math.max(startStep, Math.min(selectionRange.endStep, activeZone.lengthSteps - 1));
    const melodyNotes = (melodyLayer.zoneNotes[activeZoneId] || [])
      .filter(note => note.step >= startStep && note.step <= endStep);
    if (melodyNotes.length === 0) {
      toast.error(t('editor.patternTools.noMelodyNotes', { track: melodyLayer.name }));
      return;
    }

    // Build chord notes: for each melody note, generate root + 3rd + 5th based on scale
    const scaleIntervals = MUSICAL_SCALES[songScale] || MUSICAL_SCALES['Minor'];
    const rootIdx = ROOT_NOTES.indexOf(songKey);

    // Find chord trigger steps (every 8 steps, or wherever melody notes fall on beat boundaries)
    const beatNotes = melodyNotes.filter(n => n.step % 8 === 0);
    const firstAlignedStep = Math.ceil(startStep / 8) * 8;
    const fallbackChordSteps: number[] = [];
    for (let step = firstAlignedStep <= endStep ? firstAlignedStep : startStep; step <= endStep; step += 8) {
      fallbackChordSteps.push(step);
    }
    const chordSteps = beatNotes.length > 0
      ? [...new Set(beatNotes.map(note => note.step))]
      : fallbackChordSteps;

    const chordNotes: MidiNote[] = [];
    chordSteps.forEach((step, idx) => {
      const melodyOnStep = melodyNotes.find(n => n.step === step);
      const melodyPitchClass = melodyOnStep
        ? ROOT_NOTES.indexOf(melodyOnStep.note.replace(/[0-9]/g, '').trim())
        : (rootIdx + scaleIntervals[idx % scaleIntervals.length]) % 12;
      const chordRootIndex = melodyPitchClass >= 0 ? melodyPitchClass : rootIdx;

      // Build a triad: root (C3), third (+2 scale degrees), fifth (+4 scale degrees)
      const octave = 3;
      const rootPitch = `${ROOT_NOTES[chordRootIndex]}${octave}`;
      const thirdInterval = scaleIntervals[2] || 4;
      const fifthInterval = scaleIntervals[4] || 7;
      const thirdPitch = ROOT_NOTES[(chordRootIndex + thirdInterval) % 12];
      const fifthPitch = ROOT_NOTES[(chordRootIndex + fifthInterval) % 12];

      [rootPitch, `${thirdPitch}${octave}`, `${fifthPitch}${octave}`].forEach((pitch, pIdx) => {
        chordNotes.push({
          id: `harm-${step}-${pIdx}-${Date.now()}`,
          note: pitch,
          step,
          duration: Math.min(8, endStep - step + 1),
          velocity: 0.65
        });
      });
    });

    const nextLayers = layers.map(l => {
      if (l.id === chordLayer.id) {
        const existingNotes = l.zoneNotes[activeZoneId] || [];
        return {
          ...l,
          zoneNotes: {
            ...l.zoneNotes,
            [activeZoneId]: applyGeneratedNotesToRange(
              existingNotes,
              chordNotes,
              startStep,
              endStep,
              generatedNoteMode,
            ),
          }
        };
      }
      return l;
    });

    onUpdateLayers(nextLayers);
    toast.success(t('editor.patternTools.harmonized', {
      count: chordNotes.length / 3,
      track: chordLayer.name,
      start: startStep + 1,
      end: endStep + 1,
    }));
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-studio-text">
      <label className="flex min-w-0 items-center justify-between gap-1.5 text-[9px] text-studio-text-dim">
        <span>{t('editor.aiEdit.applyMode')}</span>
        <StudioNativeSelect
          value={generatedNoteMode}
          onChange={event => setGeneratedNoteMode(event.target.value as GeneratedNoteMode)}
          className="w-auto max-w-[60%] min-w-0 px-1.5 py-1 text-[10px]"
          title={t('editor.aiEdit.applyModeTooltip')}
        >
          <option value="add">{t('editor.aiEdit.addNotesShort')}</option>
          <option value="replace">{t('editor.aiEdit.replaceRangeShort')}</option>
        </StudioNativeSelect>
      </label>

      <details open className="min-w-0 rounded border border-studio-border/60 bg-black/10">
        <summary className="flex min-w-0 cursor-pointer list-none items-center gap-1.5 px-1.5 py-1 text-[10px] font-semibold text-studio-accent">
          <Sparkles size={12} aria-hidden="true" />
          <span title={t('editor.aiEdit.title')} className="min-w-0 flex-1 truncate">
            {t('editor.aiEdit.titleShort')}
          </span>
          {hasActiveZone && (
            <span className="min-w-0 max-w-[55%] truncate text-[9px] font-normal text-studio-text-dim">
              {t('editor.aiEdit.range', {
                section: activeZone.name,
                start: selectionRange.startStep + 1,
                end: selectionRange.endStep + 1,
              })}
            </span>
          )}
          <ChevronDown size={12} aria-hidden="true" />
        </summary>
        <div className="grid gap-1.5 border-t border-studio-border/50 p-1.5">
          {!hasActiveZone && (
            <div className="text-[9px] text-amber-300">{t('editor.aiEdit.chooseSection')}</div>
          )}
          <label className="grid min-w-0 gap-0.5 text-[9px] text-studio-text-dim">
            <span>{t('editor.aiEdit.profile')}</span>
            <StudioNativeSelect
              value={selectedProfile?.id ?? ''}
              onChange={event => {
                if (event.target.value) setCurrentProfile(event.target.value);
              }}
              className="w-full min-w-0 px-1.5 py-1 text-[10px]"
            >
              <option value="">{t('editor.aiEdit.selectProfile')}</option>
              {localProfiles.map(profile => (
                <option key={profile.id} value={profile.id}>{profile.name}</option>
              ))}
            </StudioNativeSelect>
          </label>
          {selectedProfile && (
            <div
              className="truncate text-[9px] text-studio-text-dim"
              title={`${selectedProfile.api_type} · ${selectedModel || t('editor.aiEdit.noTextModel')}`}
            >
              {selectedProfile.api_type} · {selectedModel || t('editor.aiEdit.noTextModel')}
            </div>
          )}
          {selectedLayerIds.length === 0 && (
            <div className="text-[9px] text-amber-300">{t('editor.aiEdit.selectTracks')}</div>
          )}
          <label className="grid gap-0.5 text-[9px] text-studio-text-dim">
            <span>{t('editor.aiEdit.prompt')}</span>
            <textarea
              value={editPrompt}
              onChange={event => setEditPrompt(event.target.value)}
              rows={2}
              maxLength={2000}
              placeholder={t('editor.aiEdit.promptPlaceholder')}
              className="h-12 min-h-0 resize-none rounded border border-studio-border bg-studio-background px-1.5 py-1 text-[10px] text-studio-text outline-none focus:border-studio-accent"
            />
          </label>
          <div className="flex items-center justify-end gap-1.5">
            <span
              title={t('editor.aiEdit.scopeDescription')}
              aria-label={t('editor.aiEdit.scopeDescription')}
              role="img"
              className="text-studio-text-dim"
            >
              <Info size={13} aria-hidden="true" />
            </span>
            <button
              type="button"
              disabled={!hasActiveZone || isGenerating || !selectedProfile || !selectedModel || !editPrompt.trim() || selectedLayerIds.length === 0}
              onClick={() => void handleAiEdit()}
              className="flex min-w-0 items-center gap-1 rounded bg-studio-accent px-2 py-1 text-[10px] font-semibold text-white transition-colors hover:bg-studio-accent/90 disabled:cursor-not-allowed disabled:opacity-40"
              title={t('editor.aiEdit.applyTooltip')}
            >
              {isGenerating ? <Activity size={12} className="animate-pulse" /> : <Sparkles size={12} />}
              <span className="truncate">{isGenerating ? t('editor.aiEdit.generating') : t('editor.aiEdit.apply')}</span>
            </button>
          </div>
        </div>
      </details>

      <details className="min-w-0 rounded border border-studio-border/60 bg-black/10">
        <summary className="flex min-w-0 cursor-pointer list-none items-center gap-1.5 px-1.5 py-1 text-[10px] font-semibold text-studio-text">
          <Music size={12} aria-hidden="true" />
          <span title={t('editor.patternTools.title')} className="min-w-0 flex-1 truncate">
            {t('editor.patternTools.title')}
          </span>
          <span
            title={`${t('editor.patternTools.localOnly')}. ${t('editor.patternTools.description')}`}
            aria-label={t('editor.patternTools.localOnly')}
            role="img"
            className="text-studio-text-dim"
          >
            <Info size={12} aria-hidden="true" />
          </span>
          <ChevronDown size={12} aria-hidden="true" />
        </summary>
        <div className="grid gap-1.5 border-t border-studio-border/50 p-1.5">
          <span className="text-[9px] font-bold uppercase text-studio-text-dim">
            {t('editor.patternTools.templateLabel')}
          </span>
          <div
            role="group"
            aria-label={t('editor.patternTools.templateLabel')}
            className="grid grid-cols-2 gap-1"
          >
            {[
              { id: 'synthwave', name: t('editor.patternTools.styles.synthwave'), bpm: 124, key: 'D', scale: 'Minor' },
              { id: 'lofi', name: t('editor.patternTools.styles.lofi'), bpm: 85, key: 'C', scale: 'Major' },
              { id: 'edm', name: t('editor.patternTools.styles.edm'), bpm: 128, key: 'F', scale: 'Minor' },
              { id: 'rock', name: t('editor.patternTools.styles.rock'), bpm: 118, key: 'G', scale: 'Major' },
            ].map(genre => {
              const isSelected = bpm === genre.bpm && songKey === genre.key && songScale === genre.scale;
              return (
                <button
                  key={genre.id}
                  type="button"
                  aria-pressed={isSelected}
                  title={`${genre.name}. ${t('editor.patternTools.templateTooltip')}`}
                  onClick={() => {
                    onBpmChange(genre.bpm);
                    onKeyChange(genre.key, genre.scale);
                  }}
                  className={`min-w-0 truncate rounded border px-1.5 py-1 text-[9px] font-bold transition-colors ${
                    isSelected
                      ? 'border-studio-accent bg-studio-accent text-white'
                      : 'border-studio-border bg-studio-panel text-studio-text-dim hover:text-studio-text'
                  }`}
                >
                  {genre.name}
                </button>
              );
            })}
          </div>

          <div className="grid gap-1">
            <button
              type="button"
              aria-label={t('editor.patternTools.replaceAll')}
              disabled={!hasActiveZone || layers.length === 0}
              onClick={handleRecreateSong}
              title={t('editor.patternTools.replaceAllTooltip')}
              className="flex min-w-0 items-center gap-1.5 rounded border border-red-500/40 bg-red-500/10 px-2 py-1 text-left text-[9px] font-bold text-red-200 transition-colors hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Wand2 size={12} aria-hidden="true" />
              <span>{t('editor.patternTools.replaceAllShort')}</span>
            </button>

            <button
              type="button"
              aria-label={t('editor.patternTools.selectedRange')}
              disabled={!hasActiveZone}
              onClick={handleGenerateSelectedZone}
              title={t('editor.patternTools.selectedRangeTooltip')}
              className="flex min-w-0 items-center gap-1.5 rounded border border-studio-border bg-studio-panel px-2 py-1 text-left text-[9px] font-bold text-studio-text transition-colors hover:border-studio-accent disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Wand2 size={12} className="shrink-0 text-amber-400" aria-hidden="true" />
              <span>{t('editor.patternTools.selectedRangeShort')}</span>
            </button>

            <button
              type="button"
              aria-label={t('editor.patternTools.harmonize')}
              disabled={!hasActiveZone || !melodyLayer || !hasSelectedChordTarget || !hasMelodyInRange}
              onClick={handleHarmonizeFromMelody}
              title={t('editor.patternTools.harmonizeTooltip')}
              className="flex min-w-0 items-center gap-1.5 rounded border border-studio-success/40 bg-studio-success/10 px-2 py-1 text-left text-[9px] font-bold text-studio-success transition-colors hover:border-studio-success disabled:cursor-not-allowed disabled:opacity-40"
            >
              <GitMerge size={12} className="shrink-0 text-emerald-400" aria-hidden="true" />
              <span>{t('editor.patternTools.harmonizeShort')}</span>
            </button>
          </div>
        </div>
      </details>
    </div>
  );
};

export default AiSongRecreator;
