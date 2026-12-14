import Link from "next/link";
import BrandLogo from "@/components/brand/BrandLogo";
import { BRAND_CONFIG } from "@/config/brand.config";

export default function Footer() {
  const quickLinks = [
    { label: "Home", href: "/" },
    { label: "Features", href: "/#features" },
    { label: "How It Works", href: "/#how-it-works" },
    { label: "Testimonials", href: "/#testimonials" },
    { label: "FAQ", href: "/#faq" },
  ];

  return (
    <footer className="relative overflow-hidden bg-slate-900 border-t border-slate-800 text-slate-400 text-sm">
      {/* Top-Left Subtle Emerald Wave */}
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 w-72 sm:w-96 lg:w-[460px] h-28 sm:h-36 text-emerald-500/10"
        viewBox="0 0 460 140"
        fill="none"
        preserveAspectRatio="none"
      >
        <path
          d="M0 0H460C365 24 275 88 150 112C80 125 32 120 0 108V0Z"
          fill="currentColor"
        />
        <path
          d="M0 0H320C240 22 170 68 84 82C42 89 16 86 0 80V0Z"
          fill="currentColor"
          fillOpacity="0.65"
        />
      </svg>

      {/* Top-Right Decorative Medical Cross & Accent Pill */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-8 right-6 sm:right-14 flex flex-col items-end gap-5"
      >
        <svg
          className="w-12 h-12 sm:w-14 sm:h-14 text-emerald-400/10"
          viewBox="0 0 48 48"
          fill="currentColor"
        >
          <path d="M19 6h10v13h13v10H29v13H19V29H6V19h13V6z" />
        </svg>
        <span className="hidden sm:block w-5 h-3.5 rounded-l-full bg-emerald-400/10 -mr-6 sm:-mr-14" />
      </div>

      {/* Bottom-Right Subtle Emerald Wave */}
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute bottom-12 right-0 w-64 sm:w-80 lg:w-[420px] h-24 sm:h-32 text-emerald-500/10"
        viewBox="0 0 420 120"
        fill="none"
        preserveAspectRatio="none"
      >
        <path
          d="M420 120H0C110 118 220 96 310 48C355 24 390 8 420 0V120Z"
          fill="currentColor"
        />
        <path
          d="M420 120H140C225 112 300 88 365 44C386 30 404 18 420 12V120Z"
          fill="currentColor"
          fillOpacity="0.55"
        />
      </svg>

      {/* Main Content */}
      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-14 pb-10 sm:pt-16 sm:pb-12">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-10 lg:gap-12 items-start">
          {/* Brand Column */}
          <div className="md:col-span-5 space-y-4">
            <BrandLogo
              size="lg"
              variant="dark"
              textClassName="text-xl sm:text-2xl font-bold text-white"
            />
            <p className="text-slate-400 text-sm sm:text-[15px] max-w-sm leading-relaxed">
              {BRAND_CONFIG.description}
            </p>

            {/* Subtle ECG Heartbeat Line */}
            <div className="pt-2 max-w-[260px]" aria-hidden="true">
              <svg
                className="w-full h-9"
                viewBox="0 0 260 36"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <defs>
                  <linearGradient
                    id="footer-ecg-grad"
                    x1="0"
                    y1="0"
                    x2="260"
                    y2="0"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0%" stopColor="#34d399" stopOpacity="0.35" />
                    <stop offset="55%" stopColor="#34d399" stopOpacity="0.75" />
                    <stop offset="100%" stopColor="#34d399" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path
                  d="M0 20H52L58 16L64 20H72L77 25L84 4L91 32L97 14L102 20H260"
                  stroke="url(#footer-ecg-grad)"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          </div>

          {/* Quick Links Column */}
          <div className="md:col-span-4">
            <h4 className="flex items-center gap-2.5 text-white font-bold text-base mb-4">
              <span
                aria-hidden="true"
                className="inline-block w-1 h-5 rounded-full bg-emerald-500"
              />
              Quick Links
            </h4>
            <ul className="space-y-2.5">
              {quickLinks.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="group inline-flex items-center gap-2.5 text-slate-300 hover:text-white transition-colors"
                  >
                    <svg
                      aria-hidden="true"
                      className="w-3.5 h-3.5 text-emerald-400 shrink-0 transition-transform group-hover:translate-x-0.5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="m9 18 6-6-6-6" />
                    </svg>
                    <span>{item.label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Clinic Portals Column */}
          <div className="md:col-span-3">
            <h4 className="flex items-center gap-2.5 text-white font-bold text-base mb-4">
              <span
                aria-hidden="true"
                className="inline-block w-1 h-5 rounded-full bg-emerald-500"
              />
              Clinic Portals
            </h4>
            <ul className="space-y-3">
              <li>
                <Link
                  href="/register"
                  className="group inline-flex items-center gap-3 text-slate-300 hover:text-white transition-colors"
                >
                  <svg
                    aria-hidden="true"
                    className="w-4 h-4 text-emerald-400 shrink-0"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
                    <path d="M9 12h6" />
                    <path d="M12 9v6" />
                  </svg>
                  <span>Clinic Registration</span>
                </Link>
              </li>
              <li>
                <Link
                  href="/login"
                  className="group inline-flex items-center gap-3 text-slate-300 hover:text-white transition-colors"
                >
                  <svg
                    aria-hidden="true"
                    className="w-4 h-4 text-emerald-400 shrink-0"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                    <polyline points="10 17 15 12 10 7" />
                    <line x1="15" x2="3" y1="12" y2="12" />
                  </svg>
                  <span>Clinic Login</span>
                </Link>
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Bottom Footer Bar */}
      <div className="relative z-10 border-t border-slate-800 bg-slate-950/60">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs sm:text-sm text-slate-400">
          <p className="text-center sm:text-left">{BRAND_CONFIG.copyright()}</p>
          <nav
            aria-label="Footer legal links"
            className="flex flex-wrap items-center justify-center gap-3 sm:gap-4"
          >
            <Link
              href="/terms"
              className="hover:text-white transition-colors"
            >
              Terms
            </Link>
            <span aria-hidden="true" className="text-slate-700">
              |
            </span>
            <Link
              href="/privacy"
              className="hover:text-white transition-colors"
            >
              Privacy and Policy
            </Link>
          </nav>
        </div>
      </div>
    </footer>
  );
}
