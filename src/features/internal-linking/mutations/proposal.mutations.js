"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  approveInternalLinkProposal,
  rejectInternalLinkProposal,
  applyInternalLinkProposal,
  rollbackInternalLinkProposal,
} from "@/features/internal-linking/api/proposal.api";

import { internalLinkProposalQueryKeys } from "@/features/internal-linking/queries/proposal.keys";

function useProposalReviewMutation(mutationFn) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn,

    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: internalLinkProposalQueryKeys.lists(),
      });
    },
  });
}

export function useApproveInternalLinkProposal() {
  return useProposalReviewMutation(approveInternalLinkProposal);
}

export function useRejectInternalLinkProposal() {
  return useProposalReviewMutation(({ proposalId, reason }) =>
    rejectInternalLinkProposal(proposalId, reason),
  );
}

export function useApplyInternalLinkProposal() {
  return useProposalReviewMutation(applyInternalLinkProposal);
}

export function useRollbackInternalLinkProposal() {
  return useProposalReviewMutation(rollbackInternalLinkProposal);
}
