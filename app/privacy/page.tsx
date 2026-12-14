import type { Metadata } from "next";
import { BRAND_CONFIG } from "@/config/brand.config";
import LegalDocumentLayout from "@/components/legal/LegalDocumentLayout";
import { getPrivacyDocumentData } from "@/components/legal/privacyContent";

const pageTitle = BRAND_CONFIG.formatMetaTitle
  ? BRAND_CONFIG.formatMetaTitle("Privacy Policy")
  : `Privacy Policy - ${BRAND_CONFIG.name}`;

const pageDescription = `Read the ${BRAND_CONFIG.name} Privacy Policy covering clinic accounts, Google Sign-In data handling, patient appointment privacy, security controls, and DPDP Act rights.`;

export const metadata: Metadata = {
  title: pageTitle,
  description: pageDescription,
  alternates: {
    canonical: "/privacy",
  },
  openGraph: {
    title: pageTitle,
    description: pageDescription,
    url: "/privacy",
    type: "website",
    siteName: BRAND_CONFIG.name,
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function PrivacyPolicyPage() {
  const document = getPrivacyDocumentData(BRAND_CONFIG);
  return <LegalDocumentLayout document={document} />;
}
