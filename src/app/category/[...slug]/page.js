import Image from "next/image";
import { ArrowRight, BookOpen, ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Fragment, Suspense } from "react";

import ArticleCard from "@/components/articles/ArticleCard";
import AdPlacement from "@/components/advertising/AdPlacement";
import { getPublicSeoSettings } from "@/lib/seo-settings";
import {
  getCategoryDescendantMicroIds,
  getCategoryUrl,
  getPublishedArticlesPage,
  getPublishedCategories,
  getPublishedCategoryPath,
  getCategoryPathname,
} from "@/lib/public-content";

async function getCategoryPageData(slugs, page) {
  const categories = await getPublishedCategories();
  const category = await getPublishedCategoryPath(slugs, categories);

  if (!category) {
    return null;
  }

  const childCategories = categories.filter(
    (item) => item.parent_id === category.id,
  );

  const microCategoryIds =
    category.level === "micro"
      ? [category.id]
      : getCategoryDescendantMicroIds(category, categories);

  const articleResult = await getPublishedArticlesPage({
    page,
    pageSize: 12,
    categoryIds: microCategoryIds,
    categories,
  });

  const categoryPath = [];
  let current = category;

  while (current) {
    categoryPath.unshift(current);

    if (!current.parent_id) break;

    current = categories.find((item) => item.id === current.parent_id);

    if (!current) return null;
  }

  return {
    category,
    categories,
    childCategories,
    articles: articleResult.articles,
    totalArticles: articleResult.total,
    currentPage: articleResult.page,
    pageSize: articleResult.pageSize,
    totalPages: articleResult.totalPages,
    categoryPath,
  };
}

export async function generateMetadata({ params, searchParams }) {
  await connection();

  const [{ slug }, query] = await Promise.all([params, searchParams]);

  const slugs = Array.isArray(slug) ? slug : [slug];

  const pageValue = Array.isArray(query?.page) ? query.page[0] : query?.page;

  const parsedPage = Number(pageValue);

  const page =
    Number.isSafeInteger(parsedPage) && parsedPage > 1 ? parsedPage : 1;

  const [category, settings] = await Promise.all([
    getPublishedCategoryPath(slugs),
    getPublicSeoSettings(),
  ]);

  if (!category) {
    return {
      title: "Category Not Found",
      robots: { index: false, follow: false },
    };
  }

  const baseTitle = category.seo_title || category.name;
  const title = page > 1 ? `${baseTitle} - Page ${page}` : baseTitle;

  const description =
    category.seo_description ||
    category.description ||
    `Explore articles, insights and practical perspectives about ${category.name} on ${settings.site_name}.`;

  const socialImages = settings.default_social_image_url
    ? [settings.default_social_image_url]
    : undefined;

  const categoryPath = getCategoryPathname(slugs);

  const canonical = page > 1 ? `${categoryPath}?page=${page}` : categoryPath;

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
      title,
      description,
      url: canonical,
      type: "website",
      siteName: settings.site_name,
      ...(socialImages ? { images: socialImages } : {}),
    },
    twitter: {
      card: socialImages ? "summary_large_image" : "summary",
      title,
      description,
      ...(socialImages ? { images: socialImages } : {}),
    },
  };
}

function CategoryCard({ category, categories }) {
  const levelLabel =
    category.level === "micro"
      ? "Micro niche"
      : category.level === "subcategory"
        ? "Subcategory"
        : "Broad niche";

  return (
    <Link
      href={getCategoryUrl(category, categories)}
      className="group flex min-h-28 items-center justify-between gap-5 border border-[#e9e6df] bg-white px-5 py-5 transition duration-300 hover:border-[#b99658] hover:shadow-md"
    >
      <div>
        <span className="mb-2 block text-[10px] font-semibold tracking-[0.18em] text-[#80602d] uppercase">
          {levelLabel}
        </span>

        <h3 className="font-serif text-lg text-[#14243d] transition group-hover:text-[#80602d] sm:text-xl">
          {category.name}
        </h3>

        {category.description && (
          <p className="mt-2 line-clamp-2 max-w-lg text-sm leading-6 text-[#737987]">
            {category.description}
          </p>
        )}
      </div>

      <ArrowRight
        size={18}
        className="shrink-0 text-[#b99658] transition group-hover:translate-x-1"
      />
    </Link>
  );
}

