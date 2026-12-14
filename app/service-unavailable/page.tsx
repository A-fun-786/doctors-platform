import type { Metadata } from "next";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import BrandLogo from "@/components/brand/BrandLogo";
import { BRAND_CONFIG } from "@/config/brand.config";

export const metadata: Metadata = {
  title: BRAND_CONFIG.formatMetaTitle("Service Temporarily Unavailable"),
  robots: { index: false, follow: false },
};

export default function ServiceUnavailablePage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-hospital-surface px-4">
      <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center space-y-5">
        <div className="flex justify-center">
          <BrandLogo size="md" />
        </div>
        <div className="w-12 h-12 rounded-2xl bg-brand-50 border border-brand-200 flex items-center justify-center mx-auto text-brand-600">
          <RefreshCw className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-xl font-bold text-slate-900">
            Service temporarily unavailable
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {BRAND_CONFIG.name} is performing a brief update. Please wait a moment and try loading this page again.
          </p>
        </div>
        <div className="pt-1">
          <Link
            href="/"
            className="inline-flex items-center justify-center px-4 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-xs font-semibold text-white transition-colors"
          >
            Try again
          </Link>
        </div>
      </div>
    </div>
  );
}
