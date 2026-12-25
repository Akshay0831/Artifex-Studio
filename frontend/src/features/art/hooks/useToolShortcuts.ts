import { useCallback, useEffect, useState } from 'react'

export type ToolShortcutMap = Record<string, string>

export function isEditableShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(
    target.closest('input, textarea, select') ||
    target.closest('[contenteditable]:not([contenteditable="false"])') ||
    (target instanceof HTMLElement && target.isContentEditable)
  )
}

export function resolveToolShortcutMap(
  saved: unknown,
  defaults: ToolShortcutMap,
): ToolShortcutMap {
  const values = typeof saved === 'object' && saved !== null
    ? saved as Record<string, unknown>
    : {}
  const resolved: ToolShortcutMap = {}
  const assignedKeys = new Set<string>()
  const toolIds = Object.keys(defaults)

  for (const toolId of toolIds) {
    const savedKey = values[toolId]
    if (typeof savedKey === 'string') {
      const candidate = savedKey.trim().toLowerCase()
      if (/^[a-z0-9]$/.test(candidate) && !assignedKeys.has(candidate)) {
        resolved[toolId] = candidate
        assignedKeys.add(candidate)
        continue
      }
    }

    const defaultKey = defaults[toolId]?.toLowerCase()
    if (/^[a-z0-9]$/.test(defaultKey) && !assignedKeys.has(defaultKey)) {
      resolved[toolId] = defaultKey
      assignedKeys.add(defaultKey)
      continue
    }

    const fallbackKey = 'abcdefghijklmnopqrstuvwxyz0123456789'
      .split('')
      .find(candidate => !assignedKeys.has(candidate))
    if (fallbackKey) {
      resolved[toolId] = fallbackKey
      assignedKeys.add(fallbackKey)
    } else {
      resolved[toolId] = ''
    }
  }

  return resolved
}

function readShortcuts(storageKey: string, defaults: ToolShortcutMap): ToolShortcutMap {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(storageKey) || 'null')
    return resolveToolShortcutMap(saved, defaults)
  } catch {
    return resolveToolShortcutMap(null, defaults)
  }
}

export function useToolShortcuts(
  storageKey: string,
  defaults: ToolShortcutMap,
  onToolSelect: (toolId: string) => void,
) {
  const [shortcuts, setShortcuts] = useState(() => readShortcuts(storageKey, defaults))

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        event.key.length !== 1 ||
        isEditableShortcutTarget(event.target)
      ) {
        return
      }

      const toolId = Object.keys(shortcuts).find(
        id => shortcuts[id] === event.key.toLowerCase(),
      )
      if (!toolId) return
      event.preventDefault()
      onToolSelect(toolId)
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onToolSelect, shortcuts])

  const updateShortcut = useCallback((toolId: string, value: string): string | null => {
    const key = value.trim().toLowerCase()
    if (!Object.prototype.hasOwnProperty.call(shortcuts, toolId)) {
      return 'That tool does not support a keyboard shortcut.'
    }
    if (!/^[a-z0-9]$/.test(key)) {
      return 'Use one letter or number for a tool shortcut.'
    }
    const conflictingTool = Object.keys(shortcuts).find(
      id => id !== toolId && shortcuts[id] === key,
    )
    if (conflictingTool) {
      return `That key is already assigned to ${conflictingTool}.`
    }

    const nextShortcuts = { ...shortcuts, [toolId]: key }
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(nextShortcuts))
    } catch {
      return 'Could not save tool shortcuts in this browser.'
    }
    setShortcuts(nextShortcuts)
    return null
  }, [shortcuts, storageKey])

  return { shortcuts, updateShortcut }
}
