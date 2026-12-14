import React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  FileText,
  Mail,
  ShieldCheck,
} from "lucide-react";
import Navbar from "@/components/landing/Navbar";
import Footer from "@/components/landing/Footer";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";

export interface LegalBrandInput {
  name?: string;
  domain?: string;
  siteUrl?: string;
  backToHome?: string;
  contact?: {
    supportEmail?: string;
    privacyEmail?: string;
  };
}

export interface LegalSectionBullet {
  label?: string;
  text: string;
}

export interface LegalCallout {
  variant: "info" | "warning";
  title: string;
  text: string;
}

export interface LegalSection {
  id: string;
  title: string;
  paragraphs: string[];
  bullets?: LegalSectionBullet[];
  callout?: LegalCallout;
}

export interface LegalContactDetails {
  brandName: string;
  brandDomain: string;
  brandSiteUrl: string;
  backToHome: string;
  privacyEmail: string;
  supportEmail: string;
}

export interface LegalDocumentData {
  title: string;
  badge: string;
  subtitle: string;
  effectiveDate: string;
  lastUpdated: string;
  sections: LegalSection[];
  companionLink: {
    href: string;
    label: string;
    description: string;
  };
  contactHeading: string;
  contactDescription: string;
  contact: LegalContactDetails;
}

interface LegalDocumentLayoutProps {
  document: LegalDocumentData;
}

