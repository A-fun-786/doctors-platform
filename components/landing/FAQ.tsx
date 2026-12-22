"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { LANDING_FAQS } from "@/components/landing/landingConfig";

export default function FAQ() {
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  const handleToggle = (idx: number) => {
    setOpenIndex((prev) => (prev === idx ? null : idx));
  };

  return (
    <section
      id="faq"
      className="py-10 md:py-16 bg-hospital-card border-t border-hospital-border"
    >
      <div className="max-w-3xl mx-auto px-4 sm:px-6 flex flex-col gap-6 md:gap-10">
        <div className="flex flex-col items-center text-center gap-2 md:gap-3">
          <span className="rounded-full border border-brand-700/30 bg-brand-100/50 text-brand-800 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide">
            Questions &amp; Answers
          </span>
          <h2 className="text-2xl sm:text-3xl lg:text-[34px] lg:leading-[40px] lg:tracking-[-0.5px] font-bold text-hospital-textMain text-balance">
            Frequently Asked Questions
          </h2>
        </div>

        <div className="flex flex-col gap-3">
          {LANDING_FAQS.map((faq, idx) => {
            const isOpen = openIndex === idx;

            return (
              <div
                key={faq.id}
                className="rounded-2xl border border-hospital-border bg-hospital-surface overflow-hidden"
              >
                <button
                  type="button"
                  id={`faq-trigger-${faq.id}`}
                  aria-expanded={isOpen}
                  aria-controls={`faq-answer-${faq.id}`}
                  onClick={() => handleToggle(idx)}
                  className="w-full px-4 sm:px-6 py-3.5 sm:py-4 flex items-center justify-between gap-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  <span className="text-[15px] font-semibold text-hospital-textMain">
                    {faq.question}
                  </span>
                  <ChevronDown
                    className={`w-5 h-5 text-hospital-textMuted shrink-0 transition-transform duration-150 ease-out ${
                      isOpen ? "rotate-180" : "rotate-0"
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {isOpen && (
                  <div
                    id={`faq-answer-${faq.id}`}
                    role="region"
                    aria-labelledby={`faq-trigger-${faq.id}`}
                    className="px-4 sm:px-6 pb-4"
                  >
                    <p className="text-sm text-hospital-textMuted leading-relaxed text-pretty">
                      {faq.answer}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
