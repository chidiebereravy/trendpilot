import { z } from "zod";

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
