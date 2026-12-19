import { AuthError } from "@/lib/auth/session";

export function handleInternalLinkProposalRpcError(error, options = {}) {
  if (!error) return;

  const {
    forbiddenMessage = "You do not have permission to review this proposal.",
    conflictMessage =
      "This proposal cannot be changed because its current state or article content has changed.",
    invalidMessage = "The submitted proposal information is invalid.",
  } = options;

  if (error.code === "42501") {
    throw new AuthError(forbiddenMessage, 403, "FORBIDDEN");
  }

  if (error.code === "22023") {
    throw new AuthError(invalidMessage, 400, "INVALID_INPUT");
  }

  if (error.code === "P0001" || error.code === "23505") {
    throw new AuthError(conflictMessage, 409, "REQUEST_CONFLICT");
  }

  throw error;
}
