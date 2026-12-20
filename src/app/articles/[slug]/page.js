import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ArrowLeft, ArrowRight, Clock3, CalendarDays } from "lucide-react";
import { getPublicSeoSettings, getSiteUrl } from "@/lib/seo-settings";
import ArticleShareButton from "@/features/articles/components/ArticleShareButton";

import ArticleCard from "@/components/articles/ArticleCard";
import AdPlacement from "@/components/advertising/AdPlacement";
import ArticleDocument from "@/components/articles/ArticleDocument";
import PublicCommentThread from "@/features/comments/components/PublicCommentThread";
import { getPublicAffiliatePlacements } from "@/lib/public-affiliate";
import {
  getCategoryDescendantMicroIds,
  getCategoryPathname,
  getPublishedArticleBySlug,
  getPublishedArticles,
  getPublishedCategories,
} from "@/lib/public-content";
import { formatDate, formatReadingTime } from "@/lib/utils";

function getArticleCanonicalUrl(article) {
  return new URL(
    `/articles/${encodeURIComponent(article.slug)}`,
    `${getSiteUrl()}/`,
  ).toString();
}

function getArticleFaqItems(content) {
  const blocks = Array.isArray(content?.content) ? content.content : [];

  return blocks.flatMap((block) => {
    if (block.type !== "faqSection" || !Array.isArray(block.attrs?.items)) {
      return [];
    }

    return block.attrs.items
      .filter(
        (item) =>
          typeof item.question === "string" &&
          item.question.trim().length > 0 &&
          typeof item.answer === "string" &&
          item.answer.trim().length > 0,
      )
      .map((item) => ({
        question: item.question.trim(),
        answer: item.answer.trim(),
      }));
  });
}

