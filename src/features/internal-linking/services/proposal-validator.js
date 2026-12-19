import { internalLinkProposalsResponseSchema } from "@/features/internal-linking/schemas/internal-link.schema";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function reject(reason, proposal = null) {
  return {
    accepted: false,
    reason,
    proposal,
  };
}

function findExactAnchor(paragraph, anchorText) {
  const firstIndex = paragraph.text.indexOf(anchorText);

  if (firstIndex < 0) return null;

  if (paragraph.text.indexOf(anchorText, firstIndex + 1) !== -1) {
    return null;
  }

  const invalidLinkRange = paragraph.existingLinks.some(
    (link) =>
      !Number.isInteger(link.start) ||
      !Number.isInteger(link.end) ||
      link.start < 0 ||
      link.end <= link.start ||
      link.end > paragraph.text.length,
  );

  if (invalidLinkRange) return null;

  const endIndex = firstIndex + anchorText.length;

  const matchingNode = paragraph.textNodes.find(
    (node) => firstIndex >= node.start && endIndex <= node.end,
  );

  if (!matchingNode) return null;

  if (matchingNode.existingLinks.length > 0) {
    return null;
  }

  const overlapsExistingLink = paragraph.existingLinks.some(
    (link) => firstIndex < link.end && endIndex > link.start,
  );

  if (overlapsExistingLink) return null;

  return {
    start: firstIndex,
    end: endIndex,
  };
}

/**
 * Validates AI-generated proposals against the original source document
 * and the published destination candidate set.
 *
 * minConfidence must be supplied by the caller from application
 * configuration. The returned offsets are JavaScript UTF-16 offsets;
 * they must never be sent to PostgreSQL.
 */
export function validateInternalLinkProposals({
  proposals,
  paragraphs,
  candidateArticles,
  sourceArticleId,
  minConfidence,
}) {
  if (
    !Array.isArray(paragraphs) ||
    !Array.isArray(candidateArticles) ||
    typeof sourceArticleId !== "string" ||
    !UUID_PATTERN.test(sourceArticleId)
  ) {
    throw new Error("Invalid internal-link validation input.");
  }

  if (
    typeof minConfidence !== "number" ||
    !Number.isFinite(minConfidence) ||
    minConfidence < 0 ||
    minConfidence > 1
  ) {
    throw new Error("A valid minimum confidence threshold is required.");
  }

  const parsed = internalLinkProposalsResponseSchema.safeParse({
    proposals,
  });

  if (!parsed.success) {
    throw new Error("AI proposals failed schema validation.");
  }

  const paragraphIds = new Set();

  for (const paragraph of paragraphs) {
    if (
      !paragraph ||
      typeof paragraph.blockId !== "string" ||
      !UUID_PATTERN.test(paragraph.blockId) ||
      typeof paragraph.text !== "string" ||
      !Array.isArray(paragraph.textNodes) ||
      !Array.isArray(paragraph.existingLinks) ||
      paragraphIds.has(paragraph.blockId)
    ) {
      throw new Error("Source paragraphs failed integrity validation.");
    }

    paragraphIds.add(paragraph.blockId);
  }

  const paragraphById = new Map(
    paragraphs.map((paragraph) => [paragraph.blockId, paragraph]),
  );

  const candidateById = new Map(
    candidateArticles.map((article) => [article.id, article]),
  );

  const existingDestinationHrefs = new Set();

  for (const paragraph of paragraphs) {
    for (const link of paragraph.existingLinks ?? []) {
      if (typeof link.href === "string") {
        existingDestinationHrefs.add(link.href);
      }
    }
  }

  const accepted = [];
  const rejected = [];
  const usedBlockIds = new Set();
  const usedTargetIds = new Set();

  for (const proposal of parsed.data.proposals) {
    if (proposal.confidence < minConfidence) {
      rejected.push(
        reject("Confidence is below the configured threshold.", proposal),
      );
      continue;
    }

    const paragraph = paragraphById.get(proposal.source_block_id);

    if (!paragraph) {
      rejected.push(reject("Source paragraph is not eligible.", proposal));
      continue;
    }

    const target = candidateById.get(proposal.target_article_id);

    if (
      !target ||
      target.id === sourceArticleId ||
      target.status !== "published" ||
      target.no_index !== false ||
      !target.published_at ||
      !Number.isFinite(Date.parse(target.published_at)) ||
      Date.parse(target.published_at) > Date.now()
    ) {
      rejected.push(
        reject("Target article is not an eligible candidate.", proposal),
      );
      continue;
    }

    if (
      typeof target.slug !== "string" ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(target.slug)
    ) {
      rejected.push(reject("Target article has an invalid slug.", proposal));
      continue;
    }

    if (usedBlockIds.has(proposal.source_block_id)) {
      rejected.push(
        reject("Source paragraph already has a proposal.", proposal),
      );
      continue;
    }

    if (usedTargetIds.has(proposal.target_article_id)) {
      rejected.push(reject("Target article already has a proposal.", proposal));
      continue;
    }

    const targetHref = `/articles/${target.slug}`;

    if (existingDestinationHrefs.has(targetHref)) {
      rejected.push(
        reject(
          "Target article is already linked from the source article.",
          proposal,
        ),
      );
      continue;
    }

    const anchor = findExactAnchor(paragraph, proposal.anchor_text);

    if (!anchor) {
      rejected.push(
        reject(
          "Anchor is missing, ambiguous, crosses text nodes, or overlaps an existing link.",
          proposal,
        ),
      );
      continue;
    }

    usedBlockIds.add(proposal.source_block_id);
    usedTargetIds.add(proposal.target_article_id);

    accepted.push({
      source_article_id: sourceArticleId,
      target_article_id: target.id,
      source_block_id: proposal.source_block_id,
      anchor_text: proposal.anchor_text,
      rationale: proposal.rationale,
      confidence: proposal.confidence,
      target_href: targetHref,
    });
  }

  return {
    accepted,
    rejected,
  };
}
