import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { extractEligibleParagraphs } from "./article-content-extractor";
import {
  rankInternalLinkCandidates,
  scoreInternalLinkParagraph,
  tokenizeArticleText,
} from "./candidate-ranker";
import { selectRelevantSourceParagraphs } from "./paragraph-selector";

const PAGE_SIZE = 500;

const ARTICLE_FIELDS =
  "id, title, slug, excerpt, category_id, focus_keyword, status, no_index, published_at";

const CATEGORY_FIELDS = "id, parent_id, name, slug, level, status, description";

const ARTICLE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function fetchAllRows(queryFactory, resourceName) {
  const rows = [];
  let offset = 0;

  while (true) {
    const { data, error } = await queryFactory().range(
      offset,
      offset + PAGE_SIZE - 1,
    );

    if (error) {
      throw new Error(`Failed to retrieve ${resourceName}: ${error.message}`);
    }

    const page = Array.isArray(data) ? data : [];

    rows.push(...page);

    if (page.length < PAGE_SIZE) break;

    offset += PAGE_SIZE;
  }

  return rows;
}

async function fetchSourceSnapshot(supabase, articleId) {
  const { data, error } = await supabase.rpc(
    "get_internal_link_article_snapshot",
    {
      p_article_id: articleId,
    },
  );

  if (error) {
    throw new Error(
      `Failed to retrieve source article snapshot: ${error.message}`,
    );
  }

  if (!Array.isArray(data) || data.length !== 1) {
    throw new Error("The source article snapshot was missing or ambiguous.");
  }

  const snapshot = data[0];

  if (
    snapshot.id !== articleId ||
    typeof snapshot.content_hash !== "string" ||
    !/^[a-f0-9]{64}$/.test(snapshot.content_hash) ||
    !snapshot.content ||
    typeof snapshot.content !== "object"
  ) {
    throw new Error("The source article snapshot is invalid.");
  }

  return snapshot;
}

async function fetchAffiliateBlockIds(supabase, articleId) {
  const { data, error } = await supabase
    .from("affiliate_link_articles")
    .select("block_id")
    .eq("article_id", articleId);

  if (error) {
    throw new Error(
      `Failed to retrieve affiliate placement mappings: ${error.message}`,
    );
  }

  if (!Array.isArray(data)) {
    throw new Error("Affiliate placement mappings could not be verified.");
  }

  const blockIds = new Set();

  for (const row of data) {
    if (!row || typeof row.block_id !== "string" || !row.block_id) {
      throw new Error(
        "An affiliate placement mapping contains an invalid block ID.",
      );
    }

    blockIds.add(row.block_id);
  }

  return blockIds;
}

async function fetchPublishedArticles(supabase) {
  const now = new Date().toISOString();

  return fetchAllRows(
    () =>
      supabase
        .from("articles")
        .select(ARTICLE_FIELDS)
        .eq("status", "published")
        .eq("no_index", false)
        .not("published_at", "is", null)
        .lte("published_at", now)
        .order("id", { ascending: true }),
    "published articles",
  );
}

async function fetchPublishedCategories(supabase) {
  return fetchAllRows(
    () =>
      supabase
        .from("categories")
        .select(CATEGORY_FIELDS)
        .eq("status", "published")
        .order("id", { ascending: true }),
    "published categories",
  );
}

