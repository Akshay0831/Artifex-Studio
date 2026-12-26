import React, { useEffect, useRef, useState } from 'react'
import { GripVertical, RotateCcw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'react-hot-toast'
import './DockWorkspace.css'

export type DockAxis = 'horizontal' | 'vertical'

export type DockLayoutNode =
  | { kind: 'panel'; panelId: string }
  | {
      kind: 'split'
      id?: string
      axis: DockAxis
      ratio: number
      first: DockLayoutNode
      second: DockLayoutNode
    }

export interface DockWorkspacePanel {
  id: string
  title: string
  icon: React.ComponentType<{ size?: string | number; className?: string }>
  content: React.ReactNode
  attentionKey?: string | number
  insertAfter?: {
    panelId: string
    axis: DockAxis
    ratio?: number
  }
}

type DockTreeNode =
  | { kind: 'panel'; panelId: string }
  | {
      kind: 'split'
      id: string
      axis: DockAxis
      ratio: number
      first: DockTreeNode
      second: DockTreeNode
    }

type DockSplitNode = Extract<DockTreeNode, { kind: 'split' }>

interface DockLayout {
  version: 2
  root: DockTreeNode | null
  collapsedPanelIds: string[]
  activePanelId: string
}

interface DockWorkspaceProps {
  panels: DockWorkspacePanel[]
  defaultLayout: DockLayoutNode
  storageKey?: string
}

const DEFAULT_STORAGE_KEY = 'studio-dock-layout:v1'
const DOCK_PANEL_ICON_SIZE = 14
const SPLIT_MIN_SIZE = 72
const COLLAPSED_PANEL_WIDTH = 40
const COLLAPSED_PANEL_HEIGHT = 28
let splitSequence = 0

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function createPanelNode(panelId: string): DockTreeNode {
  return { kind: 'panel', panelId }
}

function createSplitNode(
  first: DockTreeNode,
  second: DockTreeNode,
  axis: DockAxis,
  ratio: number,
  id = `dock-split-${Date.now().toString(36)}-${(++splitSequence).toString(36)}`,
): DockSplitNode {
  return {
    kind: 'split',
    id,
    axis,
    ratio: Math.max(0.05, Math.min(0.95, ratio)),
    first,
    second,
  }
}

function normalizeNode(
  value: unknown,
  allowedPanelIds: ReadonlySet<string>,
  assignedPanelIds: Set<string>,
  assignedSplitIds: Set<string>,
): DockTreeNode | null {
  if (!isRecord(value)) return null
  if (
    value.kind === 'panel' &&
    typeof value.panelId === 'string' &&
    allowedPanelIds.has(value.panelId) &&
    !assignedPanelIds.has(value.panelId)
  ) {
    assignedPanelIds.add(value.panelId)
    return createPanelNode(value.panelId)
  }
  if (
    value.kind !== 'split' ||
    (value.axis !== 'horizontal' && value.axis !== 'vertical')
  ) {
    return null
  }

  const first = normalizeNode(value.first, allowedPanelIds, assignedPanelIds, assignedSplitIds)
  const second = normalizeNode(value.second, allowedPanelIds, assignedPanelIds, assignedSplitIds)
  if (!first) return second
  if (!second) return first
  const ratio = typeof value.ratio === 'number' && Number.isFinite(value.ratio)
    ? value.ratio
    : 0.5
  const id = typeof value.id === 'string' &&
    value.id.length > 0 &&
    !assignedSplitIds.has(value.id)
    ? value.id
    : undefined
  const split = createSplitNode(first, second, value.axis, ratio, id)
  assignedSplitIds.add(split.id)
  return split
}

function appendMissingPanels(
  root: DockTreeNode | null,
  panels: DockWorkspacePanel[],
  assignedPanelIds: ReadonlySet<string>,
): DockTreeNode | null {
  let nextRoot = root
  panels.forEach(panel => {
    if (assignedPanelIds.has(panel.id)) return
    const leaf = createPanelNode(panel.id)
    const anchor = panel.insertAfter
    if (nextRoot && anchor && containsPanel(nextRoot, anchor.panelId)) {
      nextRoot = insertPanelAfter(
        nextRoot,
        anchor.panelId,
        leaf,
        anchor.axis,
        anchor.ratio ?? 0.5,
      )
    } else {
      nextRoot = nextRoot
        ? createSplitNode(nextRoot, leaf, 'horizontal', 0.8)
        : leaf
    }
  })
  return nextRoot
}

function insertPanelAfter(
  node: DockTreeNode,
  panelId: string,
  panel: DockTreeNode,
  axis: DockAxis,
  ratio: number,
): DockTreeNode {
  if (node.kind === 'panel') {
    return node.panelId === panelId
      ? createSplitNode(node, panel, axis, ratio)
      : node
  }
  return {
    ...node,
    first: insertPanelAfter(node.first, panelId, panel, axis, ratio),
    second: insertPanelAfter(node.second, panelId, panel, axis, ratio),
  }
}

function normalizeRegisteredTree(
  value: unknown,
  panels: DockWorkspacePanel[],
  fallback?: DockTreeNode | null,
): DockTreeNode | null {
  const allowedPanelIds = new Set(panels.map(panel => panel.id))
  const assignedPanelIds = new Set<string>()
  const assignedSplitIds = new Set<string>()
  const root = normalizeNode(value, allowedPanelIds, assignedPanelIds, assignedSplitIds)
  if (!root && fallback !== undefined) return fallback
  return appendMissingPanels(root, panels, assignedPanelIds)
}

function createDefaultLayout(panels: DockWorkspacePanel[], defaultLayout: DockLayoutNode): DockLayout {
  return {
    version: 2,
    root: normalizeRegisteredTree(defaultLayout, panels),
    collapsedPanelIds: [],
    activePanelId: panels[0]?.id || '',
  }
}

function buildPanelChain(panelIds: string[], axis: DockAxis): DockTreeNode | null {
  if (panelIds.length === 0) return null
  let root = createPanelNode(panelIds[0])
  for (let index = 1; index < panelIds.length; index += 1) {
    root = createSplitNode(root, createPanelNode(panelIds[index]), axis, index / (index + 1))
  }
  return root
}

function migrateLegacyLayout(
  saved: Record<string, unknown>,
  panels: DockWorkspacePanel[],
  defaultLayout: DockLayoutNode,
): DockLayout {
  const defaultState = createDefaultLayout(panels, defaultLayout)
  const panelIds = new Set(panels.map(panel => panel.id))
  const assigned = new Set<string>()
  const savedZones = isRecord(saved.zones) ? saved.zones : {}
  const zoneNames = ['left', 'center', 'right'] as const
  const zoneWeights = { left: 1, center: 3, right: 1 }
  const zonePanels: Record<(typeof zoneNames)[number], string[]> = {
    left: [],
    center: [],
    right: [],
  }

  zoneNames.forEach(zone => {
    const ids = savedZones[zone]
    if (!Array.isArray(ids)) return
    ids.forEach(id => {
      if (typeof id === 'string' && panelIds.has(id) && !assigned.has(id)) {
        zonePanels[zone].push(id)
        assigned.add(id)
      }
    })
  })

  let root: DockTreeNode | null = null
  let totalWeight = 0
  zoneNames.forEach(zone => {
    const group = buildPanelChain(zonePanels[zone], 'vertical')
    if (!group) return
    const weight = zoneWeights[zone]
    root = root
      ? createSplitNode(root, group, 'horizontal', totalWeight / (totalWeight + weight))
      : group
    totalWeight += weight
  })
  root = appendMissingPanels(root, panels, assigned)

  const savedCollapsed = isRecord(saved.collapsed) ? saved.collapsed : {}
  const collapsedPanelIds = zoneNames.flatMap(zone =>
    savedCollapsed[zone] === true ? zonePanels[zone] : [],
  )
  const savedActive = isRecord(saved.active) ? saved.active : {}
  const activePanelId = zoneNames
    .map(zone => savedActive[zone])
    .find((id): id is string => typeof id === 'string' && panelIds.has(id))

  return {
    version: 2,
    root: root || defaultState.root,
    collapsedPanelIds,
    activePanelId: activePanelId || defaultState.activePanelId,
  }
}

function readLayout(
  storageKey: string,
  panels: DockWorkspacePanel[],
  defaultLayout: DockLayoutNode,
): DockLayout {
  const defaults = createDefaultLayout(panels, defaultLayout)
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) || 'null')
    if (!isRecord(parsed)) return defaults

    if ('root' in parsed && (parsed.version === undefined || parsed.version === 2)) {
      const root = normalizeRegisteredTree(parsed.root, panels, defaults.root)
      const panelIds = new Set(panels.map(panel => panel.id))
      const collapsedPanelIds = Array.isArray(parsed.collapsedPanelIds)
        ? parsed.collapsedPanelIds.filter(
          (id): id is string => typeof id === 'string' && panelIds.has(id),
        )
        : []
      const activePanelId = typeof parsed.activePanelId === 'string' && panelIds.has(parsed.activePanelId)
        ? parsed.activePanelId
        : defaults.activePanelId
      return { version: 2, root: root || defaults.root, collapsedPanelIds, activePanelId }
    }

    if ('zones' in parsed) return migrateLegacyLayout(parsed, panels, defaultLayout)
    return defaults
  } catch {
    return defaults
  }
}

