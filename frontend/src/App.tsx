import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Activity, Settings, HelpCircle, History, Palette, X, FolderOpen, Sparkles } from 'lucide-react'
import { Toaster } from 'react-hot-toast'
import LanguageSwitcher from './components/LanguageSwitcher'
import { FullScreenLoader } from './components/common/LoadingSpinner'
import { ApiStatusChecker } from './components/common/ApiStatusChecker'
import ChatPanel from './components/ChatPanel'
import { useStudioStore } from './core/useStudioStore'
import { useWorktree } from './core/useWorktree'
import type { StudioExtension } from './core/extensions/registry'
import { GlobalErrorBoundary, StudioErrorBoundary } from './core/ui/StudioErrorBoundary'
import { useTheme } from './core/ThemeContext'
import { ThemeProvider } from './core/ThemeProvider'
import { ThemeConfigProvider } from './core/ThemeConfigProvider'
import { ApiKeyProvider } from './components/ApiKeyManager/ApiKeyContext'
import { KeyboardShortcutsHelp } from './core/KeyboardShortcutsHelp'
import { COMMON_SHORTCUTS, useKeyboardShortcuts } from './core/KeyboardShortcuts'
import { MaterialButton } from './components/common/MaterialButton'
import { ThemeCustomizationPanel } from './components/ThemeCustomizationPanel'
import { DockWorkspace, type DockLayoutNode } from './components/layout/DockWorkspace'

interface AppProps {
  extensions: readonly StudioExtension[]
}

const DEFAULT_APP_LAYOUT: DockLayoutNode = {
  kind: 'split',
  axis: 'horizontal',
  ratio: 0.2,
  first: { kind: 'panel', panelId: 'controls' },
  second: {
    kind: 'split',
    axis: 'horizontal',
    ratio: 0.76,
    first: { kind: 'panel', panelId: 'editor' },
    second: { kind: 'panel', panelId: 'history' },
  },
};

const ART_APP_LAYOUT: DockLayoutNode = {
  kind: 'split',
  axis: 'horizontal',
  ratio: 0.24,
  first: {
    kind: 'split',
    axis: 'vertical',
    ratio: 0.36,
    first: { kind: 'panel', panelId: 'controls' },
    second: { kind: 'panel', panelId: 'ai-tools' },
  },
  second: { kind: 'panel', panelId: 'editor' },
}

const AUDIO_APP_LAYOUT: DockLayoutNode = {
  kind: 'split',
  axis: 'horizontal',
  ratio: 0.24,
  first: {
    kind: 'split',
    axis: 'vertical',
    ratio: 0.36,
    first: { kind: 'panel', panelId: 'controls' },
    second: { kind: 'panel', panelId: 'ai-tools' },
  },
  second: { kind: 'panel', panelId: 'editor' },
}

