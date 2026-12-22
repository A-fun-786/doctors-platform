import Link from "next/link";
import { ChevronRight, LogIn, PlusSquare, ShieldPlus } from "lucide-react";
import BrandLogo from "@/components/brand/BrandLogo";
import { BRAND_CONFIG } from "@/config/brand.config";
import { LANDING_FOOTER_QUICK_LINKS } from "@/components/landing/landingConfig";

export default function Footer() {
  const domain = BRAND_CONFIG.domain?.trim() || "example.com";
  const supportEmail =
    BRAND_CONFIG.contact?.supportEmail?.trim() || `support@${domain}`;

  return (
    <footer className="relative overflow-hidden bg-hospital-darkSurface text-hospital-darkText border-t border-hospital-darkBorder">
      {/* Top-left soft brand wave */}
      <svg
        className="pointer-events-none absolute top-0 left-0 w-72 h-24 text-brand-900"
        viewBox="0 0 320 96"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M0 0H260C185 52 95 76 0 84V0Z"
          fill="currentColor"
          fillOpacity="0.55"
        />
        <path
          d="M0 0H185C125 36 65 56 0 64V0Z"
          fill="currentColor"
          fillOpacity="0.85"
        />
      </svg>

      {/* Top-right subtle medical plus */}
      <PlusSquare
        className="pointer-events-none absolute top-6 right-12 w-8 h-8 text-brand-900"
        aria-hidden="true"
      />

      {/* Bottom-right soft brand wave */}
      <svg
        className="pointer-events-none absolute bottom-12 right-0 w-80 h-24 text-brand-900"
        viewBox="0 0 320 96"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M320 96H60C145 72 230 42 320 0V96Z"
          fill="currentColor"
          fillOpacity="0.6"
        />
        <path
          d="M320 96H145C205 78 265 56 320 26V96Z"
          fill="currentColor"
          fillOpacity="0.9"
        />
      </svg>

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 py-12 grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
        {/* Brand Column */}
        <div className="md:col-span-5 flex flex-col gap-3">
          <BrandLogo size="md" variant="dark" />
          <p className="text-sm text-hospital-darkTextMuted leading-relaxed max-w-xs text-pretty">
            {BRAND_CONFIG.description}
          </p>
          {/* Heartbeat / ECG line */}
          <svg
            className="w-48 h-8 text-brand-400"
            viewBox="0 0 200 32"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M2 18H56L64 13L70 22L78 4L86 28L92 14L98 20H116L148 18"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeOpacity="0.65"
            />
          </svg>
        </div>

        {/* Quick Links & Clinic Portals (2-column grid on mobile, 7 cols on desktop) */}
        <div className="md:col-span-7 grid grid-cols-2 gap-6 items-start">
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2 mb-1">
              <span className="w-1 h-4 rounded-full bg-brand-400" />
              <span className="text-[15px] font-semibold text-hospital-darkText">
                Quick Links
              </span>
            </div>
            {LANDING_FOOTER_QUICK_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="inline-flex items-center gap-1 text-sm text-hospital-darkTextMuted hover:text-brand-400 transition-colors duration-150 ease-out"
              >
                <ChevronRight className="w-4 h-4 text-brand-400 shrink-0" aria-hidden="true" />
                <span>{link.label}</span>
              </Link>
            ))}
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2 mb-1">
              <span className="w-1 h-4 rounded-full bg-brand-400" />
              <span className="text-[15px] font-semibold text-hospital-darkText">
                Clinic Portals
              </span>
            </div>
            <Link
              href="/register"
              className="inline-flex items-center gap-2 text-sm text-hospital-darkTextMuted hover:text-brand-400 transition-colors duration-150 ease-out"
            >
              <ShieldPlus className="w-4 h-4 text-brand-400 shrink-0" aria-hidden="true" />
              <span>Clinic Registration</span>
            </Link>
            <Link
              href="/login"
              className="inline-flex items-center gap-2 text-sm text-hospital-darkTextMuted hover:text-brand-400 transition-colors duration-150 ease-out"
            >
              <LogIn className="w-4 h-4 text-brand-400 shrink-0" aria-hidden="true" />
              <span>Clinic Login</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Bottom Copyright Bar */}
      <div className="relative bg-hospital-darkElevated border-t border-hospital-darkBorder">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-col sm:flex-row items-center justify-between gap-3">
          <span className="text-xs font-semibold text-hospital-darkTextMuted">
            {BRAND_CONFIG.copyright()}
          </span>
          <nav aria-label="Footer legal links" className="flex items-center gap-3">
            <Link
              href="/terms"
              className="text-xs font-semibold text-hospital-darkTextMuted hover:text-brand-400 transition-colors duration-150 ease-out"
            >
              Terms
            </Link>
            <span className="text-brand-400/40" aria-hidden="true">
              |
            </span>
            <Link
              href="/privacy"
              className="text-xs font-semibold text-hospital-darkTextMuted hover:text-brand-400 transition-colors duration-150 ease-out"
            >
              Privacy and Policy
            </Link>
            <span className="text-brand-400/40" aria-hidden="true">
              |
            </span>
            <a
              href={`mailto:${supportEmail}`}
              className="text-xs font-semibold text-hospital-darkTextMuted hover:text-brand-400 transition-colors duration-150 ease-out"
            >
              Contact
            </a>
          </nav>
        </div>
      </div>
    </footer>
  );
}
