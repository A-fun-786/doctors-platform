import type { LucideIcon } from "lucide-react";
import {
  BadgeCheck,
  Calendar,
  CalendarCheck,
  FileText,
  Globe,
  Pill,
  ReceiptText,
  Rocket,
  SlidersHorizontal,
  UserPlus,
} from "lucide-react";
import { BRAND_CONFIG } from "@/config/brand.config";

export interface LandingNavLink {
  label: string;
  href: string;
}

export interface GallerySlide {
  stepNumber: string;
  badgeLabel: string;
  url: string;
  imageSrc: string;
  imageAlt: string;
  width: number;
  height: number;
  title: string;
  subtitle: string;
  icon: LucideIcon;
}

export interface FeatureItem {
  stepNumber: string;
  badgeLabel: string;
  icon: LucideIcon;
  title: string;
  description: string;
  highlights?: string[];
  mobileHighlighted?: boolean;
}

export interface HowItWorksStep {
  step: string;
  icon: LucideIcon;
  title: string;
  description: string;
}

export interface LandingStatItem {
  value: string;
  label: string;
  accent: boolean;
}

export interface TestimonialItem {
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

export interface FAQItem {
  id: number;
  question: string;
  answer: string;
}

export interface LandingBrandInfo {
  name?: string;
  domain?: string;
  tagline?: string;
}

export const LANDING_SECTION_LINKS: readonly LandingNavLink[] = [
  { label: "Features", href: "/#features" },
  { label: "How It Works", href: "/#how-it-works" },
  { label: "Testimonials", href: "/#testimonials" },
  { label: "FAQ", href: "/#faq" },
];

export const LANDING_FOOTER_QUICK_LINKS: readonly LandingNavLink[] = [
  { label: "Home", href: "/#top" },
  ...LANDING_SECTION_LINKS,
];

function resolveBrandName(brand: LandingBrandInfo = BRAND_CONFIG): string {
  return brand?.name?.trim() || "Clinic Platform";
}

function resolveBrandDomain(brand: LandingBrandInfo = BRAND_CONFIG): string {
  return brand?.domain?.trim() || "example.com";
}

export function getHeroGallerySlides(
  brand: LandingBrandInfo = BRAND_CONFIG
): GallerySlide[] {
  const brandName = resolveBrandName(brand);
  const domain = resolveBrandDomain(brand);

  return [
    {
      stepNumber: "01",
      badgeLabel: "Portal",
      url: `carewell.${domain}`,
      imageSrc: "/images/landing/portal-preview.jpg",
      imageAlt: `${brandName} Branded Website Homepage showing specialist doctors and online booking`,
      width: 1024,
      height: 582,
      title: "Branded Clinic Website",
      subtitle: "Public doctor directory, clinic hours & instant online booking",
      icon: Globe,
    },
    {
      stepNumber: "02",
      badgeLabel: "Schedules",
      url: `app.${domain}/schedules`,
      imageSrc: "/images/landing/schedules-preview.jpg",
      imageAlt: `${brandName} Doctor Schedules and Live Patient Queue dashboard`,
      width: 697,
      height: 421,
      title: "Doctor Schedules & Live Queue",
      subtitle: "Manage visiting slots, leave days & patient waiting tokens",
      icon: Calendar,
    },
    {
      stepNumber: "03",
      badgeLabel: "Billing",
      url: `app.${domain}/billing`,
      imageSrc: "/images/landing/billing-preview.jpg",
      imageAlt: `${brandName} Billing, Invoices and Pharmacy Inventory screen`,
      width: 683,
      height: 440,
      title: "Billing & Pharmacy Stock",
      subtitle: "Itemized receipts, daily ledger & low-stock alerts",
      icon: ReceiptText,
    },
    {
      stepNumber: "04",
      badgeLabel: "Reports",
      url: `app.${domain}/reports`,
      imageSrc: "/images/landing/reports-preview.jpg",
      imageAlt: `${brandName} Digital Prescriptions and Lab Reports portal`,
      width: 682,
      height: 445,
      title: "Prescriptions & Lab Reports",
      subtitle: "Digital Rx notes & instant patient diagnostic sharing",
      icon: FileText,
    },
  ];
}

export const LANDING_FEATURES: readonly FeatureItem[] = [
  {
    stepNumber: "01",
    badgeLabel: "Billing & Invoices",
    icon: ReceiptText,
    title: "Billing & Accounts",
    description:
      "Create quick bills and receipts for doctor visits, medicines, and tests. Track your daily payments without messy paperwork.",
    highlights: ["Itemized Receipts", "Daily Cash & UPI Ledger"],
  },
  {
    stepNumber: "02",
    badgeLabel: "Appointments & Queue",
    icon: CalendarCheck,
    title: "Appointments & Live Queue",
    description:
      "Smoothly manage appointment booking in your clinic with automated patient notifications and live queue updates.",
    highlights: ["Automated Patient Alerts", "Real-Time Waiting Tokens"],
  },
  {
    stepNumber: "03",
    badgeLabel: "Staff & Timings",
    icon: BadgeCheck,
    title: "Doctor and Staff Management",
    description:
      "Add visiting doctors, set their consultation timings and fees, and manage clinic staff from one simple dashboard.",
  },
  {
    stepNumber: "04",
    badgeLabel: "Stock & Medicines",
    icon: Pill,
    title: "Medicine Inventory Management",
    description:
      "Track medicine stock, clinic supplies, expiry dates, and get low-stock alerts so you never run out of essentials.",
    mobileHighlighted: true,
  },
  {
    stepNumber: "05",
    badgeLabel: "Prescriptions & Labs",
    icon: FileText,
    title: "Prescriptions & Lab Reports",
    description:
      "Write digital prescriptions and share test reports directly with patients so they never lose their medical records.",
  },
];

export const LANDING_HOW_IT_WORKS_STEPS: readonly HowItWorksStep[] = [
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

export const LANDING_STATS: readonly LandingStatItem[] = [
  { value: "250+", label: "Clinics Onboarded", accent: false },
  { value: "180K+", label: "Appointments Booked", accent: true },
  { value: "99.9%", label: "System Uptime", accent: false },
  { value: "4.9 / 5", label: "Doctor Satisfaction", accent: true },
];

export function getLandingTestimonials(
  brand: LandingBrandInfo = BRAND_CONFIG
): TestimonialItem[] {
  const brandName = resolveBrandName(brand);

  return [
    {
      name: "Dr. Rajesh Sharma",
      designation: "Medical Director & Senior Physician",
      clinic: "Apex Polyclinic & Diagnostic Center",
      location: "Mumbai",
      initials: "RS",
      rating: 5,
      highlight: "+42% MORE APPOINTMENTS",
      quote: `Managing 14 visiting doctors with different timings used to be very stressful. ${brandName} gave our clinic its own branded website. Patient waiting times dropped drastically and our appointments grew by 42%.`,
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
      quote: `Instead of paying heavy commission fees to third-party listing apps, ${brandName} gave us our own direct clinic website. Patients book appointments directly and download their test reports online.`,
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
}

export const LANDING_FAQS: readonly FAQItem[] = [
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
    question: "Can I change doctor timings or services later?",
    answer:
      "Anytime. Schedule updates, leave days, and service additions go live on your clinic portal immediately.",
  },
];
