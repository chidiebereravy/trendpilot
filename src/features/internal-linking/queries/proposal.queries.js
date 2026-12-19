"use client";

import { useQuery } from "@tanstack/react-query";

import { getInternalLinkProposals } from "@/features/internal-linking/api/proposal.api";
import { internalLinkProposalQueryKeys } from "@/features/internal-linking/queries/proposal.keys";

export function useInternalLinkProposals(filters = {}) {
  return useQuery({
    queryKey: internalLinkProposalQueryKeys.list(filters),
    queryFn: () => getInternalLinkProposals(filters),
    staleTime: 30 * 1000,
    retry: false,
  });
}
