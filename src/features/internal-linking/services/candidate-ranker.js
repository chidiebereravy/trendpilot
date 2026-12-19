const STOP_WORDS = new Set([
  "a",
  "about",
  "above",
  "after",
  "again",
  "against",
  "all",
  "also",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "because",
  "been",
  "before",
  "being",
  "below",
  "between",
  "both",
  "but",
  "by",
  "can",
  "could",
  "did",
  "do",
  "does",
  "doing",
  "down",
  "during",
  "each",
  "few",
  "for",
  "from",
  "further",
  "had",
  "has",
  "have",
  "having",
  "he",
  "her",
  "here",
  "hers",
  "him",
  "his",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "itself",
  "just",
  "more",
  "most",
  "my",
  "no",
  "nor",
  "not",
  "now",
  "of",
  "off",
  "on",
  "once",
  "only",
  "or",
  "other",
  "our",
  "out",
  "over",
  "own",
  "same",
  "she",
  "should",
  "so",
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
  "to",
  "too",
  "under",
  "until",
  "up",
  "very",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "who",
  "whom",
  "why",
  "will",
  "with",
  "would",
  "you",
  "your",
]);

const TOKEN_PATTERN = /[\p{L}\p{N}]+/gu;

function getString(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function tokenizeArticleText(value) {
  const normalized = getString(value).toLocaleLowerCase();
  const matches = normalized.match(TOKEN_PATTERN) || [];

  return new Set(
    matches.filter((token) => token.length > 1 && !STOP_WORDS.has(token)),
  );
}

export function scoreInternalLinkParagraph(text, relevantTerms) {
  if (!(relevantTerms instanceof Set) || relevantTerms.size === 0) {
    return 0;
  }

  const paragraphTerms = tokenizeArticleText(text);

  if (paragraphTerms.size === 0) return 0;

  const matched = [...paragraphTerms].filter((term) => relevantTerms.has(term));

  if (matched.length === 0) return 0;

  const coverage = matched.length / paragraphTerms.size;
  const relevance = matched.length / relevantTerms.size;

  return Number((coverage * 6 + relevance * 4).toFixed(4));
}

function getArticleTerms(article) {
  return {
    title: tokenizeArticleText(article.title),
    focusKeyword: tokenizeArticleText(article.focus_keyword),
    excerpt: tokenizeArticleText(article.excerpt),
  };
}

function getCategoryPath(categoryId, categoryMap) {
  if (!categoryId || !categoryMap.has(categoryId)) return null;

  const micro = categoryMap.get(categoryId);

  if (
    micro.level !== "micro" ||
    micro.status !== "published" ||
    !micro.parent_id
  ) {
    return null;
  }

  const subcategory = categoryMap.get(micro.parent_id);

  if (
    !subcategory ||
    subcategory.level !== "subcategory" ||
    subcategory.status !== "published" ||
    !subcategory.parent_id
  ) {
    return null;
  }

  const broad = categoryMap.get(subcategory.parent_id);

  if (
    !broad ||
    broad.level !== "broad" ||
    broad.status !== "published" ||
    broad.parent_id !== null
  ) {
    return null;
  }

  return {
    micro,
    subcategory,
    broad,
  };
}

function getTaxonomyScore(sourcePath, candidatePath) {
  if (sourcePath.micro.id === candidatePath.micro.id) {
    return {
      score: 12,
      signal: "same_micro_niche",
    };
  }

  if (sourcePath.subcategory.id === candidatePath.subcategory.id) {
    return {
      score: 8,
      signal: "same_subcategory",
    };
  }

  if (sourcePath.broad.id === candidatePath.broad.id) {
    return {
      score: 4,
      signal: "same_broad_niche",
    };
  }

  return {
    score: 0,
    signal: null,
  };
}

function getOverlapScore(sourceTerms, candidateTerms) {
  if (sourceTerms.size === 0 || candidateTerms.size === 0) {
    return {
      score: 0,
      matchedTerms: [],
    };
  }

  const matchedTerms = [...sourceTerms].filter((term) =>
    candidateTerms.has(term),
  );

  if (matchedTerms.length === 0) {
    return {
      score: 0,
      matchedTerms: [],
    };
  }

  const coverage = matchedTerms.length / sourceTerms.size;
  const precision = matchedTerms.length / candidateTerms.size;
  const jaccard =
    matchedTerms.length /
    (sourceTerms.size + candidateTerms.size - matchedTerms.length);

  return {
    score: coverage * 5 + precision * 3 + jaccard * 4,
    matchedTerms,
  };
}

function getTextRelevance(sourceArticle, candidateArticle) {
  const source = getArticleTerms(sourceArticle);
  const candidate = getArticleTerms(candidateArticle);

  const focusKeywordOverlap = getOverlapScore(
    source.focusKeyword,
    new Set([
      ...candidate.focusKeyword,
      ...candidate.title,
      ...candidate.excerpt,
    ]),
  );

  const titleOverlap = getOverlapScore(
    source.title,
    new Set([...candidate.title, ...candidate.focusKeyword]),
  );

  const excerptOverlap = getOverlapScore(
    new Set([...source.title, ...source.focusKeyword]),
    candidate.excerpt,
  );

  const candidateTitleOverlap = getOverlapScore(
    source.excerpt,
    candidate.title,
  );

  return {
    score:
      focusKeywordOverlap.score * 1.5 +
      titleOverlap.score * 1.25 +
      excerptOverlap.score +
      candidateTitleOverlap.score * 0.5,
    matchedTerms: [
      ...new Set([
        ...focusKeywordOverlap.matchedTerms,
        ...titleOverlap.matchedTerms,
        ...excerptOverlap.matchedTerms,
        ...candidateTitleOverlap.matchedTerms,
      ]),
    ],
  };
}

export function rankInternalLinkCandidates({
  sourceArticle,
  candidateArticles,
  categories,
  maxCandidates = 15,
}) {
  if (
    !sourceArticle ||
    typeof sourceArticle !== "object" ||
    !Array.isArray(candidateArticles) ||
    !Array.isArray(categories)
  ) {
    throw new TypeError(
      "A source article, candidate article array, and category array are required.",
    );
  }

  if (
    !Number.isInteger(maxCandidates) ||
    maxCandidates < 1 ||
    maxCandidates > 50
  ) {
    throw new RangeError("maxCandidates must be an integer between 1 and 50.");
  }

  if (!getString(sourceArticle.id)) {
    throw new TypeError("The source article must have an ID.");
  }

  const categoryMap = new Map(
    categories
      .filter(
        (category) =>
          category &&
          typeof category.id === "string" &&
          typeof category.level === "string",
      )
      .map((category) => [category.id, category]),
  );

  const sourcePath = getCategoryPath(sourceArticle.category_id, categoryMap);

  if (!sourcePath) {
    throw new Error(
      "The source article does not have a complete published category path.",
    );
  }

  const ranked = [];
  const seenIds = new Set();

  for (const candidate of candidateArticles) {
    if (
      !candidate ||
      typeof candidate !== "object" ||
      typeof candidate.id !== "string" ||
      !candidate.id ||
      candidate.id === sourceArticle.id ||
      seenIds.has(candidate.id)
    ) {
      continue;
    }

    seenIds.add(candidate.id);

    if (candidate.status !== undefined && candidate.status !== "published") {
      continue;
    }

    if (candidate.no_index === true) {
      continue;
    }

    const candidatePath = getCategoryPath(candidate.category_id, categoryMap);

    if (!candidatePath) continue;

    const taxonomy = getTaxonomyScore(sourcePath, candidatePath);

    const textRelevance = getTextRelevance(sourceArticle, candidate);

    const score = taxonomy.score + textRelevance.score;

    if (score <= 0) continue;

    ranked.push({
      ...candidate,
      relevanceScore: Number(score.toFixed(4)),
      relevanceSignals: {
        taxonomy: taxonomy.signal,
        matchedTerms: textRelevance.matchedTerms,
      },
      categoryName: candidatePath.micro.name,
      categoryPath: [
        candidatePath.broad.name,
        candidatePath.subcategory.name,
        candidatePath.micro.name,
      ],
    });
  }

  return ranked
    .sort((a, b) => {
      if (b.relevanceScore !== a.relevanceScore) {
        return b.relevanceScore - a.relevanceScore;
      }

      return a.id.localeCompare(b.id);
    })
    .slice(0, maxCandidates);
}
