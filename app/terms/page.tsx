import Link from "next/link";
import Navbar from "@/components/landing/Navbar";
import Footer from "@/components/landing/Footer";
import { BRAND_CONFIG } from "@/config/brand.config";

export const metadata = {
  title: BRAND_CONFIG.formatMetaTitle("Terms"),
  description: `Terms of service for ${BRAND_CONFIG.name}.`,
};

export default function TermsPage() {
  return (
    <main className="min-h-screen flex flex-col bg-white">
      <Navbar />
      <section className="flex-1 max-w-3xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">
          Terms of Service
        </h1>
        <p className="mt-3 text-sm text-slate-500">
          {BRAND_CONFIG.name} Clinic Management Platform
        </p>

        <div className="mt-8 space-y-6 text-slate-600 text-sm sm:text-base leading-relaxed">
          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-slate-900">
              1. Platform Usage
            </h2>
            <p>
              {BRAND_CONFIG.name} provides clinic management tools for
              appointments, billing, patient records, and daily clinic
              operations. Clinics and authorized staff are responsible for
              maintaining the confidentiality of their login credentials.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-slate-900">
              2. Clinic Responsibilities
            </h2>
            <p>
              Each clinic is responsible for the accuracy of its practitioner
              schedules, patient records, and clinical documentation entered
              into the platform.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-slate-900">
              3. Questions
            </h2>
            <p>
              If you have questions about these terms, please reach out through
              our{" "}
              <Link
                href="/contact"
                className="text-emerald-600 hover:text-emerald-700 font-medium underline underline-offset-2"
              >
                Contact page
              </Link>
              .
            </p>
          </section>
        </div>
      </section>
      <Footer />
    </main>
  );
}
