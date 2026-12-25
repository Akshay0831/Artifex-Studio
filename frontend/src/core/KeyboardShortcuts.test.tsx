import { act, cleanup, fireEvent, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  COMMON_SHORTCUTS,
  isKeyboardInteractiveTarget,
  registerEditorHistory,
  useKeyboardShortcuts,
} from './KeyboardShortcuts'

describe('shared keyboard target detection', () => {
  it('recognizes interactive controls through nested content', () => {
    const button = document.createElement('button')
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    button.appendChild(icon)
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', 'plaintext-only')
    const editableText = document.createElement('span')
    editable.appendChild(editableText)

    expect(isKeyboardInteractiveTarget(icon)).toBe(true)
    expect(isKeyboardInteractiveTarget(editableText)).toBe(true)
    expect(isKeyboardInteractiveTarget(document.createElement('canvas'))).toBe(false)
  })
})

describe('editor history shortcuts', () => {
  afterEach(() => {
    cleanup()
  })

  it.each([
    ['Ctrl+Z', { ctrlKey: true }, 'undo'],
    ['Cmd+Z', { metaKey: true }, 'undo'],
    ['Ctrl+Shift+Z', { ctrlKey: true, shiftKey: true }, 'redo'],
    ['Cmd+Shift+Z', { metaKey: true, shiftKey: true }, 'redo'],
    ['Ctrl+Y', { ctrlKey: true, key: 'y' }, 'redo'],
  ] as const)('routes %s to the registered editor history', (_label, modifiers, action) => {
    const actions = {
      canUndo: vi.fn(() => true),
      undo: vi.fn(),
      canRedo: vi.fn(() => true),
      redo: vi.fn(),
    }
    const unregister = registerEditorHistory(actions)
    const hook = renderHook(() => useKeyboardShortcuts(COMMON_SHORTCUTS))
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'key' in modifiers ? modifiers.key : 'z',
      ...modifiers,
    })

    act(() => document.dispatchEvent(event))

    expect(event.defaultPrevented).toBe(true)
    expect(actions[action]).toHaveBeenCalledOnce()

    hook.unmount()
    unregister()
  })

  it('does not steal shortcuts from native or rich-text editing targets', () => {
    const actions = {
      canUndo: vi.fn(() => true),
      undo: vi.fn(),
      canRedo: vi.fn(() => true),
      redo: vi.fn(),
    }
    const unregister = registerEditorHistory(actions)
    const hook = renderHook(() => useKeyboardShortcuts(COMMON_SHORTCUTS))
    const editableRegion = document.createElement('div')
    editableRegion.setAttribute('contenteditable', 'plaintext-only')
    const editableIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    editableRegion.appendChild(editableIcon)
    document.body.appendChild(editableRegion)
    const editableEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'z',
      ctrlKey: true,
    })
    const input = document.createElement('textarea')
    document.body.appendChild(input)
    const inputEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'z',
      metaKey: true,
    })

    act(() => {
      fireEvent(editableIcon, editableEvent)
      fireEvent(input, inputEvent)
    })

    expect(editableEvent.defaultPrevented).toBe(false)
    expect(inputEvent.defaultPrevented).toBe(false)
    expect(actions.undo).not.toHaveBeenCalled()

    editableRegion.remove()
    input.remove()
    hook.unmount()
    unregister()
  })

  it('respects shortcuts already handled by a focused control', () => {
    const actions = {
      canUndo: vi.fn(() => true),
      undo: vi.fn(),
      canRedo: vi.fn(() => true),
      redo: vi.fn(),
    }
    const unregister = registerEditorHistory(actions)
    const hook = renderHook(() => useKeyboardShortcuts(COMMON_SHORTCUTS))
    const control = document.createElement('button')
    control.addEventListener('keydown', event => event.preventDefault())
    document.body.appendChild(control)
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'z',
      ctrlKey: true,
    })

    act(() => fireEvent(control, event))

    expect(event.defaultPrevented).toBe(true)
    expect(actions.undo).not.toHaveBeenCalled()

    control.remove()
    hook.unmount()
    unregister()
  })

  it('leaves IME composition shortcuts to the browser', () => {
    const actions = {
      canUndo: vi.fn(() => true),
      undo: vi.fn(),
      canRedo: vi.fn(() => true),
      redo: vi.fn(),
    }
    const unregister = registerEditorHistory(actions)
    const hook = renderHook(() => useKeyboardShortcuts(COMMON_SHORTCUTS))
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'z',
      ctrlKey: true,
    })
    Object.defineProperty(event, 'isComposing', { value: true })

    act(() => document.dispatchEvent(event))

    expect(event.defaultPrevented).toBe(false)
    expect(actions.undo).not.toHaveBeenCalled()

    hook.unmount()
    unregister()
  })
})
