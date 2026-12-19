"use client";

import { useState, useSyncExternalStore } from "react";
import { Check, Copy, Mail, Share2 } from "lucide-react";

function subscribeToShareSupport() {
  return () => {};
}

function getShareSupportSnapshot() {
  return typeof navigator !== "undefined" && !!navigator.share;
}

function getServerShareSupportSnapshot() {
  return false;
}

function SocialIcon({ name }) {
  const common = {
    width: 19,
    height: 19,
    viewBox: "0 0 24 24",
    fill: "currentColor",
    "aria-hidden": true,
  };

  switch (name) {
    case "WhatsApp":
      return (
        <svg {...common}>
          <path d="M20.52 3.48A11.82 11.82 0 0 0 12.08 0C5.5 0 .15 5.35.15 11.93c0 2.1.55 4.15 1.6 5.96L0 24l6.27-1.64a11.9 11.9 0 0 0 5.8 1.48h.01c6.57 0 11.92-5.35 11.92-11.93 0-3.18-1.24-6.17-3.48-8.43ZM12.08 21.8a9.9 9.9 0 0 1-5.05-1.38l-.36-.21-3.72.98.99-3.63-.24-.37a9.84 9.84 0 0 1-1.51-5.26c0-5.46 4.44-9.9 9.9-9.9 2.65 0 5.14 1.03 7.01 2.9a9.85 9.85 0 0 1 2.9 7c0 5.46-4.45 9.9-9.92 9.9Zm5.43-7.41c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.47-.88-.79-1.47-1.76-1.64-2.06-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.08-.79.37-.27.3-1.04 1.02-1.04 2.49s1.07 2.89 1.22 3.09c.15.2 2.1 3.2 5.08 4.49.71.3 1.27.49 1.7.63.72.23 1.37.2 1.89.12.58-.09 1.76-.72 2.01-1.42.25-.7.25-1.29.17-1.42-.07-.12-.27-.2-.57-.35Z" />
        </svg>
      );

    case "Facebook":
      return (
        <svg {...common}>
          <path d="M13.5 21v-8.2h2.76l.41-3.2H13.5V7.56c0-.93.26-1.56 1.59-1.56h1.7V3.14c-.29-.04-1.3-.14-2.47-.14-2.45 0-4.13 1.5-4.13 4.25V9.6H7.42v3.2h2.77V21h3.31Z" />
        </svg>
      );

    case "X":
      return (
        <svg {...common}>
          <path d="M18.9 2H22l-6.78 7.75L23.2 22h-6.25l-4.9-7.4L5.58 22H2.45l7.25-8.29L1.8 2h6.4l4.43 6.76L18.9 2Zm-1.1 18h1.73L7.27 3.89H5.41L17.8 20Z" />
        </svg>
      );

    case "LinkedIn":
      return (
        <svg {...common}>
          <path d="M5.16 3a2.16 2.16 0 1 0 0 4.32 2.16 2.16 0 0 0 0-4.32ZM3.3 9h3.72v12H3.3V9Zm5.98 0h3.56v1.64h.05c.5-.94 1.7-1.93 3.5-1.93 3.75 0 4.44 2.47 4.44 5.68V21h-3.72v-5.86c0-1.4-.03-3.2-1.95-3.2-1.95 0-2.25 1.52-2.25 3.1V21H9.28V9Z" />
        </svg>
      );

    case "Telegram":
      return (
        <svg {...common}>
          <path d="M21.8 3.2 18.5 20c-.25 1.18-.92 1.47-1.86.92l-5.15-3.8-2.49 2.4c-.28.28-.52.52-1.06.52l.37-5.25 9.56-8.64c.42-.37-.09-.58-.65-.21L5.4 13.37.3 11.77c-1.1-.34-1.12-1.1.23-1.64L20.45 2.5c.92-.34 1.72.22 1.35.7Z" />
        </svg>
      );

    case "Pinterest":
      return (
        <svg {...common}>
          <path d="M12 2a10 10 0 0 0-3.64 19.31c-.05-.83-.01-1.82.2-2.73l1.47-6.23s-.36-.72-.36-1.78c0-1.67.97-2.91 2.18-2.91 1.03 0 1.53.77 1.53 1.7 0 1.03-.66 2.57-1 4-.28 1.2.6 2.18 1.78 2.18 2.14 0 3.58-2.75 3.58-6.01 0-2.48-1.67-4.34-4.7-4.34-3.43 0-5.57 2.56-5.57 5.41 0 .98.29 1.67.74 2.2.21.25.24.35.16.63l-.23.93c-.07.3-.3.4-.56.29-1.57-.64-2.3-2.36-2.3-4.29 0-3.19 2.7-7.02 8.05-7.02 4.3 0 7.13 3.11 7.13 6.45 0 4.42-2.46 7.73-6.08 7.73-1.22 0-2.37-.66-2.77-1.41l-.79 3.14c-.24.92-.72 1.84-1.15 2.56A10 10 0 1 0 12 2Z" />
        </svg>
      );

    case "TikTok":
      return (
        <svg {...common}>
          <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.33V2h-3.55v13.67a2.9 2.9 0 0 1-2.9 2.75 2.9 2.9 0 0 1 0-5.8c.3 0 .6.05.88.14V9.14a6.5 6.5 0 1 0 5.57 6.43V8.6a8.36 8.36 0 0 0 4.9 1.57V6.62c-.38.08-.76.1-1.13.07Z" />
        </svg>
      );

    default:
      return <Mail size={19} />;
  }
}

