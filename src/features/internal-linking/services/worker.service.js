import "server-only";

import { randomUUID } from "node:crypto";

import {
  GeminiProviderError,
  generateInternalLinkProposals,
} from "@/features/internal-linking/providers/gemini.provider";
import {
  getInternalLinkCandidateContext,
  getInternalLinkIncomingCandidateContext,
  getInternalLinkIncomingSourceShortlist,
} from "@/features/internal-linking/services/candidate-retrieval";
import { validateInternalLinkProposals } from "@/features/internal-linking/services/proposal-validator";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const WORKER_ID = `internal-links-${randomUUID()}`;
const LEASE_SECONDS = 300;
const MAX_CANDIDATES = 15;

class LeaseLostError extends Error {
  constructor() {
    super("The internal-link job lease is no longer valid.");
    this.name = "LeaseLostError";
  }
}

class PermanentWorkerError extends Error {
  constructor(message) {
    super(message);
    this.name = "PermanentWorkerError";
  }
}

function getMinimumConfidence() {
  const configured = process.env.INTERNAL_LINK_MIN_CONFIDENCE;

  if (configured === undefined || configured.trim() === "") return 0.8;

  const value = Number(configured);

  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new PermanentWorkerError(
      "INTERNAL_LINK_MIN_CONFIDENCE must be a number between 0 and 1.",
    );
  }

  return value;
}

function getIncomingJobLimit() {
  const configured = process.env.INTERNAL_LINK_INCOMING_JOB_LIMIT;

  if (configured === undefined || configured.trim() === "") return 10;

  const value = Number(configured);

  if (!Number.isInteger(value) || value < 1 || value > 50) {
    throw new PermanentWorkerError(
      "INTERNAL_LINK_INCOMING_JOB_LIMIT must be an integer between 1 and 50.",
    );
  }

  return value;
}

function isRetryableError(error) {
  if (error instanceof GeminiProviderError) return error.retryable;
  if (error instanceof PermanentWorkerError) return false;
  if (error instanceof LeaseLostError) return false;

  let current = error;
  const codes = [];

  for (let depth = 0; current && depth < 4; depth += 1) {
    if (typeof current.code === "string") codes.push(current.code);
    current = current.cause;
  }

  if (
    codes.some(
      (code) =>
        code.startsWith("08") ||
        code.startsWith("40") ||
        code.startsWith("53") ||
        code.startsWith("57") ||
        code.startsWith("58") ||
        [
          "PGRST000",
          "PGRST001",
          "PGRST003",
          "ECONNRESET",
          "ECONNREFUSED",
          "ETIMEDOUT",
          "EAI_AGAIN",
          "ENOTFOUND",
          "EPIPE",
        ].includes(code),
    )
  ) {
    return true;
  }

  if (error?.name === "AbortError") return true;

  if (
    error instanceof TypeError &&
    /fetch failed|network error|socket hang up|connection reset/i.test(
      String(error.message ?? ""),
    )
  ) {
    return true;
  }

  // Unknown errors are permanent by default. This avoids repeatedly
  // retrying deterministic validation, permission, and programming errors.
  return false;
}

function getSafeErrorMessage(error) {
  const message =
    typeof error?.message === "string"
      ? error.message
      : "An unexpected internal-link worker error occurred.";

  const validationIssues = error?.details?.validationIssues;

  if (!Array.isArray(validationIssues) || validationIssues.length === 0) {
    return message.slice(0, 2000);
  }

  const diagnostic = validationIssues
    .slice(0, 10)
    .map((issue) => {
      const path =
        typeof issue.path === "string" && issue.path ? issue.path : "<root>";

      const code = typeof issue.code === "string" ? issue.code : "unknown";

      return `${path}: ${code}`;
    })
    .join("; ");

  return `${message} Validation issues: ${diagnostic}`.slice(0, 2000);
}

async function renewLease(supabase, job) {
  const { data, error } = await supabase.rpc("renew_internal_link_job_lease", {
    p_job_id: job.job_id,
    p_lock_token: job.lock_token,
    p_worker_id: WORKER_ID,
    p_lease_seconds: LEASE_SECONDS,
  });

  if (error || typeof data !== "string" || !Number.isFinite(Date.parse(data))) {
    throw new LeaseLostError();
  }
}

