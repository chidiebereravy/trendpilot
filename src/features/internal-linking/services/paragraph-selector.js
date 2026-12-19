const STOP_WORDS = new Set([
  "about",
  "after",
  "again",
  "also",
  "among",
  "and",
  "are",
  "because",
  "been",
  "before",
  "being",
  "between",
  "but",
  "can",
  "could",
  "does",
  "during",
  "each",
  "for",
  "from",
  "had",
  "has",
  "have",
  "having",
  "into",
  "its",
  "just",
  "more",
  "most",
  "not",
  "only",
  "other",
  "our",
  "over",
  "same",
  "should",
  "some",
  "such",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "through",
  "under",
  "until",
  "very",
  "was",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "with",
  "would",
  "your",
]);

const TOKEN_PATTERN = /[\p{L}\p{N}]+/gu;

function tokenize(value) {
  if (typeof value !== "string") return new Set();

  return new Set(
    (value.toLocaleLowerCase().match(TOKEN_PATTERN) || []).filter(
      (token) => token.length > 1 && !STOP_WORDS.has(token),
    ),
  );
}

function getCandidateTerms(candidate) {
  return new Set([
    ...tokenize(candidate.title),
    ...tokenize(candidate.focus_keyword),
    ...tokenize(candidate.excerpt),
    ...tokenize(candidate.content_summary),
  ]);
}

function calculateParagraphScore(paragraph, candidateTerms) {
  const paragraphTerms = tokenize(paragraph.text);

  if (paragraphTerms.size === 0 || candidateTerms.size === 0) {
    return 0;
  }

  let matchedTerms = 0;

  for (const term of paragraphTerms) {
    if (candidateTerms.has(term)) matchedTerms += 1;
  }

  const coverage = matchedTerms / paragraphTerms.size;
  const candidateCoverage = matchedTerms / candidateTerms.size;

  return coverage * 6 + candidateCoverage * 4;
}

/**
 * Selects source paragraphs that have the strongest lexical relevance
 * to shortlisted destination articles, then fills remaining slots with
 * other eligible paragraphs so semantic opportunities are not excluded.
 *
 * The original paragraph objects are returned unchanged.
 */
export function selectRelevantSourceParagraphs({
  paragraphs,
  candidates,
  maxParagraphs = 30,
}) {
  if (!Array.isArray(paragraphs) || !Array.isArray(candidates)) {
    throw new TypeError("Paragraphs and candidate articles must be arrays.");
  }

  if (
    !Number.isInteger(maxParagraphs) ||
    maxParagraphs < 1 ||
    maxParagraphs > 100
  ) {
    throw new RangeError("maxParagraphs must be an integer between 1 and 100.");
  }

  if (candidates.length === 0 || paragraphs.length === 0) {
    return [];
  }

  const candidateTermSets = candidates.map(getCandidateTerms);

  const eligible = paragraphs
    .map((paragraph, index) => {
      if (
        !paragraph ||
        typeof paragraph.blockId !== "string" ||
        typeof paragraph.text !== "string" ||
        paragraph.text.trim().length < 40
      ) {
        return null;
      }

      const score = candidateTermSets.reduce(
        (highest, terms) =>
          Math.max(highest, calculateParagraphScore(paragraph, terms)),
        0,
      );

      return { paragraph, index, score };
    })
    .filter(Boolean);

  const ranked = eligible
    .filter((item) => item.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.index - b.index;
    })
    .slice(0, maxParagraphs);

  const selectedBlockIds = new Set(
    ranked.map((item) => item.paragraph.blockId),
  );

  const selected = [...ranked];

  if (selected.length < maxParagraphs) {
    for (const item of eligible) {
      if (selected.length >= maxParagraphs) break;

      if (selectedBlockIds.has(item.paragraph.blockId)) continue;

      selected.push(item);
      selectedBlockIds.add(item.paragraph.blockId);
    }
  }

  return selected
    .sort((a, b) => a.index - b.index)
    .map(({ paragraph }) => paragraph);
}
