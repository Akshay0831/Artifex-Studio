import { Key } from 'lucide-react'
import { ApiKeyManager } from '../../components/ApiKeyManager'
import type { StudioExtension } from '../extensions/registry'
import { ApiKeySidebar } from './ApiKeySidebar'

export const apiManagementExtension: StudioExtension = {
  id: 'api-keys',
  name: 'API Manager',
  icon: Key,
  primaryView: ApiKeyManager,
  sidebarControls: ApiKeySidebar,
  stateKey: 'api',
  initialState: {
    activeProfiles: [],
    selectedProvider: null,
  },
}