async function persistProposals({ supabase, job, sourceArticle, accepted }) {
  let createdOrReused = 0;

  for (const proposal of accepted) {
    await renewLease(supabase, job);

    const { data, error } = await supabase.rpc(
      "create_internal_link_proposal",
      {
        p_job_id: job.job_id,
        p_lock_token: job.lock_token,
        p_worker_id: WORKER_ID,
        p_source_article_id: proposal.source_article_id,
        p_target_article_id: proposal.target_article_id,
        p_source_block_id: proposal.source_block_id,
        p_anchor_text: proposal.anchor_text,
        p_rationale: proposal.rationale,
        p_confidence: proposal.confidence,
        p_source_content_hash: sourceArticle.content_hash,
      },
    );

    if (error) {
      const failure = new Error(
        `Unable to save an internal-link proposal: ${error.message}`,
      );
      failure.code = error.code;
      failure.cause = error;
      throw failure;
    }

    if (
      typeof data !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        data,
      )
    ) {
      throw new PermanentWorkerError(
        "Proposal creation returned an invalid proposal ID.",
      );
    }

    createdOrReused += 1;
  }

  return createdOrReused;
}

async function generateAndValidate({ sourceArticle, candidates, paragraphs }) {
  if (candidates.length === 0 || paragraphs.length === 0) {
    return { accepted: [], rejected: [] };
  }

  const generated = await generateInternalLinkProposals({
    sourceArticle,
    candidateArticles: candidates,
    paragraphs,
  });

  let validation;

  try {
    validation = validateInternalLinkProposals({
      proposals: generated.proposals,
      paragraphs,
      candidateArticles: candidates,
      sourceArticleId: sourceArticle.id,
      minConfidence: getMinimumConfidence(),
    });
  } catch (error) {
    throw new PermanentWorkerError(
      `Internal-link proposal validation failed: ${error.message}`,
    );
  }

  return validation;
}

async function processSourceJob(supabase, job) {
  const context = await getInternalLinkCandidateContext({
    sourceArticleId: job.article_id,
    maxCandidates: MAX_CANDIDATES,
    supabase,
  });

  await renewLease(supabase, job);

  const validation = await generateAndValidate({
    sourceArticle: context.sourceArticle,
    candidates: context.candidates,
    paragraphs: context.paragraphs,
  });

  const proposalsSaved = await persistProposals({
    supabase,
    job,
    sourceArticle: context.sourceArticle,
    accepted: validation.accepted,
  });

  return {
    proposalsSaved,
    proposalsRejected: validation.rejected.length,
  };
}

async function processIncomingJob(supabase, job) {
  if (!job.target_article_id) {
    throw new PermanentWorkerError(
      "Incoming internal-link job is missing its target article.",
    );
  }

  const context = await getInternalLinkIncomingCandidateContext({
    sourceArticleId: job.article_id,
    targetArticleId: job.target_article_id,
    supabase,
  });

  await renewLease(supabase, job);

  const validation = await generateAndValidate({
    sourceArticle: context.sourceArticle,
    candidates: context.candidates,
    paragraphs: context.paragraphs,
  });

  const proposalsSaved = await persistProposals({
    supabase,
    job,
    sourceArticle: context.sourceArticle,
    accepted: validation.accepted,
  });

  return {
    proposalsSaved,
    proposalsRejected: validation.rejected.length,
  };
}

async function enqueueIncomingJobs(supabase, job) {
  await renewLease(supabase, job);

  const sources = await getInternalLinkIncomingSourceShortlist({
    targetArticleId: job.article_id,
    maxSources: getIncomingJobLimit(),
    supabase,
  });

  await renewLease(supabase, job);

  const { data, error } = await supabase.rpc(
    "enqueue_internal_link_incoming_jobs",
    {
      p_publication_job_id: job.job_id,
      p_lock_token: job.lock_token,
      p_worker_id: WORKER_ID,
      p_source_article_ids: sources.map((source) => source.article_id),
    },
  );

  if (error) {
    const failure = new Error(
      `Unable to enqueue incoming internal-link jobs: ${error.message}`,
    );
    failure.code = error.code;
    failure.cause = error;
    throw failure;
  }

  if (!Number.isInteger(data) || data < 0 || data > sources.length) {
    throw new PermanentWorkerError(
      "Incoming-job enqueue returned an invalid job count.",
    );
  }

  return {
    incomingJobsEnqueued: data,
    incomingSourcesShortlisted: sources.length,
  };
}

