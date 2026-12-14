import type { Metadata } from "next";
import { BRAND_CONFIG } from "@/config/brand.config";
import LegalDocumentLayout from "@/components/legal/LegalDocumentLayout";
import { getTermsDocumentData } from "@/components/legal/termsContent";

const pageTitle = BRAND_CONFIG.formatMetaTitle
  ? BRAND_CONFIG.formatMetaTitle("Terms of Service")
  : `Terms of Service - ${BRAND_CONFIG.name}`;

const pageDescription = `Review the ${BRAND_CONFIG.name} Terms of Service governing clinic workspaces, subdomains, appointment scheduling, acceptable use, and medical disclaimers.`;

export const metadata: Metadata = {
  title: pageTitle,
  description: pageDescription,
  alternates: {
    canonical: "/terms",
  },
  openGraph: {
    title: pageTitle,
    description: pageDescription,
    url: "/terms",
    type: "website",
    siteName: BRAND_CONFIG.name,
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function TermsOfServicePage() {
  const document = getTermsDocumentData(BRAND_CONFIG);
  return <LegalDocumentLayout document={document} />;
}
