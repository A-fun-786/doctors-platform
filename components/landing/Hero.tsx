"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  ArrowRight,
  Building2,
  Calendar,
  ChevronLeft,
  ChevronRight,
  FileText,
  Globe,
  Lock,
  ReceiptText,
} from "lucide-react";
import { BRAND_CONFIG } from "@/config/brand.config";

interface GallerySlide {
  badge: string;
  url: string;
  imageSrc: string;
  imageAlt: string;
  width: number;
  height: number;
  title: string;
  subtitle: string;
  icon: typeof Globe;
}

const GALLERY_SLIDES: GallerySlide[] = [
  {
    badge: "01 Portal",
    url: `carewell.${BRAND_CONFIG.domain}`,
    imageSrc: "/images/landing/portal-preview.jpg",
    imageAlt: `${BRAND_CONFIG.name} Branded Website Homepage showing specialist doctors and online booking`,
    width: 1024,
    height: 582,
    title: "Branded Clinic Website",
    subtitle: "Public doctor directory, clinic hours & instant online booking",
    icon: Globe,
  },
  {
    badge: "02 Schedules",
    url: `app.${BRAND_CONFIG.domain}/schedules`,
    imageSrc: "/images/landing/schedules-preview.jpg",
    imageAlt: `${BRAND_CONFIG.name} Doctor Schedules and Live Patient Queue dashboard`,
    width: 697,
    height: 421,
    title: "Doctor Schedules & Live Queue",
    subtitle: "Manage visiting slots, leave days & patient waiting tokens",
    icon: Calendar,
  },
  {
    badge: "03 Billing",
    url: `app.${BRAND_CONFIG.domain}/billing`,
    imageSrc: "/images/landing/billing-preview.jpg",
    imageAlt: `${BRAND_CONFIG.name} Billing, Invoices and Pharmacy Inventory screen`,
    width: 683,
    height: 440,
    title: "Billing & Pharmacy Stock",
    subtitle: "Itemized receipts, daily ledger & low-stock alerts",
    icon: ReceiptText,
  },
  {
    badge: "04 Reports",
    url: `app.${BRAND_CONFIG.domain}/reports`,
    imageSrc: "/images/landing/reports-preview.jpg",
    imageAlt: `${BRAND_CONFIG.name} Digital Prescriptions and Lab Reports portal`,
    width: 682,
    height: 445,
    title: "Prescriptions & Lab Reports",
    subtitle: "Digital Rx notes & instant patient diagnostic sharing",
    icon: FileText,
  },
];

