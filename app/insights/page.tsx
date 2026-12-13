import type { Metadata } from "next";
import OwnerInsightsPortal from "@/components/insights/OwnerInsightsPortal";
import { BRAND_CONFIG } from "@/config/brand.config";

export const metadata: Metadata = {
  title: BRAND_CONFIG.formatMetaTitle("Owner Insights"),
  robots: { index: false, follow: false },
};

export default function OwnerInsightsPage() {
  return <OwnerInsightsPortal />;
}
