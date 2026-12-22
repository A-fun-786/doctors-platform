import { CheckCircle2, LayoutGrid } from "lucide-react";
import MobileCarousel from "@/components/ui/MobileCarousel";
import { LANDING_FEATURES } from "@/components/landing/landingConfig";

export default function Features() {
  return (
    <section id="features" className="py-10 md:py-16 bg-hospital-surface">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col gap-6 md:gap-10">
        {/* Centered Section Header */}
        <div className="flex flex-col items-center text-center gap-2 md:gap-3 max-w-4xl mx-auto">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-700/30 bg-brand-100/50 text-brand-800 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide">
            <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Simple &amp; Powerful Tools</span>
          </span>
          <h2 className="text-2xl sm:text-3xl lg:text-[34px] lg:leading-[40px] lg:tracking-[-0.5px] font-bold text-hospital-textMain text-balance">
            Everything Your Clinic Needs to Run Smoothly
          </h2>
          <p className="text-sm text-hospital-textMuted leading-relaxed text-pretty max-w-2xl">
            Easy-to-use tools built to save your time, simplify daily clinic work, and give your patients a better experience.
          </p>
        </div>

        {/* Mobile Horizontal Carousel */}
        <div className="md:hidden">
          <MobileCarousel
            itemCount={LANDING_FEATURES.length}
            ariaLabel="Clinic management features"
            dotsAriaLabel="Features slides"
            itemLabelPrefix="Feature"
          >
            {LANDING_FEATURES.map((feature) => {
              const Icon = feature.icon;
              const isHighlighted = Boolean(feature.mobileHighlighted);
              return (
                <article
                  key={feature.title}
                  className={`w-80 shrink-0 snap-center rounded-2xl bg-hospital-card p-4 flex flex-col gap-2 ${
                    isHighlighted
                      ? "border-2 border-brand-700"
                      : "border border-hospital-border"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                        isHighlighted
                          ? "bg-brand-700 text-white"
                          : "bg-brand-100 text-brand-800"
                      }`}
                    >
                      <Icon className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <span className="rounded-full border border-brand-700/25 bg-brand-100/40 text-brand-800 px-3 py-0.5 text-[11px] font-semibold">
                      {feature.badgeLabel}
                    </span>
                  </div>
                  <h3 className="text-lg font-bold text-hospital-textMain">
                    {feature.title}
                  </h3>
                  <p className="text-sm text-hospital-textMuted leading-relaxed text-pretty">
                    {feature.description}
                  </p>
                </article>
              );
            })}
          </MobileCarousel>
        </div>

        {/* Asymmetric 2 + 3 Bento Grid on Tablet/Desktop */}
        <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-12 gap-4 items-stretch">
          {LANDING_FEATURES.map((feature, index) => {
            const Icon = feature.icon;
            const isWide = index < 2;
            return (
              <article
                key={feature.title}
                className={`h-full rounded-2xl border border-hospital-border bg-hospital-card p-6 flex flex-col gap-4 ${
                  isWide ? "lg:col-span-6 justify-between" : "lg:col-span-4"
                }`}
              >
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className={`${
                        isWide ? "w-11 h-11" : "w-10 h-10"
                      } rounded-xl bg-brand-100 text-brand-800 flex items-center justify-center shrink-0`}
                    >
                      <Icon className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <span className="rounded-full border border-brand-700/25 bg-brand-100/40 text-brand-800 px-3 py-1 text-[11px] font-semibold">
                      {`${feature.stepNumber} • ${feature.badgeLabel}`}
                    </span>
                  </div>
                  <div className="flex flex-col gap-2">
                    <h3 className="text-lg font-bold text-hospital-textMain">
                      {feature.title}
                    </h3>
                    <p className="text-sm text-hospital-textMuted leading-relaxed text-pretty">
                      {feature.description}
                    </p>
                  </div>
                </div>

                {feature.highlights && (
                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-hospital-border">
                    {feature.highlights.map((item) => (
                      <span
                        key={item}
                        className="inline-flex items-center gap-1 rounded-md bg-hospital-surface px-2 py-1 text-[11px] font-semibold text-hospital-textMuted"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-brand-700" aria-hidden="true" />
                        <span>{item}</span>
                      </span>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
