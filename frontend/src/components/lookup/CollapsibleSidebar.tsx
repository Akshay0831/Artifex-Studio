import React, { useState, useCallback, useContext, useEffect, useId, useRef } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, GripVertical } from 'lucide-react';
import { cn } from '../../lib/utils';
import { MaterialButton } from '../common/MaterialButton';
import { ResizableDivider } from '../common/ResizableDivider';
import { TruncatedText } from '../common/TruncatedText';
import { usePersistentPanelWidth } from '../layout/usePersistentPanelWidth';
import { DockSectionContext } from '../layout/DockSectionContext';

interface CollapsibleSidebarProps {
  children: React.ReactNode;
  title: string;
  icon?: React.ComponentType<any>;
  defaultCollapsed?: boolean;
  minWidth?: number;
  maxWidth?: number;
  defaultWidth?: number;
  storageKey?: string;
  className?: string;
  onCollapse?: (collapsed: boolean) => void;
}

const CollapsibleSidebar: React.FC<CollapsibleSidebarProps> = ({
  children,
  title,
  icon: Icon,
  defaultCollapsed = false,
  minWidth = 200,
  maxWidth = 400,
  defaultWidth = 320,
  storageKey,
  className = '',
  onCollapse,
}) => {
  const [isCollapsed, setIsCollapsed] = useState(defaultCollapsed);
  const [width, resize] = usePersistentPanelWidth(
    storageKey || `studio-sidebar:${title}`,
    defaultWidth,
    minWidth,
    maxWidth,
  );

  const handleCollapse = useCallback(() => {
    const newCollapsedState = !isCollapsed;
    setIsCollapsed(newCollapsedState);
    onCollapse?.(newCollapsedState);
  }, [isCollapsed, onCollapse]);

  const sidebarStyle = {
    width: isCollapsed ? '48px' : `${width}px`,
    minWidth: isCollapsed ? '48px' : `${minWidth}px`,
    maxWidth: isCollapsed ? '48px' : `${maxWidth}px`,
  };

  return (
    <div
      className={cn(
        "group relative flex shrink-0 flex-col bg-studio-panel border-r border-studio-border shadow-lg",
        "transition-[width] duration-200 ease-in-out",
        className
      )}
      style={sidebarStyle}
    >
      {/* Header */}
      <div className="flex min-w-0 items-center justify-between gap-2 p-3 border-b border-studio-border bg-studio-header">
        {!isCollapsed && (
          <div className="flex min-w-0 items-center gap-2">
            {Icon && <Icon size={16} />}
            <TruncatedText text={title} className="text-sm font-bold text-studio-text" />
          </div>
        )}
        <MaterialButton
          variant="ghost"
          size="icon"
          onClick={handleCollapse}
          className="p-1"
        >
          {isCollapsed ? (
            <ChevronRight size={16} />
          ) : (
            <ChevronLeft size={16} />
          )}
        </MaterialButton>
      </div>

      {!isCollapsed && (
        <ResizableDivider
          label={`Resize ${title} panel`}
          size={width}
          minSize={minWidth}
          maxSize={maxWidth}
          side="right"
          onResize={resize}
        />
      )}

      {/* Content */}
      <div className="flex-1 overflow-hidden">
        {!isCollapsed && (
          <div className="h-full overflow-y-auto custom-scrollbar">
            {children}
          </div>
        )}
      </div>

    </div>
  );
};

interface SidebarSectionProps {
  id?: string;
  title: string;
  icon?: React.ComponentType<any>;
  children: React.ReactNode;
  collapsed?: boolean;
  onToggle?: () => void;
  attentionKey?: string | number;
}

