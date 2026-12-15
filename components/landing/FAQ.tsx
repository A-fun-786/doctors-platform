"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";

interface FAQItem {
  id: number;
  question: string;
  answer: string;
}

const faqs: FAQItem[] = [
  {
    id: 1,
    question: "How does billing and payment tracking work?",
    answer:
      "Generate itemized bills for consultations, lab tests, and pharmacy items in seconds, and track cash, card, or UPI collections in one daily ledger.",
  },
  {
    id: 2,
    question: "Can I set different consultation fees for each doctor?",
    answer:
      "Yes. Each visiting or full-time doctor has their own fee structure, follow-up window, and custom slot duration.",
  },
  {
    id: 3,
    question: "Does it work on mobile phones and tablets?",
    answer:
      "Yes. Both your staff dashboard and your clinic's patient-facing website adapt seamlessly across phones, tablets, and desktop computers.",
  },
  {
    id: 4,
    question: "How do patients book appointments or contact the clinic?",
    answer:
      "Patients visit your branded clinic link, choose a specialist and available time slot, and receive instant confirmation with your clinic address and phone.",
  },
  {
    id: 5,
    question: "Can I change doctor timings, or services later?",
    answer:
      "Anytime. Schedule updates, leave days, and service additions go live on your clinic portal immediately.",
  },
];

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
          {faqs.map((faq, idx) => {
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