function getLinkedArticleSlugs(content, currentSlug) {
  const slugs = new Set();

  function visit(value) {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }

    if (!value || typeof value !== "object") return;

    if (Array.isArray(value.marks)) {
      for (const mark of value.marks) {
        if (mark?.type !== "link") continue;

        const href = mark.attrs?.href;

        if (typeof href !== "string") continue;

        const path = href.trim().split(/[?#]/)[0];
        const match = path.match(/^\/articles\/([^/]+)\/?$/);

        if (!match) continue;

        try {
          const slug = decodeURIComponent(match[1]);

          if (slug && slug !== currentSlug && !slug.includes("/")) {
            slugs.add(slug);
          }
        } catch {
          // Ignore malformed URL-encoded slugs.
        }
      }
    }

    Object.values(value).forEach(visit);
  }

  visit(content);

  return [...slugs];
}

async function getArticlePageData(slug) {
  const article = await getPublishedArticleBySlug(slug);

  if (!article) return null;

  // Resolve internal article links from the article's actual content.
  const linkedArticleSlugs = getLinkedArticleSlugs(
    article.content,
    article.slug,
  );

  const linkedArticleResults = await Promise.all(
    linkedArticleSlugs.map((linkedSlug) =>
      getPublishedArticleBySlug(linkedSlug),
    ),
  );

  const linkedArticles = linkedArticleResults.filter(
    (linkedArticle) => linkedArticle && linkedArticle.id !== article.id,
  );

  const linkedArticleIds = new Set(
    linkedArticles.map((linkedArticle) => linkedArticle.id),
  );

  const categories = await getPublishedCategories();

  const immediateSubcategory =
    article.category?.level === "micro"
      ? categories.find(
          (category) =>
            category.id === article.category.parent_id &&
            category.level === "subcategory",
        )
      : article.category?.level === "subcategory"
        ? article.category
        : null;

  const relatedCategoryIds = immediateSubcategory
    ? [
        ...new Set([
          article.category_id,
          ...getCategoryDescendantMicroIds(immediateSubcategory, categories),
        ]),
      ]
    : [article.category_id];

  const relatedResults = await getPublishedArticles({
    limit: 24,
    categoryIds: relatedCategoryIds,
  });

  const suggestedArticles = relatedResults
    .filter((item) => item.id !== article.id && !linkedArticleIds.has(item.id))
    .sort((a, b) => {
      const aSameCategory = a.category_id === article.category_id;
      const bSameCategory = b.category_id === article.category_id;

      if (aSameCategory !== bSameCategory) {
        return aSameCategory ? -1 : 1;
      }

      return (
        new Date(b.published_at).getTime() - new Date(a.published_at).getTime()
      );
    })
    .slice(0, 3);

  // Linked articles appear first, followed by ordinary related articles.
  const relatedArticles = [...linkedArticles, ...suggestedArticles];

  return { article, relatedArticles };
}

export async function generateMetadata({ params }) {
  await connection();

  const { slug } = await params;

  const [article, settings] = await Promise.all([
    getPublishedArticleBySlug(slug),
    getPublicSeoSettings(),
  ]);

  if (!article) {
    notFound();
  }

  const title = article.seo_title || article.title;
  const description =
    article.seo_description || article.excerptText || article.title;

  const canonical = getArticleCanonicalUrl(article);

  const socialImage = article.imageUrl || settings.default_social_image_url;
  const socialImages = socialImage
    ? [
        {
          url: socialImage,
          alt: article.imageUrl ? article.title : settings.site_name,
          width: 1200,
          height: 630,
        },
      ]
    : undefined;

  const shouldIndex = settings.search_indexing_enabled && !article.no_index;

  return {
    title,
    description,
    alternates: { canonical },
    keywords: article.focus_keyword ? [article.focus_keyword] : undefined,

    robots: {
      index: shouldIndex,
      follow: true,
    },

    openGraph: {
      type: "article",
      title,
      description,
      url: canonical,
      siteName: settings.site_name,
      publishedTime: article.published_at,
      images: socialImages,
    },

    twitter: {
      card: socialImage ? "summary_large_image" : "summary",
      title,
      description,
      images: socialImage ? [socialImage] : undefined,
    },
  };
}

function ArticleLoading() {
  return (
    <div className="container-main min-h-[60vh] py-20">
      <div className="mx-auto max-w-4xl animate-pulse">
        <div className="mb-6 h-4 w-40 rounded bg-gray-200" />
        <div className="mb-4 h-12 max-w-3xl rounded bg-gray-200" />
        <div className="mb-10 h-5 max-w-xl rounded bg-gray-200" />
        <div className="aspect-[16/9] rounded-2xl bg-gray-200" />
      </div>
    </div>
  );
}

async function ArticleContent({ params }) {
  await connection();

  const { slug } = await params;

  const [data, settings] = await Promise.all([
    getArticlePageData(slug),
    getPublicSeoSettings(),
  ]);

  if (!data) notFound();

  const { article, relatedArticles } = data;

  const affiliatePlacements = await getPublicAffiliatePlacements(article.id);

  const canonicalUrl = getArticleCanonicalUrl(article);

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.title,
    description: article.excerptText,
    datePublished: article.published_at,
    dateModified: article.updated_at || article.published_at,
    inLanguage: "en",
    url: canonicalUrl,

    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": canonicalUrl,
    },

    image: article.imageUrl ? [article.imageUrl] : undefined,

    author: article.author?.name
      ? {
          "@type": "Person",
          name: article.author.name,
        }
      : undefined,

    publisher: {
      "@type": "Organization",
      name: settings.site_name,
    },
  };

  const faqItems = getArticleFaqItems(article.content);

  const faqStructuredData = faqItems.length
    ? {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: faqItems.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      }
    : null;

  const breadcrumbItems = [
    {
      name: "Home",
      url: new URL("/", `${getSiteUrl()}/`).toString(),
    },
    {
      name: "Articles",
      url: new URL("/articles", `${getSiteUrl()}/`).toString(),
    },
    ...article.categoryPath.map((category, index) => ({
      name: category.name,
      url: new URL(
        getCategoryPathname(
          article.categoryPath.slice(0, index + 1).map((item) => item.slug),
        ),
        `${getSiteUrl()}/`,
      ).toString(),
    })),
    {
      name: article.title,
      url: canonicalUrl,
    },
  ];

  const breadcrumbStructuredData = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: breadcrumbItems.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(structuredData).replace(/</g, "\\u003c"),
        }}
      />

      {faqStructuredData && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(faqStructuredData).replace(/</g, "\\u003c"),
          }}
        />
      )}

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(breadcrumbStructuredData).replace(
            /</g,
            "\\u003c",
          ),
        }}
      />

      <article className="bg-white">
        <header className="relative overflow-hidden border-b border-[#e8e3d9] bg-[#faf9f6]">
          <div className="container-main py-10 sm:py-14 lg:py-20">
            <div className="mx-auto max-w-5xl">
              {/* Breadcrumb navigation */}
              <nav
                aria-label="Breadcrumb"
                className="mb-10 flex flex-wrap items-center gap-x-2 gap-y-2 text-xs font-medium text-[#858585] sm:mb-12"
              >
                <Link
                  href="/"
                  className="transition-colors hover:text-[#b99658]"
                >
                  Home
                </Link>

                <span aria-hidden="true" className="text-[#c4bba9]">
                  /
                </span>

                <Link
                  href="/articles"
                  className="transition-colors hover:text-[#b99658]"
                >
                  Articles
                </Link>

                {article.categoryPath.map((category, index) => (
                  <span key={category.id} className="flex items-center gap-2">
                    <span aria-hidden="true" className="text-[#c4bba9]">
                      /
                    </span>
                    <Link
                      href={getCategoryPathname(
                        article.categoryPath
                          .slice(0, index + 1)
                          .map((item) => item.slug),
                      )}
                      className="transition-colors hover:text-[#b99658]"
                    >
                      {category.name}
                    </Link>
                  </span>
                ))}
              </nav>

              <div className="mx-auto max-w-4xl">
                {/* Article category */}
                {article.category && (
                  <Link
                    href={article.categoryUrl}
                    className="mb-7 inline-flex items-center gap-2 text-[11px] font-bold tracking-[0.2em] text-[#a78348] uppercase transition-colors hover:text-[#14243d]"
                  >
                    <span className="h-[2px] w-7 bg-[#b99658]" />
                    {article.category.name}
                  </Link>
                )}

                {/* Article headline */}
                <h1 className="max-w-4xl font-serif text-[2.35rem] leading-[1.12] font-bold tracking-[-0.035em] text-[#14243d] sm:text-5xl lg:text-[4.25rem]">
                  {article.title}
                </h1>

                {/* Publication information */}
                <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-[#e8e3d9] pt-6 text-[13px] text-[#77736c] sm:mt-10">
                  {article.author?.name && (
                    <>
                      <span>
                        By{" "}
                        <span className="font-semibold text-[#14243d]">
                          {article.author.name}
                        </span>
                      </span>

                      <span
                        aria-hidden="true"
                        className="hidden h-1 w-1 rounded-full bg-[#c4a16a] sm:block"
                      />
                    </>
                  )}
                  <span className="inline-flex items-center gap-2">
                    <CalendarDays size={15} className="text-[#b99658]" />
                    <time dateTime={article.published_at}>
                      {formatDate(article.published_at)}
                    </time>
                  </span>

                  <span
                    aria-hidden="true"
                    className="hidden h-1 w-1 rounded-full bg-[#c4a16a] sm:block"
                  />

                  <span className="inline-flex items-center gap-2">
                    <Clock3 size={15} className="text-[#b99658]" />
                    {formatReadingTime(article.readingTime)}
                  </span>
                </div>

                {/* Sharing controls */}
                <div className="mt-5">
                  <ArticleShareButton
                    title={article.title}
                    url={canonicalUrl}
                    imageUrl={article.imageUrl}
                  />
                </div>
              </div>
            </div>
          </div>
        </header>

        {article.imageUrl && (
          <div className="container-main pt-10 sm:pt-14">
            <div className="relative mx-auto aspect-[16/9] max-w-5xl overflow-hidden rounded-2xl bg-[#f0eee9]">
              <Image
                src={article.imageUrl}
                alt={article.title}
                fill
                priority
                sizes="(max-width: 768px) 100vw, 1024px"
                className="object-cover"
              />
            </div>
          </div>
        )}

        <AdPlacement placementKey="article_top" />

        <div className="container-main py-12 sm:py-16">
          <div className="mx-auto grid max-w-6xl grid-cols-1 gap-12 lg:grid-cols-[minmax(0,760px)_240px] lg:gap-16">
            <div className="min-w-0">
              <ArticleDocument
                content={article.content}
                title={article.title}
                affiliatePlacements={affiliatePlacements}
              />

              <div className="mt-14 border-t border-[#e9e7e2] pt-8">
                <Link
                  href={article.categoryUrl}
                  className="inline-flex items-center gap-2 text-sm font-semibold text-[#14243d] transition-colors hover:text-[#b99658]"
                >
                  <ArrowLeft size={16} />
                  More in {article.category?.name || "this topic"}
                </Link>
              </div>
            </div>

            <aside className="h-fit border-t border-[#e9e7e2] pt-8 lg:sticky lg:top-24 lg:border-t-0 lg:pt-0">
              <p className="mb-4 text-xs font-semibold tracking-[0.16em] text-[#b99658] uppercase">
                About TrendPilot
              </p>

              <h2 className="mb-4 font-serif text-2xl font-bold text-[#14243d]">
                Navigate ideas. Discover opportunities.
              </h2>

              <p className="mb-6 text-sm leading-relaxed text-gray-600">
                Explore practical insights, fresh perspectives, and ideas across
                business, technology, finance, education, lifestyle, and
                innovation.
              </p>

              <Link
                href="/articles"
                className="inline-flex items-center gap-2 text-sm font-semibold text-[#14243d] transition-colors hover:text-[#b99658]"
              >
                Explore all articles
                <ArrowRight size={16} />
              </Link>
            </aside>
          </div>
        </div>
      </article>

      <AdPlacement placementKey="article_bottom" />

      {relatedArticles.length > 0 && (
        <section className="border-t border-[#e9e7e2] bg-[#faf9f6]">
          <div className="container-main py-16 sm:py-20">
            <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="mb-3 text-xs font-semibold tracking-[0.16em] text-[#b99658] uppercase">
                  Keep exploring
                </p>
                <h2 className="editorial-heading">
                  Related{" "}
                  <span className="text-[#b99658] italic">articles.</span>
                </h2>
              </div>

              <Link
                href={article.categoryUrl}
                className="inline-flex items-center gap-2 text-sm font-semibold text-[#14243d] transition-colors hover:text-[#b99658]"
              >
                View topic
                <ArrowRight size={16} />
              </Link>
            </div>

            <div className="grid grid-cols-1 gap-7 sm:grid-cols-2 lg:grid-cols-3">
              {relatedArticles.map((relatedArticle) => (
                <ArticleCard key={relatedArticle.id} article={relatedArticle} />
              ))}
            </div>
          </div>
        </section>
      )}

      <PublicCommentThread articleSlug={article.slug} />
    </>
  );
}

export default function ArticlePage({ params }) {
  return (
    <Suspense fallback={<ArticleLoading />}>
      <ArticleContent params={params} />
    </Suspense>
  );
}
