import { Image } from 'lucide-react'
import type { StudioExtension } from '../../core/extensions/registry'
import { ArtControls, ArtProjectManager } from './ArtControls'
import ImageEditor from './ImageEditor'
import en from './locales/en.json'
import es from './locales/es.json'
import fr from './locales/fr.json'

export const artExtension: StudioExtension = {
  id: 'art',
  name: 'Art Studio',
  localization: {
    namespace: 'imageEditor',
    nameKey: 'navigationLabel',
    resources: { en, es, fr },
  },
  icon: Image,
  primaryView: ImageEditor,
  sidebarControls: ArtProjectManager,
  aiToolsPanel: ArtControls,
  stateKey: 'image',
  initialState: {
    steps: 20,
    model: 'sdxl',
    ultra_detail: false,
    fast_mode: true,
  },
  getSceneAnalysisInput: state => {
    const image = state.get('baseImageData')
    return typeof image === 'string' && image.length > 0 ? image : null
  },
  applyProposal: (proposal, state) => {
    if (
      (proposal.type !== 'image_generate' && proposal.type !== 'image_inpaint') ||
      typeof proposal.data !== 'string'
    ) {
      return false
    }

    state.set('baseImageData', proposal.data)
    return true
  },
}
