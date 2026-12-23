"use client";

import React from "react";
import Link from "next/link";
import BrandLogo from "@/components/brand/BrandLogo";
import { BRAND_CONFIG } from "@/config/brand.config";

export interface AuthSplitShellProps {
  /** Which side the curved welcome panel appears on desktop */
  panelSide?: "left" | "right";
  /** Heading inside the curved primary panel */
  panelHeading: string;
  /** Supporting text inside the curved primary panel */
  panelSubtext: string;
  /** Label for the outlined switch CTA inside the curved panel */
  switchLabel: string;
  /** Route href for the switch CTA (preferred for Next.js navigation) */
  switchHref?: string;
  /** Optional click handler if switching state inline */
  onSwitch?: () => void;
  /** Whether to show the "Back to Home" text link (e.g. on Registration) */
  showBackToHome?: boolean;
  /** Form or verification content rendered in the white panel */
  children: React.ReactNode;
}

/**
 * Reusable full-screen split-panel authentication layout with a top bar
 * (brand logo + back to home), a sweeping curved dark-brand welcome panel
 * that swaps sides between Login and Register, and a bottom copyright/links bar.
 */
export default function AuthSplitShell({
  panelSide = "left",
  panelHeading,
  panelSubtext,
  switchLabel,
  switchHref,
  onSwitch,
  showBackToHome = false,
  children,
}: AuthSplitShellProps) {
  const isLeftPanel = panelSide === "left";

  const panelOrderClass = isLeftPanel
    ? "order-1 md:order-1 rounded-b-[50%] md:rounded-tl-none md:rounded-bl-none md:rounded-r-full"
    : "order-1 md:order-2 rounded-b-[50%] md:rounded-tr-none md:rounded-br-none md:rounded-l-full";

  const formOrderClass = isLeftPanel ? "order-2 md:order-2" : "order-2 md:order-1";

  const switchBtnClass =
    "mt-1 px-7 py-2 md:py-2.5 rounded-xl border border-white/85 text-white text-sm font-semibold hover:bg-white hover:text-brand-800 transition-colors cursor-pointer";

  return (
    <div className="min-h-screen w-full flex flex-col bg-hospital-card md:bg-hospital-surface">
      {/* Tablet & Desktop Top Bar: Brand Logo on Left + optional Back to Home text link on Right */}
      <header className="hidden md:flex shrink-0 w-full items-center justify-between gap-3 px-6 lg:px-8 py-3 bg-hospital-surface border-b border-hospital-border">
        <BrandLogo size="md" href="/" />
        {showBackToHome && (
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-hospital-textMuted hover:text-hospital-textMain transition-colors"
          >
            <span aria-hidden="true">&larr;</span>
            <span>{BRAND_CONFIG.backToHome}</span>
          </Link>
        )}
      </header>

      {/* Split Container (full-bleed stacked on mobile, full-bleed split on tablet/desktop) */}
      <main className="flex-1 w-full flex flex-col md:grid md:grid-cols-12 bg-hospital-card md:overflow-hidden">
        <aside
          className={`${panelOrderClass} md:col-span-6 bg-gradient-to-br from-brand-700 to-brand-900 text-white pt-6 pb-10 px-6 sm:pt-8 sm:pb-12 sm:px-10 md:p-10 lg:p-14 flex flex-col items-center justify-center text-center gap-2.5 md:gap-4`}
        >
          <div className="mb-1">
            <BrandLogo size="sm" variant="dark" href="/" />
          </div>
          <h2 className="text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-white text-balance">
            {panelHeading}
          </h2>
          <p className="text-xs sm:text-sm lg:text-base text-brand-100 text-pretty max-w-sm">
            {panelSubtext}
          </p>
          {switchHref ? (
            <Link href={switchHref} className={switchBtnClass}>
              {switchLabel}
            </Link>
          ) : (
            <button type="button" onClick={onSwitch} className={switchBtnClass}>
              {switchLabel}
            </button>
          )}
        </aside>

        <section
          className={`${formOrderClass} flex-1 md:col-span-6 px-6 pt-6 pb-4 sm:px-10 sm:py-6 md:px-8 lg:px-12 md:py-6 flex flex-col items-center justify-between md:justify-center`}
        >
          <div className="w-full max-w-sm flex flex-col items-center gap-2.5 my-auto md:my-0">
            {children}
          </div>

          {/* Mobile Bottom Back-to-Home Link */}
          {showBackToHome && (
            <div className="md:hidden pt-6 pb-2 flex items-center justify-center">
              <Link
                href="/"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-hospital-textMuted hover:text-hospital-textMain transition-colors"
              >
                <span aria-hidden="true">&larr;</span>
                <span>{BRAND_CONFIG.backToHome}</span>
              </Link>
            </div>
          )}
        </section>
      </main>

      {/* Tablet & Desktop Bottom Bar: Copyright on Left, Privacy / Terms / Help on Right */}
      <footer className="hidden md:flex shrink-0 w-full flex-row items-center justify-between gap-2 px-6 lg:px-8 py-2.5 border-t border-hospital-border bg-hospital-surface text-xs text-hospital-textMuted">
        <span>{BRAND_CONFIG.copyright()}</span>
        <nav aria-label="Footer links" className="flex items-center gap-6">
          <Link
            href="/privacy"
            className="hover:text-hospital-textMain transition-colors"
          >
            Privacy
          </Link>
          <Link
            href="/terms"
            className="hover:text-hospital-textMain transition-colors"
          >
            Terms
          </Link>
          <a
            href={`mailto:${BRAND_CONFIG.contact.supportEmail}`}
            className="hover:text-hospital-textMain transition-colors"
          >
            Help
          </a>
        </nav>
      </footer>
    </div>
  );
}
