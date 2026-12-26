import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  ChevronDown,
  Clock3,
  Download,
  FolderPlus,
  Info,
  MoreHorizontal,
  Music,
  Palette,
  Pencil,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { projectsApi } from '../../services/api';
import { ThemedAlert } from '../../components/ui/themed/ThemedAlert';
import { MaterialButton } from '../../components/common/MaterialButton';
import { ACTIVE_PROJECT_KEY } from '../../core/projectState';
import { ApiErrorHandler } from '../../utils/apiErrorHandler';
import type {
  AssetCandidateRecord,
  AssetPipelineProjectState,
  ProjectReference,
  ReferenceRole,
  StudioProject,
} from '../../types/api';

interface ProjectReferenceLibraryProps {
  onProjectChange: (projectId: string | null) => Promise<void>;
  onBeforeExport: () => Promise<void>;
  onUseImageReference?: (reference: ProjectReference) => Promise<boolean>;
  onExtractImagePalette?: (reference: ProjectReference) => Promise<number>;
}

const getErrorMessage = (error: unknown) => ApiErrorHandler.handleError(error);

const isReferenceRole = (value: string): value is ReferenceRole =>
  value === 'style' ||
  value === 'composition' ||
  value === 'subject' ||
  value === 'palette';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const getRigPartIds = (
  rigRecipe: AssetPipelineProjectState['rig_recipe'],
): string[] | null => {
  const parts = rigRecipe?.parts;
  if (!Array.isArray(parts)) return null;

  const partIds: string[] = [];
  for (const part of parts) {
    if (!isRecord(part) || typeof part.part_id !== 'string' || !part.part_id.trim()) {
      return null;
    }
    partIds.push(part.part_id);
  }

  return partIds.length > 0 && new Set(partIds).size === partIds.length ? partIds : null;
};

const hasCompleteApprovedBaseSet = (
  requiredPartIds: string[] | null,
  candidates: AssetCandidateRecord[],
) => {
  if (!requiredPartIds) return false;

  const approved = candidates.filter(candidate => candidate.status === 'approved');
  const approvedKeys = new Set<string>();
  for (const candidate of approved) {
    if (candidate.validation_report?.result !== 'passed') return false;
    const key = `${candidate.part_id}\u0000${candidate.variant_id ?? ''}`;
    if (approvedKeys.has(key)) return false;
    approvedKeys.add(key);
  }

  return requiredPartIds.every(partId =>
    approved.some(candidate => candidate.part_id === partId && candidate.variant_id == null),
  );
};

const downloadBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
    }
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
};

const closeDropdown = (event: React.MouseEvent<HTMLElement>) => {
  const details = event.currentTarget.closest('details');
  if (details instanceof HTMLDetailsElement) details.open = false;
};

