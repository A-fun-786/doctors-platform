import type { Metadata } from "next";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { getSiteUrl } from "@/lib/seo";
import { fetchServerTenantBranding } from "@/lib/tenant-branding-server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Service not available",
  robots: { index: false, follow: false },
};

export default async function SuspendedStaffPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const branding = await fetchServerTenantBranding(slug);
  const clinicName = branding?.clinicName || slug;
  const insightsUrl = `${getSiteUrl()}/insights`;

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
      <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center mx-auto text-amber-600">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            {clinicName}
          </p>
          <h1 className="text-xl font-bold text-slate-900">
            Service not available
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            This clinic&apos;s account is currently inactive. Please contact your clinic.
          </p>
        </div>

        <div className="pt-2 border-t border-slate-100">
          <a
            href={insightsUrl}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800"
          >
            <span>Clinic Owner? Manage account on GoSmartClinic</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
}
