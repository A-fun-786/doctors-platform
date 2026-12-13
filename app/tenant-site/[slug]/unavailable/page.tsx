import type { Metadata } from "next";
import { Building2, Phone } from "lucide-react";
import { fetchServerTenantBranding } from "@/lib/tenant-branding-server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Clinic unavailable",
  robots: { index: false, follow: false },
};

export default async function ClinicUnavailablePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const branding = await fetchServerTenantBranding(slug);
  const clinicName = branding?.clinicName || slug;
  const clinicPhone = branding?.clinicPhone || null;

  return (
    <div className="min-h-screen flex items-center justify-center bg-hospital-surface px-4">
      <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto text-slate-600">
          <Building2 className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-brand-700">
            {clinicName}
          </p>
          <h1 className="text-xl font-bold text-slate-900">Clinic unavailable</h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Online booking for {clinicName} is temporarily unavailable.
          </p>
        </div>

        {clinicPhone && (
          <div className="pt-2">
            <a
              href={`tel:${clinicPhone}`}
              className="inline-flex items-center gap-2 px-4 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 text-sm font-semibold text-slate-800 transition-colors"
            >
              <Phone className="w-4 h-4 text-brand-600" />
              <span>{clinicPhone}</span>
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
