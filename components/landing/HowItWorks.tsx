import { Rocket, SlidersHorizontal, UserPlus } from "lucide-react";
import { BRAND_CONFIG } from "@/config/brand.config";
import MobileCarousel from "@/components/landing/MobileCarousel";

const steps = [
  {
    step: "01",
    icon: UserPlus,
    title: "Create Your Clinic Account",
    description:
      "Sign up in 2 minutes with your clinic name, address, and phone number. No technical skills needed.",
  },
  {
    step: "02",
    icon: SlidersHorizontal,
    title: "Add Doctors & Timings",
    description:
      "Add your doctors, set their consultation timings and visit fees, and select your clinic services.",
  },
  {
    step: "03",
    icon: Rocket,
    title: "Start Welcoming Patients",
    description:
      "Take online bookings, manage waiting tokens, create quick bills, and share prescriptions from day one.",
  },
];

export default function HowItWorks() {
  return (
    <section
      id="how-it-works"
      className="py-10 md:py-16 bg-hospital-card border-b border-hospital-border"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col gap-6 md:gap-10">
        {/* Section Header */}
        <div className="flex flex-col items-center text-center gap-2 md:gap-3 max-w-2xl mx-auto">
          <span className="rounded-full border border-brand-700/30 bg-brand-100/50 text-brand-800 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide">
            Quick &amp; Easy Setup
          </span>
          <h2 className="text-2xl sm:text-3xl lg:text-[34px] lg:leading-[40px] lg:tracking-[-0.5px] font-bold text-hospital-textMain text-balance">
            How {BRAND_CONFIG.name} Works
          </h2>
          <p className="text-sm text-hospital-textMuted leading-relaxed text-pretty">
            Get your clinic online and running in three simple steps.
          </p>
        </div>

        {/* Mobile Horizontal Carousel */}
        <div className="md:hidden">
          <MobileCarousel
            itemCount={steps.length}
            ariaLabel="How it works steps"
            dotsAriaLabel="How it works steps"
            itemLabelPrefix="Step"
          >
            {steps.map((item) => {
              const Icon = item.icon;
              return (
                <article
                  key={item.step}
                  className="w-80 shrink-0 snap-center rounded-2xl border border-hospital-border bg-hospital-surface p-4 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between">
                    <div className="w-10 h-10 rounded-full bg-brand-100 text-brand-800 flex items-center justify-center">
                      <Icon className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <span className="rounded-md border border-brand-700/25 bg-brand-100/40 text-brand-800 px-2 py-0.5 text-[11px] font-semibold">
                      STEP {item.step}
                    </span>
                  </div>
                  <h3 className="text-lg font-bold text-hospital-textMain">
                    {item.title}
                  </h3>
                  <p className="text-sm text-hospital-textMuted leading-relaxed text-pretty">
                    {item.description}
                  </p>
                </article>
              );
            })}
          </MobileCarousel>
        </div>

        {/* 3-Column Steps on Tablet/Desktop */}
        <div className="hidden md:grid md:grid-cols-3 gap-4 items-stretch">
          {steps.map((item) => {
            const Icon = item.icon;
            return (
              <article
                key={item.step}
                className="h-full rounded-2xl border border-hospital-border bg-hospital-surface p-6 flex flex-col items-center text-center gap-3"
              >
                <span className="self-end rounded-md border border-brand-700/25 bg-brand-100/40 text-brand-800 px-2 py-0.5 text-[11px] font-semibold">
                  STEP {item.step}
                </span>
                <div className="w-12 h-12 rounded-full border border-brand-700/30 bg-brand-100 text-brand-800 flex items-center justify-center">
                  <Icon className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="flex flex-col gap-2">
                  <h3 className="text-lg font-bold text-hospital-textMain">
                    {item.title}
                  </h3>
                  <p className="text-sm text-hospital-textMuted leading-relaxed text-pretty">
                    {item.description}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