function FeaturedLeadStory({ article }) {
  return (
    <article className="group grid overflow-hidden border border-[#e9e6df] bg-white lg:grid-cols-[1.2fr_0.8fr]">
      <Link
        href={`/articles/${article.slug}`}
        aria-label={`Read ${article.title}`}
        className="relative block min-h-64 overflow-hidden bg-[#e9e6df] sm:min-h-80 lg:min-h-[410px]"
      >
        {article.imageUrl ? (
          <Image
            src={article.imageUrl}
            alt={article.title}
            fill
            unoptimized
            priority
            sizes="(max-width: 1024px) 100vw, 60vw"
            className="object-cover transition duration-700 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="absolute inset-0 bg-linear-to-br from-[#14243d] via-[#263d5c] to-[#80602d]" />
        )}

        <div className="absolute inset-0 bg-linear-to-t from-[#101d30]/35 to-transparent" />
      </Link>

      <div className="flex flex-col justify-center px-6 py-8 sm:px-9 sm:py-10 lg:px-10">
        <span className="text-[10px] font-semibold tracking-[0.2em] text-[#80602d] uppercase">
          Featured story
        </span>

        <h2 className="mt-4 font-serif text-3xl leading-tight tracking-tight text-[#14243d] sm:text-4xl">
          <Link
            href={`/articles/${article.slug}`}
            className="transition hover:text-[#80602d]"
          >
            {article.title}
          </Link>
        </h2>

        {article.excerptText && (
          <p className="mt-5 line-clamp-4 text-sm leading-7 text-[#687080] sm:text-base">
            {article.excerptText}
          </p>
        )}

        <Link
          href={`/articles/${article.slug}`}
          className="mt-7 inline-flex w-fit items-center gap-2 border-b border-[#b99658] pb-2 text-xs font-semibold tracking-[0.08em] text-[#14243d] uppercase transition hover:text-[#80602d]"
        >
          Read the story
          <ArrowRight size={15} />
        </Link>
      </div>
    </article>
  );
}

function FeaturedSideStory({ article, number }) {
  return (
    <article className="group grid grid-cols-[112px_1fr] gap-4 border-b border-[#e9e6df] pb-5 last:border-b-0 last:pb-0 sm:grid-cols-[140px_1fr]">
      <Link
        href={`/articles/${article.slug}`}
        aria-label={`Read ${article.title}`}
        className="relative block min-h-28 overflow-hidden bg-[#e9e6df] sm:min-h-32"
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
          <div className="absolute inset-0 bg-linear-to-br from-[#14243d] to-[#80602d]" />
        )}
      </Link>

      <div className="flex flex-col justify-center">
        <span className="text-[10px] font-semibold tracking-[0.16em] text-[#80602d] uppercase">
          Supporting story {number}
        </span>

        <h3 className="mt-2 font-serif text-lg leading-snug text-[#14243d] sm:text-xl">
          <Link
            href={`/articles/${article.slug}`}
            className="transition hover:text-[#80602d]"
          >
            {article.title}
          </Link>
        </h3>

        {article.excerptText && (
          <p className="mt-2 line-clamp-2 text-xs leading-5 text-[#737987] sm:text-sm">
            {article.excerptText}
          </p>
        )}
      </div>
    </article>
  );
}

