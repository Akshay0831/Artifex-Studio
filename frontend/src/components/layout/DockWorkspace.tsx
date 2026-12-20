import React, { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react'
import { ResizableDivider } from '../common/ResizableDivider'
import { usePersistentPanelWidth } from './usePersistentPanelWidth'

export type DockZone = 'left' | 'center' | 'right'

export interface DockWorkspacePanel {
  id: string
  title: string
  icon: React.ComponentType<{ size?: string | number; className?: string }>
  defaultZone: DockZone
  content: React.ReactNode
  attentionKey?: string | number
}

interface DockLayout {
  zones: Record<DockZone, string[]>
  active: Record<DockZone, string>
  collapsed: Record<DockZone, boolean>
}

interface DockWorkspaceProps {
  panels: DockWorkspacePanel[]
  storageKey?: string
  collapsedByDefault?: DockZone[]
  minCenterWidth?: number
}

const ZONES: DockZone[] = ['left', 'center', 'right']
const DEFAULT_STORAGE_KEY = 'studio-dock-layout:v1'
const DOCK_PANEL_ICON_SIZE = 14
const COLLAPSED_DOCK_GUTTER = 5
const COLLAPSED_DOCK_BORDER = 1
const COLLAPSED_DOCK_WIDTH = DOCK_PANEL_ICON_SIZE + COLLAPSED_DOCK_GUTTER * 2 + COLLAPSED_DOCK_BORDER * 2
const DEFAULT_LEFT_WIDTH = 264
const DEFAULT_RIGHT_WIDTH = 224

function createDefaultLayout(panels: DockWorkspacePanel[], collapsedByDefault: DockZone[] = []): DockLayout {
  const zones: DockLayout['zones'] = { left: [], center: [], right: [] }
  panels.forEach(panel => zones[panel.defaultZone].push(panel.id))
  return {
    zones,
    active: {
      left: zones.left[0] || '',
      center: zones.center[0] || '',
      right: zones.right[0] || '',
    },
    collapsed: {
      left: collapsedByDefault.includes('left'),
      center: collapsedByDefault.includes('center'),
      right: collapsedByDefault.includes('right'),
    },
  }
}

function readLayout(
  storageKey: string,
  panels: DockWorkspacePanel[],
  collapsedByDefault: DockZone[],
): DockLayout {
  const defaults = createDefaultLayout(panels, collapsedByDefault)
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) || 'null')
    if (typeof parsed !== 'object' || parsed === null) return defaults
    const saved = parsed as Partial<DockLayout>
    const panelIds = new Set(panels.map(panel => panel.id))
    const zones: DockLayout['zones'] = { left: [], center: [], right: [] }
    const assigned = new Set<string>()

    ZONES.forEach(zone => {
      const savedIds = saved.zones?.[zone]
      if (!Array.isArray(savedIds)) return
      savedIds.forEach(id => {
        if (typeof id === 'string' && panelIds.has(id) && !assigned.has(id)) {
          zones[zone].push(id)
          assigned.add(id)
        }
      })
    })
    panels.forEach(panel => {
      if (!assigned.has(panel.id)) zones[panel.defaultZone].push(panel.id)
    })

    const active: DockLayout['active'] = { left: '', center: '', right: '' }
    ZONES.forEach(zone => {
      const savedActive = saved.active?.[zone]
      active[zone] = typeof savedActive === 'string' && zones[zone].includes(savedActive)
        ? savedActive
        : zones[zone][0] || ''
    })
    const collapsed: DockLayout['collapsed'] = { left: false, center: false, right: false }
    ZONES.forEach(zone => {
      collapsed[zone] = saved.collapsed?.[zone] === true
    })
    return { zones, active, collapsed }
  } catch {
    return defaults
  }
}

interface DockPanelHeaderProps {
  zone: DockZone
  gridColumn: number
  panelIds: string[]
  panels: DockWorkspacePanel[]
  activePanel?: DockWorkspacePanel
  collapsed: boolean
  onToggle: () => void
  onSelectPanel: (panelId: string) => void
  onMovePanel: (panelId: string, offset: number) => void
  onDrop: (event: React.DragEvent<HTMLElement>, targetId?: string) => void
  onReset: () => void
}

