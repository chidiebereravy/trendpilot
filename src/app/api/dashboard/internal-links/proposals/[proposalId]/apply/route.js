import { applyInternalLinkProposal } from "@/features/internal-linking/services/proposal-application.service";
import { handleInternalLinkProposalRpcError } from "@/features/internal-linking/lib/proposal-errors";
import { internalLinkProposalIdSchema } from "@/features/internal-linking/schemas/proposal-review.schema";
import { assertSameOrigin } from "@/lib/api/request";
import { handleApiError, successResponse } from "@/lib/api/response";
import { AuthError, requireRole } from "@/lib/auth/session";

export async function POST(request, { params }) {
  try {
    assertSameOrigin(request);

    await requireRole(["admin", "editor"]);

    const { proposalId } = await params;
    const idResult = internalLinkProposalIdSchema.safeParse(proposalId);

    if (!idResult.success) {
      throw new AuthError(
        "The internal-link proposal identifier is invalid.",
        400,
        "INVALID_INTERNAL_LINK_PROPOSAL_ID",
      );
    }

    let result;

    try {
      result = await applyInternalLinkProposal(idResult.data);
    } catch (error) {
      handleInternalLinkProposalRpcError(error, {
        conflictMessage:
          "This proposal cannot be applied because its status, source article, or content has changed.",
        invalidMessage:
          "The approved proposal contains invalid application information.",
      });

      throw error;
    }

    const message =
      result.status === "already_applied"
        ? "This internal link has already been applied."
        : "The approved internal link was applied successfully.";

    return successResponse(result, 200, message);
  } catch (error) {
    return handleApiError(error);
  }
}
