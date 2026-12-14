import type { Metadata } from "next";
import OwnerPortal from "@/components/portal/OwnerPortal";
import { BRAND_CONFIG } from "@/config/brand.config";

export const metadata: Metadata = {
  title: BRAND_CONFIG.formatMetaTitle("Owner Portal"),
  robots: { index: false, follow: false },
};

export default function OwnerPortalPage() {
  return <OwnerPortal />;
}
