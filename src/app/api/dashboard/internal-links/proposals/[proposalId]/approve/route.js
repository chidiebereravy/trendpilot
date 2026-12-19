import { handleInternalLinkProposalRpcError } from "@/features/internal-linking/lib/proposal-errors";
import { internalLinkProposalIdSchema } from "@/features/internal-linking/schemas/proposal-review.schema";
import { assertSameOrigin } from "@/lib/api/request";
import { handleApiError, successResponse } from "@/lib/api/response";
import { AuthError, requireRole } from "@/lib/auth/session";

export async function POST(request, { params }) {
  try {
    assertSameOrigin(request);

    const { supabase } = await requireRole(["admin", "editor"]);
    const { proposalId } = await params;

    const idResult = internalLinkProposalIdSchema.safeParse(proposalId);

    if (!idResult.success) {
      throw new AuthError(
        "The internal-link proposal identifier is invalid.",
        400,
        "INVALID_INTERNAL_LINK_PROPOSAL_ID",
      );
    }

    const { data, error } = await supabase.rpc(
      "approve_internal_link_proposal",
      {
        p_proposal_id: idResult.data,
      },
    );

    if (error) {
      handleInternalLinkProposalRpcError(error, {
        conflictMessage:
          "This proposal cannot be approved because it has already been reviewed or its article content or eligibility has changed.",
      });
    }

    if (data !== idResult.data) {
      throw new Error("The approval RPC returned an unexpected proposal ID.");
    }

    return successResponse(
      { proposalId: data, status: "approved" },
      200,
      "Internal-link proposal approved successfully.",
    );
  } catch (error) {
    return handleApiError(error);
  }
}
