"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, Search, Menu, X } from "lucide-react";

import { useAuthSession, useLogout } from "@/features/auth/hooks/useAuth";
import TrendPilotLogo from "./TrendPilotLogo";

const navigation = [
  { label: "Home", href: "/" },
  { label: "Articles", href: "/articles" },
  { label: "Business", href: "/category/business" },
  { label: "Technology", href: "/category/technology" },
  { label: "Finance", href: "/category/finance" },
  { label: "Education", href: "/category/education" },
  { label: "Lifestyle", href: "/category/lifestyle" },
  { label: "Innovation", href: "/category/innovation" },
  { label: "About", href: "/about" },
];

function isActiveLink(pathname, href) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function AuthLinks({ session, onNavigate, onLogout, logoutPending }) {
  if (session) {
    const accountLabel =
      session.profile?.displayName ||
      session.user?.email?.split("@")[0] ||
      "Account";

    return (
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <span
          className="max-w-[180px] truncate text-sm font-semibold text-[#26354a]"
          title={session.user?.email || accountLabel}
        >
          {accountLabel}
        </span>

        <button
          type="button"
          onClick={onLogout}
          disabled={logoutPending}
          className="inline-flex cursor-pointer items-center justify-center gap-2 border border-[#dfe2e8] px-4 py-2.5 text-xs font-semibold text-[#26354a] transition hover:border-[#b99658] hover:text-[#98743d] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <LogOut size={15} aria-hidden="true" />
          {logoutPending ? "Signing out..." : "Sign out"}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <Link
        href="/auth/login"
        onClick={onNavigate}
        className="border border-[#dfe2e8] px-4 py-2.5 text-center text-xs font-semibold text-[#26354a] transition hover:border-[#b99658] hover:text-[#98743d]"
      >
        Sign in
      </Link>

      <Link
        href="/auth/register"
        onClick={onNavigate}
        className="bg-[#14243d] px-4 py-2.5 text-center text-xs font-semibold !text-white transition hover:bg-[#203653]"
      >
        Create account
      </Link>
    </div>
  );
}

function NavigationLink({ item, pathname, onClick }) {
  const active = isActiveLink(pathname, item.href);

  return (
    <Link
      href={item.href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`relative py-4 text-[10px] font-bold tracking-[0.12em] whitespace-nowrap uppercase transition-colors ${
        active
          ? "text-[#98743d] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[#b99658]"
          : "text-[#4b5563] hover:text-[#98743d]"
      }`}
    >
      {item.label}
    </Link>
  );
}

export default function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false);

  const pathname = usePathname();
  const router = useRouter();

  const { data: session } = useAuthSession();
  const logout = useLogout();

  useEffect(() => {
    if (!menuOpen) return undefined;

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  function closeMenu() {
    setMenuOpen(false);
  }

  function handleLogout() {
    logout.mutate(undefined, {
      onSuccess: () => {
        closeMenu();
        router.refresh();
      },
    });
  }

  if (pathname.includes("/auth")) return null;

  return (
    <header className="site-header sticky top-0 z-50 bg-white">
      {/* Publication information strip */}
      <div className="bg-[#14243d] text-white">
        <div className="container-main flex min-h-9 items-center justify-between gap-4">
          <p className="text-[9px] font-semibold tracking-[0.14em] text-white/80 uppercase">
            Independent ideas. Meaningful perspectives.
          </p>

          <div className="hidden items-center gap-5 sm:flex">
            <Link
              href="/about"
              className="text-[9px] font-semibold tracking-[0.12em] text-[#d5b77e] uppercase transition hover:text-white"
            >
              About
            </Link>

            <Link
              href="/newsletter"
              className="text-[9px] font-semibold tracking-[0.12em] text-[#d5b77e] uppercase transition hover:text-white"
            >
              Newsletter
            </Link>
          </div>
        </div>
      </div>

      {/* Publication masthead */}
      <div className="container-main">
        <div className="relative flex min-h-[112px] items-center justify-center border-b border-[#e8e9ed] py-4">
          <Link
            href="/"
            aria-label="TrendPilot homepage"
            onClick={closeMenu}
            className="block"
          >
            <TrendPilotLogo priority />
          </Link>

          <div className="absolute right-0 flex items-center gap-2 sm:gap-3">
            <Link
              href="/search"
              aria-label="Search articles"
              className="flex h-10 w-10 items-center justify-center border border-[#e8e9ed] text-[#14243d] transition hover:border-[#b99658] hover:text-[#98743d]"
            >
              <Search size={18} aria-hidden="true" />
            </Link>

            <Link
              href="/newsletter"
              className="hidden bg-[#14243d] px-4 py-3 text-[10px] font-bold tracking-[0.08em] !text-white uppercase transition hover:bg-[#203653] sm:block"
            >
              Subscribe
            </Link>
          </div>

          <button
            type="button"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="mobile-navigation"
            onClick={() => setMenuOpen((open) => !open)}
            className="absolute left-0 flex h-10 w-10 cursor-pointer items-center justify-center rounded-md border border-[#e8e9ed] text-[#14243d] transition hover:border-[#b99658] xl:hidden"
          >
            {menuOpen ? (
              <X size={20} aria-hidden="true" />
            ) : (
              <Menu size={20} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Desktop category navigation */}
      <div className="hidden border-b border-[#dedede] xl:block">
        <nav
          aria-label="Main navigation"
          className="container-main flex items-center justify-between gap-5"
        >
          {navigation.map((item) => (
            <NavigationLink key={item.href} item={item} pathname={pathname} />
          ))}

          <AuthLinks
            session={session}
            onNavigate={closeMenu}
            onLogout={handleLogout}
            logoutPending={logout.isPending}
          />
        </nav>
      </div>

      {/* Mobile and tablet navigation */}
      <div
        id="mobile-navigation"
        aria-hidden={!menuOpen}
        inert={!menuOpen}
        className={`absolute inset-x-0 top-full z-50 overflow-hidden border-t border-[#e8e9ed] bg-white shadow-xl transition-[max-height,opacity,transform] duration-300 xl:hidden ${
          menuOpen
            ? "max-h-[700px] translate-y-0 opacity-100"
            : "pointer-events-none max-h-0 -translate-y-2 opacity-0"
        }`}
      >
        <div className="container-main py-5">
          <nav
            aria-label="Mobile navigation"
            className="grid grid-cols-2 gap-1 sm:grid-cols-3"
          >
            {navigation.map((item) => (
              <NavigationLink
                key={item.href}
                item={item}
                pathname={pathname}
                onClick={closeMenu}
              />
            ))}
          </nav>

          <div className="mt-4 flex flex-col gap-3 border-t border-[#e8e9ed] pt-4">
            <div className="flex gap-3 sm:hidden">
              <Link
                href="/newsletter"
                onClick={closeMenu}
                className="flex-1 bg-[#14243d] px-4 py-3 text-center text-xs font-bold !text-white"
              >
                Subscribe
              </Link>

              <Link
                href="/search"
                onClick={closeMenu}
                className="flex-1 border border-[#dfe2e8] px-4 py-3 text-center text-xs font-bold text-[#26354a]"
              >
                Search
              </Link>
            </div>

            <AuthLinks
              session={session}
              onNavigate={closeMenu}
              onLogout={handleLogout}
              logoutPending={logout.isPending}
            />
          </div>
        </div>
      </div>
    </header>
  );
}
