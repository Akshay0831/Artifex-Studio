import { apiManagementExtension } from '../core/settings/apiManagementExtension'
import { audioExtension } from './audio/extension'
import { artExtension } from './art/extension'
import { createExtensionRegistry } from '../core/extensions/registry'

export const APP_EXTENSIONS = createExtensionRegistry([
  artExtension,
  audioExtension,
  apiManagementExtension,
])