function containsPanel(node: DockTreeNode | null, panelId: string): boolean {
  if (!node) return false
  if (node.kind === 'panel') return node.panelId === panelId
  return containsPanel(node.first, panelId) || containsPanel(node.second, panelId)
}

function removePanel(node: DockTreeNode | null, panelId: string): DockTreeNode | null {
  if (!node) return null
  if (node.kind === 'panel') return node.panelId === panelId ? null : node
  const first = removePanel(node.first, panelId)
  const second = removePanel(node.second, panelId)
  if (!first) return second
  if (!second) return first
  if (first === node.first && second === node.second) return node
  return { ...node, first, second }
}

function insertRelativeToPanel(
  node: DockTreeNode,
  targetPanelId: string,
  movingPanelId: string,
  axis: DockAxis,
  position: 'before' | 'after',
): DockTreeNode {
  if (node.kind === 'panel') {
    if (node.panelId !== targetPanelId) return node
    const moving = createPanelNode(movingPanelId)
    return position === 'before'
      ? createSplitNode(moving, node, axis, 0.5)
      : createSplitNode(node, moving, axis, 0.5)
  }
  if (containsPanel(node.first, targetPanelId)) {
    return {
      ...node,
      first: insertRelativeToPanel(node.first, targetPanelId, movingPanelId, axis, position),
    }
  }
  if (containsPanel(node.second, targetPanelId)) {
    return {
      ...node,
      second: insertRelativeToPanel(node.second, targetPanelId, movingPanelId, axis, position),
    }
  }
  return node
}

