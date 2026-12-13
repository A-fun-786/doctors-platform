import type { Metadata } from "next";
import SuspendedDashboardView from "@/components/auth/SuspendedDashboardView";
import { fetchServerTenantBranding } from "@/lib/tenant-branding-server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Service not available",
  robots: { index: false, follow: false },
};

export default async function SuspendedDashboardPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const branding = await fetchServerTenantBranding(slug);
  return <SuspendedDashboardView clinicName={branding?.clinicName || slug} />;
}
