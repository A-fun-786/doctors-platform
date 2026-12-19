"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import BrandLogo from "@/components/brand/BrandLogo";

/**
 * Landing Page Navbar
 * - Mobile (< lg): BrandLogo left, "Signup / Login" pill + Hamburger toggle right, collapsible dropdown nav
 * - Desktop (>= lg): BrandLogo left, smooth-scroll links center, "Signup / Login" pill right
 */
export default function Navbar() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Close mobile menu on Escape key
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileMenuOpen]);

  const navLinks = [
    { label: "Features", href: "/#features" },
    { label: "How It Works", href: "/#how-it-works" },
    { label: "Testimonials", href: "/#testimonials" },
    { label: "FAQ", href: "/#faq" },
  ];

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    setMobileMenuOpen(false);
    if (href.startsWith("/#") || href.startsWith("#")) {
      const targetId = href.replace(/^\/?#/, "");
      const elem = document.getElementById(targetId);
      if (elem) {
        e.preventDefault();
        elem.scrollIntoView({ behavior: "smooth" });
        if (typeof window !== "undefined" && window.history.pushState) {
          window.history.pushState(null, "", `#${targetId}`);
        }
      }
    }
  };

  return (
    <header className="sticky top-0 z-40 w-full bg-hospital-card border-b border-hospital-border transition-all">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 lg:h-16 flex items-center justify-between gap-3 lg:gap-6">
        {/* Left: Brand Logo */}
        <BrandLogo size="md" className="shrink-0" textClassName="text-[15px] lg:text-lg font-bold" />

        {/* Center Navigation Links (Desktop: smooth scroll) */}
        <nav aria-label="Primary" className="hidden lg:flex items-center gap-6">
          {navLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={(e) => handleLinkClick(e, link.href)}
              className="text-sm font-semibold text-hospital-textMuted hover:text-brand-700 transition-colors duration-150 ease-out"
            >
              {link.label}
            </Link>
          ))}
        </nav>

        {/* Right Actions: Signup / Login + Mobile Hamburger Toggle */}
        <div className="flex items-center gap-2 shrink-0">
          <Link
            href="/login"
            className="inline-flex items-center justify-center text-xs lg:text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 px-3 lg:px-4 py-1.5 lg:py-2.5 rounded-full transition-colors duration-150 ease-out whitespace-nowrap"
          >
            Signup / Login
          </Link>
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label="Toggle navigation menu"
            aria-expanded={mobileMenuOpen}
            className="lg:hidden w-9 h-9 rounded-md border border-hospital-border bg-hospital-card text-hospital-textMain flex items-center justify-center hover:bg-hospital-surface transition-colors focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            {mobileMenuOpen ? (
              <X className="w-5 h-5" aria-hidden="true" />
            ) : (
              <Menu className="w-5 h-5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Collapsible Mobile Menu */}
      {mobileMenuOpen && (
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden border-t border-hospital-border bg-hospital-card px-4 py-3 flex flex-col gap-2"
        >
          {navLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={(e) => handleLinkClick(e, link.href)}
              className="py-2 text-sm font-semibold text-hospital-textMain hover:text-brand-700 transition-colors"
            >
              {link.label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}
