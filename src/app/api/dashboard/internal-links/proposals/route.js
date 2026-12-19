import { handleInternalLinkProposalRpcError } from "@/features/internal-linking/lib/proposal-errors";
import { internalLinkProposalListFiltersSchema } from "@/features/internal-linking/schemas/proposal-review.schema";
import { handleApiError, successResponse } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/session";

export async function GET(request) {
  try {
    const { supabase } = await requireRole(["admin", "editor"]);

    const url = new URL(request.url);
    const rawFilters = Object.fromEntries(url.searchParams.entries());

    const filterResult =
      internalLinkProposalListFiltersSchema.safeParse(rawFilters);

    if (!filterResult.success) {
      throw filterResult.error;
    }

    const filters = filterResult.data;

    const { data, error } = await supabase.rpc(
      "list_internal_link_proposals",
      {
        p_status: filters.status ?? null,
        p_page: filters.page,
        p_page_size: filters.pageSize,
      },
    );

    if (error) {
      handleInternalLinkProposalRpcError(error, {
        invalidMessage: "The proposal listing filters are invalid.",
      });
    }

    const items = Array.isArray(data?.items) ? data.items : [];
    const total = Number(data?.total ?? 0);

    return successResponse({
      items,
      pagination: {
        page: filters.page,
        pageSize: filters.pageSize,
        total,
        totalPages: Math.ceil(total / filters.pageSize),
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