export default function LegalDocumentLayout({
  document,
}: LegalDocumentLayoutProps) {
  const { contact } = document;

  return (
    <div className="min-h-screen flex flex-col bg-white text-hospital-textMain">
      <Navbar />

      {/* Document Header */}
      <header className="bg-hospital-surface border-b border-hospital-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
            <Link
              href="/"
              className="inline-flex items-center gap-2 text-sm font-semibold text-hospital-textMuted hover:text-brand-700 transition-colors"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span>{contact.backToHome}</span>
            </Link>

            <Link
              href={document.companionLink.href}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:text-brand-800 transition-colors"
            >
              <span>{document.companionLink.label}</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </Link>
          </div>

          <div className="max-w-3xl space-y-4">
            <Badge variant="default" className="text-xs px-2.5 py-1 rounded-full">
              {document.badge}
            </Badge>

            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-hospital-textMain">
              {document.title}
            </h1>

            <p className="text-base sm:text-lg text-hospital-textMuted leading-relaxed">
              {document.subtitle}
            </p>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 text-xs sm:text-sm text-hospital-textSubtle">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-brand-600 shrink-0" />
                <span>
                  <strong className="font-semibold text-hospital-textMain">
                    Effective Date:
                  </strong>{" "}
                  {document.effectiveDate}
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-brand-600 shrink-0" />
                <span>
                  <strong className="font-semibold text-hospital-textMain">
                    Last Updated:
                  </strong>{" "}
                  {document.lastUpdated}
                </span>
              </span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content + Sticky Table of Contents */}
      <main className="flex-1 bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
            {/* Sticky Desktop Table of Contents */}
            <aside className="lg:col-span-4 lg:sticky lg:top-24 min-w-0">
              <Card className="bg-hospital-card border-hospital-border p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-hospital-border">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-hospital-textMain">
                    Table of Contents
                  </h2>
                  <span className="text-xs font-medium text-hospital-textSubtle">
                    {document.sections.length} sections
                  </span>
                </div>

                <nav aria-label="Table of contents">
                  <ol className="space-y-1.5">
                    {document.sections.map((section, index) => (
                      <li key={section.id}>
                        <a
                          href={`#${section.id}`}
                          className="group flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-sm text-hospital-textMuted hover:bg-brand-50 hover:text-brand-800 transition-colors"
                        >
                          <span className="text-xs font-semibold text-brand-700 bg-brand-50 border border-brand-200 rounded px-1.5 py-0.5 mt-0.5 shrink-0">
                            {String(index + 1).padStart(2, "0")}
                          </span>
                          <span className="leading-snug break-words">
                            {section.title}
                          </span>
                        </a>
                      </li>
                    ))}
                  </ol>
                </nav>

                <div className="pt-4 border-t border-hospital-border space-y-2">
                  <p className="text-xs text-hospital-textSubtle leading-relaxed">
                    {document.companionLink.description}
                  </p>
                  <Link
                    href={document.companionLink.href}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:text-brand-800 transition-colors"
                  >
                    <span>{document.companionLink.label}</span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </Link>
                </div>
              </Card>
            </aside>

            {/* Legal Sections & Contact Card */}
            <article className="lg:col-span-8 space-y-6 min-w-0">
              {document.sections.map((section, index) => (
                <section
                  key={section.id}
                  id={section.id}
                  aria-labelledby={`${section.id}-heading`}
                  className="scroll-mt-24"
                >
                  <Card className="bg-hospital-card border-hospital-border p-5 sm:p-8 space-y-4">
                    <h2
                      id={`${section.id}-heading`}
                      className="text-xl sm:text-2xl font-bold text-hospital-textMain tracking-tight flex items-start gap-3"
                    >
                      <span className="inline-flex items-center justify-center text-xs sm:text-sm font-bold text-brand-700 bg-brand-50 border border-brand-200 rounded-lg px-2.5 py-1 mt-0.5 shrink-0">
                        {index + 1}
                      </span>
                      <span className="break-words">{section.title}</span>
                    </h2>

                    {section.callout && (
                      <div
                        className={
                          section.callout.variant === "warning"
                            ? "rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950 flex items-start gap-3"
                            : "rounded-xl border border-brand-200 bg-brand-50 p-4 text-brand-950 flex items-start gap-3"
                        }
                      >
                        {section.callout.variant === "warning" ? (
                          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                        ) : (
                          <ShieldCheck className="w-5 h-5 text-brand-700 shrink-0 mt-0.5" />
                        )}
                        <div className="space-y-1 min-w-0">
                          <p className="text-sm font-bold leading-snug">
                            {section.callout.title}
                          </p>
                          <p className="text-sm leading-relaxed break-words">
                            {section.callout.text}
                          </p>
                        </div>
                      </div>
                    )}

                    <div className="space-y-3">
                      {section.paragraphs.map((paragraph, pIdx) => (
                        <p
                          key={pIdx}
                          className="text-sm sm:text-base text-hospital-textMuted leading-relaxed break-words"
                        >
                          {paragraph}
                        </p>
                      ))}
                    </div>

                    {section.bullets && section.bullets.length > 0 && (
                      <ul className="space-y-2.5 pt-1">
                        {section.bullets.map((bullet, bIdx) => (
                          <li
                            key={bIdx}
                            className="flex items-start gap-3 text-sm sm:text-base text-hospital-textMuted leading-relaxed"
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-brand-600 mt-2.5 shrink-0"
                              aria-hidden="true"
                            />
                            <span className="min-w-0 break-words">
                              {bullet.label && (
                                <strong className="font-semibold text-hospital-textMain">
                                  {bullet.label}:{" "}
                                </strong>
                              )}
                              {bullet.text}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                </section>
              ))}

              {/* Bottom Contact & Grievance Card */}
              <section
                id="contact-grievance"
                aria-labelledby="contact-grievance-heading"
                className="scroll-mt-24"
              >
                <Card className="bg-hospital-surface border-hospital-border p-5 sm:p-8 space-y-5">
                  <div className="space-y-2">
                    <h2
                      id="contact-grievance-heading"
                      className="text-xl sm:text-2xl font-bold text-hospital-textMain tracking-tight"
                    >
                      {document.contactHeading}
                    </h2>
                    <p className="text-sm sm:text-base text-hospital-textMuted leading-relaxed break-words">
                      {document.contactDescription}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="rounded-xl border border-hospital-border bg-hospital-card p-4 space-y-1.5 min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-wider text-hospital-textSubtle">
                        Privacy &amp; Grievance Officer
                      </p>
                      <a
                        href={`mailto:${contact.privacyEmail}`}
                        className="inline-flex items-center gap-2 text-sm font-semibold text-brand-700 hover:text-brand-800 break-all"
                      >
                        <Mail className="w-4 h-4 shrink-0" />
                        <span>{contact.privacyEmail}</span>
                      </a>
                    </div>

                    <div className="rounded-xl border border-hospital-border bg-hospital-card p-4 space-y-1.5 min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-wider text-hospital-textSubtle">
                        Platform Support
                      </p>
                      <a
                        href={`mailto:${contact.supportEmail}`}
                        className="inline-flex items-center gap-2 text-sm font-semibold text-brand-700 hover:text-brand-800 break-all"
                      >
                        <Mail className="w-4 h-4 shrink-0" />
                        <span>{contact.supportEmail}</span>
                      </a>
                    </div>
                  </div>

                  <p className="text-xs text-hospital-textSubtle break-words">
                    Published by {contact.brandName} at{" "}
                    <a
                      href={contact.brandSiteUrl}
                      className="font-medium text-brand-700 hover:text-brand-800 underline underline-offset-2"
                    >
                      {contact.brandDomain}
                    </a>
                    .
                  </p>
                </Card>
              </section>
            </article>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