function InnerApp({ extensions }: AppProps) {
  const { t } = useTranslation()
  const {
    connected,
    metrics,
    activeProjectId,
    persistenceReady,
    persistenceStatus,
    persistenceError,
    retryPersistence,
    activateProject,
  } = useStudioStore()
  const { isReviewMode, discardProposal, activeProposalId } = useWorktree()
  const [activeExtId, setActiveExtId] = useState(extensions[0].id)
  const [isLoaded, setIsLoaded] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [activityAttentionKey, setActivityAttentionKey] = useState<string>()
  const { theme, isDark } = useTheme()
  
  const [showThemePanel, setShowThemePanel] = useState(false)

  const activeExt = extensions.find(extension => extension.id === activeExtId) || extensions[0]
  const AiToolsPanel = activeExt.aiToolsPanel
  const getExtensionName = (extension: StudioExtension) => extension.localization
    ? t(extension.localization.nameKey, {
      ns: extension.localization.namespace,
      defaultValue: extension.name,
    })
    : extension.name
  const vram = metrics?.vram

  // Initialize keyboard shortcuts
  useKeyboardShortcuts(COMMON_SHORTCUTS)

  // Simulate app loading
  useEffect(() => {
    const timer = setTimeout(() => {
      setIsLoaded(true)
    }, 500)

    return () => clearTimeout(timer)
  }, [])

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyPress = (event: KeyboardEvent) => {
      // F1 or Ctrl/Cmd+H for help
      if (event.key === 'F1' || (event.ctrlKey || event.metaKey) && event.key === 'h') {
        event.preventDefault()
        setShowHelp(prev => !prev)
      }
    }

    window.addEventListener('keydown', handleKeyPress)
    return () => window.removeEventListener('keydown', handleKeyPress)
  }, [])

  if (!isLoaded || !persistenceReady) {
    if (persistenceStatus === 'error') {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-4 bg-studio-background p-6 text-center">
          <h1 className="text-lg font-bold text-studio-text">Could not load project editor state</h1>
          <p className="max-w-xl text-sm text-studio-text-dim">{persistenceError}</p>
          <MaterialButton
            variant="outline"
            onClick={() => { void retryPersistence().catch(() => undefined) }}
          >
            Retry
          </MaterialButton>
          <MaterialButton
            variant="ghost"
            onClick={() => { void activateProject(null).catch(() => undefined) }}
          >
            Continue without project
          </MaterialButton>
        </div>
      )
    }
    return (
      <GlobalErrorBoundary>
        <FullScreenLoader
          message={persistenceStatus === 'loading' ? 'Loading project editor state...' : 'Initializing Unified Editing Studio...'}
        />
      </GlobalErrorBoundary>
    )
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 4000,
          style: {
            background: 'rgb(var(--studio-panel))',
            color: 'rgb(var(--studio-text))',
            fontSize: '12px',
            border: '1px solid rgb(var(--studio-border))',
          },
          success: {
            duration: 3000,
            style: { borderLeft: '3px solid rgb(var(--studio-success))' },
            iconTheme: {
              primary: 'rgb(var(--studio-success))',
              secondary: 'rgb(var(--studio-panel))',
            },
          },
          error: {
            duration: 5000,
            style: { borderLeft: '3px solid rgb(var(--studio-error))' },
            iconTheme: {
              primary: 'rgb(var(--studio-error))',
              secondary: 'rgb(var(--studio-panel))',
            },
          },
        }}
      />
      
      {/* Help Modal */}
      {showHelp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="bg-studio-card border border-studio-border rounded-lg shadow-xl max-w-2xl w-full m-4 max-h-[80vh] overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b border-studio-border">
              <h2 className="text-lg font-bold text-studio-text">Help & Shortcuts</h2>
              <div className="flex items-center gap-2">
                <MaterialButton variant="ghost" size="icon" onClick={() => setShowHelp(false)}>
                  <X size={16} />
                </MaterialButton>
              </div>
            </div>
            <div className="p-6">
              <KeyboardShortcutsHelp />
              <div className="mt-6 p-4 bg-studio-background rounded-lg">
                <h3 className="font-medium text-studio-text mb-2">Quick Tips</h3>
                <ul className="text-sm text-studio-text-dim space-y-1">
                  <li>• Use Theme Settings to change appearance options</li>
                  <li>• Press F1 or Ctrl/Cmd+H to see all shortcuts</li>
                  <li>• Mouse over buttons to see tooltips</li>
                  <li>• Extensions can be switched from the sidebar</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Extension Switcher Sidebar */}
        <div className="w-12 bg-studio-sidebar-bg border-r border-studio-border flex flex-col items-center py-4 gap-4">
          {extensions.map(ext => (
            <button
              key={ext.id}
              onClick={() => setActiveExtId(ext.id)}
              className={`p-2 rounded-lg transition-all ${activeExtId === ext.id ? 'bg-studio-accent text-white shadow-lg' : 'text-studio-text-dim hover:text-studio-text hover:bg-studio-hover'}`}
              title={getExtensionName(ext)}
            >
              <ext.icon size={20} />
            </button>
          ))}
          
          {/* Language Switcher */}
          <div className="flex items-center gap-2">
            <LanguageSwitcher compact />
          </div>
          
          {/* Appearance settings */}
          <div className="flex-1 flex flex-col justify-end gap-2">
            <MaterialButton
              variant="ghost"
              size="icon"
              onClick={() => setShowThemePanel(true)}
              title="Theme Settings"
            >
              <Palette size={16} />
            </MaterialButton>
          </div>
        </div>

        <div className="flex-1 flex flex-col overflow-hidden relative">
          {isReviewMode && (
            <div className="absolute top-0 left-0 right-0 z-50 bg-studio-accent-orange text-white px-4 py-1 flex items-center justify-between shadow-md animate-in slide-in-from-top duration-300">
              <div className="flex items-center gap-2 text-[10px] font-bold">
                <Activity size={12} className="animate-pulse" />
                <span>Reviewing: {String(activeProposalId)}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => discardProposal(String(activeProposalId)!)}
                  className="bg-white/10 hover:bg-white/20 px-2 py-0.5 rounded text-[10px] transition-colors"
                >
                  CANCEL REVIEW
                </button>
              </div>
            </div>
          )}
          <DockWorkspace
            key={activeExt.id}
            storageKey={activeExt.id === 'audio' ? 'studio-dock-layout:audio:v1' : undefined}
            defaultLayout={
              activeExt.id === 'audio'
                ? AUDIO_APP_LAYOUT
                : activeExt.id === 'art'
                  ? ART_APP_LAYOUT
                  : DEFAULT_APP_LAYOUT
            }
            panels={[
              {
                id: 'controls',
                title: AiToolsPanel
                  ? t('editor.projectManager', {
                    ns: activeExt.localization?.namespace,
                    defaultValue: 'Project Manager',
                  })
                  : `${getExtensionName(activeExt)} Controls`,
                icon: AiToolsPanel ? FolderOpen : activeExt.icon,
                content: (
                  <StudioErrorBoundary key={`${activeExt.id}-controls`}>
                    <activeExt.sidebarControls />
                  </StudioErrorBoundary>
                ),
              },
              ...(AiToolsPanel ? [{
                id: 'ai-tools',
                title: 'AI Tools',
                icon: Sparkles,
                insertAfter: { panelId: 'controls', axis: 'vertical' as const, ratio: 0.36 },
                content: (
                  <StudioErrorBoundary key={`${activeExt.id}-ai-tools`}>
                    <AiToolsPanel />
                  </StudioErrorBoundary>
                ),
              }] : []),
              {
                id: 'editor',
                title: `${getExtensionName(activeExt)} Editor`,
                icon: activeExt.icon,
                content: (
                  <StudioErrorBoundary key={activeExt.id}>
                    <activeExt.primaryView />
                  </StudioErrorBoundary>
                ),
              },
              ...(activeExt.id === 'audio' || activeExt.id === 'art' ? [] : [{
                id: 'history',
                title: 'History & Activity',
                icon: History,
                attentionKey: activityAttentionKey,
                content: (
                  <ChatPanel
                    activeExtension={activeExt}
                    onProposalAdded={setActivityAttentionKey}
                  />
                ),
              }]),
            ]}
          />
        </div>
      </div>

      {/* Theme Customization Modal */}
      {showThemePanel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="bg-studio-card border border-studio-border rounded-xl shadow-2xl max-w-4xl w-full m-4 max-h-[85vh] overflow-hidden animate-material-in">
            <div className="flex items-center justify-between p-4 border-b border-studio-border">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-gradient-to-br from-indigo-500 to-violet-500 rounded-lg flex items-center justify-center">
                  <Palette size={20} />
                </div>
                <h2 className="text-xl font-bold text-studio-text">Theme & Appearance</h2>
              </div>
              <div className="flex items-center gap-2">
                <MaterialButton
                  variant="outline"
                  size="sm"
                  onClick={() => setShowThemePanel(false)}
                >
                  Close
                </MaterialButton>
              </div>
            </div>
            <div className="p-6 max-h-[60vh] overflow-y-auto">
              <ThemeCustomizationPanel />
            </div>
          </div>
        </div>
      )}

      {persistenceStatus === 'loading' && persistenceReady && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 text-sm font-bold text-white">
          Loading project editor state...
        </div>
      )}

      {/* Bottom Status Bar */}
      <div className={`h-6 shrink-0 ${connected ? 'bg-studio-accent' : 'bg-studio-error'} flex items-center justify-between px-3 text-[10px] font-bold text-white`}>
        <div className="flex items-center gap-4">
          <ApiStatusChecker />
          <div className="flex items-center gap-1" title={persistenceError || undefined}>
            <span>
              EDITOR: {persistenceStatus === 'saving'
                ? 'SAVING'
                : persistenceStatus === 'error'
                  ? 'SAVE ERROR'
                  : activeProjectId
                    ? 'SAVED'
                    : 'NO PROJECT'}
            </span>
            {persistenceStatus === 'error' && (
              <button
                type="button"
                onClick={() => { void retryPersistence().catch(() => undefined) }}
                className="underline underline-offset-2"
              >
                Retry
              </button>
            )}
          </div>
          <div className="flex items-center gap-1">
            <Activity size={10} />
            <span>CORE: {metrics?.status === 'ok' ? 'ACTIVE' : 'STARTING'}</span>
          </div>
          <div className="flex items-center gap-1">
            <Settings size={10} />
            <span
              title={vram?.device_type === 'cuda'
                ? vram.memory_scope === 'device'
                  ? `Device-wide VRAM: ${vram.used_mb} MB used, ${vram.free_mb} MB free of ${vram.total_mb} MB. Artifex has ${vram.reserved_mb} MB reserved.`
                  : `Process-local VRAM estimate: ${vram.free_mb} MB free of ${vram.total_mb} MB.`
                : undefined}
            >
              {vram ? (
                vram.device_type === 'cuda'
                  ? vram.memory_scope === 'device'
                    ? `CUDA: ${vram.free_mb}MB FREE`
                    : `CUDA: ${vram.free_mb}MB PROCESS`
                  : vram.device_type === 'mps'
                    ? `MPS: ${vram.free_mb}MB ESTIMATED`
                    : 'CPU MODE'
              ) : 'INITIALIZING...'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowHelp(true)}
              aria-label="Help"
              title="Help (F1)"
              className="flex h-6 w-6 items-center justify-center rounded text-white/90 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <HelpCircle size={12} />
            </button>
          </div>
        </div>
        <div className="text-xs text-white/80 truncate" title={`Theme: ${theme}`}>
          Theme: {theme} {isDark ? '🌙' : '☀️'}
        </div>
      </div>
    </div>
  )
}

function App({ extensions }: AppProps) {
  if (extensions.length === 0) {
    throw new Error('The studio cannot start without a registered extension.')
  }

  return (
    <ApiKeyProvider>
      <ThemeProvider>
        <ThemeConfigProvider>
          <GlobalErrorBoundary>
            <InnerApp extensions={extensions} />
          </GlobalErrorBoundary>
        </ThemeConfigProvider>
      </ThemeProvider>
    </ApiKeyProvider>
  )
}

export default App