async function CategoryContent({ params, searchParams }) {
  await connection();

  const { slug } = await params;
  const { page: requestedPage } = await searchParams;

  const slugs = Array.isArray(slug) ? slug : [slug];

  const pageValue = Array.isArray(requestedPage)
    ? requestedPage[0]
    : requestedPage;

  if (pageValue !== undefined) {
    const parsedRequestedPage = Number(pageValue);

    if (
      !Number.isSafeInteger(parsedRequestedPage) ||
      parsedRequestedPage <= 1
    ) {
      redirect(getCategoryPathname(slugs));
    }
  }

  const parsedPage = Number(pageValue);

  const page =
    Number.isSafeInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const data = await getCategoryPageData(slugs, page);

  if (!data) {
    notFound();
  }

  const {
    category,
    categories,
    childCategories,
    articles,
    totalArticles,
    currentPage,
    totalPages,
    categoryPath,
  } = data;

  const categoryUrl = getCategoryPathname(slugs);

  if (currentPage > totalPages) {
    redirect(
      totalPages > 1 ? `${categoryUrl}?page=${totalPages}` : categoryUrl,
    );
  }

  const levelLabel =
    category.level === "broad"
      ? "Explore a broad niche"
      : category.level === "subcategory"
        ? "Explore a subcategory"
        : "Explore a micro niche";

  const featuredArticles = articles.slice(0, 3);
  const remainingArticles = articles.slice(3);

  return (
    <div className="min-h-screen bg-[#fcfbf9]">
      <section className="border-b border-[#e9e6df] bg-white">
        <div className="container-main py-12 sm:py-16 lg:py-20">
          <nav
            aria-label="Breadcrumb"
            className="mb-8 flex flex-wrap items-center gap-2 text-xs text-[#737987]"
          >
            <Link href="/" className="transition hover:text-[#80602d]">
              Home
            </Link>

            <ChevronRight size={13} />

            <Link href="/articles" className="transition hover:text-[#80602d]">
              Journal
            </Link>

            {categoryPath.map((item) => (
              <span key={item.id} className="flex items-center gap-2">
                <ChevronRight size={13} />
                <Link
                  href={getCategoryUrl(item, categories)}
                  className="transition hover:text-[#80602d]"
                >
                  {item.name}
                </Link>
              </span>
            ))}
          </nav>

          <div className="max-w-4xl">
            <div className="mb-5 flex items-center gap-3">
              <span className="h-px w-9 bg-[#b99658]" />
              <span className="text-[10px] font-semibold tracking-[0.24em] text-[#80602d] uppercase">
                {levelLabel}
              </span>
            </div>

            <h1 className="font-serif text-4xl leading-[1.08] tracking-tight text-[#14243d] sm:text-5xl lg:text-7xl">
              {category.name}
              <span className="text-[#b99658]">.</span>
            </h1>

            <p className="mt-5 max-w-2xl text-sm leading-7 text-[#687080] sm:text-base">
              {category.description ||
                `Discover useful knowledge, fresh perspectives and meaningful opportunities in ${category.name}.`}
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-x-7 gap-y-3 border-t border-[#e9e6df] pt-5 text-xs text-[#737987]">
              <span className="flex items-center gap-2">
                <BookOpen size={15} className="text-[#80602d]" />
                {totalArticles} published{" "}
                {totalArticles === 1 ? "article" : "articles"}
              </span>

              {childCategories.length > 0 && (
                <span>
                  {childCategories.length} related{" "}
                  {childCategories.length === 1 ? "topic" : "topics"}
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {childCategories.length > 0 && (
        <section className="container-main py-12 sm:py-14">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[#e9e6df] pb-5">
            <div>
              <span className="text-[10px] font-semibold tracking-[0.2em] text-[#80602d] uppercase">
                Explore further
              </span>

              <h2 className="editorial-heading mt-2 font-serif text-2xl text-[#14243d] sm:text-3xl">
                Explore related topics
              </h2>
            </div>

            <p className="max-w-md text-sm leading-6 text-[#737987]">
              Discover more focused areas within {category.name}.
            </p>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {childCategories.map((child) => (
              <CategoryCard
                key={child.id}
                category={child}
                categories={categories}
              />
            ))}
          </div>
        </section>
      )}

      {featuredArticles.length > 0 && (
        <section className="border-y border-[#e9e6df] bg-white py-12 sm:py-16">
          <div className="container-main">
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-[#e9e6df] pb-6">
              <div>
                <span className="text-[10px] font-semibold tracking-[0.2em] text-[#80602d] uppercase">
                  Editor&apos;s selection
                </span>

                <h2 className="editorial-heading mt-2 font-serif text-3xl text-[#14243d] sm:text-4xl">
                  Featured stories
                </h2>
              </div>

              <span className="text-xs text-[#737987]">
                Selected from {category.name}
              </span>
            </div>

            <div className="grid items-start gap-8 lg:grid-cols-[1.55fr_0.85fr]">
              <FeaturedLeadStory article={featuredArticles[0]} />

              {featuredArticles.length > 1 && (
                <div className="flex flex-col border border-[#e9e6df] bg-[#fcfbf9] p-5 sm:p-6">
                  <div className="mb-5 border-b border-[#e9e6df] pb-4">
                    <span className="text-[10px] font-semibold tracking-[0.18em] text-[#80602d] uppercase">
                      More to explore
                    </span>
                  </div>

                  {featuredArticles.slice(1).map((article, index) => (
                    <div key={article.id} className="py-5 first:pt-0 last:pb-0">
                      <FeaturedSideStory article={article} number={index + 1} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      <section className="container-main py-12 sm:py-16">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-5 border-b border-[#e9e6df] pb-6">
          <div>
            <span className="text-[10px] font-semibold tracking-[0.2em] text-[#80602d] uppercase">
              Latest from the journal
            </span>

            <h2 className="editorial-heading mt-2 font-serif text-3xl text-[#14243d] sm:text-4xl">
              Latest publications
            </h2>

            <p className="mt-3 max-w-xl text-sm leading-6 text-[#737987]">
              Fresh perspectives, practical insights and the latest stories in{" "}
              {category.name}.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs text-[#737987]">
            <BookOpen size={15} className="text-[#80602d]" />
            Published {totalArticles === 1 ? "article" : "articles"}
          </div>
        </div>

        {remainingArticles.length > 0 ? (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {remainingArticles.map((article, index) => (
              <Fragment key={article.id}>
                <ArticleCard article={article} />

                {index === 2 && remainingArticles.length > 3 && (
                  <div className="sm:col-span-2 lg:col-span-3">
                    <AdPlacement placementKey="category_feed" />
                  </div>
                )}
              </Fragment>
            ))}
          </div>
        ) : articles.length === 0 ? (
          <div className="border border-dashed border-[#e5e0d6] bg-white px-6 py-16 text-center">
            <BookOpen
              size={30}
              className="mx-auto text-[#b99658]"
              strokeWidth={1.5}
            />

            <h3 className="mt-5 font-serif text-xl text-[#14243d]">
              No published articles yet
            </h3>

            <p className="mx-auto mt-3 max-w-md text-sm leading-7 text-[#737987]">
              New stories in this topic will appear here as soon as they are
              reviewed and published.
            </p>

            <Link
              href="/articles"
              className="mt-6 inline-flex items-center gap-2 text-xs font-semibold text-[#14243d] transition hover:text-[#80602d]"
            >
              Explore all articles
              <ArrowRight size={15} />
            </Link>
          </div>
        ) : null}

        {totalPages > 1 && (
          <nav
            aria-label="Article pagination"
            className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-[#e9e6df] pt-7"
          >
            {currentPage > 1 ? (
              <Link
                href={
                  currentPage > 2
                    ? `${categoryUrl}?page=${currentPage - 1}`
                    : categoryUrl
                }
                className="inline-flex items-center gap-2 text-sm font-medium text-[#14243d] transition hover:text-[#80602d]"
              >
                <ArrowRight size={16} className="rotate-180" />
                Previous
              </Link>
            ) : (
              <span className="inline-flex items-center gap-2 text-sm text-[#b9b9b9]">
                <ArrowRight size={16} className="rotate-180" />
                Previous
              </span>
            )}

            <span className="text-sm text-[#737987]">
              Page {currentPage} of {totalPages}
            </span>

            {currentPage < totalPages ? (
              <Link
                href={`${categoryUrl}?page=${currentPage + 1}`}
                className="inline-flex items-center gap-2 text-sm font-medium text-[#14243d] transition hover:text-[#80602d]"
              >
                Next
                <ArrowRight size={16} />
              </Link>
            ) : (
              <span className="inline-flex items-center gap-2 text-sm text-[#b9b9b9]">
                Next
                <ArrowRight size={16} />
              </span>
            )}
          </nav>
        )}
      </section>
    </div>
  );
}

function CategoryLoading() {
  return (
    <div className="min-h-screen animate-pulse bg-[#fcfbf9]">
      <div className="h-[340px] bg-[#14243d]" />

      <div className="container-main py-14">
        <div className="h-8 w-64 bg-[#eeeae3]" />
        <div className="mt-8 grid gap-5 lg:grid-cols-2">
          <div className="h-72 bg-[#f0ede7]" />
          <div className="h-72 bg-[#f0ede7]" />
        </div>
      </div>
    </div>
  );
}

export default function CategoryPage({ params, searchParams }) {
  return (
    <Suspense fallback={<CategoryLoading />}>
      <CategoryContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
