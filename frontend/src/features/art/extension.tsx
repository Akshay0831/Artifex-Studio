import { Image } from 'lucide-react'
import type { StudioExtension } from '../../core/extensions/registry'
import { ArtControls } from './ArtControls'
import { AiToolAssistant } from './AiToolAssistant'
import ImageEditor from './ImageEditor'

export const artExtension: StudioExtension = {
  id: 'art',
  name: 'Art Studio',
  icon: Image,
  primaryView: ImageEditor,
  sidebarControls: ArtControls,
  activityPanel: AiToolAssistant,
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