export default function ArticleShareButton({ title, url, imageUrl }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const [tiktokMessage, setTiktokMessage] = useState("");

  const canNativeShare = useSyncExternalStore(
    subscribeToShareSupport,
    getShareSupportSnapshot,
    getServerShareSupportSnapshot,
  );

  const encodedUrl = encodeURIComponent(url);
  const encodedTitle = encodeURIComponent(title);
  const shareText = encodeURIComponent(`${title} ${url}`);

  const pinterestParams = new URLSearchParams({
    url,
    description: title,
  });

  if (imageUrl) {
    pinterestParams.set("media", imageUrl);
  }

  const platforms = [
    {
      name: "WhatsApp",
      href: `https://wa.me/?text=${shareText}`,
    },
    {
      name: "Facebook",
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
    },
    {
      name: "X",
      href: `https://twitter.com/intent/tweet?text=${encodedTitle}&url=${encodedUrl}`,
    },
    {
      name: "LinkedIn",
      href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`,
    },
    {
      name: "Pinterest",
      href: `https://www.pinterest.com/pin/create/button/?${pinterestParams.toString()}`,
    },
    {
      name: "Telegram",
      href: `https://t.me/share/url?url=${encodedUrl}&text=${encodedTitle}`,
    },
    {
      name: "Email",
      href: `mailto:?subject=${encodedTitle}&body=${shareText}`,
    },
  ];

  async function copyArticleUrl() {
    await navigator.clipboard.writeText(url);
  }

  async function handleNativeShare() {
    if (typeof navigator === "undefined" || !navigator.share) return;

    try {
      await navigator.share({ title, url });
    } catch (error) {
      if (error?.name !== "AbortError") {
        console.error("Article sharing failed.");
      }
    }
  }

  async function handleTikTokShare() {
    setTiktokMessage("");
    setCopyError(false);

    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title,
          text: title,
          url,
        });
        return;
      } catch (error) {
        if (error?.name === "AbortError") return;
      }
    }

    try {
      await copyArticleUrl();
      setTiktokMessage(
        "Article link copied. Open TikTok and paste it into your post or message.",
      );
    } catch {
      setTiktokMessage(
        "TikTok does not provide direct website sharing here. Please copy the article URL from your browser.",
      );
    }
  }

  async function handleCopy() {
    setCopyError(false);
    setTiktokMessage("");

    try {
      await copyArticleUrl();
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyError(true);
    }
  }

  return (
    <div className="mt-8 border-t border-[#e9e7e2] pt-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
        <span className="inline-flex items-center gap-2 text-sm font-semibold text-[#14243d]">
          <Share2 size={16} />
          Share article
        </span>

        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          {canNativeShare && (
            <button
              type="button"
              onClick={handleNativeShare}
              aria-label="Share article using your device"
              title="Share article"
              className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#14243d] text-white transition-colors hover:bg-[#263c5d] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b99658] sm:h-11 sm:w-11"
            >
              <Share2 size={18} />
            </button>
          )}

          <button
            type="button"
            onClick={handleCopy}
            aria-label={copied ? "Link copied" : "Copy article link"}
            title={copied ? "Copied" : "Copy link"}
            className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[#e6dfd1] bg-white text-[#14243d] transition-colors hover:border-[#b99658] hover:text-[#9b7842] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b99658] sm:h-11 sm:w-11"
          >
            {copied ? <Check size={18} /> : <Copy size={18} />}
          </button>

          {platforms.map((platform) => (
            <a
              key={platform.name}
              href={platform.href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Share article via ${platform.name}`}
              title={platform.name}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#e6dfd1] bg-white text-[#14243d] transition-colors hover:border-[#b99658] hover:bg-[#f8f6f1] hover:text-[#9b7842] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b99658] sm:h-11 sm:w-11"
            >
              <SocialIcon name={platform.name} />
            </a>
          ))}

          <button
            type="button"
            onClick={handleTikTokShare}
            aria-label="Share article using TikTok or your device"
            title="Share with TikTok"
            className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[#e6dfd1] bg-white text-[#14243d] transition-colors hover:border-[#b99658] hover:bg-[#f8f6f1] hover:text-[#9b7842] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b99658] sm:h-11 sm:w-11"
          >
            <SocialIcon name="TikTok" />
          </button>
        </div>
      </div>

      {copied && (
        <p role="status" className="mt-3 text-xs font-medium text-green-700">
          Article link copied successfully.
        </p>
      )}

      {copyError && (
        <p role="status" className="mt-3 text-xs text-red-600">
          Could not copy the link. Please copy the article URL from your
          browser.
        </p>
      )}

      {tiktokMessage && (
        <p
          role="status"
          className="mt-3 max-w-xl text-xs leading-5 text-[#77736c]"
        >
          {tiktokMessage}
        </p>
      )}
    </div>
  );
}