export const SidebarSection: React.FC<SidebarSectionProps> = ({
  id,
  title,
  icon: Icon,
  children,
  collapsed,
  onToggle,
  attentionKey,
}) => {
  const sectionId = id || title;
  const contentId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const lastAttentionKey = useRef<string | number | undefined>(undefined);
  const dockSections = useContext(DockSectionContext);
  const [localCollapsed, setLocalCollapsed] = useState(collapsed ?? false);
  const [isAttentionActive, setIsAttentionActive] = useState(false);
  const isCollapsed = dockSections?.collapsed(sectionId) ?? localCollapsed;
  const toggle = () => {
    if (dockSections) dockSections.toggleCollapsed(sectionId);
    else setLocalCollapsed(value => !value);
    onToggle?.();
  };

  useEffect(() => {
    if (attentionKey === undefined || Object.is(lastAttentionKey.current, attentionKey)) return;
    lastAttentionKey.current = attentionKey;

    if (isCollapsed) {
      if (dockSections) dockSections.toggleCollapsed(sectionId);
      else setLocalCollapsed(false);
    }

    setIsAttentionActive(true);
    const animations = document.documentElement.dataset.animations;
    window.requestAnimationFrame(() => {
      sectionRef.current?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
          animations === 'none' || animations === 'minimal'
          ? 'auto'
          : 'smooth',
        block: 'nearest',
      });
    });
  }, [attentionKey, dockSections, isCollapsed, sectionId]);

  useEffect(() => {
    if (!isAttentionActive) return;
    const timeout = window.setTimeout(() => setIsAttentionActive(false), 1800);
    return () => window.clearTimeout(timeout);
  }, [isAttentionActive]);

  return (
    <section
      ref={sectionRef}
      className={`min-w-0 border-b border-studio-border/30 transition-colors duration-300 ${
        isAttentionActive ? 'bg-studio-accent/5 ring-1 ring-studio-accent/40' : ''
      }`}
      onDragOver={event => {
        if (dockSections) event.preventDefault();
      }}
      onDrop={event => dockSections?.dropOn(sectionId, event)}
    >
      <div
        className="studio-section-header flex min-w-0 items-center"
        draggable={dockSections?.canMove(sectionId) ?? false}
        onDragStart={event => dockSections?.startDragging(sectionId, event)}
      >
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!isCollapsed}
          aria-controls={!isCollapsed ? contentId : undefined}
          aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${title}`}
          title={`Click to ${isCollapsed ? 'expand' : 'collapse'} ${title}`}
          className="flex min-w-0 flex-1 items-center rounded-sm text-left text-studio-text-dim transition-colors hover:bg-studio-hover hover:text-studio-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-accent"
          style={{ gap: 'var(--spacing-xs)', padding: 'var(--spacing-xs) var(--spacing-sm)' }}
        >
          {Icon && <Icon size={14} className="shrink-0 text-studio-accent" aria-hidden="true" />}
          <TruncatedText
            text={title}
            className="flex-1 text-xs font-bold uppercase tracking-wider"
          />
          {isCollapsed ? <ChevronRight size={14} className="shrink-0" aria-hidden="true" /> : <ChevronDown size={14} className="shrink-0" aria-hidden="true" />}
        </button>
        {dockSections?.canMove(sectionId) && (
          <span title="Drag to reorder section">
            <GripVertical
              size={12}
              className="shrink-0 cursor-grab text-studio-text-dim"
              aria-hidden="true"
            />
          </span>
        )}
        {dockSections?.canMove(sectionId) && (
          <>
            <button
              type="button"
              onClick={() => dockSections.move(sectionId, -1)}
              className="rounded p-1 text-studio-text-dim hover:bg-studio-hover hover:text-studio-text"
              aria-label={`Move ${title} up`}
              title="Move up"
            >
              <ChevronUp size={12} />
            </button>
            <button
              type="button"
              onClick={() => dockSections.move(sectionId, 1)}
              className="rounded p-1 text-studio-text-dim hover:bg-studio-hover hover:text-studio-text"
              aria-label={`Move ${title} down`}
              title="Move down"
            >
              <ChevronDown size={12} />
            </button>
          </>
        )}
      </div>
      {!isCollapsed && (
        <div id={contentId} className="studio-section-content">
          {children}
        </div>
      )}
    </section>
  );
};

export default CollapsibleSidebar;