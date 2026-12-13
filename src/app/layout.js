import "./globals.css";
import Script from "next/script";
import SiteChrome from "@/components/layout/SiteChrome";
import QueryProvider from "@/providers/QueryProvider";
import { getPublicSeoSettings, getSiteUrl } from "@/lib/seo-settings";

export async function generateMetadata() {
  const settings = await getPublicSeoSettings();
  const siteUrl = getSiteUrl();

  const socialImages = settings.default_social_image_url
    ? [settings.default_social_image_url]
    : undefined;

  return {
    metadataBase: new URL(siteUrl),

    title: {
      default: settings.default_title,
      template: settings.title_template,
    },

    alternates: {
      canonical: "/",
    },

    description: settings.default_description,
    applicationName: settings.site_name,
    icons: {
      icon: [
        {
          url: "/favicon.ico",
          type: "image/x-icon",
        },
      ],
      shortcut: "/favicon.ico",
      apple: [
        {
          url: "/favicon.png",
          type: "image/png",
        },
      ],
    },

    keywords: [
      settings.site_name,
      "business",
      "technology",
      "finance",
      "education",
      "lifestyle",
      "digital magazine",
      "insights",
      "broad niches",
      "micro niches",
    ],

    openGraph: {
      type: "website",
      siteName: settings.site_name,
      title: settings.default_title,
      description: settings.default_description,
      ...(socialImages ? { images: socialImages } : {}),
      url: siteUrl,
    },

    twitter: {
      card: socialImages ? "summary_large_image" : "summary",
      title: settings.default_title,
      description: settings.default_description,
      ...(socialImages ? { images: socialImages } : {}),
    },

    robots: {
      index: settings.search_indexing_enabled,
      follow: settings.search_indexing_enabled,
    },
  };
}

export default function RootLayout({ children }) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <head>
        <meta name="google-adsense-account" content="ca-pub-4221836327334303" />
        <meta
          name="google-site-verification"
          content="-OIGx2pUfcKWtUAd50NDRomMg5z61rtLneBGwOugD0E"
        />

        <Script
          id="google-adsense"
          async
          strategy="beforeInteractive"
          crossOrigin="anonymous"
          src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-4221836327334303"
        />
      </head>

      <body>
        <QueryProvider>
          <SiteChrome>{children}</SiteChrome>
        </QueryProvider>
      </body>
    </html>
  );
}