function lastPanelId(node: DockTreeNode): string {
  return node.kind === 'panel' ? node.panelId : lastPanelId(node.second)
}

function updateSplitRatio(node: DockTreeNode | null, splitId: string, ratio: number): DockTreeNode | null {
  if (!node || node.kind === 'panel') return node
  if (node.id === splitId) return { ...node, ratio: Math.max(0.05, Math.min(0.95, ratio)) }
  return {
    ...node,
    first: updateSplitRatio(node.first, splitId, ratio) || node.first,
    second: updateSplitRatio(node.second, splitId, ratio) || node.second,
  }
}

function getSplitUsableExtent(container: HTMLElement, divider: HTMLElement, axis: DockAxis) {
  const containerBounds = container.getBoundingClientRect()
  const dividerBounds = divider.getBoundingClientRect()
  return axis === 'horizontal'
    ? containerBounds.width - dividerBounds.width
    : containerBounds.height - dividerBounds.height
}

function isSubtreeCollapsed(node: DockTreeNode, collapsedPanelIds: ReadonlySet<string>): boolean {
  if (node.kind === 'panel') return collapsedPanelIds.has(node.panelId)
  return isSubtreeCollapsed(node.first, collapsedPanelIds) &&
    isSubtreeCollapsed(node.second, collapsedPanelIds)
}

function isPanelDrag(event: React.DragEvent<HTMLElement>): boolean {
  return Array.from(event.dataTransfer.types).includes('text/plain')
}

