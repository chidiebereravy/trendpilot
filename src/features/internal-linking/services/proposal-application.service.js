import "server-only";

import { revalidatePath } from "next/cache";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { extractEligibleParagraphs } from "./article-content-extractor";

function assertUuid(value, label) {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  ) {
    throwProposalConflict(`${label} is invalid.`);
  }
}

function getSingleRpcRow(data, label) {
  if (!Array.isArray(data) || data.length !== 1 || !data[0]) {
    throwProposalConflict(`${label} returned an unexpected result.`);
  }

  return data[0];
}

function throwRpcError(message, error, operation) {
  if (!error) return;

  console.error("[Internal Linking] RPC operation failed:", {
    operation,
    message: error?.message,
    code: error?.code,
    details: error?.details,
    hint: error?.hint,
  });

  const wrappedError = new Error(message, { cause: error });
  wrappedError.code = error?.code;
  wrappedError.details = error?.details;
  wrappedError.hint = error?.hint;

  throw wrappedError;
}

function throwProposalConflict(message) {
  const error = new Error(message);
  error.code = "P0001";
  throw error;
}

async function getProposalContext(supabase, proposalId) {
  const { data, error } = await supabase.rpc(
    "get_internal_link_proposal_application_context",
    { p_proposal_id: proposalId },
  );

  throwRpcError(
    "Unable to load proposal context.",
    error,
    "get_internal_link_proposal_application_context",
  );

  return getSingleRpcRow(data, "Proposal context");
}

async function getArticleSnapshot(supabase, articleId) {
  const { data, error } = await supabase.rpc(
    "get_internal_link_article_snapshot",
    { p_article_id: articleId },
  );

  throwRpcError(
    "Unable to load the source article.",
    error,
    "get_internal_link_article_snapshot",
  );

  return getSingleRpcRow(data, "Article snapshot");
}

function buildLinkedParagraph(
  paragraph,
  { anchorStart, anchorEnd, anchorText, targetHref },
) {
  if (
    !paragraph ||
    paragraph.type !== "paragraph" ||
    !Array.isArray(paragraph.content)
  ) {
    throwProposalConflict("The approved source paragraph is invalid.");
  }

  if (
    !Number.isInteger(anchorStart) ||
    !Number.isInteger(anchorEnd) ||
    anchorStart < 0 ||
    anchorEnd <= anchorStart ||
    typeof anchorText !== "string" ||
    anchorText.length === 0 ||
    typeof targetHref !== "string" ||
    targetHref.length === 0
  ) {
    throw new Error("The approved anchor details are invalid.");
  }

  let offset = 0;
  let matchCount = 0;

  const nextContent = paragraph.content.flatMap((node) => {
    if (node?.type !== "text") {
      return [node];
    }

    if (typeof node.text !== "string") {
      throwProposalConflict(
        "The source paragraph contains an invalid text node.",
      );
    }

    const characters = Array.from(node.text);
    const nodeLength = characters.length;
    const nodeStart = offset;
    const nodeEnd = nodeStart + nodeLength;

    offset = nodeEnd;

    if (
      anchorStart < nodeStart ||
      anchorEnd > nodeEnd ||
      anchorStart >= nodeEnd
    ) {
      return [node];
    }

    matchCount += 1;

    if (matchCount !== 1) {
      throwProposalConflict("The approved anchor matches multiple text nodes.");
    }

    const localStart = anchorStart - nodeStart;
    const localEnd = anchorEnd - nodeStart;

    const prefix = characters.slice(0, localStart).join("");
    const anchor = characters.slice(localStart, localEnd).join("");
    const suffix = characters.slice(localEnd).join("");

    if (anchor !== anchorText) {
      throwProposalConflict(
        "The approved anchor no longer matches its source text.",
      );
    }

    const existingMarks = Array.isArray(node.marks) ? node.marks : [];

    if (existingMarks.some((mark) => mark?.type === "link")) {
      throwProposalConflict("The approved anchor already contains a link.");
    }

    const linkedNode = {
      ...node,
      text: anchor,
      marks: [
        ...existingMarks,
        {
          type: "link",
          attrs: {
            href: targetHref,
            target: "_blank",
            rel: "noopener noreferrer",
            class: null,
            title: null,
          },
        },
      ],
    };

    return [
      ...(prefix ? [{ ...node, text: prefix }] : []),
      linkedNode,
      ...(suffix ? [{ ...node, text: suffix }] : []),
    ];
  });

  if (matchCount !== 1) {
    throwProposalConflict(
      "The approved anchor must exist in exactly one original text node.",
    );
  }

  return {
    ...paragraph,
    content: nextContent,
  };
}

