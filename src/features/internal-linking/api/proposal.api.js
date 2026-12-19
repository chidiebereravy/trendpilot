import api from "@/lib/api/axios";

export async function getInternalLinkProposals(filters = {}) {
  const response = await api.get("/dashboard/internal-links/proposals", {
    params: filters,
  });

  return response.data.data;
}

export async function approveInternalLinkProposal(proposalId) {
  const response = await api.post(
    `/dashboard/internal-links/proposals/${proposalId}/approve`,
  );

  return response.data.data;
}

export async function rejectInternalLinkProposal(proposalId, reason) {
  const response = await api.post(
    `/dashboard/internal-links/proposals/${proposalId}/reject`,
    { reason },
  );

  return response.data.data;
}

export async function applyInternalLinkProposal(proposalId) {
  const response = await api.post(
    `/dashboard/internal-links/proposals/${proposalId}/apply`,
  );

  return response.data.data;
}

export async function rollbackInternalLinkProposal(proposalId) {
  const response = await api.post(
    `/dashboard/internal-links/proposals/${proposalId}/rollback`,
  );

  return response.data.data;
}
