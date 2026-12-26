import { Music } from 'lucide-react'
import type { StudioExtension } from '../../core/extensions/registry'
import { AudioAiTools, AudioControls } from './AudioControls'
import AudioMixer from './AudioMixer'
import { DEFAULT_AUDIO_LAYERS, DEFAULT_MASTER_FX_CHAIN, DEFAULT_SONG_ZONES } from './types'
import en from './locales/en.json'
import es from './locales/es.json'
import fr from './locales/fr.json'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const audioExtension: StudioExtension = {
  id: 'audio',
  name: 'Audio Mixer',
  localization: {
    namespace: 'audioMixer',
    nameKey: 'navigationLabel',
    resources: { en, es, fr },
  },
  icon: Music,
  primaryView: AudioMixer,
  sidebarControls: AudioControls,
  aiToolsPanel: AudioAiTools,
  stateKey: 'audio',
  initialState: {
    bpm: 120,
    key: 'C',
    scale: 'Major',
    mood: 'Neutral',
    composer: 'standard',
    masterFx: DEFAULT_MASTER_FX_CHAIN,
    layers: DEFAULT_AUDIO_LAYERS,
    zones: DEFAULT_SONG_ZONES,
  },
  onSceneAnalysis: (analysis, state, projectConfig) => {
    if (projectConfig.get('autoSyncAudio') !== true) return
    const suggestions = analysis.suggested_audio_config
    if (!isRecord(suggestions)) return

    if (typeof suggestions.mood === 'string') state.set('mood', suggestions.mood)
    if (typeof suggestions.composer === 'string') state.set('composer', suggestions.composer)
    if (typeof suggestions.bpm === 'number' && Number.isFinite(suggestions.bpm) && suggestions.bpm > 0) {
      state.set('bpm', suggestions.bpm)
    }
  },
  applyProposal: (proposal, state) => {
    if (
      proposal.type !== 'audio_layer' ||
      typeof proposal.layerName !== 'string' ||
      typeof proposal.data !== 'string'
    ) {
      return false
    }

    const layers = state.get('layers')
    if (!Array.isArray(layers)) return false

    let matched = false
    const nextLayers = layers.map(layer => {
      if (!isRecord(layer) || layer.name !== proposal.layerName) return layer
      matched = true
      return { ...layer, lastResultUrl: proposal.data }
    })
    if (!matched) return false

    state.set('layers', nextLayers)
    return true
  },
}