function allowPanelDrop(event: React.DragEvent<HTMLElement>) {
  if (!isPanelDrag(event)) return
  event.preventDefault()
  event.stopPropagation()
  event.dataTransfer.dropEffect = 'move'
  const panel = event.currentTarget.closest('.dock-panel')
  if (panel instanceof HTMLElement) {
    const placement = getDropPlacement(event, panel)
    panel.dataset.dropPlacement = `${placement.axis}-${placement.position}`
  }
}

interface DockPanelProps {
  panel: DockWorkspacePanel
  workspaceId: string
  active: boolean
  collapsed: boolean
  collapsedAxis?: DockAxis
  showReset: boolean
  onActivate: (panelId: string) => void
  onToggleCollapsed: (panelId: string) => void
  onReset: () => void
  onDrop: (
    event: React.DragEvent<HTMLElement>,
    targetPanelId: string,
    axis: DockAxis,
    position: 'before' | 'after',
  ) => void
}

function getDropPlacement(
  event: React.DragEvent<HTMLElement>,
  panel: HTMLElement,
): { axis: DockAxis; position: 'before' | 'after' } {
  const bounds = panel.getBoundingClientRect()
  const x = (event.clientX - bounds.left) / Math.max(bounds.width, 1)
  const y = (event.clientY - bounds.top) / Math.max(bounds.height, 1)
  if (x < 0.18) return { axis: 'horizontal', position: 'before' }
  if (x > 0.82) return { axis: 'horizontal', position: 'after' }
  return { axis: 'vertical', position: y < 0.5 ? 'before' : 'after' }
}

function CollapsedPanelHeaderContent({
  icon: Icon,
  title,
}: Pick<DockWorkspacePanel, 'icon' | 'title'>) {
  return (
    <span className="dock-panel-rail-content" aria-hidden="true">
      <Icon
        size={DOCK_PANEL_ICON_SIZE}
        className="dock-panel-rail-icon"
      />
      <span className="dock-panel-title-rail">{title}</span>
    </span>
  )
}