async function completeJob(supabase, job) {
  const { data: completed, error } = await supabase.rpc(
    "complete_internal_link_job",
    {
      p_job_id: job.job_id,
      p_lock_token: job.lock_token,
      p_worker_id: WORKER_ID,
    },
  );

  if (error || completed !== true) {
    const failure = new Error(
      error?.message
        ? `Unable to complete internal-link job: ${error.message}`
        : "Unable to confirm internal-link job completion.",
    );

    if (error?.code) failure.code = error.code;
    if (error) failure.cause = error;

    throw failure;
  }
}

async function handleJobFailure(supabase, job, error) {
  if (error instanceof LeaseLostError) {
    return {
      status: "lease_lost",
      message: error.message,
    };
  }

  const message = getSafeErrorMessage(error);

  if (isRetryableError(error)) {
    const { data, error: retryError } = await supabase.rpc(
      "retry_internal_link_job",
      {
        p_job_id: job.job_id,
        p_lock_token: job.lock_token,
        p_worker_id: WORKER_ID,
        p_error_message: message,
      },
    );

    if (retryError) {
      console.error("Internal-link job retry RPC failed:", retryError);
      throw new Error("Unable to schedule an internal-link job retry.");
    }

    if (
      !Array.isArray(data) ||
      data.length !== 1 ||
      !["queued", "failed"].includes(data[0]?.job_status)
    ) {
      console.error(
        "Internal-link job retry RPC returned an invalid response:",
        data,
      );
      throw new Error("Unable to confirm the internal-link job retry status.");
    }

    return {
      status: data[0].job_status,
      message,
    };
  }

  const { data: failed, error: failError } = await supabase.rpc(
    "fail_internal_link_job",
    {
      p_job_id: job.job_id,
      p_lock_token: job.lock_token,
      p_worker_id: WORKER_ID,
      p_error_message: message,
    },
  );

  if (failError || failed !== true) {
    console.error("Internal-link permanent failure RPC failed:", {
      error: failError,
      returned: failed,
    });
    throw new Error("Unable to mark the internal-link job as failed.");
  }

  return {
    status: "failed",
    message,
  };
}

export async function processInternalLinkQueue() {
  // Validate configuration before claiming work so a bad deployment
  // configuration cannot consume queue attempts.
  getMinimumConfidence();
  getIncomingJobLimit();

  const supabase = createSupabaseAdminClient();

  const { data: jobs, error: claimError } = await supabase.rpc(
    "claim_internal_link_jobs",
    {
      p_worker_id: WORKER_ID,
      p_limit: 1,
      p_lease_seconds: LEASE_SECONDS,
    },
  );

  if (claimError) {
    throw new Error(
      `Unable to claim internal-link jobs: ${claimError.message}`,
    );
  }

  const job = Array.isArray(jobs) ? jobs[0] : null;

  if (!job) {
    return {
      success: true,
      processed: false,
      message: "No internal-link jobs are currently available.",
    };
  }

  try {
    await renewLease(supabase, job);

    let result;

    if (job.job_type === "publication" || job.job_type === "backfill") {
      result = await processSourceJob(supabase, job);

      if (job.job_type === "publication") {
        result = {
          ...result,
          ...(await enqueueIncomingJobs(supabase, job)),
        };
      }
    } else if (job.job_type === "incoming") {
      result = await processIncomingJob(supabase, job);
    } else {
      throw new PermanentWorkerError(
        `Unsupported internal-link job type: ${String(job.job_type)}`,
      );
    }

    await renewLease(supabase, job);
    await completeJob(supabase, job);

    return {
      success: true,
      processed: true,
      jobId: job.job_id,
      jobType: job.job_type,
      ...result,
    };
  } catch (error) {
    if (error instanceof LeaseLostError) {
      console.warn("Internal-link worker stopped after losing its lease.", {
        jobId: job.job_id,
      });

      return {
        success: false,
        processed: true,
        jobId: job.job_id,
        status: "lease_lost",
      };
    }

    const providerError = error?.details ? error : error?.cause;

    console.error("Internal-link job processing failed:", {
      jobId: job.job_id,
      jobType: job.job_type,
      code: error?.code ?? null,
      status: providerError?.status ?? null,
      upstreamCode: providerError?.details?.upstreamCode ?? null,
      message: getSafeErrorMessage(error),
      validationIssues: error?.details?.validationIssues ?? null,
    });

    const failure = await handleJobFailure(supabase, job, error);

    return {
      success: false,
      processed: true,
      jobId: job.job_id,
      ...failure,
    };
  }
}
