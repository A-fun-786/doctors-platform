import Link from "next/link";
import Navbar from "@/components/landing/Navbar";
import Footer from "@/components/landing/Footer";
import { BRAND_CONFIG } from "@/config/brand.config";

export const metadata = {
  title: BRAND_CONFIG.formatMetaTitle("Privacy and Policy"),
  description: `Privacy and policy information for ${BRAND_CONFIG.name}.`,
};

export default function PrivacyPage() {
  return (
    <main className="min-h-screen flex flex-col bg-white">
      <Navbar />
      <section className="flex-1 max-w-3xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">
          Privacy and Policy
        </h1>
        <p className="mt-3 text-sm text-slate-500">
          {BRAND_CONFIG.name} Clinic Management Platform
        </p>

        <div className="mt-8 space-y-6 text-slate-600 text-sm sm:text-base leading-relaxed">
          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-slate-900">
              1. Information We Handle
            </h2>
            <p>
              {BRAND_CONFIG.name} processes clinic account details, staff
              access credentials, and appointment scheduling data solely to
              deliver clinic management and patient booking functionality.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-slate-900">
              2. Data Security &amp; Access Control
            </h2>
            <p>
              Access to clinic dashboards, schedules, and patient records is
              protected by role-based permissions and authenticated sessions.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-slate-900">
              3. Contact
            </h2>
            <p>
              For privacy inquiries, please submit a message via our{" "}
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
