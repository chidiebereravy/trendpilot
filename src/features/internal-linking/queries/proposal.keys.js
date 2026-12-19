export const internalLinkProposalQueryKeys = {
  all: ["dashboard", "internal-links"],

  lists: () => [...internalLinkProposalQueryKeys.all, "list"],

  list: (filters = {}) => [
    ...internalLinkProposalQueryKeys.lists(),
    filters,
  ],
};
