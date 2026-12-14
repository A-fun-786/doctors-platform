import type { Metadata } from "next";
import HandoffRedeemView from "@/components/auth/HandoffRedeemView";
import { fetchServerTenantBranding } from "@/lib/tenant-branding-server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Signing you in…",
  robots: { index: false, follow: false },
};

export default async function SubdomainAuthHandoffPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const branding = await fetchServerTenantBranding(slug);

  return (
    <HandoffRedeemView
      mode="tenant"
      clinicName={branding?.clinicName || slug}
      clinicLogoUrl={branding?.clinicLogoUrl || null}
    />
  );
}
