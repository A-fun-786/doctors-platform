import { BadgeCheck, Building2, Star } from "lucide-react";
import { BRAND_CONFIG } from "@/config/brand.config";
import MobileCarousel from "@/components/landing/MobileCarousel";

interface TestimonialItem {
  name: string;
  designation: string;
  clinic: string;
  location: string;
  initials: string;
  rating: number;
  highlight: string;
  quote: string;
  metricBadge: string;
}

const STATS = [
  { value: "250+", label: "Clinics Onboarded", accent: false },
  { value: "180K+", label: "Appointments Booked", accent: true },
  { value: "99.9%", label: "System Uptime", accent: false },
  { value: "4.9 / 5", label: "Doctor Satisfaction", accent: true },
];

const testimonials: TestimonialItem[] = [
  {
    name: "Dr. Rajesh Sharma",
    designation: "Medical Director & Senior Physician",
    clinic: "Apex Polyclinic & Diagnostic Center",
    location: "Mumbai",
    initials: "RS",
    rating: 5,
    highlight: "+42% MORE APPOINTMENTS",
    quote: `Managing 14 visiting doctors with different timings used to be very stressful. ${BRAND_CONFIG.name} gave our clinic its own branded website. Patient waiting times dropped drastically and our appointments grew by 42%.`,
    metricBadge: "14 Doctors Managed",
  },
  {
    name: "Dr. Anita Deshmukh",
    designation: "Chief Surgeon & Co-Founder",
    clinic: "CareWell Multispecialty Clinic",
    location: "Pune",
    initials: "AD",
    rating: 5,
    highlight: "ZERO COMMISSION FEES",
    quote: `Instead of paying heavy commission fees to third-party listing apps, ${BRAND_CONFIG.name} gave us our own direct clinic website. Patients book appointments directly and download their test reports online.`,
    metricBadge: "2,500+ Patients Served",
  },
  {
    name: "Dr. Vikram Mehta",
    designation: "Senior Consultant & Clinic Owner",
    clinic: "Metro Health Center",
    location: "Delhi NCR",
    initials: "VM",
    rating: 5,
    highlight: "READY IN UNDER 45 MINUTES",
    quote:
      "Setting up was incredibly simple. We configured 3 clinic branches, organized doctor schedules, and started sharing digital prescriptions in less than an hour. Automated reminders cut missed appointments by half.",
    metricBadge: "3 Branches Live",
  },
];

