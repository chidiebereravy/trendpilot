import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { ArrowRight, ArrowUpRight, BookOpen, Clock3, Mail } from "lucide-react";

import AdPlacement from "@/components/advertising/AdPlacement";
import {
  getCategoryDescendantMicroIds,
  getCategoryUrl,
  getPublishedArticles,
  getPublishedCategories,
} from "@/lib/public-content";
import { getPublicSeoSettings } from "@/lib/seo-settings";
import { formatDate, formatReadingTime } from "@/lib/utils";

export async function generateMetadata() {
  const settings = await getPublicSeoSettings();

  const title = "TrendPilot | Ideas, Insights and Opportunities";
  const description =
    "Explore thoughtful stories, practical knowledge and fresh perspectives across business, technology, finance, education, lifestyle and innovation.";

  const socialImage = settings.default_social_image_url;

  return {
    title,
    description,
    alternates: {
      canonical: "/",
    },
    robots: {
      index: settings.search_indexing_enabled,
      follow: true,
    },
    openGraph: {
      type: "website",
      siteName: settings.site_name,
      title,
      description,
      url: "/",
      images: socialImage
        ? [{ url: socialImage, alt: settings.site_name }]
        : undefined,
    },
    twitter: {
      card: socialImage ? "summary_large_image" : "summary",
      title,
      description,
      images: socialImage ? [socialImage] : undefined,
    },
  };
}

const CATEGORY_ORDER = [
  "business",
  "technology",
  "finance",
  "education",
  "lifestyle",
  "innovation",
];

function EditorialLabel({ children }) {
  return (
    <span className="text-[10px] font-bold tracking-[0.18em] text-[#80602d] uppercase">
      {children}
    </span>
  );
}

function SectionHeading({
  children,
  href = "/articles",
  linkLabel = "View all",
}) {
  return (
    <div className="mb-7 flex items-end justify-between gap-4 border-b border-[#dedede] pb-3">
      <h2 className="font-serif text-2xl font-bold tracking-tight text-[#14243d] sm:text-3xl">
        {children}
      </h2>

      <Link
        href={href}
        className="inline-flex shrink-0 items-center gap-2 text-[11px] font-bold text-[#14243d] transition hover:text-[#80602d]"
      >
        {linkLabel}
        <ArrowRight size={14} />
      </Link>
    </div>
  );
}

function ArticleImage({ article, sizes, priority = false }) {
  if (!article.imageUrl) {
    return (
      <div className="absolute inset-0 bg-linear-to-br from-[#314c6c] to-[#14243d]" />
    );
  }

  return (
    <Image
      src={article.imageUrl}
      alt={article.title}
      fill
      priority={priority}
      sizes={sizes}
      unoptimized
      className="object-cover transition duration-700 group-hover:scale-105"
    />
  );
}

