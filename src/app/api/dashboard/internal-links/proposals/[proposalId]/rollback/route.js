import { rollbackInternalLinkProposal } from "@/features/internal-linking/services/proposal-application.service";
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
      result = await rollbackInternalLinkProposal(idResult.data);
    } catch (error) {
      handleInternalLinkProposalRpcError(error, {
        conflictMessage:
          "This link cannot be rolled back because its status or source article content has changed.",
        invalidMessage:
          "The applied proposal contains invalid rollback information.",
      });

      throw error;
    }

    return successResponse(
      result,
      200,
      "The applied internal link was rolled back successfully.",
    );
  } catch (error) {
    return handleApiError(error);
  }
}