function DockPanelHeader({
  zone,
  gridColumn,
  panelIds,
  panels,
  activePanel,
  collapsed,
  onToggle,
  onSelectPanel,
  onMovePanel,
  onDrop,
  onReset,
}: DockPanelHeaderProps) {
  const zoneTitle = `${zone[0].toUpperCase()}${zone.slice(1)} dock`
  const CollapseIcon = zone === 'right' ? ChevronRight : ChevronLeft
  const activeHeaderStyle = activePanel
    ? collapsed
      ? 'border-studio-accent bg-studio-accent/5 text-studio-text hover:bg-studio-accent/10'
      : 'border-studio-accent bg-studio-accent/20 text-studio-text shadow-sm hover:bg-studio-accent/30'
    : 'bg-studio-header'

  return (
    <div
      role="group"
      aria-label={activePanel ? `${activePanel.title} panel header` : `${zoneTitle} panels`}
      aria-expanded={!collapsed}
      aria-controls={activePanel ? `studio-panel-${activePanel.id}` : undefined}
      title={activePanel
        ? `${activePanel.title} — click anywhere in this header to ${collapsed ? 'expand' : 'collapse'}`
        : `${collapsed ? 'Expand' : 'Collapse'} ${zoneTitle}`}
      draggable={Boolean(activePanel)}
      className={`dock-panel-header flex min-w-0 items-center border text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-accent ${
        activePanel ? `cursor-pointer ${activeHeaderStyle}` : `border-studio-border ${activeHeaderStyle}`
      } ${collapsed ? 'dock-panel-header-collapsed flex-col' : ''}`}
      data-collapsed={collapsed}
      style={{
        gridColumn,
        gridRow: collapsed ? '1 / 3' : 1,
        containerType: 'inline-size',
        height: collapsed ? '100%' : undefined,
        minHeight: 0,
        overflowY: collapsed ? 'auto' : 'hidden',
      }}
      tabIndex={0}
      onClick={onToggle}
      onKeyDown={event => {
        if (event.target !== event.currentTarget) return
        if (event.altKey && event.key === 'ArrowLeft' && activePanel) {
          event.preventDefault()
          onMovePanel(activePanel.id, -1)
        } else if (event.altKey && event.key === 'ArrowRight' && activePanel) {
          event.preventDefault()
          onMovePanel(activePanel.id, 1)
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onToggle()
        }
      }}
      onDragStart={event => {
        if (!activePanel) return
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', activePanel.id)
      }}
      onDragOver={event => event.preventDefault()}
      onDrop={event => onDrop(event)}
    >
      {panelIds.map(panelId => {
        const panel = panels.find(item => item.id === panelId)
        if (!panel) return null
        const Icon = panel.icon
        if (panel.id === activePanel?.id) {
          return (
            <React.Fragment key={panel.id}>
              <Icon size={DOCK_PANEL_ICON_SIZE} className="dock-panel-icon shrink-0" aria-hidden="true" />
              <div className="dock-panel-label min-w-0 flex-1 text-xs font-medium" title={panel.title}>
                {panel.title}
              </div>
              <CollapseIcon
                size={DOCK_PANEL_ICON_SIZE}
                className={`dock-panel-collapse-icon shrink-0 transition-transform duration-200 ${collapsed ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </React.Fragment>
          )
        }
        return (
          <button
            key={panel.id}
            type="button"
            aria-label={`Activate ${panel.title}`}
            title={`${panel.title} — click to activate; drag to move; Alt+Arrow keys move between docks`}
            draggable
            onDragStart={event => {
              event.stopPropagation()
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('text/plain', panel.id)
            }}
            onDragOver={event => event.preventDefault()}
            onDrop={event => onDrop(event, panel.id)}
            onClick={event => {
              event.stopPropagation()
              onSelectPanel(panel.id)
            }}
            onKeyDown={event => {
              if (event.altKey && event.key === 'ArrowLeft') {
                event.preventDefault()
                onMovePanel(panel.id, -1)
              } else if (event.altKey && event.key === 'ArrowRight') {
                event.preventDefault()
                onMovePanel(panel.id, 1)
              }
            }}
            className="dock-panel-tab flex min-w-0 flex-none items-center rounded-sm text-studio-text-dim transition-colors hover:bg-studio-hover hover:text-studio-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-accent"
            style={{
              width: collapsed ? '100%' : undefined,
              maxWidth: collapsed ? COLLAPSED_DOCK_WIDTH : 144,
            }}
          >
            <Icon size={DOCK_PANEL_ICON_SIZE} className="dock-panel-icon shrink-0" aria-hidden="true" />
            <span className="dock-panel-label text-xs font-medium" title={panel.title}>{panel.title}</span>
          </button>
        )
      })}
      {zone === 'center' && !collapsed && (
        <button
          type="button"
          onClick={event => {
            event.stopPropagation()
            onReset()
          }}
          className="shrink-0 rounded p-1 text-studio-text-dim hover:bg-studio-hover hover:text-studio-text"
          aria-label="Reset panel layout"
          title="Reset panel layout"
        >
          <RotateCcw size={DOCK_PANEL_ICON_SIZE} />
        </button>
      )}
      {!activePanel && (
        <>
          {!collapsed && <div className="dock-panel-empty-label min-w-0 flex-1 px-2">Drop a panel here</div>}
          {zone === 'right'
            ? <ChevronRight size={DOCK_PANEL_ICON_SIZE} className={`shrink-0 transition-transform duration-200 ${collapsed ? 'rotate-180' : ''}`} aria-hidden="true" />
            : <ChevronLeft size={DOCK_PANEL_ICON_SIZE} className={`shrink-0 transition-transform duration-200 ${collapsed ? 'rotate-180' : ''}`} aria-hidden="true" />}
        </>
      )}
    </div>
  )
}

export function DockWorkspace({
  panels,
  storageKey = DEFAULT_STORAGE_KEY,
  collapsedByDefault = [],
  minCenterWidth = 240,
}: DockWorkspaceProps) {
  const workspaceRef = useRef<HTMLDivElement>(null)
  const panelAttentionKeys = useRef(new Map<string, string | number>())
  const [layout, setLayout] = useState(() => readLayout(storageKey, panels, collapsedByDefault))
  const [workspaceWidth, setWorkspaceWidth] = useState(0)
  const [leftWidth, resizeLeft] = usePersistentPanelWidth(
    `${storageKey}:left-width`,
    DEFAULT_LEFT_WIDTH,
    80,
    520,
    320,
  )
  const [rightWidth, resizeRight] = usePersistentPanelWidth(
    `${storageKey}:right-width`,
    DEFAULT_RIGHT_WIDTH,
    80,
    520,
    280,
  )

  useEffect(() => {
    let panelToReveal: DockWorkspacePanel | undefined
    panels.forEach(panel => {
      const previousKey = panelAttentionKeys.current.get(panel.id)
      if (panel.attentionKey === undefined) {
        panelAttentionKeys.current.delete(panel.id)
      } else {
        if (!Object.is(previousKey, panel.attentionKey)) panelToReveal = panel
        panelAttentionKeys.current.set(panel.id, panel.attentionKey)
      }
    })
    if (!panelToReveal) return
    const panelId = panelToReveal.id

    setLayout(current => {
      const zone = ZONES.find(item => current.zones[item].includes(panelId))
      if (!zone) return current
      if (current.active[zone] === panelId && !current.collapsed[zone]) return current
      return {
        ...current,
        active: { ...current.active, [zone]: panelId },
        collapsed: { ...current.collapsed, [zone]: false },
      }
    })
  }, [panels])

  useEffect(() => {
    const element = workspaceRef.current
    if (!element) return

    const measure = () => setWorkspaceWidth(Math.round(element.getBoundingClientRect().width))
    measure()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }

    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(layout))
    } catch {
      // Dock changes remain available for the current session.
    }
  }, [layout, storageKey])

  const movePanel = (panelId: string, targetZone: DockZone, targetId?: string) => {
    setLayout(current => {
      if (panelId === targetId) return current
      const sourceZone = ZONES.find(zone => current.zones[zone].includes(panelId))
      if (!sourceZone) return current
      const zones = {
        left: [...current.zones.left],
        center: [...current.zones.center],
        right: [...current.zones.right],
      }
      zones[sourceZone] = zones[sourceZone].filter(id => id !== panelId)
      const destination = zones[targetZone]
      const targetIndex = targetId ? destination.indexOf(targetId) : -1
      destination.splice(targetIndex < 0 ? destination.length : targetIndex, 0, panelId)

      const active = { ...current.active }
      active[targetZone] = panelId
      if (active[sourceZone] === panelId) active[sourceZone] = zones[sourceZone][0] || ''
      return {
        ...current,
        zones,
        active,
        collapsed: { ...current.collapsed, [targetZone]: false },
      }
    })
  }

  const handleDrop = (event: React.DragEvent<HTMLElement>, zone: DockZone, targetId?: string) => {
    event.preventDefault()
    event.stopPropagation()
    const panelId = event.dataTransfer.getData('text/plain')
    if (panelId) movePanel(panelId, zone, targetId)
  }

  const toggleCollapsed = (zone: DockZone) => {
    setLayout(current => ({
      ...current,
      collapsed: { ...current.collapsed, [zone]: !current.collapsed[zone] },
    }))
  }

  const handlePanelTabClick = (zone: DockZone, panelId: string) => {
    setLayout(current => {
      const isActive = current.active[zone] === panelId
      if (isActive && !current.collapsed[zone]) {
        return {
          ...current,
          collapsed: { ...current.collapsed, [zone]: true },
        }
      }
      return {
        ...current,
        active: { ...current.active, [zone]: panelId },
        collapsed: { ...current.collapsed, [zone]: false },
      }
    })
  }

  const moveWithKeyboard = (panelId: string, zone: DockZone, offset: number) => {
    const currentIndex = ZONES.indexOf(zone)
    const targetZone = ZONES[currentIndex + offset]
    if (targetZone) movePanel(panelId, targetZone)
  }

  const resetLayout = () => {
    setLayout(createDefaultLayout(panels, collapsedByDefault))
    resizeLeft(DEFAULT_LEFT_WIDTH)
    resizeRight(DEFAULT_RIGHT_WIDTH)
  }
  const centerMinimum = layout.collapsed.center ? COLLAPSED_DOCK_WIDTH : minCenterWidth
  const collapsedSideWidth =
    (layout.collapsed.left ? COLLAPSED_DOCK_WIDTH : 0) +
    (layout.collapsed.right ? COLLAPSED_DOCK_WIDTH : 0)
  const openSideCount = Number(!layout.collapsed.left) + Number(!layout.collapsed.right)
  const sideWidthLimit = openSideCount > 0
    ? Math.max(0, (workspaceWidth - centerMinimum - collapsedSideWidth - 16) / openSideCount)
    : 0
  const leftTrack = layout.collapsed.left ? COLLAPSED_DOCK_WIDTH : Math.min(leftWidth, sideWidthLimit)
  const rightTrack = layout.collapsed.right ? COLLAPSED_DOCK_WIDTH : Math.min(rightWidth, sideWidthLimit)
  const resizeLimit = Math.min(520, sideWidthLimit)
  const centerTrack = layout.collapsed.center ? `${COLLAPSED_DOCK_WIDTH}px` : 'minmax(0, 1fr)'
  const gridTemplateColumns = `${leftTrack}px ${centerTrack} ${rightTrack}px`

  const renderZoneHeader = (zone: DockZone, index: number) => {
    const panelIds = layout.zones[zone]
    const activePanel = panels.find(panel => panel.id === layout.active[zone])
    return (
      <DockPanelHeader
        key={`${zone}-header`}
        zone={zone}
        gridColumn={index + 1}
        panelIds={panelIds}
        panels={panels}
        activePanel={activePanel}
        collapsed={layout.collapsed[zone]}
        onToggle={() => activePanel
          ? handlePanelTabClick(zone, activePanel.id)
          : toggleCollapsed(zone)}
        onSelectPanel={panelId => handlePanelTabClick(zone, panelId)}
        onMovePanel={(panelId, offset) => moveWithKeyboard(panelId, zone, offset)}
        onDrop={(event, targetId) => handleDrop(event, zone, targetId)}
        onReset={resetLayout}
      />
    )
  }

  return (
    <div
      ref={workspaceRef}
      className="relative grid min-h-0 min-w-0 flex-1 overflow-hidden bg-studio-background"
      style={{
        gridTemplateColumns,
        gridTemplateRows: '32px minmax(0, 1fr)',
        gap: 'var(--spacing-xs)',
      }}
    >
      {ZONES.map(renderZoneHeader)}
      {panels.map(panel => {
        const zone = ZONES.find(item => layout.zones[item].includes(panel.id)) || panel.defaultZone
        const zoneIndex = ZONES.indexOf(zone)
        const isVisible = layout.active[zone] === panel.id && !layout.collapsed[zone]
        return (
          <div
            key={panel.id}
            id={`studio-panel-${panel.id}`}
            role="tabpanel"
            aria-hidden={!isVisible}
            className="dock-panel-content min-h-0 min-w-0 overflow-hidden rounded-sm border border-studio-border bg-studio-panel text-studio-text"
            style={{
              gridColumn: zoneIndex + 1,
              gridRow: 2,
              visibility: isVisible ? 'visible' : 'hidden',
              pointerEvents: isVisible ? 'auto' : 'none',
              zIndex: isVisible ? 1 : 0,
            }}
          >
            {panel.content}
          </div>
        )
      })}
      {layout.zones.center.length === 0 && !layout.collapsed.center && (
        <div
          className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center text-sm text-studio-text-dim"
          style={{ gridColumn: 2, gridRow: 2 }}
        >
          <span>Drop a panel in this area</span>
        </div>
      )}
      {!layout.collapsed.left && resizeLimit >= 80 && (
        <div
          className="pointer-events-none relative z-20"
          style={{ gridColumn: 1, gridRow: '1 / 3' }}
        >
          <ResizableDivider
            label="Resize left dock"
            size={leftTrack}
            minSize={80}
            maxSize={resizeLimit}
            side="right"
            onResize={resizeLeft}
          />
        </div>
      )}
      {!layout.collapsed.right && resizeLimit >= 80 && (
        <div
          className="pointer-events-none relative z-20"
          style={{ gridColumn: 3, gridRow: '1 / 3' }}
        >
          <ResizableDivider
            label="Resize right dock"
            size={rightTrack}
            minSize={80}
            maxSize={resizeLimit}
            side="left"
            onResize={resizeRight}
          />
        </div>
      )}
    </div>
  )
}
