import type { ComponentType } from 'react'
import type * as Y from 'yjs'

export interface ExtensionProposal {
  extensionId?: string
  type: string
  [key: string]: unknown
}

export interface ExtensionLocalization {
  namespace: string
  nameKey: string
  resources: Readonly<Record<string, Record<string, unknown>>>
}

export interface StudioExtension {
  id: string
  name: string
  localization?: ExtensionLocalization
  icon: ComponentType<{ size?: string | number; className?: string }>
  primaryView: ComponentType
  sidebarControls: ComponentType
  aiToolsPanel?: ComponentType
  activityPanel?: ComponentType
  stateKey: string
  initialState?: Record<string, unknown>
  getSceneAnalysisInput?: (state: Y.Map<unknown>) => string | null
  onSceneAnalysis?: (
    analysis: Record<string, unknown>,
    state: Y.Map<unknown>,
    projectConfig: Y.Map<unknown>,
  ) => void
  applyProposal?: (proposal: ExtensionProposal, state: Y.Map<unknown>) => boolean
}

export function createExtensionRegistry(
  extensions: readonly StudioExtension[],
): readonly StudioExtension[] {
  if (extensions.length === 0) {
    throw new Error('At least one studio extension must be registered.')
  }

  const ids = new Set<string>()
  const stateKeys = new Set<string>()
  const localizationNamespaces = new Set<string>()
  for (const extension of extensions) {
    if (!extension.id.trim() || !extension.name.trim() || !extension.stateKey.trim()) {
      throw new Error('Studio extensions require non-empty IDs, names, and state keys.')
    }
    if (ids.has(extension.id)) {
      throw new Error(`Studio extension ID '${extension.id}' is registered more than once.`)
    }
    if (stateKeys.has(extension.stateKey)) {
      throw new Error(`Studio extension state key '${extension.stateKey}' is registered more than once.`)
    }
    if (extension.localization) {
      const { namespace, nameKey, resources } = extension.localization
      if (!namespace.trim() || !nameKey.trim() || localizationNamespaces.has(namespace)) {
        throw new Error(`Studio extension '${extension.id}' has an invalid or duplicate localization namespace.`)
      }
      if (typeof resources.en?.[nameKey] !== 'string') {
        throw new Error(`Studio extension '${extension.id}' is missing its English '${nameKey}' localization.`)
      }
      localizationNamespaces.add(namespace)
    }
    if (
      extension.initialState !== undefined &&
      (typeof extension.initialState !== 'object' || extension.initialState === null || Array.isArray(extension.initialState))
    ) {
      throw new Error(`Studio extension '${extension.id}' has invalid initial state.`)
    }

    ids.add(extension.id)
    stateKeys.add(extension.stateKey)
  }

  return Object.freeze([...extensions])
}
