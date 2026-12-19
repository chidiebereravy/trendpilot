import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";

import { requireRole } from "@/lib/auth/session";
import InternalLinkProposalsDashboard from "@/features/internal-linking/components/InternalLinkProposalsDashboard";

export const metadata = {
  title: "Internal Link Proposals",
  description: "Review and manage TrendPilot internal-link proposals.",
  robots: {
    index: false,
    follow: false,
  },
};

async function InternalLinksPageContent() {
  await connection();

  try {
    await requireRole(["admin", "editor"]);
  } catch (error) {
    if (error?.status === 401) redirect("/auth/login");
    if (error?.status === 403) redirect("/");
    throw error;
  }

  return <InternalLinkProposalsDashboard />;
}

export default function InternalLinksPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[360px] items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-[#c4a16a]" />
        </div>
      }
    >
      <InternalLinksPageContent />
    </Suspense>
  );
}