export default function Testimonials() {
  return (
    <section id="testimonials" className="py-10 md:py-16 bg-hospital-surface">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col gap-6 md:gap-10">
        {/* Section Header */}
        <div className="flex flex-col items-center text-center gap-2 md:gap-3 max-w-2xl mx-auto">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-700/30 bg-brand-100/50 text-brand-800 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide">
            <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Success Stories</span>
          </span>
          <h2 className="text-2xl sm:text-3xl lg:text-[34px] lg:leading-[40px] lg:tracking-[-0.5px] font-bold text-hospital-textMain text-balance">
            Loved by Doctors &amp; Clinics
          </h2>
          <p className="text-sm text-hospital-textMuted leading-relaxed text-pretty">
            See how doctors and clinic owners save hours each day, manage patient visits smoothly, and build lasting patient trust.
          </p>
        </div>

        {/* Single-Row Animated Stat Strip on Mobile */}
        <div
          className="md:hidden overflow-x-auto no-scrollbar py-1"
          style={{ containerType: "inline-size" }}
        >
          <div className="flex flex-nowrap gap-2 w-max items-stretch animate-stat-row">
            {STATS.map((stat) => (
              <div
                key={stat.label}
                className="w-40 shrink-0 rounded-2xl border border-slate-700 bg-slate-900 p-3 flex flex-col items-center justify-center text-center gap-1"
              >
                <span
                  className={`text-2xl font-bold tabular-nums ${
                    stat.accent ? "text-brand-400" : "text-slate-50"
                  }`}
                >
                  {stat.value}
                </span>
                <span className="text-[11px] font-semibold text-slate-300">
                  {stat.label}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* 4-Stat Summary Row (Dark + Left-Right Animation on Tablet/Desktop) */}
        <div className="hidden md:block max-w-5xl w-full mx-auto overflow-hidden px-4 py-1">
          <div className="lg:animate-stat-lr max-w-4xl w-full mx-auto grid grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
            {STATS.map((stat) => (
              <div
                key={stat.label}
                className="h-full rounded-2xl border border-slate-700 bg-slate-900 px-4 py-4 flex flex-col items-center justify-center text-center gap-2 shadow-sm"
              >
                <span
                  className={`text-2xl lg:text-[34px] lg:leading-[40px] lg:tracking-[-0.5px] font-bold tabular-nums ${
                    stat.accent ? "text-brand-400" : "text-slate-50"
                  }`}
                >
                  {stat.value}
                </span>
                <span className="text-xs font-semibold text-slate-300">
                  {stat.label}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Testimonials Horizontal Carousel on Mobile */}
        <div className="md:hidden">
          <MobileCarousel
            itemCount={testimonials.length}
            ariaLabel="Doctor testimonials"
            dotsAriaLabel="Testimonials slides"
            itemLabelPrefix="Testimonial"
          >
            {testimonials.map((item) => (
              <article
                key={item.name}
                className="w-80 shrink-0 snap-center rounded-2xl border border-hospital-border bg-hospital-card p-4 flex flex-col justify-between gap-3"
              >
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-1.5">
                    <div
                      className="flex items-center gap-0.5 text-brand-700"
                      aria-label={`${item.rating} out of 5 stars`}
                    >
                      {[...Array(item.rating)].map((_, i) => (
                        <Star
                          key={i}
                          className="w-4 h-4 fill-brand-700 text-brand-700"
                          aria-hidden="true"
                        />
                      ))}
                    </div>
                    <span className="rounded-full border border-brand-700/25 bg-brand-100/40 text-brand-800 px-2.5 py-0.5 text-[11px] font-semibold">
                      {item.metricBadge}
                    </span>
                  </div>

                  <span className="text-xs font-semibold text-brand-700 uppercase tracking-wide">
                    {item.highlight}
                  </span>

                  <p className="text-sm text-hospital-textMuted italic leading-relaxed text-pretty">
                    &ldquo;{item.quote}&rdquo;
                  </p>
                </div>

                <div className="border-t border-hospital-border pt-3 flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-full bg-brand-700 text-white flex items-center justify-center font-semibold text-[15px] shrink-0">
                    {item.initials}
                  </div>
                  <div className="flex flex-col min-w-0">
                    <div className="flex items-center gap-1">
                      <span className="text-[15px] font-semibold text-hospital-textMain truncate">
                        {item.name}
                      </span>
                      <BadgeCheck
                        className="w-4 h-4 text-brand-700 shrink-0"
                        aria-hidden="true"
                      />
                    </div>
                    <span className="text-[11px] text-hospital-textMuted truncate">
                      {item.designation}
                    </span>
                    <span className="text-[11px] text-hospital-textSubtle truncate">
                      {item.clinic}, {item.location}
                    </span>
                  </div>
                </div>
              </article>
            ))}
          </MobileCarousel>
        </div>

        {/* 3-Column Doctor Testimonials on Tablet/Desktop */}
        <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-3 gap-4 items-stretch">
          {testimonials.map((item) => (
            <article
              key={item.name}
              className="h-full rounded-2xl border border-hospital-border bg-hospital-card p-6 flex flex-col justify-between gap-4"
            >
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div
                    className="flex items-center gap-0.5 text-brand-700"
                    aria-label={`${item.rating} out of 5 stars`}
                  >
                    {[...Array(item.rating)].map((_, i) => (
                      <Star
                        key={i}
                        className="w-4 h-4 fill-brand-700 text-brand-700"
                        aria-hidden="true"
                      />
                    ))}
                  </div>
                  <span className="rounded-full border border-brand-700/25 bg-brand-100/40 text-brand-800 px-3 py-0.5 text-[11px] font-semibold">
                    {item.metricBadge}
                  </span>
                </div>

                <span className="text-xs font-semibold text-brand-700 uppercase tracking-wide">
                  {item.highlight}
                </span>

                <p className="text-sm text-hospital-textMuted italic leading-relaxed text-pretty">
                  &ldquo;{item.quote}&rdquo;
                </p>
              </div>

              <div className="border-t border-hospital-border pt-3 flex items-center gap-3">
                <div className="w-11 h-11 rounded-full bg-brand-700 text-white flex items-center justify-center font-semibold text-[15px] shrink-0">
                  {item.initials}
                </div>
                <div className="flex flex-col gap-0.5 min-w-0">
                  <div className="flex items-center gap-1">
                    <span className="text-[15px] font-semibold text-hospital-textMain truncate">
                      {item.name}
                    </span>
                    <BadgeCheck
                      className="w-4 h-4 text-brand-700 shrink-0"
                      aria-hidden="true"
                    />
                  </div>
                  <span className="text-xs text-hospital-textMuted truncate">
                    {item.designation}
                  </span>
                  <span className="text-[11px] text-hospital-textSubtle truncate">
                    {item.clinic}, {item.location}
                  </span>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
