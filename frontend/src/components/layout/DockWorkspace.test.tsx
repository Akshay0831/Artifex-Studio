import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Image, Layers } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import { DockWorkspace, type DockAxis, type DockLayoutNode } from './DockWorkspace'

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

describe('DockWorkspace', () => {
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

  it('drops the panel into the same wide-screen region shown by the preview', () => {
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
        storageKey="dock-workspace-drop-commit"
      />,
    )

    const targetPanel = screen.getByRole('region', { name: 'Layers panel' })
    const targetHeader = screen.getByRole('group', { name: 'Layers panel' })
    const bounds = new DOMRect(425, 77, 1493, 978)
    vi.spyOn(targetPanel, 'getBoundingClientRect').mockReturnValue(bounds)

    dispatchPanelDragEvent(
      targetHeader,
      'dragover',
      bounds.left + bounds.width / 2,
      bounds.top + bounds.height * 0.3,
      'canvas',
    )
    expect(targetPanel.getAttribute('data-drop-placement')).toBe('vertical-before')

    dispatchPanelDragEvent(
      targetHeader,
      'drop',
      bounds.left + bounds.width / 2,
      bounds.top + bounds.height * 0.3,
      'canvas',
    )

    expect(screen.getByRole('separator', { name: 'Resize panel split' })
      .getAttribute('aria-orientation')).toBe('horizontal')
  })
})