export const ProjectReferenceLibrary: React.FC<ProjectReferenceLibraryProps> = ({
  onProjectChange,
  onBeforeExport,
  onUseImageReference,
  onExtractImagePalette,
}) => {
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [references, setReferences] = useState<ProjectReference[]>([]);
  const [reviewCandidates, setReviewCandidates] = useState<AssetCandidateRecord[]>([]);
  const [requiredRigPartIds, setRequiredRigPartIds] = useState<string[] | null>(null);
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [projectName, setProjectName] = useState('');
  const [isCreatingProject, setIsCreatingProject] = useState(false);
  const [detailsName, setDetailsName] = useState('');
  const [detailsDescription, setDetailsDescription] = useState('');
  const [detailsTags, setDetailsTags] = useState('');
  const [isEditingProject, setIsEditingProject] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState(
    () => window.localStorage.getItem(ACTIVE_PROJECT_KEY) || '',
  );
  const projectBundleInput = useRef<HTMLInputElement>(null);
  const assetPackInput = useRef<HTMLInputElement>(null);
  const projectActionsDetails = useRef<HTMLDetailsElement>(null);
  const projectActionsTrigger = useRef<HTMLElement>(null);
  const projectActionsMenu = useRef<HTMLDivElement>(null);
  const projectActionsMenuId = useId();
  const initialSelectedProjectId = useRef(selectedProjectId);
  const [projectActionsOpen, setProjectActionsOpen] = useState(false);
  const [projectActionsPosition, setProjectActionsPosition] = useState({ top: 0, left: 0 });
  const [isLoadingProjects, setIsLoadingProjects] = useState(true);
  const [projectListRetryCount, setProjectListRetryCount] = useState(0);
  const [projectsLoadError, setProjectsLoadError] = useState<string | null>(null);
  const [isLoadingReferences, setIsLoadingReferences] = useState(false);
  const [isLoadingReview, setIsLoadingReview] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [assetPackOperation, setAssetPackOperation] = useState<'import' | 'export' | null>(null);
  const [assetPackProgress, setAssetPackProgress] = useState<number | null>(null);
  const [status, setStatusState] = useState<{
    message: string;
    tone: 'info' | 'success' | 'error';
  } | null>(null);
  const setStatus = (message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setStatusState(message ? { message, tone } : null);
  };
  const closeProjectActions = useCallback(() => {
    setProjectActionsOpen(false);
    if (projectActionsDetails.current) projectActionsDetails.current.open = false;
  }, []);

  useEffect(() => {
    if (!projectActionsOpen) return;

    const positionMenu = () => {
      const trigger = projectActionsTrigger.current;
      if (!trigger) return;

      const rect = trigger.getBoundingClientRect();
      const menuHeight = Math.min(
        projectActionsMenu.current?.getBoundingClientRect().height || 320,
        window.innerHeight - 16,
      );
      const opensAbove = rect.bottom + menuHeight + 12 > window.innerHeight && rect.top > menuHeight + 8;
      const top = opensAbove
        ? rect.top - menuHeight - 4
        : Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 8);
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - 232));
      setProjectActionsPosition({ top, left });
    };
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Node
        && !projectActionsMenu.current?.contains(target)
        && !projectActionsTrigger.current?.contains(target)
      ) {
        closeProjectActions();
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      closeProjectActions();
      projectActionsTrigger.current?.focus();
    };

    positionMenu();
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener('resize', positionMenu);
    window.addEventListener('scroll', positionMenu, true);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('resize', positionMenu);
      window.removeEventListener('scroll', positionMenu, true);
    };
  }, [closeProjectActions, projectActionsOpen]);

  useEffect(() => {
    let active = true;
    projectsApi.list()
      .then(({ projects: loadedProjects }) => {
        if (!active) return;
        setProjects(loadedProjects);
        setProjectsLoadError(null);
        const preferredProjectId = initialSelectedProjectId.current;
        const nextProjectId =
          preferredProjectId && loadedProjects.some(project => project.id === preferredProjectId)
            ? preferredProjectId
            : '';
        setSelectedProjectId(nextProjectId);
        if (nextProjectId !== preferredProjectId) {
          onProjectChange(nextProjectId || null).catch(error => {
            if (active) {
              setStatus(`Could not load project editor state: ${getErrorMessage(error)}`, 'error');
            }
          });
        }
      })
      .catch(error => {
        if (active) setProjectsLoadError(getErrorMessage(error));
      })
      .finally(() => {
        if (active) setIsLoadingProjects(false);
      });

    return () => {
      active = false;
    };
  }, [onProjectChange, projectListRetryCount]);

  const retryProjectList = () => {
    setIsLoadingProjects(true);
    setProjectListRetryCount(count => count + 1);
  };

  useEffect(() => {
    const project = projects.find(item => item.id === selectedProjectId);
    if (!project) {
      setIsEditingProject(false);
      return;
    }

    setDetailsName(project.name);
    setDetailsDescription(project.description);
    setDetailsTags(project.tags.join(', '));
  }, [projects, selectedProjectId]);

  useEffect(() => {
    if (isLoadingProjects) return;
    if (!selectedProjectId) {
      setReferences([]);
      setIsLoadingReferences(false);
      return;
    }

    let active = true;
    setReferences([]);
    setIsLoadingReferences(true);
    projectsApi.listReferences(selectedProjectId)
      .then(({ references: loadedReferences }) => {
        if (active) setReferences(loadedReferences);
      })
      .catch(error => {
        if (active) setStatus(`Could not load references: ${getErrorMessage(error)}`, 'error');
      })
      .finally(() => {
        if (active) setIsLoadingReferences(false);
      });

    return () => {
      active = false;
    };
  }, [selectedProjectId, isLoadingProjects]);

  useEffect(() => {
    if (isLoadingProjects) return;
    if (!selectedProjectId) {
      setReviewCandidates([]);
      setRequiredRigPartIds(null);
      setRejectReasons({});
      setIsLoadingReview(false);
      return;
    }

    let active = true;
    setReviewCandidates([]);
    setRequiredRigPartIds(null);
    setIsLoadingReview(true);
    projectsApi.getAssetPipelineState(selectedProjectId)
      .then(state => {
        if (active) {
          setReviewCandidates(state?.review_state?.candidates ?? []);
          setRequiredRigPartIds(getRigPartIds(state?.rig_recipe));
          setRejectReasons({});
        }
      })
      .catch(error => {
        if (active) setStatus(`Could not load asset reviews: ${getErrorMessage(error)}`, 'error');
      })
      .finally(() => {
        if (active) setIsLoadingReview(false);
      });

    return () => {
      active = false;
    };
  }, [selectedProjectId, isLoadingProjects]);

  const selectedProject = projects.find(project => project.id === selectedProjectId);
  const approvedCandidateCount = reviewCandidates.filter(
    candidate => candidate.status === 'approved',
  ).length;
  const pendingCandidateCount = reviewCandidates.filter(
    candidate => candidate.status === 'pending',
  ).length;
  const rejectedCandidateCount = reviewCandidates.filter(
    candidate => candidate.status === 'rejected',
  ).length;
  const canExportAssetPack = hasCompleteApprovedBaseSet(
    requiredRigPartIds,
    reviewCandidates,
  );

  const selectProject = async (projectId: string) => {
    setIsBusy(true);
    setStatus('');
    try {
      await onProjectChange(projectId || null);
      setSelectedProjectId(projectId);
      setIsCreatingProject(false);
      setIsEditingProject(false);
    } catch (error) {
      setStatus(`Could not switch projects: ${getErrorMessage(error)}`, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const createProject = async () => {
    const name = projectName.trim();
    if (!name) return;
    setIsBusy(true);
    setStatus('');
    try {
      const project = await projectsApi.create({
        name,
        description: '',
        tags: [],
        config: {},
      });
      setProjects(current => [project, ...current]);
      setProjectName('');
      setIsCreatingProject(false);
      try {
        await onProjectChange(project.id);
      } catch (error) {
        setStatus(`Project created, but its editor state could not be loaded: ${getErrorMessage(error)}`, 'error');
        return;
      }
      setSelectedProjectId(project.id);
    } catch (error) {
      setStatus(`Could not create project: ${getErrorMessage(error)}`, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const updateProjectDetails = async () => {
    if (!selectedProject) return;
    const name = detailsName.trim();
    if (!name) return;

    setIsBusy(true);
    setStatus('');
    try {
      const updatedProject = await projectsApi.update(selectedProject.id, {
        name,
        description: detailsDescription,
        tags: detailsTags.split(',').map(tag => tag.trim()).filter(Boolean),
        config: selectedProject.config,
      });
      setProjects(current =>
        current.map(project => project.id === updatedProject.id ? updatedProject : project),
      );
      setIsEditingProject(false);
      setStatus('Project details saved.', 'success');
    } catch (error) {
      setStatus(`Could not save project details: ${getErrorMessage(error)}`, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const cancelProjectEdit = () => {
    if (!selectedProject) return;
    setDetailsName(selectedProject.name);
    setDetailsDescription(selectedProject.description);
    setDetailsTags(selectedProject.tags.join(', '));
    setIsEditingProject(false);
  };

  const uploadReference = async (file: File) => {
    if (!selectedProjectId) return;
    setIsBusy(true);
    setStatus('');
    try {
      const reference = await projectsApi.uploadReference(
        selectedProjectId,
        file,
      );
      setReferences(current => [reference, ...current]);
      setStatus(`Added ${reference.original_filename}.`, 'success');
    } catch (error) {
      setStatus(`Upload failed: ${getErrorMessage(error)}`, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const updateReferenceRole = async (
    reference: ProjectReference,
    role: ReferenceRole | null,
  ) => {
    setIsBusy(true);
    setStatus('');
    try {
      const updated = await projectsApi.updateReferenceRole(
        reference.project_id,
        reference.id,
        role,
      );
      setReferences(current =>
        current.map(item => item.id === updated.id ? updated : item),
      );
      setStatus(`Updated purpose for ${updated.original_filename}.`, 'success');
    } catch (error) {
      setStatus(`Could not update file purpose: ${getErrorMessage(error)}`, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const deleteReference = async (reference: ProjectReference) => {
    if (!selectedProjectId) return;
    if (!window.confirm(`Delete "${reference.original_filename}" from this project?`)) return;
    setIsBusy(true);
    setStatus('');
    try {
      await projectsApi.deleteReference(selectedProjectId, reference.id);
      setReferences(current => current.filter(item => item.id !== reference.id));
      setStatus(`Deleted ${reference.original_filename}.`, 'success');
    } catch (error) {
      setStatus(`Could not delete reference: ${getErrorMessage(error)}`, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const downloadReference = async (reference: ProjectReference) => {
    if (!selectedProjectId) return;
    setIsBusy(true);
    setStatus('');
    try {
      const file = await projectsApi.getReferenceContent(selectedProjectId, reference.id);
      downloadBlob(file, reference.original_filename);
      setStatus(`Downloaded ${reference.original_filename}.`, 'success');
    } catch (error) {
      setStatus(`Could not download reference: ${getErrorMessage(error)}`, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const exportProject = async () => {
    if (!selectedProjectId) return;
    setIsBusy(true);
    setStatus('');
    try {
      await onBeforeExport();
      const bundle = await projectsApi.exportBundle(selectedProjectId);
      downloadBlob(bundle, `artifex-project-${selectedProjectId}.zip`);
      setStatus('Project bundle exported.', 'success');
    } catch (error) {
      setStatus(`Could not export project: ${getErrorMessage(error)}`, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const importProject = async (file: File) => {
    setIsBusy(true);
    setStatus('');
    try {
      const project = await projectsApi.importBundle(file);
      setProjects(current => [project, ...current]);
      try {
        await onProjectChange(project.id);
      } catch (error) {
        setStatus(`Project imported, but its editor state could not be loaded: ${getErrorMessage(error)}`, 'error');
        return;
      }
      setSelectedProjectId(project.id);
      setStatus(`Imported "${project.name}".`, 'success');
    } catch (error) {
      setStatus(`Could not import project: ${getErrorMessage(error)}`, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const importAssetPack = async (file: File) => {
    setIsBusy(true);
    setAssetPackOperation('import');
    setAssetPackProgress(0);
    setStatus(`Importing asset pack "${file.name}"...`);
    try {
      const project = await projectsApi.importAssetPack(file, setAssetPackProgress);
      setProjects(current => [
        project,
        ...current.filter(existing => existing.id !== project.id),
      ]);
      try {
        await onProjectChange(project.id);
      } catch (error) {
        setStatus(
          `Asset pack imported as "${project.name}", but its editor state could not be loaded: ${getErrorMessage(error)}`,
          'error',
        );
        return;
      }
      setSelectedProjectId(project.id);
      setStatus(`Imported "${project.name}". Candidates require review before export.`, 'success');
    } catch (error) {
      setStatus(`Could not import asset pack: ${getErrorMessage(error)}`, 'error');
    } finally {
      setIsBusy(false);
      setAssetPackOperation(null);
      setAssetPackProgress(null);
    }
  };

  const exportAssetPack = async () => {
    if (!selectedProjectId || !canExportAssetPack) return;
    setIsBusy(true);
    setAssetPackOperation('export');
    setAssetPackProgress(0);
    setStatus('Preparing approved asset pack...');
    try {
      await onBeforeExport();
      const pack = await projectsApi.exportAssetPack(
        selectedProjectId,
        setAssetPackProgress,
      );
      downloadBlob(pack, `artifex-asset-pack-${selectedProjectId}.zip`);
      setStatus('Approved asset pack exported.', 'success');
    } catch (error) {
      setStatus(`Could not export asset pack: ${getErrorMessage(error)}`, 'error');
    } finally {
      setIsBusy(false);
      setAssetPackOperation(null);
      setAssetPackProgress(null);
    }
  };

  const decideCandidate = async (
    candidate: AssetCandidateRecord,
    action: 'approve' | 'reject',
  ) => {
    const reason = rejectReasons[candidate.candidate_id]?.trim() ?? '';
    if (action === 'reject' && !reason) {
      setStatus('Enter a reason before rejecting a candidate.', 'error');
      return;
    }

    setIsBusy(true);
    setStatus(`${action === 'approve' ? 'Approving' : 'Rejecting'} ${candidate.part_id}...`);
    try {
      const updated = await projectsApi.decideAssetCandidate(
        selectedProjectId,
        candidate.candidate_id,
        { action, reason: action === 'reject' ? reason : undefined },
      );
      setReviewCandidates(current => current.map(item =>
        item.candidate_id === updated.candidate_id ? updated : item,
      ));
      setRejectReasons(current => ({ ...current, [candidate.candidate_id]: '' }));
      setStatus(`Candidate ${candidate.part_id} ${action === 'approve' ? 'approved' : 'rejected'}.`, 'success');
    } catch (error) {
      setStatus(`Could not ${action} candidate: ${getErrorMessage(error)}`, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleUseImageReference = async (reference: ProjectReference) => {
    if (!onUseImageReference) return;
    setIsBusy(true);
    setStatus('');
    try {
      const used = await onUseImageReference(reference);
      setStatus(
        used ? `Opened ${reference.original_filename} in an editor tab.` : 'Image tab is already active.',
        used ? 'success' : 'info',
      );
    } catch (error) {
      setStatus(`Could not open image reference: ${getErrorMessage(error)}`, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleExtractImagePalette = async (reference: ProjectReference) => {
    if (!onExtractImagePalette) return;
    setIsBusy(true);
    setStatus(`Extracting palette from ${reference.original_filename}...`);
    try {
      const colorCount = await onExtractImagePalette(reference);
      setStatus(
        `Applied ${colorCount} colors from ${reference.original_filename}; the image itself was not sent to generation.`,
        'success',
      );
    } catch (error) {
      setStatus(`Could not extract palette: ${getErrorMessage(error)}`, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const referenceContentUrl = (reference: ProjectReference) =>
    projectsApi.referenceContentUrl(selectedProjectId, reference.id);

  return (
    <div className="flex flex-col gap-1">
      {isLoadingProjects ? (
        <p className="text-[10px] text-studio-text-dim">Loading projects...</p>
      ) : (
        <>
          <div className="flex items-center gap-1">
            <select
              value={selectedProjectId}
              aria-label="Open existing local project"
              onChange={event => {
                void selectProject(event.target.value);
              }}
              disabled={isBusy || isEditingProject || isCreatingProject}
              className="studio-native-select min-w-0 flex-1 rounded px-2 py-1 text-xs normal-case"
            >
              <option value="">Open existing project...</option>
              {projects.map(project => (
                <option key={project.id} value={project.id}>{project.name}</option>
              ))}
            </select>
            <details
              ref={projectActionsDetails}
              onToggle={event => setProjectActionsOpen(event.currentTarget.open)}
            >
              <summary
                aria-label="Project actions"
                title="Project actions"
                aria-controls={projectActionsMenuId}
                aria-expanded={projectActionsOpen}
                ref={projectActionsTrigger}
                className="flex cursor-pointer list-none items-center rounded border border-studio-border p-1.5 text-studio-text-dim hover:bg-studio-hover hover:text-studio-text"
              >
                <MoreHorizontal size={14} aria-hidden="true" />
              </summary>
            </details>
            {projectActionsOpen && createPortal(
              <div
                ref={projectActionsMenu}
                id={projectActionsMenuId}
                role="menu"
                aria-label="Project actions"
                className="fixed z-[1000] flex max-h-[calc(100vh-1rem)] min-w-48 max-w-[calc(100vw-1rem)] flex-col overflow-y-auto rounded border border-studio-border bg-studio-panel p-1 shadow-xl"
                style={{ top: projectActionsPosition.top, left: projectActionsPosition.left }}
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeProjectActions();
                    setProjectName('');
                    setIsEditingProject(false);
                    setIsCreatingProject(true);
                  }}
                  disabled={isBusy || isEditingProject || isCreatingProject}
                  className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-[10px] text-studio-text hover:bg-studio-hover disabled:opacity-40"
                >
                  <FolderPlus size={12} />
                  New project
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeProjectActions();
                    projectBundleInput.current?.click();
                  }}
                  disabled={isBusy || isEditingProject || isCreatingProject}
                  className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-[10px] text-studio-text hover:bg-studio-hover disabled:opacity-40"
                >
                  <Upload size={12} />
                  Import project bundle
                </button>
                <div role="separator" className="my-1 border-t border-studio-border" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeProjectActions();
                    assetPackInput.current?.click();
                  }}
                  disabled={isBusy || isEditingProject || isCreatingProject}
                  className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-[10px] text-studio-text hover:bg-studio-hover disabled:opacity-40"
                >
                  <Upload size={12} />
                  Import neutral asset pack
                </button>
              </div>,
              document.body,
            )}
          </div>
          <input
            ref={projectBundleInput}
            type="file"
            accept=".zip,application/zip"
            aria-label="Project bundle file"
            disabled={isBusy || isEditingProject || isCreatingProject}
            className="sr-only"
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void importProject(file);
            }}
          />
          <div className="flex flex-col gap-1">
            <input
              ref={assetPackInput}
              type="file"
              accept=".zip,application/zip"
              aria-label="Neutral asset pack file"
              disabled={isBusy || isEditingProject || isCreatingProject}
              className="sr-only"
              onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) void importAssetPack(file);
              }}
            />
            {assetPackOperation && (
              <div role="status" aria-live="polite" className="flex flex-col gap-1">
                <p className="text-[9px] text-studio-text-dim">
                  {assetPackOperation === 'import' ? 'Uploading asset pack' : 'Downloading approved pack'}
                  {assetPackProgress !== null ? ` · ${assetPackProgress}%` : ''}
                </p>
                <progress
                  aria-label={assetPackOperation === 'import' ? 'Asset pack upload progress' : 'Asset pack download progress'}
                  max={100}
                  value={assetPackProgress ?? undefined}
                  className="h-1 w-full"
                />
              </div>
            )}
          </div>
          {selectedProject && (
            <div className="rounded border border-studio-border/60 bg-black/20 p-1.5">
              {isEditingProject ? (
                <div className="flex flex-col gap-2">
                  <label className="flex flex-col gap-1 text-[9px] font-bold uppercase text-studio-text-dim">
                    Project name
                    <input
                      value={detailsName}
                      onChange={event => setDetailsName(event.target.value)}
                      maxLength={200}
                      disabled={isBusy}
                      className="bg-black/40 border border-studio-border rounded px-2 py-1 text-xs normal-case"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[9px] font-bold uppercase text-studio-text-dim">
                    Description
                    <textarea
                      value={detailsDescription}
                      onChange={event => setDetailsDescription(event.target.value)}
                      rows={2}
                      disabled={isBusy}
                      className="bg-black/40 border border-studio-border rounded px-2 py-1 text-xs normal-case"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[9px] font-bold uppercase text-studio-text-dim">
                    Tags (comma-separated)
                    <input
                      value={detailsTags}
                      onChange={event => setDetailsTags(event.target.value)}
                      disabled={isBusy}
                      className="bg-black/40 border border-studio-border rounded px-2 py-1 text-xs normal-case"
                    />
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void updateProjectDetails()}
                      disabled={!detailsName.trim() || isBusy}
                      className="flex-1 rounded border border-studio-border py-1 text-[9px] text-studio-text-dim hover:text-white disabled:opacity-40"
                    >
                      Save details
                    </button>
                    <button
                      type="button"
                      onClick={cancelProjectEdit}
                      disabled={isBusy}
                      className="flex-1 rounded border border-studio-border py-1 text-[9px] text-studio-text-dim hover:text-white disabled:opacity-40"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-[10px] text-studio-text">{selectedProject.name}</p>
                    {(selectedProject.description || selectedProject.tags.length > 0) && (
                      <p
                        title={[
                          selectedProject.description.trim(),
                          selectedProject.tags.length > 0
                            ? `Tags: ${selectedProject.tags.join(', ')}`
                            : '',
                        ].filter(Boolean).join(' · ')}
                        className="mt-0.5 max-h-6 overflow-hidden break-words text-[9px] leading-3 text-studio-text-dim"
                      >
                        {[
                          selectedProject.description.trim(),
                          selectedProject.tags.length > 0
                            ? `Tags: ${selectedProject.tags.join(', ')}`
                            : '',
                        ].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsEditingProject(true)}
                    disabled={isBusy}
                    aria-label="Edit project details"
                    title="Edit project details"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-studio-border text-studio-text-dim hover:text-white disabled:opacity-40"
                  >
                    <Pencil size={12} aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          )}

          {isCreatingProject && (
            <div className="flex gap-1">
              <input
                value={projectName}
                onChange={event => setProjectName(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter') void createProject();
                }}
                aria-label="New project name"
                placeholder="New project name"
                maxLength={200}
                disabled={isBusy}
                className="min-w-0 flex-1 bg-black/40 border border-studio-border rounded px-2 py-1 text-xs"
              />
              <button
                type="button"
                onClick={() => void createProject()}
                disabled={!projectName.trim() || isBusy}
                className="rounded border border-studio-border px-2 py-1 text-[10px] text-studio-text hover:bg-studio-hover disabled:opacity-40"
              >
                Create
              </button>
              <button
                type="button"
                onClick={() => {
                  setProjectName('');
                  setIsCreatingProject(false);
                }}
                disabled={isBusy}
                className="rounded border border-studio-border px-2 py-1 text-[10px] text-studio-text-dim hover:bg-studio-hover disabled:opacity-40"
              >
                Cancel
              </button>
            </div>
          )}
          {!selectedProjectId && !isCreatingProject && (
            <p className="text-[10px] text-studio-text-dim">
              Create or import a project, or open an existing one.
            </p>
          )}
        </>
      )}

      {selectedProjectId && (
        <>
          <details
            aria-label="Export options"
            className="rounded border border-studio-border/60 bg-black/20 p-1"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[9px] font-bold uppercase text-studio-text-dim">
              <span className="flex items-center gap-1">
                <Download size={12} aria-hidden="true" />
                Export
              </span>
              <ChevronDown size={12} aria-hidden="true" />
            </summary>
            <div className="mt-1 flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => void exportProject()}
                disabled={isBusy || isEditingProject || isCreatingProject}
                title="Export project metadata, references, and saved editor state"
                className="flex items-center gap-1.5 rounded border border-studio-border px-2 py-1.5 text-left text-[10px] text-studio-text hover:bg-studio-hover disabled:opacity-40"
              >
                <Download size={12} aria-hidden="true" />
                Export project bundle
              </button>
              <button
                type="button"
                onClick={() => void exportAssetPack()}
                disabled={
                  isBusy
                  || isEditingProject
                  || isCreatingProject
                  || isLoadingReview
                  || !canExportAssetPack
                }
                title={
                  !requiredRigPartIds
                    ? 'A valid rig recipe is required before exporting'
                    : !canExportAssetPack
                      ? 'Approve one validated base candidate for every rig part before exporting'
                      : 'Export approved candidates; the server revalidates the pack'
                }
                className="flex items-center gap-1.5 rounded border border-studio-border px-2 py-1.5 text-left text-[10px] text-studio-text hover:bg-studio-hover disabled:opacity-40"
              >
                <Download size={12} aria-hidden="true" />
                Export approved asset pack
              </button>
              <details
            role="region"
            aria-label="Asset candidate review"
            className="rounded border border-studio-border/60 bg-black/20 p-1"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[9px] font-bold uppercase text-studio-text-dim">
              <span>Asset candidate review</span>
              {!isLoadingReview && (
                <span className="flex items-center gap-1 font-normal normal-case">
                  <span
                    title={`${approvedCandidateCount} approved`}
                    aria-label={`${approvedCandidateCount} approved`}
                    role="img"
                    className="flex items-center gap-0.5 text-emerald-400"
                  >
                    <CheckCircle2 size={11} aria-hidden="true" />
                    {approvedCandidateCount}
                  </span>
                  <span
                    title={`${pendingCandidateCount} pending`}
                    aria-label={`${pendingCandidateCount} pending`}
                    role="img"
                    className="flex items-center gap-0.5 text-amber-300"
                  >
                    <Clock3 size={11} aria-hidden="true" />
                    {pendingCandidateCount}
                  </span>
                  <span
                    title={`${rejectedCandidateCount} rejected`}
                    aria-label={`${rejectedCandidateCount} rejected`}
                    role="img"
                    className="flex items-center gap-0.5 text-red-400"
                  >
                    <XCircle size={11} aria-hidden="true" />
                    {rejectedCandidateCount}
                  </span>
                  <span
                    title="Only validated, approved candidates are exported. Export needs one approved base candidate for each rig part, and the server revalidates the pack."
                    role="img"
                    aria-label="Asset export requirements"
                    className="text-studio-text-dim"
                  >
                    <Info size={12} aria-hidden="true" />
                  </span>
                </span>
              )}
              <ChevronDown size={12} aria-hidden="true" />
            </summary>
            <div className="mt-1 flex flex-col gap-1.5">
            {isLoadingReview ? (
              <p className="text-[10px] text-studio-text-dim">Loading candidate reviews...</p>
            ) : reviewCandidates.length === 0 ? (
              <p className="text-[10px] text-studio-text-dim">No candidates.</p>
            ) : (
              <>
                {reviewCandidates.map(candidate => {
                  const validationPassed =
                    candidate.validation_report?.result === 'passed';
                  const rejectReason = rejectReasons[candidate.candidate_id] ?? '';

                  return (
                    <article
                      key={candidate.candidate_id}
                      className="flex flex-col gap-2 rounded border border-studio-border/60 p-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="break-all text-[10px] text-studio-text">
                            {candidate.part_id}
                            {candidate.variant_id ? ` · ${candidate.variant_id}` : ''}
                          </p>
                          <p className="break-all text-[9px] text-studio-text-dim">
                            {candidate.candidate_id}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <span
                            title={`Candidate status: ${candidate.status}`}
                            aria-label={`Candidate status: ${candidate.status}`}
                            role="img"
                            className={`${
                            candidate.status === 'approved'
                              ? 'text-emerald-400'
                              : candidate.status === 'rejected'
                                ? 'text-red-400'
                                : validationPassed
                                  ? 'text-amber-300'
                                  : 'text-red-300'
                            }`}
                          >
                            {candidate.status === 'approved'
                              ? <CheckCircle2 size={13} aria-hidden="true" />
                              : candidate.status === 'rejected'
                                ? <XCircle size={13} aria-hidden="true" />
                                : <Clock3 size={13} aria-hidden="true" />}
                          </span>
                          <span
                            title={`Validation: ${candidate.validation_report?.result ?? 'unvalidated'}`}
                            aria-label={`Validation: ${candidate.validation_report?.result ?? 'unvalidated'}`}
                            className={`text-[9px] ${
                              validationPassed
                                ? 'text-emerald-400'
                                : candidate.validation_report
                                  ? 'text-red-300'
                                  : 'text-studio-text-dim'
                            }`}
                          >
                            {candidate.validation_report?.result ?? 'unvalidated'}
                          </span>
                        </div>
                      </div>
                      {candidate.reason && (
                        <p className="break-words text-[9px] text-studio-text-dim">
                          Review reason: {candidate.reason}
                        </p>
                      )}
                      {candidate.validation_report && (
                        <details className="text-[9px] text-studio-text-dim">
                          <summary className="cursor-pointer">Validation checks</summary>
                          <ul className="mt-1 flex flex-col gap-1 pl-3">
                            {candidate.validation_report.checks.map(check => (
                              <li key={check.check_id} className="break-words">
                                {check.status}: {check.message}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                      {candidate.status === 'pending' && (
                        <>
                          {!validationPassed && (
                            <p className="text-[9px] text-red-300">
                              Approval is disabled until all required validation checks pass.
                            </p>
                          )}
                          <input
                            value={rejectReason}
                            onChange={event => setRejectReasons(current => ({
                              ...current,
                              [candidate.candidate_id]: event.target.value,
                            }))}
                            aria-label={`Rejection reason for ${candidate.part_id}`}
                            placeholder="Reason required to reject"
                            maxLength={500}
                            disabled={isBusy}
                            className="bg-black/40 border border-studio-border rounded px-2 py-1 text-[10px]"
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => void decideCandidate(candidate, 'approve')}
                              disabled={isBusy || !validationPassed}
                              className="flex-1 rounded border border-studio-border py-1 text-[9px] text-studio-text-dim hover:text-white disabled:opacity-40"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => void decideCandidate(candidate, 'reject')}
                              disabled={isBusy || !rejectReason.trim()}
                              className="flex-1 rounded border border-studio-border py-1 text-[9px] text-studio-text-dim hover:text-red-300 disabled:opacity-40"
                            >
                              Reject
                            </button>
                          </div>
                        </>
                      )}
                    </article>
                  );
                })}
              </>
            )}
            </div>
          </details>
            </div>
          </details>
          <section aria-label="Project files" className="flex flex-col gap-1 rounded border border-studio-border/60 bg-black/20 p-1">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <h3 className="text-[9px] font-bold uppercase text-studio-text-dim">Project files</h3>
                <span
                  title="Images can be opened on the canvas or used to extract a fixed palette. Their image content is not sent to generation; sharing and training are not enabled."
                  role="img"
                  aria-label="Project file guidance"
                  className="text-studio-text-dim"
                >
                  <Info size={11} aria-hidden="true" />
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="text-[9px] text-studio-text-dim">
                  {references.length} {references.length === 1 ? 'file' : 'files'}
                </span>
                <label
                  aria-label="Add project file"
                  title="Add project file"
                  className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded border border-dashed border-studio-border px-1.5 text-[9px] text-studio-text-dim hover:border-studio-accent hover:text-studio-text"
                >
                  <Upload size={11} aria-hidden="true" />
                  Add file
                  <input
                    type="file"
                    accept=".png,.jpg,.jpeg,.webp,.wav,.flac,.ogg,.aiff,.aif"
                    aria-label="Choose project file"
                    disabled={isBusy || isLoadingReferences}
                    className="sr-only"
                    onChange={event => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = '';
                      if (file) void uploadReference(file);
                    }}
                  />
                </label>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              {isLoadingReferences ? (
                <p className="text-[10px] text-studio-text-dim">Loading project files...</p>
              ) : references.length === 0 ? (
                null
              ) : references.map(reference => (
                <article
                  key={reference.id}
                  className="flex min-w-0 items-center gap-2 rounded border border-studio-border/60 bg-black/20 p-1"
                >
                  {reference.media_type === 'image' ? (
                    <img
                      src={referenceContentUrl(reference)}
                      alt=""
                      className="h-12 w-12 shrink-0 rounded bg-black/30 object-contain"
                    />
                  ) : (
                    <Music size={15} className="mx-4 shrink-0 text-studio-accent" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[10px] text-studio-text" title={reference.original_filename}>
                      {reference.original_filename}
                    </p>
                    <p className="text-[9px] text-studio-text-dim">
                      {reference.media_format.toUpperCase()} · {reference.size_bytes.toLocaleString()} bytes
                      {reference.role ? ` · ${reference.role}` : ''}
                      {reference.media_info.duration_seconds
                        ? ` · ${reference.media_info.duration_seconds.toFixed(1)}s`
                        : ''}
                    </p>
                    {reference.media_type === 'image' && (
                      <label className="mt-1 flex items-center gap-1 text-[9px] text-studio-text-dim">
                        Purpose
                        <select
                          value={reference.role ?? ''}
                          onChange={event => {
                            const value = event.currentTarget.value;
                            if (value === '' || isReferenceRole(value)) {
                              void updateReferenceRole(reference, value || null);
                            }
                          }}
                          disabled={isBusy}
                          aria-label={`Purpose for ${reference.original_filename}`}
                          title="Set or clear this image's project purpose"
                          className="studio-native-select max-w-28 rounded px-1 py-0.5 text-[9px] normal-case"
                        >
                          <option value="">Unassigned</option>
                          <option value="style">Style</option>
                          <option value="composition">Composition</option>
                          <option value="subject">Subject</option>
                          <option value="palette">Palette</option>
                        </select>
                      </label>
                    )}
                    {reference.media_type === 'audio' && (
                      <audio
                        controls
                        preload="none"
                        src={referenceContentUrl(reference)}
                        aria-label={`Preview ${reference.original_filename}`}
                        className="mt-1 h-7 w-full max-w-48"
                      />
                    )}
                  </div>
                  <details className="relative shrink-0">
                    <summary
                      aria-label={`File actions for ${reference.original_filename}`}
                      title="File actions"
                      className="flex h-7 w-7 cursor-pointer list-none items-center justify-center rounded text-studio-text-dim hover:bg-studio-hover hover:text-studio-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-accent"
                    >
                      <MoreHorizontal size={14} />
                    </summary>
                    <div
                      role="menu"
                      aria-label={`File actions for ${reference.original_filename}`}
                      className="absolute right-0 top-full z-30 mt-1 flex min-w-40 flex-col rounded border border-studio-border bg-studio-panel p-1 shadow-xl"
                    >
                      {reference.media_type === 'image' && onUseImageReference && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={isBusy}
                          onClick={event => {
                            closeDropdown(event);
                            void handleUseImageReference(reference);
                          }}
                          className="rounded px-2 py-1.5 text-left text-[10px] text-studio-text hover:bg-studio-hover disabled:opacity-40"
                        >
                          Open as tab
                        </button>
                      )}
                      {reference.media_type === 'image' && onExtractImagePalette && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={isBusy}
                          onClick={event => {
                            closeDropdown(event);
                            void handleExtractImagePalette(reference);
                          }}
                          className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-[10px] text-studio-text hover:bg-studio-hover disabled:opacity-40"
                        >
                          <Palette size={12} />
                          Use image palette
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        disabled={isBusy}
                        onClick={event => {
                          closeDropdown(event);
                          void downloadReference(reference);
                        }}
                        className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-[10px] text-studio-text hover:bg-studio-hover disabled:opacity-40"
                      >
                        <Download size={12} />
                        Download file
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={isBusy}
                        onClick={event => {
                          closeDropdown(event);
                          void deleteReference(reference);
                        }}
                        className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-[10px] text-red-300 hover:bg-studio-hover disabled:opacity-40"
                      >
                        <Trash2 size={12} />
                        Delete file
                      </button>
                    </div>
                  </details>
                </article>
              ))}
            </div>
          </section>
        </>
      )}

      {projectsLoadError && (
        <ThemedAlert variant="destructive" className="break-words p-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>Could not load projects: {projectsLoadError}</span>
            <MaterialButton
              size="xs"
              variant="outline"
              disabled={isLoadingProjects}
              loading={isLoadingProjects}
              onClick={retryProjectList}
            >
              Retry
            </MaterialButton>
          </div>
        </ThemedAlert>
      )}
      {status?.tone === 'error'
        ? <ThemedAlert variant="destructive" className="break-words p-2 text-xs">{status.message}</ThemedAlert>
        : status && (
          <p
            role="status"
            className={`break-words text-[9px] ${status.tone === 'success' ? 'text-studio-success' : 'text-studio-text-dim'}`}
          >
            {status.message}
          </p>
        )}
    </div>
  );
};
