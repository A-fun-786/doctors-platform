import ContactForm from "@/components/landing/ContactForm";
import { BRAND_CONFIG } from "@/config/brand.config";

export const metadata = {
  title: BRAND_CONFIG.formatMetaTitle("Contact"),
  description: `Contact ${BRAND_CONFIG.name} for clinic management platform inquiries and support.`,
};

export default function ContactPage() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 via-white to-emerald-50/40 px-4 py-10 sm:px-6 lg:px-8">
      <ContactForm />
    </main>
  );
}