async function addCandidateContentSummaries(
  supabase,
  candidates,
  sourceArticle,
) {
  if (candidates.length === 0) return [];

  const sourceTerms = new Set([
    ...tokenizeArticleText(sourceArticle.title),
    ...tokenizeArticleText(sourceArticle.focus_keyword),
    ...tokenizeArticleText(sourceArticle.excerpt),
  ]);

  const candidateIds = candidates.map((candidate) => candidate.id);

  const [articleResult, placementResult] = await Promise.all([
    supabase.from("articles").select("id, content").in("id", candidateIds),

    supabase
      .from("affiliate_link_articles")
      .select("article_id, block_id")
      .in("article_id", candidateIds),
  ]);

  if (articleResult.error) {
    throw new Error(
      `Failed to retrieve candidate article content: ${articleResult.error.message}`,
    );
  }

  if (placementResult.error) {
    throw new Error(
      `Failed to retrieve candidate affiliate mappings: ${placementResult.error.message}`,
    );
  }

  if (
    !Array.isArray(articleResult.data) ||
    articleResult.data.length !== candidateIds.length ||
    !Array.isArray(placementResult.data)
  ) {
    throw new Error(
      "Candidate content or affiliate mappings could not be verified.",
    );
  }

  const contentById = new Map();

  for (const article of articleResult.data) {
    if (
      !article ||
      typeof article.id !== "string" ||
      !article.content ||
      typeof article.content !== "object"
    ) {
      throw new Error("A candidate article has invalid content.");
    }

    contentById.set(article.id, article.content);
  }

  const affiliateBlocksByArticle = new Map(
    candidateIds.map((id) => [id, new Set()]),
  );

  for (const mapping of placementResult.data) {
    const blockIds = affiliateBlocksByArticle.get(mapping.article_id);

    if (
      !blockIds ||
      typeof mapping.block_id !== "string" ||
      !mapping.block_id
    ) {
      throw new Error("A candidate affiliate placement mapping is invalid.");
    }

    blockIds.add(mapping.block_id);
  }

  return candidates.map((candidate) => {
    const affiliateBlockIds = affiliateBlocksByArticle.get(candidate.id);

    if (!(affiliateBlockIds instanceof Set)) {
      throw new Error(
        "Candidate affiliate placement mappings could not be verified.",
      );
    }

    const paragraphs = extractEligibleParagraphs(
      contentById.get(candidate.id),
      { affiliateBlockIds },
    );

    const relevantTerms = new Set([
      ...sourceTerms,
      ...(candidate.relevanceSignals?.matchedTerms ?? []),
    ]);

    const rankedParagraphs = paragraphs
      .map((paragraph, index) => ({
        paragraph,
        index,
        score: scoreInternalLinkParagraph(paragraph.text, relevantTerms),
      }))
      .filter((item) => item.score > 0)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a.index - b.index;
      })
      .slice(0, 5)
      .sort((a, b) => a.index - b.index);

    let remaining = 1_200;
    const summaryParts = [];

    for (const item of rankedParagraphs) {
      if (remaining <= 0) break;

      const text = item.paragraph.text.trim();

      if (text.length < 40) continue;

      const excerpt = text.slice(0, Math.min(360, remaining));

      summaryParts.push(excerpt);
      remaining -= excerpt.length;
    }

    return {
      ...candidate,
      content_summary: summaryParts.join("\n\n"),
    };
  });
}
export async function getInternalLinkCandidateContext({
  sourceArticleId,
  maxCandidates = 15,
  supabase: suppliedClient,
}) {
  if (
    typeof sourceArticleId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      sourceArticleId,
    )
  ) {
    throw new TypeError("A valid source article ID is required.");
  }

  if (
    !Number.isInteger(maxCandidates) ||
    maxCandidates < 1 ||
    maxCandidates > 50
  ) {
    throw new RangeError("maxCandidates must be an integer between 1 and 50.");
  }

  const supabase = suppliedClient || createSupabaseAdminClient();

  const snapshot = await fetchSourceSnapshot(supabase, sourceArticleId);

  const [affiliateBlockIds, publishedArticles, publishedCategories] =
    await Promise.all([
      fetchAffiliateBlockIds(supabase, sourceArticleId),
      fetchPublishedArticles(supabase),
      fetchPublishedCategories(supabase),
    ]);

  const eligibleParagraphs = extractEligibleParagraphs(snapshot.content, {
    affiliateBlockIds,
  });

  const rankedCandidates = rankInternalLinkCandidates({
    sourceArticle: {
      id: snapshot.id,
      title: snapshot.title,
      excerpt: snapshot.excerpt,
      focus_keyword: snapshot.focus_keyword,
      category_id: snapshot.category_id,
    },
    candidateArticles: publishedArticles,
    categories: publishedCategories,
    maxCandidates,
  });

  const candidates = await addCandidateContentSummaries(
    supabase,
    rankedCandidates,
    {
      title: snapshot.title,
      excerpt: snapshot.excerpt,
      focus_keyword: snapshot.focus_keyword,
    },
  );

  const paragraphs = selectRelevantSourceParagraphs({
    paragraphs: eligibleParagraphs,
    candidates,
    maxParagraphs: 30,
  });

  return {
    sourceArticle: {
      id: snapshot.id,
      title: snapshot.title,
      slug: snapshot.slug,
      excerpt: snapshot.excerpt,
      category_id: snapshot.category_id,
      focus_keyword: snapshot.focus_keyword,
      published_at: snapshot.published_at,
      updated_at: snapshot.updated_at,
      content: snapshot.content,
      content_hash: snapshot.content_hash,
    },
    paragraphs,
    candidates,
    affiliateBlockIds: [...affiliateBlockIds],
  };
}

