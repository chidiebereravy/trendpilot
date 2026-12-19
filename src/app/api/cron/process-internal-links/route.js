import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

import { processInternalLinkQueue } from "@/features/internal-linking/services/worker.service";

function isAuthorizedCronRequest(request, secret) {
  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    return false;
  }

  const suppliedSecret = Buffer.from(
    authorization.slice("Bearer ".length),
    "utf8",
  );

  const expectedSecret = Buffer.from(secret, "utf8");

  if (suppliedSecret.length !== expectedSecret.length) {
    return false;
  }

  return timingSafeEqual(suppliedSecret, expectedSecret);
}

export async function GET(request) {
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret) {
    console.error("Internal-link worker: CRON_SECRET is not configured.");

    return NextResponse.json(
      { error: "Internal-link processing is not configured." },
      { status: 500 },
    );
  }

  if (!isAuthorizedCronRequest(request, cronSecret)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const result = await processInternalLinkQueue();

    return NextResponse.json(result);
  } catch (error) {
    console.error("Internal-link worker request failed:", {
      message:
        typeof error?.message === "string"
          ? error.message.slice(0, 1000)
          : "Unexpected internal-link worker error.",
      code: error?.code ?? null,
    });

    return NextResponse.json(
      { error: "Internal-link processing failed." },
      { status: 500 },
    );
  }
}
