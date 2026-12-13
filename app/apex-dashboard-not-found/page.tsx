import type { Metadata } from "next";
import Link from "next/link";
import { Compass } from "lucide-react";
import BrandLogo from "@/components/brand/BrandLogo";
import { BRAND_CONFIG } from "@/config/brand.config";

export const metadata: Metadata = {
  title: BRAND_CONFIG.formatMetaTitle("Workspace Moved"),
  robots: { index: false, follow: false },
};

export default function ApexDashboardNotFoundPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-hospital-surface px-4">
      <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center space-y-5">
        <div className="flex justify-center">
          <BrandLogo size="md" />
        </div>
        <div className="w-12 h-12 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto text-slate-500">
          <Compass className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-xl font-bold text-slate-900">
            Looking for your clinic?
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Ask your clinic for its address. Clinic dashboards live on your clinic&apos;s own web address.
          </p>
        </div>
        <div className="flex items-center justify-center gap-3 pt-1">
          <Link
            href="/login"
            className="inline-flex items-center justify-center px-4 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-xs font-semibold text-white"
          >
            Clinic Owner Sign In
          </Link>
        </div>
      </div>
    </div>
  );
}
