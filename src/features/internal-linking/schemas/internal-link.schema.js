import { z } from "zod";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const internalLinkProposalSchema = z
  .object({
    source_block_id: z
      .string()
      .regex(UUID_PATTERN, "Invalid source paragraph ID."),

    target_article_id: z
      .string()
      .regex(UUID_PATTERN, "Invalid target article ID."),

    anchor_text: z.string().trim().min(1).max(500),

    rationale: z.string().trim().min(1).max(2000),

    confidence: z.number().min(0).max(1),
  })
  .strict();

export const internalLinkProposalsResponseSchema = z
  .object({
    proposals: z.array(internalLinkProposalSchema),
  })
  .strict();

export const internalLinkProposalsJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    proposals: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          source_block_id: {
            type: "string",
          },
          target_article_id: {
            type: "string",
          },
          anchor_text: {
            type: "string",
          },
          rationale: {
            type: "string",
          },
          confidence: {
            type: "number",
          },
        },
        required: [
          "source_block_id",
          "target_article_id",
          "anchor_text",
          "rationale",
          "confidence",
        ],
      },
    },
  },
  required: ["proposals"],
};