function DockPanel({
  panel,
  workspaceId,
  active,
  collapsed,
  collapsedAxis,
  showReset,
  onActivate,
  onToggleCollapsed,
  onReset,
  onDrop,
}: DockPanelProps) {
  const Icon = panel.icon
  const headerId = `${workspaceId}-header-${panel.id}`
  const contentId = `${workspaceId}-content-${panel.id}`
  const dragEndedAt = useRef(0)
  const activePanelStyle = active
    ? 'border-studio-accent shadow-sm'
    : 'border-studio-border'
  const activeHeaderStyle = active
    ? 'border-studio-accent bg-studio-accent/20 text-studio-text shadow-sm hover:bg-studio-accent/30'
    : 'border-studio-border bg-studio-header text-studio-text hover:bg-studio-hover'
  const compactCollapsed = collapsed && collapsedAxis === 'horizontal'
  const minimumPanelSize = collapsedAxis === 'horizontal'
    ? { minWidth: collapsed ? COLLAPSED_PANEL_WIDTH : SPLIT_MIN_SIZE }
    : collapsedAxis === 'vertical'
      ? { minHeight: collapsed ? COLLAPSED_PANEL_HEIGHT : SPLIT_MIN_SIZE }
      : undefined

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    if (!isPanelDrag(event)) return
    const panelElement = event.currentTarget.closest('.dock-panel')
    if (panelElement instanceof HTMLElement) delete panelElement.dataset.dropPlacement
    if (!(panelElement instanceof HTMLElement)) return
    const placement = getDropPlacement(event, panelElement)
    onDrop(event, panel.id, placement.axis, placement.position)
  }

  return (
    <section
      role="region"
      aria-labelledby={headerId}
      className={`dock-panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-sm border bg-studio-panel text-studio-text ${activePanelStyle}`}
      onPointerDownCapture={() => onActivate(panel.id)}
      onFocusCapture={() => onActivate(panel.id)}
      onDragOver={allowPanelDrop}
      onDragLeave={event => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          delete event.currentTarget.dataset.dropPlacement
        }
      }}
      onDrop={handleDrop}
      style={minimumPanelSize}
    >
      <div
        id={headerId}
        role="group"
        aria-label={collapsed ? `Expand ${panel.title} panel` : `${panel.title} panel`}
        aria-controls={contentId}
        aria-expanded={!collapsed}
        title={collapsed
          ? `Click to expand ${panel.title}; drag to move`
          : `Click to collapse ${panel.title}; drag to move`}
        draggable
        tabIndex={0}
        onClick={() => {
          if (Date.now() - dragEndedAt.current < 250) {
            return
          }
          onToggleCollapsed(panel.id)
        }}
        onKeyDown={event => {
          if (
            event.target === event.currentTarget &&
            (event.key === 'Enter' || event.key === ' ')
          ) {
            event.preventDefault()
            onToggleCollapsed(panel.id)
          }
        }}
        onDragStart={event => {
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/plain', panel.id)
        }}
        onDragEnd={event => {
          dragEndedAt.current = Date.now()
          const panelElement = event.currentTarget.closest('.dock-panel')
          if (panelElement instanceof HTMLElement) delete panelElement.dataset.dropPlacement
        }}
        className={`dock-panel-header flex min-w-0 shrink-0 items-center gap-2 border-b text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-studio-accent ${collapsed ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'} ${activeHeaderStyle} ${
          compactCollapsed
            ? 'dock-panel-header-rail h-full flex-col justify-start'
            : collapsed && collapsedAxis === 'vertical'
              ? 'h-7'
              : 'h-8'
        }`}
        style={compactCollapsed
          ? { height: '100%', paddingInline: 0, gap: 0 }
          : { paddingInline: 'var(--spacing-sm)' }}
      >
        {!compactCollapsed && (
          <GripVertical size={12} className="shrink-0 text-studio-text-dim" aria-hidden="true" />
        )}
        {compactCollapsed ? (
          <CollapsedPanelHeaderContent icon={panel.icon} title={panel.title} />
        ) : (
          <>
            <Icon
              size={DOCK_PANEL_ICON_SIZE}
              className="dock-panel-icon shrink-0"
              aria-hidden="true"
            />
            <span className="dock-panel-title min-w-0 flex-1 truncate">{panel.title}</span>
          </>
        )}
        {showReset && !compactCollapsed && (
          <button
            type="button"
            aria-label="Reset panel layout"
            title="Reset panel layout"
            onClick={event => {
              event.stopPropagation()
              onReset()
            }}
            className="shrink-0 rounded p-1 text-studio-text-dim hover:bg-studio-hover hover:text-studio-text"
          >
            <RotateCcw size={DOCK_PANEL_ICON_SIZE} />
          </button>
        )}
      </div>
      <div
        id={contentId}
        hidden={collapsed}
        className="dock-panel-content flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        style={collapsed ? { display: 'none' } : undefined}
      >
        {panel.content}
      </div>
    </section>
  )
}

