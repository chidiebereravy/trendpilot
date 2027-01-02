import AdPlacement from "@/components/advertising/AdPlacement";
import ArticleCard from "@/components/articles/ArticleCard";
import {
  getPublishedArticlesPage,
  getPublishedCategories,
} from "@/lib/public-content";
import { getPublicSeoSettings } from "@/lib/seo-settings";
import { ArrowRight, BookOpen } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Fragment, Suspense } from "react";

function FeaturedLeadStory({ article }) {
  if (!article) return null;

  return (
    <article className="group overflow-hidden border border-[#eeeae2] bg-white">
      <Link
        href={`/articles/${article.slug}`}
        aria-label={`Read ${article.title}`}
        className="block"
      >
        <div className="relative aspect-[16/10] overflow-hidden bg-[#e9e6df]">
          {article.imageUrl ? (
            <Image
              src={article.imageUrl}
              alt={article.title}
              fill
              unoptimized
              sizes="(max-width: 1024px) 100vw, 65vw"
              className="object-cover transition duration-700 group-hover:scale-105"
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-[#14243d] to-[#354966]" />
          )}

          <div className="absolute inset-0 bg-gradient-to-t from-[#101d30]/75 via-transparent to-transparent" />

          {article.category && (
            <span className="absolute bottom-5 left-5 bg-[#b99658] px-3 py-2 text-[10px] font-bold tracking-wider text-[#14243d] uppercase">
              {article.category.name}
            </span>
          )}
        </div>
      </Link>

      <div className="px-6 py-7 sm:px-8">
        <span className="text-[10px] font-bold tracking-[0.2em] text-[#80602d] uppercase">
          Latest highlight
        </span>

        <h2 className="editorial-heading mt-3 text-2xl leading-tight font-medium tracking-tight text-[#14243d] transition group-hover:text-[#80602d] sm:text-3xl">
          <Link href={`/articles/${article.slug}`}>{article.title}</Link>
        </h2>

        {article.excerptText && (
          <p className="mt-4 max-w-2xl text-sm leading-7 text-gray-600">
            {article.excerptText}
          </p>
        )}

        <Link
          href={`/articles/${article.slug}`}
          className="mt-6 inline-flex items-center gap-2 text-xs font-bold tracking-wide text-[#14243d] transition hover:text-[#80602d]"
        >
          Read full story
          <ArrowRight size={15} />
        </Link>
      </div>
    </article>
  );
}

function FeaturedSideStory({ article }) {
  if (!article) return null;

  return (
    <article className="group grid grid-cols-[112px_minmax(0,1fr)] gap-4 border-b border-[#e9e6df] pb-5 last:border-b-0 last:pb-0 sm:grid-cols-[140px_minmax(0,1fr)]">
      <Link
        href={`/articles/${article.slug}`}
        aria-label={`Read ${article.title}`}
        className="relative aspect-square overflow-hidden bg-[#e9e6df]"
      >
        {article.imageUrl ? (
          <Image
            src={article.imageUrl}
            alt={article.title}
            fill
            unoptimized
            sizes="140px"
            className="object-cover transition duration-500 group-hover:scale-105"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#14243d] to-[#354966]" />
        )}
      </Link>

      <div className="min-w-0 py-1">
        {article.category && (
          <span className="text-[9px] font-bold tracking-[0.16em] text-[#80602d] uppercase">
            {article.category.name}
          </span>
        )}

        <h3 className="mt-2 text-sm leading-6 font-semibold text-[#14243d] transition group-hover:text-[#80602d] sm:text-base">
          <Link href={`/articles/${article.slug}`}>{article.title}</Link>
        </h3>

        {article.excerptText && (
          <p className="mt-2 line-clamp-2 text-xs leading-5 text-gray-500">
            {article.excerptText}
          </p>
        )}

        <Link
          href={`/articles/${article.slug}`}
          className="mt-3 inline-flex items-center gap-1 text-[10px] font-bold tracking-wide text-[#14243d] hover:text-[#80602d]"
        >
          Read story
          <ArrowRight size={12} />
        </Link>
      </div>
    </article>
  );
}

export async function generateMetadata({ searchParams }) {
  const [settings, resolvedSearchParams] = await Promise.all([
    getPublicSeoSettings(),
    searchParams,
  ]);

  const pageValue = Array.isArray(resolvedSearchParams?.page)
    ? resolvedSearchParams.page[0]
    : resolvedSearchParams?.page;

  const parsedPage = Number(pageValue);
  const page =
    Number.isSafeInteger(parsedPage) && parsedPage > 1 ? parsedPage : 1;

  const canonical = page > 1 ? `/articles?page=${page}` : "/articles";

  const title =
    page > 1 ? `Articles and Insights - Page ${page}` : "Articles and Insights";

  const description =
    "Explore practical guides, thoughtful perspectives and useful insights across business, technology, finance, education, lifestyle and innovation.";

  return {
    title,
    description,

    alternates: {
      canonical,
    },

    robots: {
      index: settings.search_indexing_enabled,
      follow: true,
    },

    openGraph: {
      siteName: settings.site_name,
      title,
      description,
      url: canonical,
    },
  };
}

async function ArticlesContent({ searchParams }) {
  await connection();

  const resolvedSearchParams = await searchParams;

  const pageValue = Array.isArray(resolvedSearchParams?.page)
    ? resolvedSearchParams.page[0]
    : resolvedSearchParams?.page;

  const parsedPage = Number(pageValue);

  if (pageValue !== undefined) {
    if (
      typeof pageValue !== "string" ||
      !Number.isSafeInteger(parsedPage) ||
      parsedPage <= 1
    ) {
      redirect("/articles");
    }
  }

  const requestedPage =
    Number.isSafeInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const [articleResult, categories] = await Promise.all([
    getPublishedArticlesPage({
      page: requestedPage,
      pageSize: 24,
    }),
    getPublishedCategories(),
  ]);

  if (requestedPage > articleResult.totalPages) {
    redirect(
      articleResult.totalPages > 1
        ? `/articles?page=${articleResult.totalPages}`
        : "/articles",
    );
  }

  const { articles, total, currentPage, totalPages } = {
    ...articleResult,
    currentPage: articleResult.page,
  };

  const broadNiches = categories.filter(
    (category) => category.level === "broad",
  );

  const featuredArticles = articles.slice(0, 3);
  const remainingArticles = articles.slice(3);

  return (
    <div className="min-h-screen bg-white">
      {/* Category navigation - existing category styling retained */}
      <section className="border-b border-[#eeeae2] bg-[#fcfbf9]">
        <div className="container-main flex flex-wrap gap-3 py-6">
          {broadNiches.map((category) => (
            <Link
              key={category.id}
              href={`/category/${category.slug}`}
              className="category-pill"
            >
              {category.name}
            </Link>
          ))}
        </div>
      </section>

      <main>
        {/* Featured stories */}
        {featuredArticles.length > 0 && (
          <section className="container-main py-12 sm:py-16">
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-[#e9e6df] pb-5">
              <div>
                <span className="text-[10px] font-bold tracking-[0.2em] text-[#80602d] uppercase">
                  The latest
                </span>

                <h2 className="editorial-heading mt-2 text-3xl font-medium tracking-tight text-[#14243d] sm:text-4xl">
                  Stories worth your time
                </h2>
              </div>

              <span className="text-xs tracking-wide text-gray-500">
                TRENDPILOT JOURNAL
              </span>
            </div>

            <div className="grid items-start gap-8 lg:grid-cols-[1.55fr_1fr] lg:gap-10">
              <FeaturedLeadStory article={featuredArticles[0]} />

              {featuredArticles.length > 1 && (
                <div className="flex flex-col gap-5 border-t border-[#e9e6df] pt-5 lg:border-t-0 lg:pt-0">
                  <div className="mb-1">
                    <span className="text-[10px] font-bold tracking-[0.18em] text-[#80602d] uppercase">
                      More to explore
                    </span>
                  </div>

                  {featuredArticles.slice(1).map((article) => (
                    <FeaturedSideStory key={article.id} article={article} />
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* Latest article feed */}
        <section
          id="latest-publications"
          className="scroll-mt-24 bg-[#fcfbf9] py-14 sm:py-16"
        >
          <div className="container-main">
            <div className="mb-9 flex flex-wrap items-end justify-between gap-4 border-b border-[#e9e6df] pb-5">
              <div>
                <span className="text-[10px] font-bold tracking-[0.2em] text-[#80602d] uppercase">
                  Latest publications
                </span>

                <h2 className="editorial-heading mt-2 text-3xl font-medium tracking-tight text-[#14243d] sm:text-4xl">
                  Explore the journal
                </h2>
              </div>
            </div>

            {remainingArticles.length > 0 ? (
              <div className="grid gap-7 md:grid-cols-2 lg:grid-cols-3">
                {remainingArticles.map((article, index) => (
                  <Fragment key={article.id}>
                    <ArticleCard article={article} />

                    {index === 5 && remainingArticles.length > 6 && (
                      <div className="md:col-span-2 lg:col-span-3">
                        <AdPlacement placementKey="article_feed" />
                      </div>
                    )}
                  </Fragment>
                ))}
              </div>
            ) : articles.length === 0 ? (
              <div className="border border-dashed border-[#dedbd3] bg-white px-6 py-16 text-center">
                <BookOpen className="mx-auto text-[#b99658]" size={30} />

                <h2 className="mt-5 text-xl font-bold text-[#14243d]">
                  New stories are on the way.
                </h2>

                <p className="mx-auto mt-3 max-w-md text-sm leading-7 text-gray-500">
                  Our journal will feature articles as soon as they are reviewed
                  and published by the TrendPilot editorial team.
                </p>

                <Link
                  href="/"
                  className="mt-6 inline-flex items-center gap-2 text-xs font-bold text-[#14243d] transition hover:text-[#80602d]"
                >
                  Return to homepage
                  <ArrowRight size={15} />
                </Link>
              </div>
            ) : null}

            {/* Pagination */}
            {totalPages > 1 && (
              <nav
                aria-label="Article pagination"
                className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-[#e9e6df] pt-7"
              >
                {currentPage > 1 ? (
                  <Link
                    href={
                      currentPage > 2
                        ? `/articles?page=${currentPage - 1}`
                        : "/articles"
                    }
                    className="inline-flex items-center gap-2 text-sm font-medium text-[#14243d] transition hover:text-[#80602d]"
                  >
                    <ArrowRight size={16} className="rotate-180" />
                    Previous
                  </Link>
                ) : (
                  <span className="inline-flex items-center gap-2 text-sm font-medium text-[#b9b9b9]">
                    <ArrowRight size={16} className="rotate-180" />
                    Previous
                  </span>
                )}

                <span className="text-sm text-[#737987]">
                  Page {currentPage} of {totalPages}
                </span>

                {currentPage < totalPages ? (
                  <Link
                    href={`/articles?page=${currentPage + 1}`}
                    className="inline-flex items-center gap-2 text-sm font-medium text-[#14243d] transition hover:text-[#80602d]"
                  >
                    Next
                    <ArrowRight size={16} />
                  </Link>
                ) : (
                  <span className="inline-flex items-center gap-2 text-sm font-medium text-[#b9b9b9]">
                    Next
                    <ArrowRight size={16} />
                  </span>
                )}
              </nav>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

export default function ArticlesPage({ searchParams }) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-white">
          <div className="container-main py-20">
            <div className="h-10 w-64 animate-pulse rounded-lg bg-slate-100" />
            <div className="mt-4 h-5 w-full max-w-xl animate-pulse rounded bg-slate-100" />

            <div className="mt-12 grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }).map((_, index) => (
                <div key={index} className="animate-pulse">
                  <div className="h-56 rounded-2xl bg-slate-100" />
                  <div className="mt-5 h-4 w-24 rounded bg-slate-100" />
                  <div className="mt-3 h-6 w-full rounded bg-slate-100" />
                  <div className="mt-2 h-4 w-4/5 rounded bg-slate-100" />
                </div>
              ))}
            </div>
          </div>
        </div>
      }
    >
      <ArticlesContent searchParams={searchParams} />
    </Suspense>
  );
}
