import type { Metadata } from "next";
import HandoffRedeemView from "@/components/auth/HandoffRedeemView";
import { BRAND_CONFIG } from "@/config/brand.config";

export const metadata: Metadata = {
  title: BRAND_CONFIG.formatMetaTitle("Signing you in"),
  robots: { index: false, follow: false },
};

export default function ApexAuthHandoffPage() {
  return <HandoffRedeemView mode="owner_portal" clinicName={BRAND_CONFIG.name} />;
}