export default function Hero() {
  const trackRef = useRef<HTMLDivElement>(null);
  const [currentSlide, setCurrentSlide] = useState(0);

  const scrollToSlide = (index: number) => {
    const track = trackRef.current;
    if (!track) return;
    const slides = track.querySelectorAll<HTMLElement>(".hero-gallery-slide");
    const targetIndex = Math.max(0, Math.min(slides.length - 1, index));
    const target = slides[targetIndex];
    if (!target) return;
    track.scrollTo({
      left: target.offsetLeft - track.offsetLeft,
      behavior: "smooth",
    });
    setCurrentSlide(targetIndex);
  };

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    let scrollTimer: ReturnType<typeof setTimeout>;
    const handleScroll = () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        const slides = track.querySelectorAll<HTMLElement>(".hero-gallery-slide");
        if (!slides.length) return;
        const trackLeft = track.scrollLeft + track.offsetLeft;
        let closestIdx = 0;
        let minDist = Infinity;
        slides.forEach((slide, i) => {
          const dist = Math.abs(slide.offsetLeft - trackLeft);
          if (dist < minDist) {
            minDist = dist;
            closestIdx = i;
          }
        });
        setCurrentSlide(closestIdx);
      }, 150);
    };
    track.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      clearTimeout(scrollTimer);
      track.removeEventListener("scroll", handleScroll);
    };
  }, []);

  return (
    <>
      {/* Desktop & Tablet Hero: Website Screen Show Gallery */}
      <section className="hidden md:block bg-hospital-card border-b border-hospital-border">
        <div className="w-full max-w-5xl mx-auto px-4 sm:px-6 py-6 lg:py-8 flex flex-col gap-4 lg:gap-5">
          <div className="text-center max-w-3xl mx-auto flex flex-col gap-2">
            <h1 className="text-3xl lg:text-4xl font-extrabold text-hospital-textMain tracking-tight text-balance">
              Empower Your Clinic with a Branded{" "}
              <span className="text-brand-700">Digital Operating System</span>
            </h1>
            <p className="text-sm lg:text-base text-hospital-textMuted text-pretty">
              Manage doctor schedules, book patient appointments, handle bills, and share lab reports—all from one simple place.
            </p>
          </div>
          {/* Horizontal Scroll-Snap Gallery Track (Single Screen View) */}
          <div className="relative">
            <div
              ref={trackRef}
              id="hero-gallery-track"
              role="region"
              aria-label={`${BRAND_CONFIG.name} website screens gallery`}
              className="no-scrollbar flex overflow-x-auto snap-x snap-mandatory scroll-smooth rounded-2xl border border-hospital-border shadow-sm"
            >
              {GALLERY_SLIDES.map((slide, index) => {
                const Icon = slide.icon;
                return (
                  <figure
                    key={slide.badge}
                    className="hero-gallery-slide shrink-0 w-full snap-center bg-hospital-surface flex flex-col"
                  >
                    <div className="bg-slate-100 border-b border-hospital-border px-3 py-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5" aria-hidden="true">
                        <span className="w-2.5 h-2.5 rounded-full bg-hospital-textSubtle/40" />
                        <span className="w-2.5 h-2.5 rounded-full bg-hospital-textSubtle/40" />
                        <span className="w-2.5 h-2.5 rounded-full bg-hospital-textSubtle/40" />
                      </div>
                      <div className="flex items-center gap-1 rounded-full bg-hospital-card border border-hospital-border px-3 py-0.5 text-[11px] font-semibold text-hospital-textMuted">
                        <Lock className="w-3 h-3 text-brand-700" aria-hidden="true" />
                        <span>{slide.url}</span>
                      </div>
                      <span className="rounded-full bg-brand-100 text-brand-800 px-2 py-0.5 text-[11px] font-semibold">
                        {slide.badge}
                      </span>
                    </div>

                    <div className="flex-1 bg-hospital-surface flex items-center justify-center overflow-hidden">
                      <Image
                        src={slide.imageSrc}
                        alt={slide.imageAlt}
                        width={slide.width}
                        height={slide.height}
                        priority={index === 0}
                        className="w-full h-auto max-h-[calc(100svh-18.5rem)] min-h-[260px] object-contain block"
                      />
                    </div>

                    <figcaption className="bg-hospital-card border-t border-hospital-border px-4 py-3 lg:py-4 flex items-center justify-between gap-3">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-sm lg:text-[15px] font-semibold text-hospital-textMain">
                          {slide.title}
                        </span>
                        <span className="text-xs font-semibold text-hospital-textMuted">
                          {slide.subtitle}
                        </span>
                      </div>
                      <Icon className="w-5 h-5 text-brand-700 shrink-0" aria-hidden="true" />
                    </figcaption>
                  </figure>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => scrollToSlide(currentSlide - 1)}
              disabled={currentSlide === 0}
              aria-label="Previous screen"
              className="hidden md:inline-flex items-center justify-center absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-hospital-card/90 border border-hospital-border text-hospital-textMain shadow-sm hover:bg-hospital-card disabled:opacity-0 disabled:pointer-events-none transition-opacity"
            >
              <ChevronLeft className="w-5 h-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => scrollToSlide(currentSlide + 1)}
              disabled={currentSlide === GALLERY_SLIDES.length - 1}
              aria-label="Next screen"
              className="hidden md:inline-flex items-center justify-center absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-hospital-card/90 border border-hospital-border text-hospital-textMain shadow-sm hover:bg-hospital-card disabled:opacity-0 disabled:pointer-events-none transition-opacity"
            >
              <ChevronRight className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {/* Centered Gallery Scroll Dots */}
          <div className="flex items-center justify-center gap-2" role="group" aria-label="Gallery slide indicators">
            {GALLERY_SLIDES.map((slide, i) => {
              const active = i === currentSlide;
              return (
                <button
                  key={slide.badge}
                  type="button"
                  onClick={() => scrollToSlide(i)}
                  aria-label={`Show screen ${i + 1}`}
                  aria-current={active ? "true" : undefined}
                  className={
                    active
                      ? "h-2 w-6 rounded-full bg-brand-700 transition-all duration-150 ease-out"
                      : "h-2 w-2 rounded-full bg-hospital-border hover:bg-hospital-textSubtle transition-all duration-150 ease-out"
                  }
                />
              );
            })}
          </div>

          {/* Hero CTA Buttons */}
          <div className="flex items-center justify-center gap-3">
            <Link
              href="/register"
              className="inline-flex items-center gap-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white px-6 py-3 text-sm font-semibold transition-colors duration-150 ease-out"
            >
              <span>Get Started</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
            <a
              href="#features"
              className="inline-flex items-center justify-center rounded-xl border border-hospital-border bg-hospital-card text-hospital-textMain px-6 py-3 text-sm font-semibold hover:bg-slate-100 transition-colors duration-150 ease-out"
            >
              Explore Features
            </a>
          </div>
        </div>
      </section>

      {/* Mobile Hero (Preserved) */}
      <section className="md:hidden relative overflow-hidden pt-12 pb-20 bg-gradient-to-b from-brand-50/50 via-hospital-surface/20 to-white">
        <div
          className="absolute top-0 left-1/2 -translate-x-1/2 w-[1000px] h-[450px] bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-brand-200/35 via-brand-100/20 to-transparent pointer-events-none -z-10"
          aria-hidden="true"
        />

        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 gap-12 items-center">
            <div className="space-y-6 text-center">
              <h1 className="text-4xl sm:text-5xl font-extrabold text-hospital-textMain tracking-tight leading-[1.15]">
                Empower Your Clinic with a Branded{" "}
                <span className="bg-gradient-to-r from-brand-600 via-brand-700 to-brand-800 bg-clip-text text-transparent">
                  Digital Operating System.
                </span>
              </h1>

              <p className="text-lg sm:text-xl text-hospital-textMuted max-w-2xl mx-auto leading-relaxed">
                Manage doctor schedules, book patient appointments, handle bills, and share lab reports—all from one simple place.
              </p>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-4 pt-2">
                <Link
                  href="/register"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold shadow-md shadow-brand-600/25 hover:shadow-lg hover:shadow-brand-600/35 transition-all text-base"
                >
                  <span>Get Started</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <a
                  href="#features"
                  className="w-full sm:w-auto inline-flex items-center justify-center px-6 py-3.5 rounded-lg bg-white hover:bg-brand-50/40 text-hospital-textMuted hover:text-brand-800 font-semibold border border-hospital-borderDark hover:border-brand-200 shadow-sm transition-all text-base"
                >
                  Explore Features
                </a>
              </div>
            </div>

            <div className="relative">
              <div className="relative mx-auto max-w-md">
                <div className="absolute -inset-1.5 bg-gradient-to-r from-brand-200/70 via-brand-100/50 to-brand-100/60 rounded-2xl blur-xl opacity-80 -z-10" />
                <div className="bg-white rounded-xl border border-hospital-border shadow-xl overflow-hidden transition-transform duration-300">
                  <div className="bg-slate-100/80 px-3.5 py-2.5 border-b border-hospital-border flex items-center justify-between">
                    <div className="flex items-center space-x-1.5">
                      <div className="w-2.5 h-2.5 rounded-full bg-slate-300" />
                      <div className="w-2.5 h-2.5 rounded-full bg-slate-300" />
                      <div className="w-2.5 h-2.5 rounded-full bg-slate-300" />
                    </div>
                    <div className="bg-white px-3 py-0.5 rounded text-[11px] text-hospital-textSubtle font-mono flex items-center gap-1 border border-hospital-border">
                      <Globe className="w-3 h-3 text-brand-600" />
                      <span>carewellpolyclinic.{BRAND_CONFIG.domain}</span>
                    </div>
                    <div className="w-6" />
                  </div>

                  <div className="p-4 bg-white space-y-3">
                    <div className="flex items-start justify-between border-b border-slate-100 pb-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-10 h-10 rounded-lg bg-brand-600 text-white flex items-center justify-center font-bold text-sm shadow-xs shrink-0">
                          <Building2 className="w-5 h-5" />
                        </div>
                        <div>
                          <div className="flex items-center gap-1.5">
                            <h4 className="text-xs font-bold text-hospital-textMain truncate">
                              CareWell Polyclinic &amp; Diagnostics
                            </h4>
                            <span className="text-[9px] font-semibold bg-brand-50 text-brand-700 border border-brand-200 px-1 py-0.2 rounded">
                              Verified
                            </span>
                          </div>
                          <p className="text-[11px] text-hospital-textSubtle">
                            14 On-Duty Doctors &middot; Open Daily 8 AM - 9 PM
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="p-2 rounded-lg bg-hospital-surface border border-slate-100 flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <div className="w-6 h-6 rounded-full bg-brand-100 text-brand-700 font-bold text-[10px] flex items-center justify-center">
                            SJ
                          </div>
                          <div>
                            <p className="font-semibold text-hospital-textMain text-[11px]">Dr. Sarah Johnson</p>
                            <p className="text-[10px] text-brand-600">Cardiology &middot; Slot: 3:00 PM</p>
                          </div>
                        </div>
                        <span className="text-[10px] font-semibold text-brand-700 bg-brand-50 px-2 py-0.5 rounded border border-brand-200">
                          Available
                        </span>
                      </div>

                      <div className="p-2 rounded-lg bg-hospital-surface border border-slate-100 flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <div className="w-6 h-6 rounded-full bg-brand-100 text-brand-700 font-bold text-[10px] flex items-center justify-center">
                            AR
                          </div>
                          <div>
                            <p className="font-semibold text-hospital-textMain text-[11px]">Dr. Alex Rivera</p>
                            <p className="text-[10px] text-brand-600">Pediatrics &middot; Slot: 4:30 PM</p>
                          </div>
                        </div>
                        <span className="text-[10px] font-semibold text-brand-700 bg-brand-50 px-2 py-0.5 rounded border border-brand-200">
                          Available
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 pt-1 text-[10px] text-center">
                      <div className="p-1 rounded bg-hospital-surface border border-slate-100 font-medium text-hospital-textMuted">
                        Patient Queue
                      </div>
                      <div className="p-1 rounded bg-hospital-surface border border-slate-100 font-medium text-hospital-textMuted">
                        Lab Tests
                      </div>
                      <div className="p-1 rounded bg-hospital-surface border border-slate-100 font-medium text-hospital-textMuted">
                        Pharmacy
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
