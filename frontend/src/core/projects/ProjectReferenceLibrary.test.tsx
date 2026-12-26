import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectReferenceLibrary } from './ProjectReferenceLibrary';
import { projectsApi } from '../../services/api';
import { ACTIVE_PROJECT_KEY } from '../projectState';
import type { ProjectReference, StudioProject } from '../../types/api';

vi.mock('../../services/api', () => ({
  projectsApi: {
    list: vi.fn(),
    create: vi.fn(),
    listReferences: vi.fn(),
    getAssetPipelineState: vi.fn(),
    updateReferenceRole: vi.fn(),
    referenceContentUrl: vi.fn((projectId: string, referenceId: string) =>
      `/api/projects/${projectId}/references/${referenceId}/content`,
    ),
    deleteReference: vi.fn(),
  },
}));

const project: StudioProject = {
  id: 'project-1',
  name: 'Lantern study',
  description: '',
  tags: [],
  config: {},
  created_at: 1,
  updated_at: 1,
};

const createdProject: StudioProject = {
  ...project,
  id: 'project-2',
  name: 'New study',
};

const reference: ProjectReference = {
  id: 'reference-1',
  project_id: project.id,
  original_filename: 'Lantern.png',
  media_type: 'image',
  media_format: 'png',
  size_bytes: 1024,
  sha256: 'a'.repeat(64),
  role: 'style',
  source: 'upload',
  media_info: {
    content_type: 'image/png',
    format: 'png',
    width: 128,
    height: 128,
  },
  created_at: 1,
};

describe('ProjectReferenceLibrary', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  beforeEach(() => {
    window.localStorage.setItem(ACTIVE_PROJECT_KEY, project.id);
    vi.mocked(projectsApi.list).mockResolvedValue({
      projects: [project],
      total: 1,
    });
    vi.mocked(projectsApi.listReferences).mockResolvedValue({
      references: [reference],
      total: 1,
    });
    vi.mocked(projectsApi.getAssetPipelineState).mockResolvedValue(null);
    vi.mocked(projectsApi.create).mockResolvedValue(createdProject);
    vi.mocked(projectsApi.deleteReference).mockResolvedValue({});
    vi.mocked(projectsApi.updateReferenceRole).mockResolvedValue({
      ...reference,
      role: 'palette',
    });
  });

  it('creates a project from the manager while another project is active', async () => {
    const onProjectChange = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <ProjectReferenceLibrary
        onProjectChange={onProjectChange}
        onBeforeExport={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    await screen.findByText('Lantern.png');
    expect(screen.getByRole('button', { name: 'Edit project details' })).toBeTruthy();
    expect(screen.getByLabelText('Add project file')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Project file guidance' })).toBeTruthy();
    expect(screen.queryByText('No tags')).toBeNull();
    expect(screen.queryByText(/Reference images can be opened/)).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Open existing local project' })).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Project actions'));
    const projectActionsMenu = await screen.findByRole('menu', { name: 'Project actions' });
    expect(projectActionsMenu.parentElement).toBe(document.body);
    expect(projectActionsMenu.classList.contains('fixed')).toBe(true);
    expect(screen.getByRole('menuitem', { name: 'Import neutral asset pack' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: 'New project' }));
    fireEvent.change(screen.getByLabelText('New project name'), {
      target: { value: 'New study' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      expect(projectsApi.create).toHaveBeenCalledWith({
        name: 'New study',
        description: '',
        tags: [],
        config: {},
      });
      expect(onProjectChange).toHaveBeenCalledWith(createdProject.id);
    });
    expect(
      container.querySelector<HTMLSelectElement>('select[aria-label="Open existing local project"]')?.value,
    ).toBe(createdProject.id);
  });

  it('caps the project summary at two lines while preserving its full tooltip text', async () => {
    const description = 'A long project description that should stay readable without taking over the manager panel.';
    const tags = ['pixel art', 'draft'];
    vi.mocked(projectsApi.list).mockResolvedValue({
      projects: [{ ...project, description, tags }],
      total: 1,
    });

    render(
      <ProjectReferenceLibrary
        onProjectChange={vi.fn().mockResolvedValue(undefined)}
        onBeforeExport={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const summary = await screen.findByTitle(`${description} · Tags: ${tags.join(', ')}`);
    expect(summary.className).toContain('max-h-6');
    expect(summary.className).toContain('leading-3');
    expect(summary.className).toContain('overflow-hidden');
    expect(summary.textContent).toBe(`${description} · Tags: ${tags.join(', ')}`);
  });

  it('keeps file upload in the project-files header and exposes expandable export options', async () => {
    render(
      <ProjectReferenceLibrary
        onProjectChange={vi.fn().mockResolvedValue(undefined)}
        onBeforeExport={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    await screen.findByText('Lantern.png');
    const projectFiles = screen.getByRole('region', { name: 'Project files' });
    const upload = screen.getByLabelText('Add project file');
    expect(projectFiles.firstElementChild?.contains(upload)).toBe(true);

    const exportOptions = screen.getByLabelText('Export options') as HTMLDetailsElement;
    expect(exportOptions.open).toBe(false);
    fireEvent.click(exportOptions.querySelector('summary')!);
    expect(exportOptions.open).toBe(true);
    expect(screen.getByRole('button', { name: 'Export project bundle' })).toBeTruthy();
  });

  it('puts download and confirmed delete actions in each file menu', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(
      <ProjectReferenceLibrary
        onProjectChange={vi.fn().mockResolvedValue(undefined)}
        onBeforeExport={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    await screen.findByText('Lantern.png');
    const fileActions = screen.getByTitle('File actions');
    fireEvent.click(fileActions);
    expect(fileActions.closest('details')?.open).toBe(true);
    expect(screen.getByRole('menu', { name: 'File actions for Lantern.png' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Download file' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete file' }));

    await waitFor(() => {
      expect(window.confirm).toHaveBeenCalledWith('Delete "Lantern.png" from this project?');
      expect(projectsApi.deleteReference).toHaveBeenCalledWith(project.id, reference.id);
    });
  });

  it('assigns image purpose after upload and hides purpose controls without images', async () => {
    const onProjectChange = vi.fn().mockResolvedValue(undefined);
    const { unmount } = render(
      <ProjectReferenceLibrary
        onProjectChange={onProjectChange}
        onBeforeExport={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    await screen.findByText('Lantern.png');
    fireEvent.change(screen.getByRole('combobox', { name: 'Purpose for Lantern.png' }), {
      target: { value: 'palette' },
    });

    await waitFor(() => {
      expect(projectsApi.updateReferenceRole).toHaveBeenCalledWith(
        project.id,
        reference.id,
        'palette',
      );
    });
    expect(
      (screen.getByRole('combobox', { name: 'Purpose for Lantern.png' }) as HTMLSelectElement).value,
    ).toBe('palette');

    unmount();
    vi.mocked(projectsApi.listReferences).mockResolvedValue({
      references: [],
      total: 0,
    });
    render(
      <ProjectReferenceLibrary
        onProjectChange={onProjectChange}
        onBeforeExport={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    await waitFor(() => {
      expect(projectsApi.listReferences).toHaveBeenCalled();
      expect(screen.queryByRole('combobox', { name: /Purpose for/ })).toBeNull();
    });
  });
});
