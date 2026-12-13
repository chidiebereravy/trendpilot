import { timingSafeEqual } from "node:crypto";
import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createNotificationSafely } from "@/features/notifications/services/notification.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    console.error("Scheduled publishing: CRON_SECRET is not configured.");

    return NextResponse.json(
      { error: "Scheduled publishing is not configured." },
      { status: 500 },
    );
  }

  if (!isAuthorizedCronRequest(request, cronSecret)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const supabase = createSupabaseAdminClient();

    const { data: publishedArticles, error } = await supabase.rpc(
      "publish_due_scheduled_articles",
      {
        p_batch_size: 25,
      },
    );

    if (error) {
      console.error("Scheduled article publishing RPC failed:", error);

      return NextResponse.json(
        { error: "Unable to publish scheduled articles." },
        { status: 500 },
      );
    }

    const articles = publishedArticles ?? [];

    // Refresh each newly published article's public page.
    for (const article of articles) {
      revalidatePath(`/articles/${article.slug}`);
    }

    // Notify authors after successful publication.
    // Notification failures must not undo publication.
    const notificationResults = await Promise.all(
      articles.map((article) =>
        createNotificationSafely({
          userId: article.author_id,
          type: "article_published",
          title: "Your article has been published",
          message: `"${article.title}" has been automatically published.`,
          actionUrl: `/articles/${article.slug}`,
          metadata: {
            event: "article_published",
            articleId: article.id,
            articleTitle: article.title,
            status: "published",
            publishedAt: article.published_at,
            scheduledAt: null,
          },
          dedupeKey: `article:${article.id}:published:${article.updated_at}`,
        }),
      ),
    );

    const notificationsCreated = notificationResults.filter(
      (result) => result?.created,
    ).length;

    return NextResponse.json({
      success: true,
      publishedCount: articles.length,
      notificationsCreated,
      articles: articles.map((article) => ({
        id: article.id,
        title: article.title,
        slug: article.slug,
        publishedAt: article.published_at,
      })),
    });
  } catch (error) {
    console.error("Scheduled article publishing failed:", error);

    return NextResponse.json(
      { error: "Scheduled article publishing failed." },
      { status: 500 },
    );
  }
}
