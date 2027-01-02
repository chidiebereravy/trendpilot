"use client";

import { usePathname } from "next/navigation";
import { Suspense } from "react";
import Script from "next/script";

import SiteFooter from "@/components/layout/SiteFooter";
import SiteHeader from "@/components/layout/SiteHeader";
import AnalyticsConsent from "@/components/privacy/AnalyticsConsent";
import GoogleAnalytics from "@/components/privacy/GoogleAnalytics";

function SiteChromeContent({ children }) {
  const pathname = usePathname();
  const isDashboard = pathname.startsWith("/dashboard");

  if (isDashboard) {
    return children;
  }

  return (
    <>
      <Script
        id="google-adsense"
        async
        crossOrigin="anonymous"
        strategy="afterInteractive"
        src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-4221836327334303"
      />

      <SiteHeader />
      <main>{children}</main>
      <SiteFooter />
      <AnalyticsConsent />
      <GoogleAnalytics />
    </>
  );
}

export default function SiteChrome({ children }) {
  return (
    <Suspense fallback={<>{children}</>}>
      <SiteChromeContent>{children}</SiteChromeContent>
    </Suspense>
  );
}