function LeadStory({ article }) {
  if (!article) return null;

  return (
    <article className="group grid gap-6 lg:items-center">
      <Link
        href={`/articles/${article.slug}`}
        aria-label={`Read ${article.title}`}
        className="relative block aspect-[16/10] overflow-hidden bg-[#e9e6df] sm:aspect-[16/9] lg:aspect-[5/4]"
      >
        <ArticleImage
          article={article}
          priority
          sizes="(max-width: 1024px) 100vw, 62vw"
        />
        <div className="absolute inset-0 bg-linear-to-t from-[#101d30]/65 via-transparent to-transparent" />

        {article.category && (
          <span className="absolute bottom-5 left-5 bg-[#80602d] px-3 py-2 text-[9px] font-bold tracking-[0.15em] text-white uppercase">
            {article.category.name}
          </span>
        )}
      </Link>

      <div className="py-2 lg:py-5">
        <EditorialLabel>Latest lead story</EditorialLabel>

        <h1 className="mt-4 font-serif text-3xl leading-[1.13] font-bold tracking-tight text-[#14243d] transition group-hover:text-[#80602d] sm:text-4xl lg:text-[2.65rem]">
          <Link href={`/articles/${article.slug}`}>{article.title}</Link>
        </h1>

        {article.excerptText && (
          <p className="mt-5 text-sm leading-7 text-gray-600 sm:text-base sm:leading-8">
            {article.excerptText}
          </p>
        )}

        <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-[#e8e9ed] pt-5 text-[11px] text-gray-600">
          <time dateTime={article.published_at}>
            {formatDate(article.published_at)}
          </time>

          <span className="flex items-center gap-1.5">
            <Clock3 size={13} />
            {formatReadingTime(article.readingTime)}
          </span>
        </div>

        <Link
          href={`/articles/${article.slug}`}
          className="mt-7 inline-flex items-center gap-2 border-b-2 border-[#b99658] pb-2 text-xs font-bold text-[#14243d] transition hover:text-[#80602d]"
        >
          Read the full story
          <ArrowUpRight size={15} />
        </Link>
      </div>
    </article>
  );
}

function SupportingStory({ article }) {
  return (
    <article className="group grid grid-cols-[112px_minmax(0,1fr)] gap-4 border-b border-[#e8e9ed] py-4 first:pt-0 last:border-0 last:pb-0 sm:grid-cols-[130px_minmax(0,1fr)]">
      <Link
        href={`/articles/${article.slug}`}
        aria-label={`Read ${article.title}`}
        className="relative block aspect-[4/3] overflow-hidden bg-[#e9e6df]"
      >
        <ArticleImage
          article={article}
          sizes="(max-width: 640px) 112px, 130px"
        />
      </Link>

      <div className="min-w-0">
        {article.category && (
          <Link
            href={article.categoryUrl || "/articles"}
            className="text-[9px] font-bold tracking-[0.12em] text-[#80602d] uppercase"
          >
            {article.category.name}
          </Link>
        )}

        <h3 className="mt-2 line-clamp-3 font-serif text-base leading-snug font-bold text-[#14243d] transition group-hover:text-[#80602d] sm:text-lg">
          <Link href={`/articles/${article.slug}`}>{article.title}</Link>
        </h3>

        <time
          dateTime={article.published_at}
          className="mt-2 block text-[10px] text-gray-600"
        >
          {formatDate(article.published_at)}
        </time>
      </div>
    </article>
  );
}

function LatestStory({ article }) {
  return (
    <article className="group">
      <Link
        href={`/articles/${article.slug}`}
        aria-label={`Read ${article.title}`}
        className="relative block aspect-[16/10] overflow-hidden bg-[#e9e6df]"
      >
        <ArticleImage
          article={article}
          sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 30vw"
        />
      </Link>

      <div className="pt-4">
        {article.category && (
          <Link
            href={article.categoryUrl || "/articles"}
            className="text-[9px] font-bold tracking-[0.15em] text-[#80602d] uppercase"
          >
            {article.category.name}
          </Link>
        )}

        <h3 className="mt-2 font-serif text-xl leading-snug font-bold text-[#14243d] transition group-hover:text-[#80602d]">
          <Link href={`/articles/${article.slug}`}>{article.title}</Link>
        </h3>

        {article.excerptText && (
          <p className="mt-2 line-clamp-2 text-xs leading-6 text-gray-600">
            {article.excerptText}
          </p>
        )}

        <div className="mt-4 flex items-center justify-between gap-3 border-t border-[#e8e9ed] pt-3 text-[10px] text-gray-600">
          <time dateTime={article.published_at}>
            {formatDate(article.published_at)}
          </time>

          <span>{formatReadingTime(article.readingTime)}</span>
        </div>
      </div>
    </article>
  );
}

function CategoryStoriesSection({ category, articles, categories }) {
  if (!articles.length) return null;

  const categoryUrl = getCategoryUrl(category, categories);

  return (
    <section className="container-main py-9 sm:py-12">
      <SectionHeading href={categoryUrl} linkLabel="View all">
        {category.name}
      </SectionHeading>

      <div className="grid gap-x-7 gap-y-9 sm:grid-cols-2 lg:grid-cols-4">
        {articles.map((article) => (
          <LatestStory key={article.id} article={article} />
        ))}
      </div>
    </section>
  );
}

function EditorialSidebar({ articles }) {
  return (
    <aside className="border-t border-[#dedede] pt-6 lg:border-t-0 lg:border-l lg:border-[#dedede] lg:pt-0 lg:pl-7">
      <EditorialLabel>From the journal</EditorialLabel>

      <h2 className="mt-3 font-serif text-2xl font-bold text-[#14243d]">
        Latest stories
      </h2>

      <div className="mt-6">
        {articles.map((article) => (
          <SupportingStory key={article.id} article={article} />
        ))}
      </div>

      <Link
        href="/articles"
        className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-md border border-[#14243d] px-4 py-3 text-[11px] font-bold text-[#14243d] transition hover:bg-[#14243d] hover:!text-white"
      >
        Explore all articles
        <ArrowRight size={14} />
      </Link>
    </aside>
  );
}

function NewsletterSection() {
  return (
    <section className="border-y border-[#e8e9ed] bg-[#f7f6f2]">
      <div className="container-main grid gap-6 py-10 sm:grid-cols-[1fr_auto] sm:items-center sm:py-12">
        <div>
          <EditorialLabel>The TrendPilot newsletter</EditorialLabel>

          <h2 className="mt-3 font-serif text-2xl font-bold text-[#14243d] sm:text-3xl">
            Good ideas deserve a place in your inbox.
          </h2>

          <p className="mt-2 max-w-xl text-sm leading-7 text-gray-600">
            Discover thoughtful stories, useful knowledge and fresh perspectives
            from across our editorial categories.
          </p>
        </div>

        <Link
          href="/newsletter"
          className="inline-flex items-center justify-center gap-2 bg-[#14243d] px-6 py-4 text-xs font-bold !text-white transition hover:bg-[#263e59]"
        >
          <Mail size={15} />
          Subscribe to TrendPilot
          <ArrowRight size={15} />
        </Link>
      </div>
    </section>
  );
}

function EmptyStories() {
  return (
    <div className="border border-[#e8e9ed] bg-[#fcfbf9] px-6 py-16 text-center">
      <BookOpen size={30} className="mx-auto text-[#b99658]" />

      <h2 className="mt-5 font-serif text-2xl font-bold text-[#14243d]">
        Our stories are on their way.
      </h2>

      <p className="mx-auto mt-3 max-w-lg text-sm leading-7 text-gray-600">
        Published articles will appear here as the TrendPilot journal grows.
      </p>
    </div>
  );
}

function HomepageFallback() {
  return (
    <main className="container-main py-10">
      <div className="mb-7 h-4 w-48 animate-pulse bg-gray-200" />

      <div className="grid gap-8 lg:grid-cols-[1.8fr_0.85fr]">
        <div className="space-y-5">
          <div className="aspect-[16/9] animate-pulse bg-gray-200" />
          <div className="h-8 w-4/5 animate-pulse bg-gray-200" />
          <div className="h-4 w-full animate-pulse bg-gray-100" />
          <div className="h-4 w-2/3 animate-pulse bg-gray-100" />
        </div>

        <div className="space-y-5">
          {Array.from({ length: 3 }, (_, index) => (
            <div key={index} className="flex gap-4">
              <div className="h-24 w-28 shrink-0 animate-pulse bg-gray-200" />
              <div className="flex-1 space-y-3">
                <div className="h-3 w-1/3 animate-pulse bg-gray-200" />
                <div className="h-4 w-full animate-pulse bg-gray-100" />
                <div className="h-4 w-3/4 animate-pulse bg-gray-100" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}

async function HomepageContent() {
  const allCategories = await getPublishedCategories();

  const categories = allCategories
    .filter(
      (category) =>
        category.level === "broad" && CATEGORY_ORDER.includes(category.slug),
    )
    .sort(
      (a, b) => CATEGORY_ORDER.indexOf(a.slug) - CATEGORY_ORDER.indexOf(b.slug),
    );

  const [articles, categorySections] = await Promise.all([
    getPublishedArticles({
      limit: 16,
      categories: allCategories,
    }),

    Promise.all(
      categories.map(async (category) => {
        const categoryIds = getCategoryDescendantMicroIds(
          category,
          allCategories,
        );

        const categoryArticles = await getPublishedArticles({
          limit: 4,
          categoryIds,
          categories: allCategories,
        });

        return {
          category,
          articles: categoryArticles,
        };
      }),
    ),
  ]);

  const leadArticle = articles[0] || null;
  const supportingArticles = articles.slice(1, 5);
  const latestArticles = articles.slice(5, 16);

  return (
    <div className="min-h-screen bg-white">
      <div>
        <section className="container-main py-8 sm:py-11">
          <div className="mb-6 flex items-center justify-between gap-4 border-b border-[#dedede] pb-3">
            <EditorialLabel>Latest from TrendPilot</EditorialLabel>

            <Link
              href="/articles"
              className="text-[10px] font-bold text-[#14243d] transition hover:text-[#80602d]"
            >
              All articles →
            </Link>
          </div>

          {leadArticle ? (
            <div className="grid gap-9 lg:grid-cols-[minmax(0,1.8fr)_minmax(300px,0.85fr)] lg:gap-8">
              <div>
                <LeadStory article={leadArticle} />
              </div>

              {supportingArticles.length > 0 && (
                <EditorialSidebar articles={supportingArticles} />
              )}
            </div>
          ) : (
            <EmptyStories />
          )}
        </section>

        <Suspense fallback={null}>
          <AdPlacement placementKey="homepage_feature" />
        </Suspense>

        {latestArticles.length > 0 && (
          <section className="container-main py-9 sm:py-12">
            <SectionHeading>More to explore</SectionHeading>

            <div className="grid gap-x-7 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
              {latestArticles.map((article) => (
                <LatestStory key={article.id} article={article} />
              ))}
            </div>

            <div className="mt-10 text-center">
              <Link
                href="/articles"
                className="inline-flex items-center gap-2 rounded-md border border-[#14243d] px-7 py-3.5 text-[11px] font-bold text-[#14243d] transition hover:bg-[#14243d] hover:!text-white"
              >
                Browse the complete journal
                <ArrowRight size={15} />
              </Link>
            </div>
          </section>
        )}

        {categorySections.map(({ category, articles: categoryArticles }) => (
          <CategoryStoriesSection
            key={category.id}
            category={category}
            articles={categoryArticles}
            categories={allCategories}
          />
        ))}

        <NewsletterSection />
      </div>
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<HomepageFallback />}>
      <HomepageContent />
    </Suspense>
  );
}
