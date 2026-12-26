import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SidebarSection } from '../lookup/CollapsibleSidebar';
import { DockSectionStack } from './DockSectionStack';

const renderSections = () => render(
  <DockSectionStack storageKey="test-dock-sections">
    <SidebarSection id="project-manager" title="Project Manager">
      <SidebarSection id="nested-project-details" title="Project details">
        Nested project details
      </SidebarSection>
      Project manager content
    </SidebarSection>
    <SidebarSection id="models" title="Models">
      Models content
    </SidebarSection>
  </DockSectionStack>,
);

const sectionOrder = () =>
  Array.from(document.querySelectorAll('.studio-dock-section-stack > section > .studio-section-header > button:first-child'))
    .map(button => button.getAttribute('aria-label'));

interface TestDataTransfer {
  effectAllowed: string;
  getData: (format: string) => string;
  setData: (format: string, data: string) => void;
}

const createDragEvent = (
  type: 'dragstart' | 'dragover' | 'drop' | 'dragend',
  transfer: TestDataTransfer,
) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: transfer });
  return event;
};

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('DockSectionStack section reordering', () => {
  it('uses a dedicated drag handle and supports keyboard reordering without arrow buttons', () => {
    renderSections();

    const header = screen.getByRole('button', { name: 'Collapse Project Manager' });
    const handle = screen.getByRole('button', {
      name: 'Drag Project Manager to reorder section',
    });

    expect(header.draggable).toBe(false);
    expect(handle.draggable).toBe(true);
    expect(screen.queryByRole('button', { name: /Move .* (up|down)/i })).toBeNull();

    fireEvent.keyDown(handle, { key: 'ArrowDown', altKey: true });
    expect(sectionOrder()).toEqual(['Collapse Models', 'Collapse Project Manager']);
  });

  it('reorders onto nested content and accepts the browser dragover sequence', () => {
    renderSections();
    const transfer: TestDataTransfer = {
      effectAllowed: 'none',
      getData: vi.fn(() => 'models'),
      setData: vi.fn(),
    };
    const handle = screen.getByRole('button', { name: 'Drag Models to reorder section' });
    const target = screen.getByText('Nested project details').closest('section');

    if (!target) throw new Error('Nested project details section was not rendered.');
    fireEvent(handle, createDragEvent('dragstart', transfer));
    const dragOver = createDragEvent('dragover', transfer);
    fireEvent(target, dragOver);
    fireEvent(target, createDragEvent('drop', transfer));

    expect(dragOver.defaultPrevented).toBe(true);
    expect(transfer.setData).toHaveBeenCalledWith('text/plain', 'models');
    expect(sectionOrder()).toEqual(['Collapse Models', 'Collapse Project Manager']);
  });

  it('clears the source when a drag is cancelled', () => {
    renderSections();
    const transfer: TestDataTransfer = {
      effectAllowed: 'none',
      getData: vi.fn(() => ''),
      setData: vi.fn(),
    };
    const handle = screen.getByRole('button', { name: 'Drag Models to reorder section' });
    const target = screen.getByText('Project manager content').closest('section');

    if (!target) throw new Error('Project Manager section was not rendered.');
    fireEvent(handle, createDragEvent('dragstart', transfer));
    fireEvent(handle, createDragEvent('dragend', transfer));
    fireEvent(target, createDragEvent('drop', transfer));

    expect(sectionOrder()).toEqual(['Collapse Project Manager', 'Collapse Models']);
  });
});
