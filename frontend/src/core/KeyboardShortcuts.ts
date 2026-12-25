import { useEffect, useCallback } from 'react'

export interface EditorHistoryActions {
  canUndo: () => boolean
  undo: () => void
  canRedo: () => boolean
  redo: () => void
}

let activeEditorHistory: { token: symbol; actions: EditorHistoryActions } | null = null

export function registerEditorHistory(actions: EditorHistoryActions) {
  const registration = { token: Symbol('editor-history'), actions }
  activeEditorHistory = registration
  return () => {
    if (activeEditorHistory?.token === registration.token) {
      activeEditorHistory = null
    }
  }
}

function undoActiveEditor() {
  if (activeEditorHistory?.actions.canUndo()) activeEditorHistory.actions.undo()
}

function redoActiveEditor() {
  if (activeEditorHistory?.actions.canRedo()) activeEditorHistory.actions.redo()
}

export interface Shortcut {
  key: string
  ctrl?: boolean
  shift?: boolean
  alt?: boolean
  meta?: boolean
  description: string
  action: () => void
  category?: string
}

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) return false
  if (target.closest('input, textarea, select')) return true

  const contentEditable = target.closest('[contenteditable]')
  return contentEditable !== null &&
    contentEditable.getAttribute('contenteditable')?.toLowerCase() !== 'false'
}

export function isKeyboardInteractiveTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) return false
  return isEditableTarget(target) || target.closest(
    'button, a[href], summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role^="menuitem"], [role="option"], [role="slider"], [role="spinbutton"], [role="combobox"], [role="listbox"], [role="treeitem"]',
  ) !== null
}

export function useKeyboardShortcuts(shortcuts: Shortcut[]) {
  
  const handleKeyPress = useCallback((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.key === 'Process' ||
      isEditableTarget(event.target)
    ) return

    for (const shortcut of shortcuts) {
      const matchesKey = event.key.toLowerCase() === shortcut.key.toLowerCase()
      const matchesModifiers =
        (shortcut.ctrl ? event.ctrlKey || event.metaKey : !event.ctrlKey && !event.metaKey) &&
        (shortcut.shift || false) === event.shiftKey &&
        (shortcut.alt || false) === event.altKey &&
        (!shortcut.meta || event.metaKey)

      if (matchesKey && matchesModifiers) {
        event.preventDefault()
        shortcut.action()
        
        break
      }
    }
  }, [shortcuts])

  useEffect(() => {
    document.addEventListener('keydown', handleKeyPress)
    return () => document.removeEventListener('keydown', handleKeyPress)
  }, [handleKeyPress])
}

// Predefined shortcuts for common actions
export const COMMON_SHORTCUTS: Shortcut[] = [
  // Project Management
  {
    key: 's',
    ctrl: true,
    description: 'Save current project',
    action: () => console.log('Save project'),
    category: 'Project'
  },
  {
    key: 'n',
    ctrl: true,
    description: 'New project',
    action: () => console.log('New project'),
    category: 'Project'
  },
  {
    key: 'o',
    ctrl: true,
    description: 'Open project',
    action: () => console.log('Open project'),
    category: 'Project'
  },
  
  // Edit Operations
  {
    key: 'z',
    ctrl: true,
    description: 'Undo',
    action: undoActiveEditor,
    category: 'Edit'
  },
  {
    key: 'z',
    ctrl: true,
    shift: true,
    description: 'Redo',
    action: redoActiveEditor,
    category: 'Edit'
  },
  {
    key: 'y',
    ctrl: true,
    description: 'Redo',
    action: redoActiveEditor,
    category: 'Edit'
  },
  {
    key: 'x',
    ctrl: true,
    description: 'Cut',
    action: () => console.log('Cut'),
    category: 'Edit'
  },
  {
    key: 'c',
    ctrl: true,
    description: 'Copy',
    action: () => console.log('Copy'),
    category: 'Edit'
  },
  {
    key: 'v',
    ctrl: true,
    description: 'Paste',
    action: () => console.log('Paste'),
    category: 'Edit'
  },
  {
    key: 'a',
    ctrl: true,
    description: 'Select all',
    action: () => console.log('Select all'),
    category: 'Edit'
  },
  
  // Find and Navigation
  {
    key: 'f',
    ctrl: true,
    description: 'Find',
    action: () => console.log('Find'),
    category: 'Navigation'
  },
  {
    key: 'h',
    ctrl: true,
    description: 'Search',
    action: () => console.log('Search'),
    category: 'Navigation'
  },
  {
    key: 'p',
    ctrl: true,
    description: 'Print',
    action: () => console.log('Print'),
    category: 'Navigation'
  },
  
  // UI Controls
  {
    key: ',',
    ctrl: true,
    description: 'Settings',
    action: () => console.log('Open settings'),
    category: 'UI'
  },
  {
    key: '/',
    ctrl: true,
    description: 'Help',
    action: () => console.log('Show help'),
    category: 'UI'
  },
  {
    key: 'b',
    ctrl: true,
    description: 'Toggle sidebar',
    action: () => console.log('Toggle sidebar'),
    category: 'UI'
  },
  {
    key: 'Escape',
    description: 'Close modal/panel',
    action: () => console.log('Close modal/panel'),
    category: 'UI'
  },
  
  // Workspace
  {
    key: 'Tab',
    description: 'Navigate panels',
    action: () => console.log('Navigate panels'),
    category: 'Workspace'
  },
  {
    key: 'ArrowRight',
    ctrl: true,
    description: 'Next panel',
    action: () => console.log('Next panel'),
    category: 'Workspace'
  },
  {
    key: 'ArrowLeft',
    ctrl: true,
    description: 'Previous panel',
    action: () => console.log('Previous panel'),
    category: 'Workspace'
  }
]
