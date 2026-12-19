"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock3,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  X,
  XCircle,
} from "lucide-react";

import { useInternalLinkProposals } from "@/features/internal-linking/queries/proposal.queries";
import {
  useApproveInternalLinkProposal,
  useApplyInternalLinkProposal,
  useRejectInternalLinkProposal,
  useRollbackInternalLinkProposal,
} from "@/features/internal-linking/mutations/proposal.mutations";

const PAGE_SIZE = 10;

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "proposed", label: "Proposed" },
  { value: "approved", label: "Approved" },
  { value: "applied", label: "Applied" },
  { value: "rejected", label: "Rejected" },
  { value: "skipped", label: "Skipped" },
  { value: "rolled_back", label: "Rolled back" },
];

const STATUS_STYLES = {
  proposed: "border-amber-200 bg-amber-50 text-amber-800",
  approved: "border-blue-200 bg-blue-50 text-blue-800",
  applied: "border-emerald-200 bg-emerald-50 text-emerald-800",
  rejected: "border-rose-200 bg-rose-50 text-rose-800",
  skipped: "border-slate-200 bg-slate-100 text-slate-600",
  rolled_back: "border-violet-200 bg-violet-50 text-violet-800",
};

function humanize(value) {
  return String(value || "")
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatDate(value) {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function getErrorMessage(error) {
  return (
    error?.response?.data?.message ||
    error?.message ||
    "Something went wrong. Please try again."
  );
}

function StatusBadge({ status }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${
        STATUS_STYLES[status] || "border-slate-200 bg-slate-50 text-slate-600"
      }`}
    >
      {humanize(status)}
    </span>
  );
}

function ArticleReference({ title, slug, label }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
        {label}
      </p>
      {slug ? (
        <a
          href={`/articles/${encodeURIComponent(slug)}`}
          target="_blank"
          rel="noreferrer"
          className="mt-1 inline-flex max-w-full items-start gap-1 text-sm leading-6 font-semibold text-[#14243d] hover:text-[#9a7540] hover:underline"
        >
          <span className="break-words">{title || slug}</span>
          <ExternalLink className="mt-1 h-3.5 w-3.5 shrink-0" />
        </a>
      ) : (
        <p className="mt-1 text-sm font-semibold break-words text-[#14243d]">
          {title || "Article unavailable"}
        </p>
      )}
    </div>
  );
}

function RejectDialog({
  proposal,
  reason,
  setReason,
  onClose,
  onSubmit,
  isPending,
}) {
  if (!proposal) return null;

  const trimmedReason = reason.trim();

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/50 p-4 sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isPending) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="reject-proposal-title"
        className="my-auto w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        <header className="flex items-start justify-between gap-4 border-b border-slate-100 p-5 sm:p-6">
          <div>
            <h2
              id="reject-proposal-title"
              className="text-lg font-semibold text-[#14243d]"
            >
              Reject link proposal
            </h2>
            <p className="mt-1 text-sm leading-6 text-slate-500">
              Provide a reason for rejecting this proposed internal link.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isPending}
            aria-label="Close rejection dialog"
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (trimmedReason) onSubmit();
          }}
          className="space-y-4 p-5 sm:p-6"
        >
          <div>
            <label
              htmlFor="proposal-rejection-reason"
              className="mb-2 block text-sm font-semibold text-slate-700"
            >
              Rejection reason
            </label>
            <textarea
              id="proposal-rejection-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={2000}
              rows={5}
              required
              disabled={isPending}
              placeholder="Explain why this link should not be included..."
              className="w-full rounded-xl border border-slate-300 px-3 py-3 text-sm text-slate-800 transition outline-none focus:border-[#b99658] focus:ring-2 focus:ring-[#b99658]/20 disabled:bg-slate-50"
            />
            <p className="mt-1 text-right text-xs text-slate-400">
              {reason.length}/2,000
            </p>
          </div>

          <div className="flex flex-col-reverse justify-end gap-2 sm:flex-row">
            <button
              type="button"
              onClick={onClose}
              disabled={isPending}
              className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!trimmedReason || isPending}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isPending && <LoaderCircle className="h-4 w-4 animate-spin" />}
              Reject proposal
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

function ProposalCard({
  proposal,
  onApprove,
  onReject,
  onApply,
  onRollback,
  isBusy,
}) {
  const status = proposal.status;

  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={status} />
          <span className="text-xs text-slate-400">
            Created {formatDate(proposal.createdAt)}
          </span>
        </div>

        {proposal.confidence !== null && proposal.confidence !== undefined && (
          <span className="text-xs font-medium text-slate-500">
            Confidence: {String(proposal.confidence)}
          </span>
        )}
      </div>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <ArticleReference
          label="Source article"
          title={proposal.sourceArticleTitle}
          slug={proposal.sourceArticleSlug}
        />
        <ArticleReference
          label="Target article"
          title={proposal.targetArticleTitle}
          slug={proposal.targetArticleSlug}
        />
      </div>

      <div className="mt-5 grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
            Anchor text
          </p>
          <p className="mt-1 text-sm font-semibold break-words text-[#14243d]">
            {proposal.anchorText || "—"}
          </p>
        </div>

        <div className="min-w-0">
          <p className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
            Target URL
          </p>
          <p className="mt-1 font-mono text-xs break-all text-slate-600">
            {proposal.targetHref || "—"}
          </p>
        </div>
      </div>

      {proposal.rationale && (
        <div className="mt-4 rounded-xl bg-slate-50 p-4">
          <p className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
            Rationale
          </p>
          <p className="mt-2 text-sm leading-6 whitespace-pre-wrap text-slate-700">
            {proposal.rationale}
          </p>
        </div>
      )}

      {(proposal.appliedAt || proposal.rolledBackAt) && (
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-500">
          {proposal.appliedAt && (
            <span>Applied: {formatDate(proposal.appliedAt)}</span>
          )}
          {proposal.rolledBackAt && (
            <span>Rolled back: {formatDate(proposal.rolledBackAt)}</span>
          )}
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-5">
        {status === "proposed" && (
          <>
            <button
              type="button"
              onClick={() => onApprove(proposal)}
              disabled={isBusy}
              className="inline-flex items-center gap-2 rounded-xl bg-[#14243d] px-3.5 py-2.5 text-sm font-semibold text-white hover:bg-[#203a60] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Check className="h-4 w-4" />
              Approve
            </button>
            <button
              type="button"
              onClick={() => onReject(proposal)}
              disabled={isBusy}
              className="inline-flex items-center gap-2 rounded-xl border border-rose-200 px-3.5 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <XCircle className="h-4 w-4" />
              Reject
            </button>
          </>
        )}

        {status === "approved" && (
          <button
            type="button"
            onClick={() => onApply(proposal)}
            disabled={isBusy}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-3.5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            Apply link
          </button>
        )}

        {status === "applied" && (
          <button
            type="button"
            onClick={() => onRollback(proposal)}
            disabled={isBusy}
            className="inline-flex items-center gap-2 rounded-xl border border-violet-200 px-3.5 py-2.5 text-sm font-semibold text-violet-700 hover:bg-violet-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RotateCcw className="h-4 w-4" />
            Roll back
          </button>
        )}

        {status !== "proposed" &&
          status !== "approved" &&
          status !== "applied" && (
            <span className="text-xs text-slate-400">
              No further review actions are available.
            </span>
          )}
      </div>
    </article>
  );
}

export default function InternalLinkProposalsDashboard() {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [rejectingProposal, setRejectingProposal] = useState(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  const filters = useMemo(
    () => ({
      ...(status ? { status } : {}),
      page,
      pageSize: PAGE_SIZE,
    }),
    [status, page],
  );

  const proposalsQuery = useInternalLinkProposals(filters);

  const approveMutation = useApproveInternalLinkProposal();
  const rejectMutation = useRejectInternalLinkProposal();
  const applyMutation = useApplyInternalLinkProposal();
  const rollbackMutation = useRollbackInternalLinkProposal();

  const isBusy =
    approveMutation.isPending ||
    rejectMutation.isPending ||
    applyMutation.isPending ||
    rollbackMutation.isPending;

  const items = proposalsQuery.data?.items || [];
  const pagination = proposalsQuery.data?.pagination;
  const total = pagination?.total ?? 0;
  const totalPages = Math.max(1, pagination?.totalPages ?? 1);

  function clearFeedback() {
    setNotice("");
    setActionError("");
  }

  async function performAction(action, successMessage) {
    clearFeedback();

    try {
      await action();
      setNotice(successMessage);
    } catch (error) {
      setActionError(getErrorMessage(error));
    }
  }

  function approveProposal(proposal) {
    if (
      !window.confirm(
        `Approve the proposed link from "${proposal.sourceArticleTitle}" to "${proposal.targetArticleTitle}"?`,
      )
    ) {
      return;
    }

    return performAction(
      () => approveMutation.mutateAsync(proposal.id),
      "The proposal was approved.",
    );
  }

  function openRejectDialog(proposal) {
    clearFeedback();
    setRejectionReason("");
    setRejectingProposal(proposal);
  }

  async function submitRejection() {
    if (!rejectingProposal || !rejectionReason.trim()) return;

    clearFeedback();

    try {
      await rejectMutation.mutateAsync({
        proposalId: rejectingProposal.id,
        reason: rejectionReason.trim(),
      });

      setNotice("The proposal was rejected.");
      setRejectingProposal(null);
      setRejectionReason("");
    } catch (error) {
      setActionError(getErrorMessage(error));
    }
  }

  function applyProposal(proposal) {
    if (
      !window.confirm(
        `Apply this approved link to "${proposal.sourceArticleTitle}"? This will update the published article content.`,
      )
    ) {
      return;
    }

    return performAction(
      () => applyMutation.mutateAsync(proposal.id),
      "The application request completed. The proposal list has been refreshed.",
    );
  }

  function rollbackProposal(proposal) {
    if (
      !window.confirm(
        `Roll back this link in "${proposal.sourceArticleTitle}"? The rollback will only succeed if the relevant article content still passes the integrity checks.`,
      )
    ) {
      return;
    }

    return performAction(
      () => rollbackMutation.mutateAsync(proposal.id),
      "The rollback request completed. The proposal list has been refreshed.",
    );
  }

  function changeStatus(nextStatus) {
    setStatus(nextStatus);
    setPage(1);
    clearFeedback();
  }

  return (
    <div className="space-y-6">
      <header className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
        <p className="text-xs font-bold tracking-[0.18em] text-[#a17b43] uppercase">
          Content intelligence
        </p>
        <div className="mt-2 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#14243d] sm:text-3xl">
              Internal link proposals
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
              Review generated internal-link suggestions before they are applied
              to published articles.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              clearFeedback();
              proposalsQuery.refetch();
            }}
            disabled={proposalsQuery.isFetching}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-4 w-4 ${
                proposalsQuery.isFetching ? "animate-spin" : ""
              }`}
            />
            Refresh
          </button>
        </div>

        <div className="mt-6 flex flex-col gap-3 border-t border-slate-100 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <label
              htmlFor="proposal-status-filter"
              className="mb-1.5 block text-xs font-semibold tracking-wide text-slate-500 uppercase"
            >
              Filter by status
            </label>
            <select
              id="proposal-status-filter"
              value={status}
              onChange={(event) => changeStatus(event.target.value)}
              className="min-w-52 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-[#b99658] focus:ring-2 focus:ring-[#b99658]/20"
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <p className="text-sm text-slate-500">
            <span className="font-semibold text-[#14243d]">{total}</span>{" "}
            {total === 1 ? "proposal" : "proposals"} found
          </p>
        </div>
      </header>

      {notice && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800"
        >
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
          <p>{notice}</p>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <p>{actionError}</p>
        </div>
      )}

      {proposalsQuery.isPending && (
        <div className="flex min-h-64 flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white">
          <LoaderCircle className="h-8 w-8 animate-spin text-[#b99658]" />
          <p className="mt-3 text-sm text-slate-500">
            Loading internal-link proposals...
          </p>
        </div>
      )}

      {proposalsQuery.isError && !proposalsQuery.isPending && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm"
        >
          <AlertCircle className="mx-auto h-8 w-8 text-rose-600" />
          <h2 className="mt-3 font-semibold text-[#14243d]">
            Unable to load proposals
          </h2>
          <p className="mt-2 text-sm text-slate-500">
            {getErrorMessage(proposalsQuery.error)}
          </p>
          <button
            type="button"
            onClick={() => proposalsQuery.refetch()}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#14243d] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#203a60]"
          >
            <RefreshCw className="h-4 w-4" />
            Try again
          </button>
        </div>
      )}

      {!proposalsQuery.isPending &&
        !proposalsQuery.isError &&
        items.length === 0 && (
          <div className="rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center shadow-sm">
            <Clock3 className="mx-auto h-9 w-9 text-slate-300" />
            <h2 className="mt-3 font-semibold text-[#14243d]">
              No proposals found
            </h2>
            <p className="mt-2 text-sm text-slate-500">
              {status
                ? `There are no ${humanize(status).toLowerCase()} proposals on this page.`
                : "Internal-link proposals will appear here when they are generated."}
            </p>
          </div>
        )}

      {!proposalsQuery.isPending &&
        !proposalsQuery.isError &&
        items.length > 0 && (
          <>
            <div className="space-y-4">
              {items.map((proposal) => (
                <ProposalCard
                  key={proposal.id}
                  proposal={proposal}
                  onApprove={approveProposal}
                  onReject={openRejectDialog}
                  onApply={applyProposal}
                  onRollback={rollbackProposal}
                  isBusy={isBusy}
                />
              ))}
            </div>

            <nav
              aria-label="Proposal pagination"
              className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <p className="text-sm text-slate-500">
                Page{" "}
                <span className="font-semibold text-[#14243d]">{page}</span> of{" "}
                <span className="font-semibold text-[#14243d]">
                  {totalPages}
                </span>
              </p>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                  disabled={page <= 1 || proposalsQuery.isFetching}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3.5 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Previous
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setPage((current) => Math.min(totalPages, current + 1))
                  }
                  disabled={page >= totalPages || proposalsQuery.isFetching}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3.5 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </nav>
          </>
        )}

      <RejectDialog
        proposal={rejectingProposal}
        reason={rejectionReason}
        setReason={setRejectionReason}
        onClose={() => {
          if (rejectMutation.isPending) return;
          setRejectingProposal(null);
          setRejectionReason("");
        }}
        onSubmit={submitRejection}
        isPending={rejectMutation.isPending}
      />
    </div>
  );
}
