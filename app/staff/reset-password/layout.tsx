import type { Metadata } from "next";
import { BRAND_CONFIG } from "@/config/brand.config";

export const metadata: Metadata = {
  title: BRAND_CONFIG.formatMetaTitle("Staff Password Reset"),
  robots: {
    index: false,
    follow: false,
  },
};

export default function StaffResetPasswordLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}

