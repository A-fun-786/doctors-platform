import type { Metadata } from "next";
import { Building2 } from "lucide-react";
import BrandLogo from "@/components/brand/BrandLogo";
import { BRAND_CONFIG } from "@/config/brand.config";
import { getSiteUrl } from "@/lib/seo";

export const metadata: Metadata = {
  title: BRAND_CONFIG.formatMetaTitle("Clinic Address Not Found"),
  robots: { index: false, follow: false },
};

export default function TenantNotFoundPage() {
  const apexUrl = getSiteUrl();

  return (
    <div className="min-h-screen flex items-center justify-center bg-hospital-surface px-4">
      <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center space-y-5">
        <div className="flex justify-center">
          <BrandLogo size="md" />
        </div>
        <div className="w-12 h-12 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto text-slate-500">
          <Building2 className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-xl font-bold text-slate-900">
            This clinic address doesn&apos;t exist
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Check the clinic address spelling or ask your clinic administrator for their updated workspace link.
          </p>
        </div>
        <div className="pt-1">
          <a
            href={apexUrl}
            className="inline-flex items-center justify-center px-4 h-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            Visit {BRAND_CONFIG.name}
          </a>
        </div>
      </div>
    </div>
  );
}
