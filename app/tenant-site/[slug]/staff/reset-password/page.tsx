import { Suspense } from "react";
import type { Metadata } from "next";
import StaffResetPasswordForm from "@/components/auth/StaffResetPasswordForm";
import { fetchServerTenantBranding } from "@/lib/tenant-branding-server";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const branding = await fetchServerTenantBranding(slug);
  const label = branding?.clinicName || slug;
  return {
    title: `Staff Password Reset | ${label}`,
    robots: { index: false, follow: false },
  };
}

export default async function SubdomainStaffResetPasswordPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const cleanSlug = (slug || "").trim().toLowerCase();
  const branding = await fetchServerTenantBranding(cleanSlug);

  return (
    <Suspense fallback={<div className="min-h-screen bg-hospital-surface" />}>
      <StaffResetPasswordForm
        clinicSlug={branding?.slug || cleanSlug}
        clinicName={branding?.clinicName || cleanSlug}
        clinicLogoUrl={branding?.clinicLogoUrl || null}
      />
    </Suspense>
  );
}