export function DockWorkspace({
  panels,
  defaultLayout,
  storageKey = DEFAULT_STORAGE_KEY,
}: DockWorkspaceProps) {
  const { t } = useTranslation()
  const workspaceId = React.useId().replace(/:/g, '')
  const resizeCleanup = useRef<(() => void) | null>(null)
  const panelAttentionKeys = useRef(new Map<string, string | number>())
  const hasReportedPersistenceError = useRef(false)
  const panelListRef = useRef(panels)
  panelListRef.current = panels
  const panelIdsKey = JSON.stringify(panels.map(panel => panel.id))
  const [layout, setLayout] = useState(() => readLayout(storageKey, panels, defaultLayout))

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
      if (!containsPanel(current.root, panelId)) return current
      const collapsedPanelIds = current.collapsedPanelIds.filter(id => id !== panelId)
      if (current.activePanelId === panelId && collapsedPanelIds.length === current.collapsedPanelIds.length) {
        return current
      }
      return {
        ...current,
        activePanelId: panelId,
        collapsedPanelIds,
      }
    })
  }, [panels])

  useEffect(() => {
    const registeredPanels = panelListRef.current
    const panelIds = new Set(registeredPanels.map(panel => panel.id))
    setLayout(current => {
      const assigned = new Set<string>()
      const assignedSplitIds = new Set<string>()
      const root = normalizeNode(current.root, panelIds, assigned, assignedSplitIds)
      const nextRoot = appendMissingPanels(root, registeredPanels, assigned)
      const collapsedPanelIds = current.collapsedPanelIds.filter(id => panelIds.has(id))
      const activePanelId = current.activePanelId && panelIds.has(current.activePanelId)
        ? current.activePanelId
        : registeredPanels[0]?.id || ''
      const next = { version: 2 as const, root: nextRoot, collapsedPanelIds, activePanelId }
      return JSON.stringify(next) === JSON.stringify(current) ? current : next
    })
  }, [panelIdsKey])

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(layout))
      hasReportedPersistenceError.current = false
    } catch (error) {
      console.error('Failed to persist dock layout', error)
      if (!hasReportedPersistenceError.current) {
        toast.error(t('messages.workspaceLayoutSaveFailed'))
        hasReportedPersistenceError.current = true
      }
    }
  }, [layout, storageKey, t])

  useEffect(() => () => resizeCleanup.current?.(), [])

  const activatePanel = (panelId: string) => {
    setLayout(current => {
      return current.activePanelId === panelId ? current : { ...current, activePanelId: panelId }
    })
  }

  const handlePanelDrop = (
    event: React.DragEvent<HTMLElement>,
    targetPanelId: string,
    axis: DockAxis,
    position: 'before' | 'after',
  ) => {
    if (!isPanelDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    const movingPanelId = event.dataTransfer.getData('text/plain')
    if (!movingPanelId || movingPanelId === targetPanelId) return
    setLayout(current => {
      if (!containsPanel(current.root, movingPanelId) || !containsPanel(current.root, targetPanelId)) {
        return current
      }
      const rootWithoutMovingPanel = removePanel(current.root, movingPanelId)
      if (!rootWithoutMovingPanel || !containsPanel(rootWithoutMovingPanel, targetPanelId)) return current
      const root = insertRelativeToPanel(
        rootWithoutMovingPanel,
        targetPanelId,
        movingPanelId,
        axis,
        position,
      )
      return {
        ...current,
        root,
        activePanelId: movingPanelId,
        collapsedPanelIds: current.collapsedPanelIds.filter(
          id => id !== movingPanelId && id !== targetPanelId,
        ),
      }
    })
  }

  const handleSplitDrop = (event: React.DragEvent<HTMLElement>, split: DockSplitNode) => {
    if (!isPanelDrag(event)) return
    handlePanelDrop(event, lastPanelId(split.first), split.axis, 'after')
  }

  const resetLayout = () => {
    setLayout(createDefaultLayout(panels, defaultLayout))
  }

  const startResize = (
    event: React.PointerEvent<HTMLDivElement>,
    split: DockSplitNode,
  ) => {
    event.preventDefault()
    resizeCleanup.current?.()
    const container = event.currentTarget.parentElement
    if (!container) return
    const extent = getSplitUsableExtent(container, event.currentTarget, split.axis)
    if (extent <= SPLIT_MIN_SIZE * 2) return
    const startCoordinate = split.axis === 'horizontal' ? event.clientX : event.clientY
    const startRatio = split.ratio

    const onPointerMove = (pointerEvent: PointerEvent) => {
      const coordinate = split.axis === 'horizontal' ? pointerEvent.clientX : pointerEvent.clientY
      const minRatio = Math.min(0.45, SPLIT_MIN_SIZE / extent)
      const ratio = Math.max(minRatio, Math.min(1 - minRatio, startRatio + (coordinate - startCoordinate) / extent))
      setLayout(current => ({
        ...current,
        root: updateSplitRatio(current.root, split.id, ratio),
      }))
    }

    const cleanup = () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', cleanup)
      window.removeEventListener('pointercancel', cleanup)
      resizeCleanup.current = null
    }
    resizeCleanup.current = cleanup
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', cleanup, { once: true })
    window.addEventListener('pointercancel', cleanup, { once: true })
  }

  const adjustSplit = (
    splitId: string,
    currentRatio: number,
    direction: -1 | 1,
    extent: number,
  ) => {
    if (extent <= SPLIT_MIN_SIZE * 2) return
    const minRatio = Math.min(0.45, SPLIT_MIN_SIZE / extent)
    const ratio = Math.max(minRatio, Math.min(1 - minRatio, currentRatio + direction * 0.02))
    setLayout(current => ({
      ...current,
      root: updateSplitRatio(current.root, splitId, ratio),
    }))
  }

  const panelById = new Map(panels.map(panel => [panel.id, panel]))
  const collapsedPanelIds = new Set(layout.collapsedPanelIds)

  const renderNode = (node: DockTreeNode, parentAxis?: DockAxis): React.ReactNode => {
    if (node.kind === 'panel') {
      const panel = panelById.get(node.panelId)
      if (!panel) return null
      return (
        <DockPanel
          key={panel.id}
          panel={panel}
          workspaceId={workspaceId}
          active={layout.activePanelId === panel.id}
          collapsed={collapsedPanelIds.has(panel.id)}
          collapsedAxis={parentAxis}
          showReset={panels[0]?.id === panel.id}
          onActivate={activatePanel}
          onToggleCollapsed={panelId => {
            setLayout(current => ({
              ...current,
              collapsedPanelIds: current.collapsedPanelIds.includes(panelId)
                ? current.collapsedPanelIds.filter(id => id !== panelId)
                : [...current.collapsedPanelIds, panelId],
            }))
          }}
          onReset={resetLayout}
          onDrop={handlePanelDrop}
        />
      )
    }

    const firstCollapsed = isSubtreeCollapsed(node.first, collapsedPanelIds)
    const secondCollapsed = isSubtreeCollapsed(node.second, collapsedPanelIds)
    const ratio = firstCollapsed && !secondCollapsed
        ? 0.03
      : secondCollapsed && !firstCollapsed
        ? 0.97
        : node.ratio
    const horizontal = node.axis === 'horizontal'
    const firstStyle = horizontal
      ? firstCollapsed
        ? { flex: `0 0 ${COLLAPSED_PANEL_WIDTH}px` }
        : secondCollapsed
          ? { flex: `1 1 0%` }
          : { flex: `${ratio} 1 0%` }
      : { flex: `${ratio} 1 0%` }
    const secondStyle = horizontal
      ? secondCollapsed
        ? { flex: `0 0 ${COLLAPSED_PANEL_WIDTH}px` }
        : firstCollapsed
          ? { flex: `1 1 0%` }
          : { flex: `${1 - ratio} 1 0%` }
      : { flex: `${1 - ratio} 1 0%` }
    return (
      <div
        key={node.id}
        className={`dock-split flex min-h-0 min-w-0 flex-1 ${horizontal ? 'flex-row' : 'flex-col'}`}
      >
        <div
          className="dock-split-child flex min-h-0 min-w-0 overflow-hidden"
          style={firstStyle}
        >
          {renderNode(node.first, node.axis)}
        </div>
        <div
          role="separator"
          aria-label="Resize panel split"
          aria-orientation={horizontal ? 'vertical' : 'horizontal'}
          aria-valuemin={5}
          aria-valuemax={95}
          aria-valuenow={Math.round(ratio * 100)}
          tabIndex={0}
          className={`dock-split-divider z-10 shrink-0 touch-none bg-studio-border transition-colors hover:bg-studio-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-accent ${
            horizontal ? 'w-[3px] cursor-col-resize' : 'h-[3px] cursor-row-resize'
          }`}
          onPointerDown={event => startResize(event, node)}
          onKeyDown={event => {
            const negativeKey = horizontal ? 'ArrowLeft' : 'ArrowUp'
            const positiveKey = horizontal ? 'ArrowRight' : 'ArrowDown'
            if (event.key === negativeKey || event.key === positiveKey) {
              event.preventDefault()
              const container = event.currentTarget.parentElement
              if (!container) return
              const extent = getSplitUsableExtent(container, event.currentTarget, node.axis)
              adjustSplit(node.id, node.ratio, event.key === negativeKey ? -1 : 1, extent)
            }
          }}
          onDragOver={allowPanelDrop}
          onDrop={event => handleSplitDrop(event, node)}
        />
        <div
          className="dock-split-child flex min-h-0 min-w-0 overflow-hidden"
          style={secondStyle}
        >
          {renderNode(node.second, node.axis)}
        </div>
      </div>
    )
  }

  return (
    <div
      className="dock-workspace relative flex min-h-0 min-w-0 flex-1 gap-1 overflow-hidden bg-studio-background"
    >
      {layout.root ? renderNode(layout.root) : null}
    </div>
  )
}
