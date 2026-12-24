import { useCallback } from 'react';
import * as Y from 'yjs';
import { useStudioStore } from './useStudioStore';
import type { ExtensionProposal } from './extensions/registry';

function isExtensionProposal(value: unknown): value is ExtensionProposal {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'type' in value &&
    typeof value.type === 'string'
  );
}

function getProposalMap(yExperimental: Y.Map<any>): Y.Map<unknown> {
  const proposals = yExperimental.get('proposals');
  if (!(proposals instanceof Y.Map)) {
    throw new Error('The project proposal store is unavailable.');
  }
  return proposals;
}

// Hook for managing isolated worktrees.
export const useWorktree = () => {
  const { yDoc, extensions, featureMaps, yExperimental, yReviewMode } = useStudioStore();

  const isReviewMode = yReviewMode.get('active') as boolean;

  const startReview = useCallback((proposalId: string) => {
    yDoc.transact(() => {
      yReviewMode.set('active', true);
      yExperimental.set('activeProposalId', proposalId);
    });
  }, [yDoc, yReviewMode, yExperimental]);

  const endReview = useCallback(() => {
    yDoc.transact(() => {
      yReviewMode.set('active', false);
      yExperimental.set('activeProposalId', null);
    });
  }, [yDoc, yReviewMode, yExperimental]);

  const commitProposal = useCallback((proposalId: string) => {
    const proposals = getProposalMap(yExperimental);
    const proposal = proposals.get(proposalId);
    if (!isExtensionProposal(proposal)) {
      throw new Error(`Proposal '${proposalId}' is missing or invalid.`);
    }

    yDoc.transact(() => {
      const candidates = proposal.extensionId
        ? extensions.filter(extension => extension.id === proposal.extensionId)
        : extensions;
      const handled = candidates.some(extension =>
        extension.applyProposal?.(proposal, featureMaps[extension.stateKey]) === true,
      );
      if (!handled) {
        throw new Error(`No extension could apply proposal '${proposalId}'.`);
      }

      proposals.delete(proposalId);
      endReview();
    });
  }, [yDoc, extensions, featureMaps, yExperimental, endReview]);

  const discardProposal = useCallback((proposalId: string) => {
    const proposals = getProposalMap(yExperimental);
    
    yDoc.transact(() => {
      proposals.delete(proposalId);
      endReview();
    });
  }, [yDoc, yExperimental, endReview]);

  const createProposal = useCallback((extensionId: string, type: string, data: string) => {
    const extension = extensions.find(item => item.id === extensionId);
    if (!extension?.applyProposal) {
      throw new Error(`Extension '${extensionId}' cannot accept review proposals.`);
    }
    if (!type.trim() || !data) throw new Error('Proposal type and data are required.');

    const proposals = getProposalMap(yExperimental);

    const proposalId = `proposal-${crypto.randomUUID()}`;
    const proposal: ExtensionProposal = {
      extensionId,
      type,
      data,
      confidence: 1,
      timestamp: Date.now(),
      source: 'ai_tool',
    };
    proposals.set(proposalId, proposal);
    return proposalId;
  }, [extensions, yExperimental]);

  return {
    isReviewMode,
    activeProposalId: yExperimental.get('activeProposalId'),
    proposals: yExperimental.get('proposals'),
    startReview,
    endReview,
    commitProposal,
    discardProposal,
    createProposal,
  };
};
