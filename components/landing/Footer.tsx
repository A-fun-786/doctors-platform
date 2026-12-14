import Link from "next/link";
import BrandLogo from "@/components/brand/BrandLogo";
import { BRAND_CONFIG } from "@/config/brand.config";

export default function Footer() {
  const domain = BRAND_CONFIG.domain?.trim() || "example.com";
  const supportEmail =
    BRAND_CONFIG.contact?.supportEmail?.trim() || `support@${domain}`;

  return (
    <footer className="bg-slate-900 border-t border-slate-800 text-slate-400 text-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
        <div className="grid grid-cols-1 md:grid-cols-5 gap-8 mb-12">
          {/* Brand Col */}
          <div className="space-y-4 md:col-span-2">
            <BrandLogo size="md" variant="dark" />
            <p className="text-slate-400 text-sm max-w-sm leading-relaxed">
              {BRAND_CONFIG.description}
            </p>
          </div>

          {/* Links: Platform Navigation */}
          <div>
            <h4 className="text-white font-semibold mb-3 uppercase tracking-wider text-xs">
              Platform
            </h4>
            <ul className="space-y-2">
              <li>
                <Link href="/#features" className="hover:text-white transition-colors">
                  Features
                </Link>
              </li>
              <li>
                <Link href="/#preview" className="hover:text-white transition-colors">
                  Live Preview
                </Link>
              </li>
              <li>
                <Link href="/#how-it-works" className="hover:text-white transition-colors">
                  How It Works
                </Link>
              </li>
              <li>
                <Link href="/#testimonials" className="hover:text-white transition-colors">
                  Testimonials
                </Link>
              </li>
              <li>
                <Link href="/#faq" className="hover:text-white transition-colors">
                  FAQ
                </Link>
              </li>
            </ul>
          </div>

          {/* Links: Clinic Portals */}
          <div>
            <h4 className="text-white font-semibold mb-3 uppercase tracking-wider text-xs">
              Clinic Portals
            </h4>
            <ul className="space-y-2">
              <li>
                <Link href="/register" className="hover:text-white transition-colors">
                  Clinic Registration
                </Link>
              </li>
              <li>
                <Link href="/login" className="hover:text-white transition-colors">
                  Clinic Login
                </Link>
              </li>
            </ul>
          </div>

          {/* Links: Legal & Support */}
          <div>
            <h4 className="text-white font-semibold mb-3 uppercase tracking-wider text-xs">
              Legal &amp; Support
            </h4>
            <ul className="space-y-2">
              <li>
                <Link href="/privacy" className="hover:text-white transition-colors">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link href="/terms" className="hover:text-white transition-colors">
                  Terms of Service
                </Link>
              </li>
              <li>
                <a
                  href={`mailto:${supportEmail}`}
                  className="hover:text-white transition-colors break-words"
                >
                  Support ({supportEmail})
                </a>
              </li>
            </ul>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="pt-8 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between text-xs text-slate-400 gap-4">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-4 gap-y-1">
            <p>{BRAND_CONFIG.copyright()}</p>
            <nav aria-label="Footer legal links" className="flex items-center gap-2">
              <Link href="/privacy" className="hover:text-white transition-colors">
                Privacy Policy
              </Link>
              <span aria-hidden="true">·</span>
              <Link href="/terms" className="hover:text-white transition-colors">
                Terms of Service
              </Link>
            </nav>
          </div>
          <p>Smart &amp; Simple Software for Clinics</p>
        </div>
      </div>
    </footer>
  );
}
