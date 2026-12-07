import type { Metadata } from "next";
import { BRAND_CONFIG } from "@/config/brand.config";

export const metadata: Metadata = {
  title: BRAND_CONFIG.formatMetaTitle("Dashboard"),
  robots: {
    index: false,
    follow: false,
  },
};

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}