function buildUpdatedDocument(document, proposal) {
  if (
    !document ||
    document.type !== "doc" ||
    !Array.isArray(document.content)
  ) {
    throwProposalConflict("The source article document is invalid.");
  }

  const eligibleParagraphs = extractEligibleParagraphs(document);
  const matchingParagraphs = eligibleParagraphs.filter(
    (paragraph) => paragraph.blockId === proposal.source_block_id,
  );

  if (matchingParagraphs.length !== 1) {
    throwProposalConflict(
      "The approved source paragraph is missing or is no longer eligible.",
    );
  }

  let replacementCount = 0;

  function replaceParagraph(node) {
    if (!node || typeof node !== "object") {
      return node;
    }

    if (
      node.type === "paragraph" &&
      node.attrs?.id === proposal.source_block_id
    ) {
      replacementCount += 1;

      if (replacementCount !== 1) {
        throwProposalConflict("The source paragraph ID is not unique.");
      }

      return buildLinkedParagraph(node, {
        anchorStart: proposal.anchor_start,
        anchorEnd: proposal.anchor_end,
        anchorText: proposal.anchor_text,
        targetHref: proposal.target_href,
      });
    }

    if (!Array.isArray(node.content)) {
      return node;
    }

    return {
      ...node,
      content: node.content.map(replaceParagraph),
    };
  }

  const updatedDocument = replaceParagraph(document);

  if (replacementCount !== 1) {
    throwProposalConflict("Unable to locate the approved source paragraph.");
  }

  return updatedDocument;
}

function validateApplicationRecords(proposal, article) {
  assertUuid(proposal.source_article_id, "Source article ID");
  assertUuid(proposal.target_article_id, "Target article ID");

  if (proposal.source_article_id === proposal.target_article_id) {
    throwProposalConflict("An article cannot link to itself.");
  }

  if (
    typeof article.slug !== "string" ||
    article.slug.length === 0 ||
    typeof article.content_hash !== "string" ||
    article.content_hash.length === 0
  ) {
    throwProposalConflict("The source article snapshot is incomplete.");
  }

  if (!article.content || typeof article.content !== "object") {
    throwProposalConflict("The source article content is unavailable.");
  }
}

export async function applyInternalLinkProposal(proposalId) {
  assertUuid(proposalId, "Proposal ID");

  const supabase = createSupabaseAdminClient();
  const proposal = await getProposalContext(supabase, proposalId);

  if (proposal.status === "applied") {
    return {
      proposalId,
      status: "already_applied",
    };
  }

  if (proposal.status !== "approved") {
    throwProposalConflict("Only approved proposals can be applied.");
  }

  const article = await getArticleSnapshot(
    supabase,
    proposal.source_article_id,
  );

  validateApplicationRecords(proposal, article);

  const updatedContent = buildUpdatedDocument(article.content, proposal);

  const { data, error } = await supabase.rpc(
    "apply_approved_internal_link_proposal",
    {
      p_proposal_id: proposalId,
      p_expected_content_hash: article.content_hash,
      p_new_content: updatedContent,
    },
  );

  throwRpcError(
    "Unable to apply the approved link.",
    error,
    "apply_approved_internal_link_proposal",
  );

  if (data !== proposalId) {
    throwProposalConflict(
      "The application RPC returned an unexpected proposal ID.",
    );
  }

  revalidatePath(`/articles/${article.slug}`);

  return {
    proposalId,
    status: "applied",
  };
}

export async function rollbackInternalLinkProposal(proposalId) {
  assertUuid(proposalId, "Proposal ID");

  const supabase = createSupabaseAdminClient();
  const proposal = await getProposalContext(supabase, proposalId);

  if (proposal.status !== "applied") {
    throwProposalConflict("Only applied proposals can be rolled back.");
  }

  const article = await getArticleSnapshot(
    supabase,
    proposal.source_article_id,
  );

  validateApplicationRecords(proposal, article);

  const { data, error } = await supabase.rpc(
    "rollback_applied_internal_link_proposal",
    {
      p_proposal_id: proposalId,
      p_expected_content_hash: article.content_hash,
    },
  );

  if (error) {
    throwRpcError("Unable to roll back the applied link.", error);
  }

  if (data !== proposalId) {
    throwProposalConflict(
      "The rollback RPC returned an unexpected proposal ID.",
    );
  }

  revalidatePath(`/articles/${article.slug}`);

  return {
    proposalId,
    status: "rolled_back",
  };
}
