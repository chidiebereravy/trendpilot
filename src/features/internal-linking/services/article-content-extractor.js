const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const EXCLUDED_ANCESTORS = new Set([
  "table",
  "tableRow",
  "tableHeader",
  "tableCell",
  "faqSection",
]);

function collectParagraphs(node, results, ancestors = []) {
  if (!node || typeof node !== "object") return;

  if (node.type === "paragraph") {
    const blockId = node.attrs?.id;

    if (
      typeof blockId === "string" &&
      UUID_PATTERN.test(blockId) &&
      !ancestors.some((type) => EXCLUDED_ANCESTORS.has(type))
    ) {
      results.push(node);
    }

    return;
  }

  if (!Array.isArray(node.content)) return;

  const nextAncestors = [...ancestors, node.type];

  for (const child of node.content) {
    collectParagraphs(child, results, nextAncestors);
  }
}

function extractParagraphText(paragraph) {
  const textNodes = [];
  const existingLinks = [];
  let text = "";
  let offset = 0;

  for (const node of paragraph.content ?? []) {
    if (node.type !== "text" || typeof node.text !== "string") {
      continue;
    }

    const start = offset;
    const end = start + node.text.length;

    const links = (node.marks ?? [])
      .filter((mark) => mark.type === "link")
      .map((mark) => mark.attrs?.href)
      .filter((href) => typeof href === "string");

    textNodes.push({
      text: node.text,
      start,
      end,
      marks: node.marks ?? [],
      existingLinks: links,
    });

    for (const href of links) {
      existingLinks.push({
        href,
        start,
        end,
      });
    }

    text += node.text;
    offset = end;
  }

  return {
    text,
    textNodes,
    existingLinks,
  };
}

/**
 * Read-only extraction of eligible TipTap paragraphs.
 *
 * affiliateBlockIds must be a Set of block IDs obtained from
 * affiliate_link_articles for the source article.
 *
 * This function never modifies or normalizes the document.
 */
export function extractEligibleParagraphs(
  document,
  { affiliateBlockIds = new Set() } = {},
) {
  if (
    !document ||
    document.type !== "doc" ||
    document.version !== 2 ||
    !Array.isArray(document.content)
  ) {
    throw new Error("Unsupported article document format.");
  }

  if (!(affiliateBlockIds instanceof Set)) {
    throw new Error("Affiliate block IDs must be supplied as a Set.");
  }

  const paragraphs = [];

  for (const node of document.content) {
    collectParagraphs(node, paragraphs);
  }

  return paragraphs.flatMap((paragraph) => {
    const blockId = paragraph.attrs.id;

    if (affiliateBlockIds.has(blockId)) {
      return [];
    }

    const extracted = extractParagraphText(paragraph);
    const normalizedText = extracted.text.trim();

    if (!normalizedText) return [];

    return [
      {
        blockId,
        text: extracted.text,
        textNodes: extracted.textNodes,
        existingLinks: extracted.existingLinks,
        wordCount: normalizedText.split(/\s+/).length,
      },
    ];
  });
}