export async function getInternalLinkIncomingCandidateContext({
  sourceArticleId,
  targetArticleId,
  supabase: suppliedClient,
}) {
  if (
    typeof sourceArticleId !== "string" ||
    !ARTICLE_ID_PATTERN.test(sourceArticleId) ||
    typeof targetArticleId !== "string" ||
    !ARTICLE_ID_PATTERN.test(targetArticleId) ||
    sourceArticleId === targetArticleId
  ) {
    throw new TypeError(
      "Valid, distinct source and target article IDs are required.",
    );
  }

  const supabase = suppliedClient || createSupabaseAdminClient();

  const [sourceSnapshot, targetSnapshot, affiliateBlockIds] = await Promise.all(
    [
      fetchSourceSnapshot(supabase, sourceArticleId),
      fetchSourceSnapshot(supabase, targetArticleId),
      fetchAffiliateBlockIds(supabase, sourceArticleId),
    ],
  );

  const sourceArticle = {
    id: sourceSnapshot.id,
    title: sourceSnapshot.title,
    slug: sourceSnapshot.slug,
    excerpt: sourceSnapshot.excerpt,
    category_id: sourceSnapshot.category_id,
    focus_keyword: sourceSnapshot.focus_keyword,
    published_at: sourceSnapshot.published_at,
    updated_at: sourceSnapshot.updated_at,
    content: sourceSnapshot.content,
    content_hash: sourceSnapshot.content_hash,
  };

  const sourceTerms = tokenizeArticleText(
    [sourceArticle.title, sourceArticle.focus_keyword, sourceArticle.excerpt]
      .filter(Boolean)
      .join(" "),
  );

  const targetTerms = tokenizeArticleText(
    [targetSnapshot.title, targetSnapshot.focus_keyword, targetSnapshot.excerpt]
      .filter(Boolean)
      .join(" "),
  );

  const matchedTerms = [...sourceTerms].filter((term) => targetTerms.has(term));

  // This is deliberately the only destination for this job.
  // The incoming job was already shortlisted before it was enqueued.
  const targetCandidate = {
    id: targetSnapshot.id,
    title: targetSnapshot.title,
    slug: targetSnapshot.slug,
    excerpt: targetSnapshot.excerpt,
    category_id: targetSnapshot.category_id,
    focus_keyword: targetSnapshot.focus_keyword,
    published_at: targetSnapshot.published_at,
    status: "published",
    no_index: false,
    relevanceSignals: {
      taxonomy: null,
      matchedTerms,
    },
  };

  const candidates = await addCandidateContentSummaries(
    supabase,
    [targetCandidate],
    sourceArticle,
  );

  const eligibleParagraphs = extractEligibleParagraphs(sourceSnapshot.content, {
    affiliateBlockIds,
  });

  const paragraphs = selectRelevantSourceParagraphs({
    paragraphs: eligibleParagraphs,
    candidates,
    maxParagraphs: 30,
  });

  return {
    sourceArticle,
    targetArticle: candidates[0],
    candidates,
    paragraphs,
    affiliateBlockIds: [...affiliateBlockIds],
  };
}

export async function getInternalLinkIncomingSourceShortlist({
  targetArticleId,
  maxSources = Number(process.env.INTERNAL_LINK_INCOMING_JOB_LIMIT || 10),
  supabase: suppliedClient,
}) {
  if (
    typeof targetArticleId !== "string" ||
    !ARTICLE_ID_PATTERN.test(targetArticleId)
  ) {
    throw new TypeError("A valid target article ID is required.");
  }

  if (!Number.isInteger(maxSources) || maxSources < 1 || maxSources > 50) {
    throw new RangeError("maxSources must be an integer between 1 and 50.");
  }

  const supabase = suppliedClient || createSupabaseAdminClient();

  const [targetSnapshot, publishedArticles, publishedCategories] =
    await Promise.all([
      fetchSourceSnapshot(supabase, targetArticleId),
      fetchPublishedArticles(supabase),
      fetchPublishedCategories(supabase),
    ]);

  const targetArticle = {
    id: targetSnapshot.id,
    title: targetSnapshot.title,
    slug: targetSnapshot.slug,
    excerpt: targetSnapshot.excerpt,
    category_id: targetSnapshot.category_id,
    focus_keyword: targetSnapshot.focus_keyword,
    published_at: targetSnapshot.published_at,
    status: "published",
    no_index: false,
  };

  const rankedSources = [];

  for (const sourceArticle of publishedArticles) {
    if (sourceArticle.id === targetArticleId) continue;

    const rankedTarget = rankInternalLinkCandidates({
      sourceArticle,
      candidateArticles: [targetArticle],
      categories: publishedCategories,
      maxCandidates: 1,
    })[0];

    if (!rankedTarget) continue;

    rankedSources.push({
      article_id: sourceArticle.id,
      relevance_score: rankedTarget.relevanceScore,
    });
  }

  return rankedSources
    .sort((a, b) => {
      if (b.relevance_score !== a.relevance_score) {
        return b.relevance_score - a.relevance_score;
      }

      return a.article_id.localeCompare(b.article_id);
    })
    .slice(0, maxSources);
}
