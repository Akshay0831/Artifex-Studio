import React from 'react'
import { Brush, Eraser, MousePointer2, Square, Type, Crop, BoxSelect } from 'lucide-react'
import { ToolType } from './types'
import type { ToolShortcutMap } from './hooks/useToolShortcuts'
import type { Tool } from '../../components/lookup/ToolLookup'

const artTools: Tool[] = [
  {
    id: ToolType.SELECT,
    name: 'Select',
    description: 'Select, move, and transform objects on the canvas.',
    category: 'Selection',
    icon: MousePointer2,
    keywords: ['select', 'move', 'transform', 'pointer'],
  },
  {
    id: ToolType.SELECTION,
    name: 'Marquee',
    description: 'Draw rectangular marquee selection for cropping or AI masking.',
    category: 'Selection',
    icon: BoxSelect,
    keywords: ['marquee', 'box', 'select', 'bounding', 'area'],
  },
  {
    id: ToolType.BRUSH,
    name: 'Brush',
    description: 'Draw freehand paths with the configured brush.',
    category: 'Drawing',
    icon: Brush,
    keywords: ['draw', 'paint', 'freehand'],
  },
  {
    id: ToolType.ERASER,
    name: 'Eraser',
    description: 'Erase using the configured eraser size.',
    category: 'Editing',
    icon: Eraser,
    keywords: ['erase', 'remove'],
  },
  {
    id: ToolType.SHAPE,
    name: 'Shape',
    description: 'Draw geometric shapes (rectangle, circle, triangle).',
    category: 'Shapes',
    icon: Square,
    keywords: ['shape', 'rectangle', 'circle', 'triangle', 'geometry'],
  },
  {
    id: ToolType.TEXT,
    name: 'Text',
    description: 'Add vector typography and editable text.',
    category: 'Typography',
    icon: Type,
    keywords: ['text', 'type', 'typography', 'font'],
  },
  {
    id: ToolType.CROP,
    name: 'Crop',
    description: 'Resize canvas dimensions or crop visible region.',
    category: 'Canvas',
    icon: Crop,
    keywords: ['crop', 'resize', 'dimensions', 'canvas'],
  },
]

interface ArtToolLookupProps {
  activeTool: string
  onToolSelect: (toolId: string) => void
  toolShortcuts: ToolShortcutMap
}

const ArtToolLookup: React.FC<ArtToolLookupProps> = ({
  activeTool,
  onToolSelect,
  toolShortcuts,
}) => {
  const selectTool = (toolId: string) => {
    if (!artTools.some(tool => tool.id === toolId)) return
    onToolSelect(toolId)
  }

  return (
    <div role="toolbar" aria-label="Art tools" className="flex flex-wrap gap-1">
      {artTools.map(tool => {
        const Icon = tool.icon
        const shortcut = toolShortcuts[tool.id]
        return (
          <button
            key={tool.id}
            type="button"
            onClick={() => selectTool(tool.id)}
            aria-label={`${tool.name}${shortcut ? `, shortcut ${shortcut.toUpperCase()}` : ''}`}
            aria-pressed={activeTool === tool.id}
            title={`${tool.description}${shortcut ? `\nShortcut: ${shortcut.toUpperCase()}` : ''}`}
            className={`flex h-9 w-9 flex-none items-center justify-center rounded border p-2 transition-colors ${
              activeTool === tool.id
                ? 'border-studio-accent bg-studio-accent/15 text-studio-accent'
                : 'border-studio-border text-studio-text-dim hover:bg-studio-hover hover:text-studio-text'
            }`}
          >
            <Icon size={16} aria-hidden="true" />
            <span className="sr-only">{tool.name}</span>
          </button>
        )
      })}
    </div>
  )
}

export default ArtToolLookup
