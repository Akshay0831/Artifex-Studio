import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Image, Layers } from 'lucide-react'
import { toast } from 'react-hot-toast'
import { describe, expect, it, vi } from 'vitest'
import { DockWorkspace, type DockAxis, type DockLayoutNode } from './DockWorkspace'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const panels = [
  { id: 'canvas', title: 'Canvas', icon: Image, content: <div>Canvas content</div> },
  { id: 'layers', title: 'Layers', icon: Layers, content: <div>Layers content</div> },
]

function dispatchPanelDragEvent(
  target: HTMLElement,
  type: 'dragover' | 'drop',
  clientX: number,
  clientY: number,
  movingPanelId = '',
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  })
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      types: ['text/plain'],
      dropEffect: 'none',
      getData: () => movingPanelId,
    },
  })
  fireEvent(target, event)
}

function getPanelIds(node: DockLayoutNode | null): string[] {
  if (!node) return []
  if (node.kind === 'panel') return [node.panelId]
  return [...getPanelIds(node.first), ...getPanelIds(node.second)]
}

function readStoredLayout(storageKey: string): {
  root: DockLayoutNode | null
  collapsedPanelIds: string[]
  activePanelId: string
} {
  return JSON.parse(localStorage.getItem(storageKey) || 'null')
}

describe('DockWorkspace', () => {
  it('inserts a newly registered panel after its anchor without replacing saved layout', async () => {
    const storageKey = 'dock-workspace-insert-after'
    localStorage.setItem(storageKey, JSON.stringify({
      version: 2,
      root: {
        kind: 'split',
        id: 'saved-root',
        axis: 'horizontal',
        ratio: 0.24,
        first: { kind: 'panel', panelId: 'controls' },
        second: { kind: 'panel', panelId: 'editor' },
      },
      collapsedPanelIds: ['controls'],
      activePanelId: 'editor',
    }))
    const registeredPanels = [
      { id: 'controls', title: 'Project Manager', icon: Image, content: <div /> },
      {
        id: 'ai-tools',
        title: 'AI Tools',
        icon: Layers,
        content: <div />,
        insertAfter: { panelId: 'controls', axis: 'vertical' as const, ratio: 0.36 },
      },
      { id: 'editor', title: 'Editor', icon: Image, content: <div /> },
    ]

    render(
      <DockWorkspace
        panels={registeredPanels}
        defaultLayout={{ kind: 'panel', panelId: 'controls' }}
        storageKey={storageKey}
      />,
    )

    await waitFor(() => {
      const stored = readStoredLayout(storageKey)
      expect(stored.root?.kind).toBe('split')
      if (!stored.root || stored.root.kind !== 'split') return
      expect(stored.root.first.kind).toBe('split')
      if (stored.root.first.kind !== 'split') return
      expect(stored.root.first.axis).toBe('vertical')
      expect(getPanelIds(stored.root)).toEqual(['controls', 'ai-tools', 'editor'])
      expect(stored.collapsedPanelIds).toEqual(['controls'])
      expect(stored.activePanelId).toBe('editor')
    })
  })

  it.each([
    ['audio-style vertical splits', 'vertical', 'ArrowDown'],
    ['art-style horizontal splits', 'horizontal', 'ArrowRight'],
  ] as const)(
    'resizes and persists %s with the keyboard',
    async (_description, axis: DockAxis, key) => {
      const storageKey = `dock-workspace-${axis}`
      const defaultLayout: DockLayoutNode = {
        kind: 'split',
        axis,
        ratio: 0.6,
        first: { kind: 'panel', panelId: 'canvas' },
        second: { kind: 'panel', panelId: 'layers' },
      }

      const { unmount } = render(
        <DockWorkspace
          panels={panels}
          defaultLayout={defaultLayout}
          storageKey={storageKey}
        />,
      )

      const separator = screen.getByRole('separator', { name: 'Resize panel split' })
      const splitContainer = separator.parentElement
      if (!splitContainer) throw new Error('Split container was not rendered.')
      vi.spyOn(splitContainer, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(0, 0, 800, 600))
      vi.spyOn(separator, 'getBoundingClientRect').mockReturnValue(axis === 'horizontal'
        ? new DOMRect(0, 0, 3, 600)
        : new DOMRect(0, 0, 800, 3))
      fireEvent.keyDown(separator, { key })
      expect(separator.getAttribute('aria-valuenow')).toBe('62')

      await waitFor(() => {
        const saved = JSON.parse(localStorage.getItem(storageKey) || 'null')
        expect(saved.root.ratio).toBeCloseTo(0.62)
      })

      unmount()
      render(
        <DockWorkspace
          panels={panels}
          defaultLayout={defaultLayout}
          storageKey={storageKey}
        />,
      )
      expect(screen.getByRole('separator', { name: 'Resize panel split' })
        .getAttribute('aria-valuenow')).toBe('62')
    },
  )

  it.each([
    ['horizontal', 'ArrowLeft', new DOMRect(0, 0, 600, 400)],
    ['vertical', 'ArrowUp', new DOMRect(0, 0, 400, 600)],
  ] as const)(
    'keeps keyboard-resized %s panels within the 72px minimum size',
    (axis, key, bounds) => {
      const defaultLayout: DockLayoutNode = {
        kind: 'split',
        axis,
        ratio: 0.13,
        first: { kind: 'panel', panelId: 'canvas' },
        second: { kind: 'panel', panelId: 'layers' },
      }

      render(
        <DockWorkspace
          panels={panels}
          defaultLayout={defaultLayout}
          storageKey={`dock-workspace-keyboard-min-${axis}`}
        />,
      )

      const separator = screen.getByRole('separator', { name: 'Resize panel split' })
      const splitContainer = separator.parentElement
      if (!splitContainer) throw new Error('Split container was not rendered.')
      vi.spyOn(splitContainer, 'getBoundingClientRect').mockReturnValue(bounds)
      vi.spyOn(separator, 'getBoundingClientRect').mockReturnValue(axis === 'horizontal'
        ? new DOMRect(0, 0, 3, bounds.height)
        : new DOMRect(bounds.width, 0, 3, 3))

      fireEvent.keyDown(separator, { key })

      expect(separator.getAttribute('aria-valuenow')).toBe('12')
    },
  )

  it('does not keyboard-resize a split that cannot fit both minimum panels', () => {
    render(
      <DockWorkspace
        panels={panels}
        defaultLayout={{
          kind: 'split',
          axis: 'horizontal',
          ratio: 0.5,
          first: { kind: 'panel', panelId: 'canvas' },
          second: { kind: 'panel', panelId: 'layers' },
        }}
        storageKey="dock-workspace-keyboard-min-extent"
      />,
    )

    const separator = screen.getByRole('separator', { name: 'Resize panel split' })
    const splitContainer = separator.parentElement
    if (!splitContainer) throw new Error('Split container was not rendered.')
    vi.spyOn(splitContainer, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 147, 600))
    vi.spyOn(separator, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 3, 600))

    fireEvent.keyDown(separator, { key: 'ArrowRight' })

    expect(separator.getAttribute('aria-valuenow')).toBe('50')
  })

  it('collapses a panel without removing it from the saved layout', () => {
    const defaultLayout: DockLayoutNode = {
      kind: 'split',
      axis: 'horizontal',
      ratio: 0.7,
      first: { kind: 'panel', panelId: 'canvas' },
      second: { kind: 'panel', panelId: 'layers' },
    }

    render(
      <DockWorkspace
        panels={panels}
        defaultLayout={defaultLayout}
        storageKey="dock-workspace-collapse"
      />,
    )

    const canvasHeader = screen.getByRole('group', {
      name: 'Canvas panel',
    })
    fireEvent.click(canvasHeader)

    expect(canvasHeader.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByText('Canvas content').closest('.dock-panel-content')
      ?.hasAttribute('hidden')).toBe(true)
    expect(screen.getByText('Layers content')).toBeTruthy()
  })

  it('reports repeated layout persistence failures only once', async () => {
    const storageError = new Error('storage is unavailable')
    const setItem = vi.spyOn(window.localStorage, 'setItem')
    const toastError = vi.spyOn(toast, 'error')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let restoreRecoveredSpy: (() => void) | undefined
    setItem.mockImplementation(() => {
      throw storageError
    })

    try {
      render(
        <DockWorkspace
          panels={panels}
          defaultLayout={{
            kind: 'split',
            axis: 'horizontal',
            ratio: 0.7,
            first: { kind: 'panel', panelId: 'canvas' },
            second: { kind: 'panel', panelId: 'layers' },
          }}
          storageKey="dock-workspace-storage-error"
        />,
      )

      await waitFor(() => expect(toastError).toHaveBeenCalledOnce())
      const canvasHeader = screen.getByRole('group', { name: 'Canvas panel' })
      fireEvent.click(canvasHeader)
      await waitFor(() => expect(setItem.mock.calls.length).toBeGreaterThan(1))

      expect(toastError).toHaveBeenCalledOnce()
      expect(toastError).toHaveBeenCalledWith('messages.workspaceLayoutSaveFailed')
      expect(consoleError).toHaveBeenCalledWith('Failed to persist dock layout', storageError)

      setItem.mockRestore()
      fireEvent.click(canvasHeader)
      await waitFor(() => {
        expect(readStoredLayout('dock-workspace-storage-error').collapsedPanelIds).toEqual([])
      })

      const recoveredSetItem = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
        throw storageError
      })
      restoreRecoveredSpy = () => recoveredSetItem.mockRestore()
        fireEvent.click(canvasHeader)
      await waitFor(() => expect(toastError).toHaveBeenCalledTimes(2))
    } finally {
      setItem.mockRestore()
      restoreRecoveredSpy?.()
      toastError.mockRestore()
      consoleError.mockRestore()
    }
  })

  it.each([
    ['upper middle', 0.5, 0.3, 'vertical-before'],
    ['lower middle', 0.5, 0.7, 'vertical-after'],
    ['left edge', 0.1, 0.5, 'horizontal-before'],
    ['right edge', 0.9, 0.5, 'horizontal-after'],
  ] as const)(
    'shows the pointer-selected drop half at 1920x1080: %s',
    (_description, xFraction, yFraction, expectedPlacement) => {
      const defaultLayout: DockLayoutNode = {
        kind: 'split',
        axis: 'horizontal',
        ratio: 0.6,
        first: { kind: 'panel', panelId: 'canvas' },
        second: { kind: 'panel', panelId: 'layers' },
      }

      render(
        <DockWorkspace
          panels={panels}
          defaultLayout={defaultLayout}
          storageKey={`dock-workspace-drop-${expectedPlacement}`}
        />,
      )

      const targetPanel = screen.getByRole('region', { name: 'Layers panel' })
      const targetHeader = screen.getByRole('group', { name: 'Layers panel' })
      const bounds = new DOMRect(425, 77, 1493, 978)
      vi.spyOn(targetPanel, 'getBoundingClientRect').mockReturnValue(bounds)

      dispatchPanelDragEvent(
        targetHeader,
        'dragover',
        bounds.left + bounds.width * xFraction,
        bounds.top + bounds.height * yFraction,
      )

      expect(targetPanel.getAttribute('data-drop-placement')).toBe(expectedPlacement)
    },
  )

  it('highlights only the nested panel under the pointer', () => {
    const nestedPanels = [
      { id: 'nested-canvas', title: 'Nested Canvas', icon: Image, content: <div /> },
      { id: 'nested-layers', title: 'Nested Layers', icon: Layers, content: <div /> },
    ]
    const nestedLayout: DockLayoutNode = {
      kind: 'split',
      axis: 'vertical',
      ratio: 0.5,
      first: { kind: 'panel', panelId: 'nested-canvas' },
      second: { kind: 'panel', panelId: 'nested-layers' },
    }
    const outerPanels = [
      {
        id: 'container',
        title: 'Container',
        icon: Image,
        content: (
          <DockWorkspace
            panels={nestedPanels}
            defaultLayout={nestedLayout}
            storageKey="dock-workspace-drop-nested-inner"
          />
        ),
      },
      { id: 'outer-target', title: 'Outer Target', icon: Layers, content: <div /> },
    ]
    const outerLayout: DockLayoutNode = {
      kind: 'split',
      axis: 'horizontal',
      ratio: 0.5,
      first: { kind: 'panel', panelId: 'container' },
      second: { kind: 'panel', panelId: 'outer-target' },
    }

    render(
      <DockWorkspace
        panels={outerPanels}
        defaultLayout={outerLayout}
        storageKey="dock-workspace-drop-nested-outer"
      />,
    )

    const nestedTarget = screen.getByRole('region', { name: 'Nested Layers panel' })
    const outerContainer = screen.getByRole('region', { name: 'Container panel' })
    const bounds = new DOMRect(425, 77, 745, 978)
    vi.spyOn(nestedTarget, 'getBoundingClientRect').mockReturnValue(bounds)

    dispatchPanelDragEvent(
      screen.getByRole('group', { name: 'Nested Layers panel' }),
      'dragover',
      bounds.left + bounds.width / 2,
      bounds.top + bounds.height * 0.3,
    )

    expect(nestedTarget.getAttribute('data-drop-placement')).toBe('vertical-before')
    expect(outerContainer.hasAttribute('data-drop-placement')).toBe(false)
  })

  it.each([
    ['vertical-before', 0.5, 0.3, 'vertical', ['canvas', 'layers'], 'horizontal'],
    ['vertical-after', 0.5, 0.7, 'vertical', ['layers', 'canvas'], 'horizontal'],
    ['horizontal-before', 0.1, 0.5, 'horizontal', ['canvas', 'layers'], 'vertical'],
    ['horizontal-after', 0.9, 0.5, 'horizontal', ['layers', 'canvas'], 'vertical'],
  ] as const)(
    'commits %s in the previewed position and restores it after reload',
    (placement, xFraction, yFraction, axis, panelOrder, separatorOrientation) => {
      const storageKey = `dock-workspace-drop-commit-${placement}`
      const defaultLayout: DockLayoutNode = {
        kind: 'split',
        axis: 'horizontal',
        ratio: 0.6,
        first: { kind: 'panel', panelId: 'canvas' },
        second: { kind: 'panel', panelId: 'layers' },
      }

      const { unmount } = render(
        <DockWorkspace
          panels={panels}
          defaultLayout={defaultLayout}
          storageKey={storageKey}
        />,
      )

      const targetPanel = screen.getByRole('region', { name: 'Layers panel' })
      const targetHeader = screen.getByRole('group', { name: 'Layers panel' })
      const bounds = new DOMRect(425, 77, 1493, 978)
      vi.spyOn(targetPanel, 'getBoundingClientRect').mockReturnValue(bounds)

      const clientX = bounds.left + bounds.width * xFraction
      const clientY = bounds.top + bounds.height * yFraction
      dispatchPanelDragEvent(targetHeader, 'dragover', clientX, clientY, 'canvas')
      expect(targetPanel.getAttribute('data-drop-placement')).toBe(placement)

      dispatchPanelDragEvent(targetHeader, 'drop', clientX, clientY, 'canvas')

      const saved = readStoredLayout(storageKey)
      expect(saved.root).toMatchObject({
        kind: 'split',
        axis,
        first: { kind: 'panel', panelId: panelOrder[0] },
        second: { kind: 'panel', panelId: panelOrder[1] },
      })
      expect(getPanelIds(saved.root)).toEqual(panelOrder)

      unmount()
      render(
        <DockWorkspace
          panels={panels}
          defaultLayout={defaultLayout}
          storageKey={storageKey}
        />,
      )

      expect(screen.getByRole('separator', { name: 'Resize panel split' })
        .getAttribute('aria-orientation')).toBe(separatorOrientation)
      expect(screen.getAllByRole('region')).toHaveLength(2)
      expect(getPanelIds(readStoredLayout(storageKey).root)).toEqual(panelOrder)
    },
  )

  it('prunes emptied nested splits when moving a panel and retains every panel', () => {
    const threePanels = [
      ...panels,
      { id: 'preview', title: 'Preview', icon: Image, content: <div>Preview content</div> },
    ]
    const defaultLayout: DockLayoutNode = {
      kind: 'split',
      axis: 'horizontal',
      ratio: 0.6,
      first: { kind: 'panel', panelId: 'canvas' },
      second: {
        kind: 'split',
        axis: 'vertical',
        ratio: 0.5,
        first: { kind: 'panel', panelId: 'layers' },
        second: { kind: 'panel', panelId: 'preview' },
      },
    }

    render(
      <DockWorkspace
        panels={threePanels}
        defaultLayout={defaultLayout}
        storageKey="dock-workspace-nested-move"
      />,
    )

    const targetPanel = screen.getByRole('region', { name: 'Canvas panel' })
    const bounds = new DOMRect(0, 0, 800, 600)
    vi.spyOn(targetPanel, 'getBoundingClientRect').mockReturnValue(bounds)
    const targetHeader = screen.getByRole('group', { name: 'Canvas panel' })
    dispatchPanelDragEvent(targetHeader, 'drop', 20, 300, 'layers')

    const saved = readStoredLayout('dock-workspace-nested-move')
    expect(saved.root).toMatchObject({
      kind: 'split',
      axis: 'horizontal',
      first: {
        kind: 'split',
        axis: 'horizontal',
        first: { kind: 'panel', panelId: 'layers' },
        second: { kind: 'panel', panelId: 'canvas' },
      },
      second: { kind: 'panel', panelId: 'preview' },
    })
    expect(getPanelIds(saved.root)).toEqual(['layers', 'canvas', 'preview'])
    expect(screen.getAllByRole('region')).toHaveLength(3)
  })

  it('migrates legacy zones once and preserves valid active and collapsed panels', async () => {
    const storageKey = 'dock-workspace-legacy-migration'
    localStorage.setItem(storageKey, JSON.stringify({
      zones: {
        left: ['canvas', 'canvas'],
        center: ['layers'],
        right: ['unknown-panel'],
      },
      collapsed: { left: true },
      active: { left: 'unknown-panel', center: 'layers' },
    }))

    render(
      <DockWorkspace
        panels={panels}
        defaultLayout={{
          kind: 'split',
          axis: 'horizontal',
          ratio: 0.6,
          first: { kind: 'panel', panelId: 'canvas' },
          second: { kind: 'panel', panelId: 'layers' },
        }}
        storageKey={storageKey}
      />,
    )

    await waitFor(() => {
      const saved = readStoredLayout(storageKey)
      expect(JSON.parse(localStorage.getItem(storageKey) || 'null').version).toBe(2)
      expect(saved.root).toMatchObject({
        kind: 'split',
        axis: 'horizontal',
        ratio: 0.25,
        first: { kind: 'panel', panelId: 'canvas' },
        second: { kind: 'panel', panelId: 'layers' },
      })
      expect(saved.collapsedPanelIds).toEqual(['canvas'])
      expect(saved.activePanelId).toBe('layers')
    })

    expect(screen.getByRole('group', { name: 'Expand Canvas panel' })
      .getAttribute('aria-expanded')).toBe('false')
    expect(screen.getAllByRole('region')).toHaveLength(2)
  })

  it('repairs malformed saved trees without duplicate or missing panels', async () => {
    const storageKey = 'dock-workspace-malformed'
    localStorage.setItem(storageKey, JSON.stringify({
      version: 2,
      root: {
        kind: 'split',
        axis: 'horizontal',
        ratio: 0.6,
        first: { kind: 'panel', panelId: 'canvas' },
        second: {
          kind: 'split',
          axis: 'vertical',
          ratio: 0.5,
          first: { kind: 'panel', panelId: 'canvas' },
          second: { kind: 'panel', panelId: 'unknown-panel' },
        },
      },
      collapsedPanelIds: ['unknown-panel'],
      activePanelId: 'unknown-panel',
    }))

    render(
      <DockWorkspace
        panels={panels}
        defaultLayout={{
          kind: 'split',
          axis: 'horizontal',
          ratio: 0.6,
          first: { kind: 'panel', panelId: 'canvas' },
          second: { kind: 'panel', panelId: 'layers' },
        }}
        storageKey={storageKey}
      />,
    )

    expect(screen.getAllByRole('region')).toHaveLength(2)
    await waitFor(() => {
      const saved = readStoredLayout(storageKey)
      expect(getPanelIds(saved.root).sort()).toEqual(['canvas', 'layers'])
      expect(saved.collapsedPanelIds).toEqual([])
      expect(saved.activePanelId).toBe('canvas')
    })
  })
})
