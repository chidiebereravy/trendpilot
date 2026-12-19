import { z } from "zod";

export const internalLinkProposalStatuses = [
  "proposed",
  "approved",
  "applied",
  "rejected",
  "skipped",
  "rolled_back",
];

export const internalLinkProposalIdSchema = z
  .string()
  .uuid("The internal-link proposal identifier is invalid.");

export const rejectInternalLinkProposalSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(1, "A rejection reason is required.")
      .max(2000, "The rejection reason must not exceed 2,000 characters."),
  })
  .strict();

export const internalLinkProposalListFiltersSchema = z.object({
  status: z.enum(internalLinkProposalStatuses).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});
