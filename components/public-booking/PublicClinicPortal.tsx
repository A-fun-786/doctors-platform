"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import BrandLogo from "@/components/brand/BrandLogo";
import { BRAND_CONFIG } from "@/config/brand.config";
import {
  Calendar,
  Video,
  Pill,
  FileText,
  Clock,
  MapPin,
  Building2,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Loader2,
  UploadCloud,
  ChevronRight,
  Home,
  ArrowLeft,
  HeartPulse,
  Stethoscope,
} from "lucide-react";
import {
  buildApexDomainUrl,
  getPublicDoctorProfile,
  getPublicPractitioners,
  uploadPublicReport,
  orderPublicMedicine,
  PublicDoctorProfileResponse,
  Practitioner,
  DEFAULT_DOCTOR_AVATAR,
} from "@/lib/api";
import AppointmentBookingForm from "@/components/public-booking/AppointmentBookingForm";
import { useUrlTabState } from "@/hooks/useUrlTabState";

type PortalTabType = "home" | "appointments" | "teleconsult" | "medicines" | "reports";

const PORTAL_TABS = new Set<PortalTabType>([
  "home",
  "appointments",
  "teleconsult",
  "medicines",
  "reports",
]);

function parsePortalTab(raw: string | null): PortalTabType {
  if (raw && PORTAL_TABS.has(raw as PortalTabType)) {
    return raw as PortalTabType;
  }
  return "home";
}

export interface PublicClinicPortalProps {
  slug: string;
  initialDoctor: PublicDoctorProfileResponse | null;
  initialPractitioners?: Practitioner[];
  initialNotFound?: boolean;
  initialErrorMessage?: string | null;
}

export default function PublicClinicPortal({
  slug,
  initialDoctor,
  initialPractitioners,
  initialNotFound = false,
  initialErrorMessage = null,
}: PublicClinicPortalProps) {
  const [activeTab, pushActiveTab, replaceActiveTab] = useUrlTabState<PortalTabType>({
    paramName: "view",
    defaultValue: "home",
    parse: parsePortalTab,
    serialize: (tab) => (tab === "home" ? null : tab),
    stateKey: "__dpPortalView",
  });

  const navigateToTab = (tab: PortalTabType) => {
    pushActiveTab(tab);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const [doctor, setDoctor] = useState<PublicDoctorProfileResponse | null>(initialDoctor);
  const [practitioners, setPractitioners] = useState<Practitioner[] | undefined>(
    initialPractitioners
  );
  const [loading, setLoading] = useState(
    !initialDoctor && !initialNotFound && !initialErrorMessage
  );
  const [notFound, setNotFound] = useState(initialNotFound);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialErrorMessage);

  // Medicine Order form
  const [medPatientName, setMedPatientName] = useState("");
  const [medPhone, setMedPhone] = useState("");
  const [medAddress, setMedAddress] = useState("");
  const [medList, setMedList] = useState("");
  const [medSubmitting, setMedSubmitting] = useState(false);
  const [medSuccess, setMedSuccess] = useState<string | null>(null);

  // Lab Report Upload form
  const [repPatientName, setRepPatientName] = useState("");
  const [repPhone, setRepPhone] = useState("");
  const [repType, setRepType] = useState("Blood Work & Pathology");
  const [repFileName, setRepFileName] = useState("");
  const [repNotes, setRepNotes] = useState("");
  const [repSubmitting, setRepSubmitting] = useState(false);
  const [repSuccess, setRepSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!slug || initialDoctor || initialNotFound || initialErrorMessage) return;

    async function fetchProfile() {
      try {
        setLoading(true);
        setNotFound(false);
        setErrorMessage(null);
        const [profileRes, practitionersRes] = await Promise.allSettled([
          getPublicDoctorProfile(slug),
          getPublicPractitioners(slug),
        ]);
        if (profileRes.status === "fulfilled") {
          setDoctor(profileRes.value);
        } else {
          throw profileRes.reason;
        }
        if (practitionersRes.status === "fulfilled") {
          setPractitioners(practitionersRes.value || []);
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.message.toLowerCase().includes("not found")) {
          setNotFound(true);
        } else {
          setErrorMessage("Unable to load doctor practice profile at this moment.");
        }
      } finally {
        setLoading(false);
      }
    }

    fetchProfile();
  }, [slug, initialDoctor, initialNotFound, initialErrorMessage]);

  useEffect(() => {
    if (doctor) {
      const s = doctor.services || {};
      if (activeTab === "appointments" && !s.appointment) replaceActiveTab("home");
      if (activeTab === "teleconsult" && !s.video_consultation) replaceActiveTab("home");
      if (activeTab === "medicines" && !s.medicine_inventory) replaceActiveTab("home");
      if (activeTab === "reports" && !s.lab_reports) replaceActiveTab("home");
    }
  }, [activeTab, doctor, replaceActiveTab]);

  // Handle Medicine Order
  const handleMedicineSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doctor) return;
    try {
      setMedSubmitting(true);
      const res = await orderPublicMedicine(slug, {
        patient_name: medPatientName,
        patient_phone: medPhone,
        delivery_address: medAddress,
        medicines: medList,
      });
      setMedSuccess(res.order_id);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : "Failed to submit medicine order");
    } finally {
      setMedSubmitting(false);
    }
  };

  // Handle Lab Report Upload
  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doctor) return;
    try {
      setRepSubmitting(true);
      const res = await uploadPublicReport(slug, {
        patient_name: repPatientName,
        patient_phone: repPhone,
        report_type: repType,
        file_name: repFileName || "diagnostic_lab_report.pdf",
        notes: repNotes,
      });
      setRepSuccess(res.report_id);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : "Failed to upload report");
    } finally {
      setRepSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 px-4">
        <div className="mb-4">
          <BrandLogo size="lg" href={null} />
        </div>
        <div className="flex items-center gap-2 text-slate-600 text-sm font-medium">
          <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
          <span>Loading practice profile...</span>
        </div>
      </div>
    );
  }

  if (notFound || !doctor) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 px-4 text-center">
        <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-600 border border-amber-200 flex items-center justify-center mb-4">
          <AlertCircle className="w-7 h-7" />
        </div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight mb-2">
          Practice Not Found
        </h1>
        <p className="text-sm text-slate-600 max-w-md mb-6 leading-relaxed">
          {errorMessage || `The doctor practice page for "${slug}" does not exist or may currently be inactive.`}
        </p>
        <Link
          href="/"
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold rounded-lg shadow-sm transition-colors"
        >
          <span>{BRAND_CONFIG.name} Home</span>
        </Link>
      </div>
    );
  }

  const { services } = doctor;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Patient Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-sm">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <BrandLogo size="sm" />
            <span className="text-slate-300">|</span>
            <button
              type="button"
              onClick={() => navigateToTab("home")}
              className="text-xs font-semibold text-slate-700 hover:text-brand-600 transition-colors truncate max-w-[200px]"
            >
              {doctor.clinic_name || doctor.full_name}
            </button>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden sm:flex items-center gap-1.5 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full font-medium">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Verified Practice</span>
            </div>
            {activeTab !== "home" ? (
              <button
                type="button"
                onClick={() => navigateToTab("home")}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-200 px-3 py-1.5 rounded-lg transition-colors"
              >
                <Home className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Practice Home</span>
              </button>
            ) : (
              services.appointment && (
                <button
                  type="button"
                  onClick={() => navigateToTab("appointments")}
                  className="inline-flex items-center gap-1 text-xs sm:text-sm font-semibold text-white bg-brand-600 hover:bg-brand-700 px-3.5 py-1.5 rounded-lg shadow-sm transition-colors"
                >
                  <span>Book Visit</span>
                </button>
              )
            )}
          </div>
        </div>
      </header>

      {/* Sticky Services Navigation Tab Bar */}
      <nav className="sticky top-16 z-20 bg-white border-b border-slate-200 shadow-xs">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex items-center gap-2 overflow-x-auto custom-scrollbar py-2.5">
          <button
            type="button"
            onClick={() => navigateToTab("home")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${activeTab === "home"
                ? "bg-brand-600 text-white shadow-xs"
                : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200"
              }`}
          >
            <Home className="w-3.5 h-3.5" />
            <span>Practice Home</span>
          </button>

          {services.appointment && (
            <button
              type="button"
              onClick={() => navigateToTab("appointments")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${activeTab === "appointments"
                  ? "bg-brand-600 text-white shadow-xs"
                  : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200"
                }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>In-Clinic Appointments</span>
            </button>
          )}

          {services.video_consultation && (
            <button
              type="button"
              onClick={() => navigateToTab("teleconsult")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${activeTab === "teleconsult"
                  ? "bg-brand-600 text-white shadow-xs"
                  : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200"
                }`}
            >
              <Video className="w-3.5 h-3.5" />
              <span>Video Consultation</span>
            </button>
          )}

          {services.medicine_inventory && (
            <button
              type="button"
              onClick={() => navigateToTab("medicines")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${activeTab === "medicines"
                  ? "bg-brand-600 text-white shadow-xs"
                  : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200"
                }`}
            >
              <Pill className="w-3.5 h-3.5" />
              <span>Medicine Orders</span>
            </button>
          )}

          {services.lab_reports && (
            <button
              type="button"
              onClick={() => navigateToTab("reports")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${activeTab === "reports"
                  ? "bg-brand-600 text-white shadow-xs"
                  : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200"
                }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Lab Reports</span>
            </button>
          )}
        </div>
      </nav>

      {/* Main Content Container */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 w-full flex-1">
        {/* VIEW 1: HOME & OVERVIEW (Doctor Profile, Healthcare Philosophy, Services Showcase Cards) */}
        {activeTab === "home" && (
          <div className="space-y-12">
            {/* Hero Doctor Profile Banner */}
            <section className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-10 shadow-xs">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-6">
                  {/* Doctor Avatar */}
                  <div className="relative w-28 h-28 rounded-2xl border-2 border-brand-200 shadow-sm overflow-hidden shrink-0 bg-white">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={doctor.avatar_url || DEFAULT_DOCTOR_AVATAR}
                      alt={doctor.full_name}
                      className="w-full h-full object-cover"
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                        {doctor.full_name}
                      </h1>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-0.5 rounded-full bg-brand-50 text-brand-700 border border-brand-200">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Verified Practice</span>
                      </span>
                    </div>

                    <p className="text-base font-semibold text-brand-600 flex items-center gap-1.5">
                      <Stethoscope className="w-4 h-4" />
                      <span>{doctor.speciality || "Healthcare Practitioner"}</span>
                    </p>

                    <div className="flex flex-wrap items-center gap-4 text-xs sm:text-sm text-slate-600 pt-1">
                      {doctor.clinic_name && (
                        <div className="flex items-center gap-1.5">
                          <Building2 className="w-4 h-4 text-slate-400" />
                          <span>{doctor.clinic_name}</span>
                        </div>
                      )}
                      {doctor.location && (
                        <div className="flex items-center gap-1.5">
                          <MapPin className="w-4 h-4 text-slate-400" />
                          <span>{doctor.location}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Primary Quick CTA */}
                <div className="flex flex-wrap gap-2 pt-2 md:pt-0">
                  {services.appointment && (
                    <button
                      type="button"
                      onClick={() => navigateToTab("appointments")}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-semibold shadow-xs transition-colors"
                    >
                      <Calendar className="w-4 h-4" />
                      <span>Book In-Clinic Visit</span>
                    </button>
                  )}
                  {services.video_consultation && (
                    <button
                      type="button"
                      onClick={() => navigateToTab("teleconsult")}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-brand-50 hover:bg-brand-100 text-brand-700 text-xs sm:text-sm font-semibold border border-brand-200 transition-colors"
                    >
                      <Video className="w-4 h-4" />
                      <span>Video Consult</span>
                    </button>
                  )}
                </div>
              </div>
            </section>

            {/* About Doctor & Healthcare Philosophy */}
            <section className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-10 shadow-xs space-y-6">
              <div className="space-y-1">
                <span className="text-xs font-bold uppercase tracking-wider text-brand-600">
                  Doctor Profile &amp; Care Philosophy
                </span>
                <h2 className="text-xl font-extrabold text-slate-900 tracking-tight">
                  About {doctor.full_name}
                </h2>
              </div>

              {doctor.bio ? (
                <p className="text-sm text-slate-700 leading-relaxed max-w-4xl whitespace-pre-line">
                  {doctor.bio}
                </p>
              ) : (
                <p className="text-sm text-slate-600 leading-relaxed">
                  Welcome to {doctor.clinic_name || doctor.full_name}&apos;s digital healthcare portal. We are dedicated to delivering personalized, patient-centric care utilizing modern diagnostic methods and comprehensive consultation.
                </p>
              )}

              {/* Healthcare Commitment Pillars */}
              <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
                  <div className="w-8 h-8 rounded-lg bg-brand-100 text-brand-700 flex items-center justify-center">
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                  <h3 className="text-xs font-bold text-slate-900">Verified Credentials</h3>
                  <p className="text-[11px] text-slate-600 leading-normal">
                    Licensed specialist adhering to high clinical standards and guidelines.
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
                  <div className="w-8 h-8 rounded-lg bg-brand-100 text-brand-700 flex items-center justify-center">
                    <HeartPulse className="w-4 h-4" />
                  </div>
                  <h3 className="text-xs font-bold text-slate-900">Patient-Centric Care</h3>
                  <p className="text-[11px] text-slate-600 leading-normal">
                    Tailored diagnostic treatments and empathetic preventive healthcare.
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
                  <div className="w-8 h-8 rounded-lg bg-brand-100 text-brand-700 flex items-center justify-center">
                    <Clock className="w-4 h-4" />
                  </div>
                  <h3 className="text-xs font-bold text-slate-900">Prompt Scheduling</h3>
                  <p className="text-[11px] text-slate-600 leading-normal">
                    Convenient slot booking for in-person visits and remote video sessions.
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
                  <div className="w-8 h-8 rounded-lg bg-brand-100 text-brand-700 flex items-center justify-center">
                    <HeartPulse className="w-4 h-4" />
                  </div>
                  <h3 className="text-xs font-bold text-slate-900">Integrated Digital Care</h3>
                  <p className="text-[11px] text-slate-600 leading-normal">
                    Direct access to reports, prescription medicine orders, and medical charts.
                  </p>
                </div>
              </div>
            </section>

            {/* Practice Services Showcase Cards */}
            <section className="space-y-6">
              <div className="space-y-1">
                <span className="text-xs font-bold uppercase tracking-wider text-brand-600">
                  Care Offerings
                </span>
                <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
                  Services Offered by {doctor.clinic_name || doctor.full_name}
                </h2>
                <p className="text-xs sm:text-sm text-slate-600">
                  Select any service card below to open its dedicated page for appointments, consultations, or requests.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Card 1: In-Clinic Appointments */}
                {services.appointment && (
                  <div
                    onClick={() => navigateToTab("appointments")}
                    className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs hover:shadow-md hover:border-brand-400 transition-all cursor-pointer flex flex-col justify-between space-y-4 group"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="w-12 h-12 rounded-xl bg-brand-100 text-brand-700 flex items-center justify-center group-hover:scale-105 transition-transform">
                          <Calendar className="w-6 h-6" />
                        </div>
                        <span className="text-[11px] font-semibold text-brand-700 bg-brand-50 border border-brand-200 px-2.5 py-1 rounded-md">
                          Clinic Visit
                        </span>
                      </div>
                      <div>
                        <h3 className="text-base font-bold text-slate-900 group-hover:text-brand-600 transition-colors">
                          In-Clinic Appointments
                        </h3>
                        <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                          Schedule an in-person physical consultation at our clinic. Choose your convenient date and time slot with instant booking confirmation.
                        </p>
                      </div>
                    </div>
                    <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-xs">
                      <span className="text-slate-500 font-medium">
                        Detailed scheduler &amp; time slots
                      </span>
                      <span className="inline-flex items-center gap-1 font-bold text-brand-600 group-hover:translate-x-1 transition-transform">
                        <span>Book Visit</span>
                        <ChevronRight className="w-4 h-4" />
                      </span>
                    </div>
                  </div>
                )}

                {/* Card 2: Video Consultation */}
                {services.video_consultation && (
                  <div
                    onClick={() => navigateToTab("teleconsult")}
                    className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs hover:shadow-md hover:border-brand-400 transition-all cursor-pointer flex flex-col justify-between space-y-4 group"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="w-12 h-12 rounded-xl bg-brand-100 text-brand-700 flex items-center justify-center group-hover:scale-105 transition-transform">
                          <Video className="w-6 h-6" />
                        </div>
                        <span className="text-[11px] font-semibold text-brand-700 bg-brand-50 border border-brand-200 px-2.5 py-1 rounded-md">
                          Telehealth
                        </span>
                      </div>
                      <div>
                        <h3 className="text-base font-bold text-slate-900 group-hover:text-brand-600 transition-colors">
                          Video Consultation (Telehealth)
                        </h3>
                        <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                          Consult from home or work via high-definition, encrypted video calls. Receive professional medical advice, follow-ups, and care guidance.
                        </p>
                      </div>
                    </div>
                    <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-xs">
                      <span className="text-slate-500 font-medium">
                        HD video room &amp; instant link
                      </span>
                      <span className="inline-flex items-center gap-1 font-bold text-brand-600 group-hover:translate-x-1 transition-transform">
                        <span>Schedule Call</span>
                        <ChevronRight className="w-4 h-4" />
                      </span>
                    </div>
                  </div>
                )}

                {/* Card 3: Medicine Inventory & Orders */}
                {services.medicine_inventory && (
                  <div
                    onClick={() => navigateToTab("medicines")}
                    className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs hover:shadow-md hover:border-emerald-400 transition-all cursor-pointer flex flex-col justify-between space-y-4 group"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="w-12 h-12 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center group-hover:scale-105 transition-transform">
                          <Pill className="w-6 h-6" />
                        </div>
                        <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md">
                          Pharmacy
                        </span>
                      </div>
                      <div>
                        <h3 className="text-base font-bold text-slate-900 group-hover:text-emerald-600 transition-colors">
                          Clinic Pharmacy &amp; Medicine Delivery
                        </h3>
                        <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                          Request prescribed medications and repeat refills directly from our verified clinic dispensary with home delivery.
                        </p>
                      </div>
                    </div>
                    <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-xs">
                      <span className="text-slate-500 font-medium">
                        Prescription order form
                      </span>
                      <span className="inline-flex items-center gap-1 font-bold text-emerald-600 group-hover:translate-x-1 transition-transform">
                        <span>Order Medicines</span>
                        <ChevronRight className="w-4 h-4" />
                      </span>
                    </div>
                  </div>
                )}

                {/* Card 4: Lab Reports */}
                {services.lab_reports && (
                  <div
                    onClick={() => navigateToTab("reports")}
                    className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs hover:shadow-md hover:border-brand-400 transition-all cursor-pointer flex flex-col justify-between space-y-4 group"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="w-12 h-12 rounded-xl bg-brand-100 text-brand-700 flex items-center justify-center group-hover:scale-105 transition-transform">
                          <FileText className="w-6 h-6" />
                        </div>
                        <span className="text-[11px] font-semibold text-brand-700 bg-brand-50 border border-brand-200 px-2.5 py-1 rounded-md">
                          Diagnostics
                        </span>
                      </div>
                      <div>
                        <h3 className="text-base font-bold text-slate-900 group-hover:text-brand-600 transition-colors">
                          Upload Lab &amp; Diagnostic Reports
                        </h3>
                        <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                          Securely upload and share diagnostic tests, pathology, blood work, or radiology scans with your doctor prior to consultations.
                        </p>
                      </div>
                    </div>
                    <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-xs">
                      <span className="text-slate-500 font-medium">
                        PDF &amp; scan uploader
                      </span>
                      <span className="inline-flex items-center gap-1 font-bold text-brand-600 group-hover:translate-x-1 transition-transform">
                        <span>Upload Documents</span>
                        <ChevronRight className="w-4 h-4" />
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}
        {/* SERVICE 1: IN-CLINIC APPOINTMENT BOOKING */}
        {services.appointment && activeTab === "appointments" && (
          <AppointmentBookingForm
            doctor={doctor}
            slug={slug}
            consultationType="in_clinic"
            practitioners={practitioners}
            onReturnHome={() => navigateToTab("home")}
          />
        )}

        {/* SERVICE 2: VIDEO CONSULTATION */}
        {services.video_consultation && activeTab === "teleconsult" && (
          <AppointmentBookingForm
            doctor={doctor}
            slug={slug}
            consultationType="video_consultation"
            practitioners={practitioners}
            onReturnHome={() => navigateToTab("home")}
          />
        )}

        {/* SERVICE 3: MEDICINE INVENTORY & ORDERS */}
        {services.medicine_inventory && activeTab === "medicines" && (
          <div className="space-y-6">
            {/* Top Navigation & Breadcrumb */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <button
                type="button"
                onClick={() => navigateToTab("home")}
                className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 px-3.5 py-2 rounded-xl shadow-xs transition-colors group"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-slate-500 group-hover:-translate-x-0.5 transition-transform" />
                <span>Back to Practice Home</span>
              </button>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <button
                  type="button"
                  onClick={() => navigateToTab("home")}
                  className="hover:text-brand-600 transition-colors"
                >
                  Home
                </button>
                <span>/</span>
                <span className="font-semibold text-slate-800">Medicine Orders</span>
              </div>
            </div>

            {/* Pharmacy Service Context Card */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={doctor.avatar_url || DEFAULT_DOCTOR_AVATAR}
                  alt={doctor.full_name}
                  className="w-12 h-12 rounded-xl object-cover border border-slate-200"
                />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{doctor.clinic_name || doctor.full_name}&apos;s Dispensary</h3>
                  <p className="text-xs text-slate-500">
                    Verified formulations dispensed under guidance of {doctor.full_name}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-3 py-1.5 rounded-lg self-start sm:self-auto">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>Clinic Verified Pharmacy</span>
              </div>
            </div>

            <section id="medicines" className="scroll-mt-24">
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="bg-gradient-to-r from-emerald-600 to-teal-700 p-6 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center text-white backdrop-blur-md">
                      <Pill className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-lg font-bold">Clinic Pharmacy &amp; Medicine Delivery</h2>
                      <p className="text-xs text-emerald-100">
                        Request prescribed medicines and repeat refills directly from the clinic pharmacy
                      </p>
                    </div>
                  </div>
                  <div className="text-xs bg-white/20 px-3 py-1 rounded-full backdrop-blur-md self-start sm:self-auto font-medium">
                    Pharmacy Service
                  </div>
                </div>

                {medSuccess ? (
                  <div className="p-8 text-center space-y-4">
                    <div className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200 mx-auto flex items-center justify-center">
                      <CheckCircle2 className="w-8 h-8" />
                    </div>
                    <div className="space-y-1 max-w-md mx-auto">
                      <h3 className="text-xl font-bold text-slate-900">Medicine Order Submitted!</h3>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        Your order ticket is{" "}
                        <span className="font-mono font-bold text-slate-900">{medSuccess}</span>. The pharmacy team will verify your prescription details and contact you for dispatch.
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setMedSuccess(null)}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 rounded-lg transition-colors cursor-pointer text-center"
                      >
                        <span>Submit Another Medicine Request</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => navigateToTab("home")}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-brand-600 hover:bg-brand-700 text-xs font-semibold text-white rounded-lg transition-colors cursor-pointer text-center"
                      >
                        <Home className="w-3.5 h-3.5" />
                        <span>Return to Practice Home</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleMedicineSubmit} className="p-6 sm:p-8 space-y-5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                          Patient Full Name <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={medPatientName}
                          onChange={(e) => setMedPatientName(e.target.value)}
                          placeholder="Patient name"
                          className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                          Contact Phone <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="tel"
                          required
                          value={medPhone}
                          onChange={(e) => setMedPhone(e.target.value)}
                          placeholder="+1 (555) 000-0000"
                          className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                        Delivery Address <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={medAddress}
                        onChange={(e) => setMedAddress(e.target.value)}
                        placeholder="Home address, apartment/unit, city, zip code"
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                        Prescribed Medicines &amp; Quantity <span className="text-red-500">*</span>
                      </label>
                      <textarea
                        rows={3}
                        required
                        value={medList}
                        onChange={(e) => setMedList(e.target.value)}
                        placeholder="List medicine names, dosages, and quantities (e.g. Amoxicillin 500mg - 10 tabs, Paracetamol 650mg - 1 strip)..."
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>

                    <div className="pt-2 flex justify-end">
                      <button
                        type="submit"
                        disabled={medSubmitting}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg shadow-sm transition-colors cursor-pointer"
                      >
                        {medSubmitting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Submitting...</span>
                          </>
                        ) : (
                          <>
                            <span>Submit Medicine Order</span>
                            <ChevronRight className="w-4 h-4" />
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </section>
          </div>
        )}

        {/* SERVICE 4: LAB REPORTS UPLOAD */}
        {services.lab_reports && activeTab === "reports" && (
          <div className="space-y-6">
            {/* Top Navigation & Breadcrumb */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <button
                type="button"
                onClick={() => navigateToTab("home")}
                className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 px-3.5 py-2 rounded-xl shadow-xs transition-colors group"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-slate-500 group-hover:-translate-x-0.5 transition-transform" />
                <span>Back to Practice Home</span>
              </button>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <button
                  type="button"
                  onClick={() => navigateToTab("home")}
                  className="hover:text-brand-600 transition-colors"
                >
                  Home
                </button>
                <span>/</span>
                <span className="font-semibold text-slate-800">Lab Reports</span>
              </div>
            </div>

            {/* Diagnostic Service Context Card */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={doctor.avatar_url || DEFAULT_DOCTOR_AVATAR}
                  alt={doctor.full_name}
                  className="w-12 h-12 rounded-xl object-cover border border-slate-200"
                />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{doctor.full_name}</h3>
                  <p className="text-xs text-slate-500">
                    Direct Diagnostic Report Submission &amp; Clinical Review
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-brand-700 bg-brand-50 border border-brand-200/80 px-3 py-1.5 rounded-lg self-start sm:self-auto">
                <ShieldCheck className="w-3.5 h-3.5 text-brand-500 shrink-0" aria-hidden="true" />
                <span>Confidential &amp; Encrypted Upload</span>
              </div>
            </div>

            <section id="reports" className="scroll-mt-24">
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="bg-gradient-to-r from-brand-600 to-brand-800 p-6 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center text-white backdrop-blur-md">
                      <FileText className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div>
                      <h2 className="text-lg font-bold">Upload Lab &amp; Diagnostic Reports</h2>
                      <p className="text-xs text-brand-100">
                        Share test results, blood work, or radiology reports securely before your consultation
                      </p>
                    </div>
                  </div>
                  <div className="text-xs bg-white/20 px-3 py-1 rounded-full backdrop-blur-md self-start sm:self-auto font-medium">
                    Diagnostic Portal
                  </div>
                </div>

                {repSuccess ? (
                  <div className="p-8 text-center space-y-4">
                    <div className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200 mx-auto flex items-center justify-center">
                      <CheckCircle2 className="w-8 h-8" aria-hidden="true" />
                    </div>
                    <div className="space-y-1 max-w-md mx-auto">
                      <h3 className="text-xl font-bold text-slate-900">Lab Report Received!</h3>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        Reference tracking ID is{" "}
                        <span className="font-mono font-bold text-slate-900">{repSuccess}</span>. Your uploaded diagnostic document has been attached to your clinical chart for {doctor.full_name}.
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setRepSuccess(null)}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 rounded-lg transition-colors cursor-pointer text-center"
                      >
                        <span>Upload Another Report</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => navigateToTab("home")}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-brand-600 hover:bg-brand-700 text-xs font-semibold text-white rounded-lg transition-colors cursor-pointer text-center"
                      >
                        <Home className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Return to Practice Home</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleReportSubmit} className="p-6 sm:p-8 space-y-5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="rep-patient-name" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                          Patient Full Name <span className="text-red-500">*</span>
                        </label>
                        <input
                          id="rep-patient-name"
                          type="text"
                          required
                          value={repPatientName}
                          onChange={(e) => setRepPatientName(e.target.value)}
                          placeholder="Patient name"
                          className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
                        />
                      </div>

                      <div>
                        <label htmlFor="rep-contact-phone" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                          Contact Phone <span className="text-red-500">*</span>
                        </label>
                        <input
                          id="rep-contact-phone"
                          type="tel"
                          required
                          value={repPhone}
                          onChange={(e) => setRepPhone(e.target.value)}
                          placeholder="+1 (555) 000-0000"
                          className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="rep-category" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                          Report Category <span className="text-red-500">*</span>
                        </label>
                        <select
                          id="rep-category"
                          value={repType}
                          onChange={(e) => setRepType(e.target.value)}
                          className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
                        >
                          <option value="Blood Work & Pathology">Blood Work &amp; Pathology</option>
                          <option value="Radiology / X-Ray / CT / MRI">Radiology / X-Ray / CT / MRI</option>
                          <option value="Urine & Biochemistry">Urine &amp; Biochemistry</option>
                          <option value="Cardiology ECG / Echo">Cardiology ECG / Echo</option>
                          <option value="Other Medical Record">Other Medical Record</option>
                        </select>
                      </div>

                      <div>
                        <label htmlFor="rep-file-input" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                          Select Diagnostic File (PDF or Image) <span className="text-red-500">*</span>
                        </label>
                        <div className="border border-dashed border-brand-200 bg-brand-50/40 rounded-lg p-2.5 flex items-center justify-between">
                          <div className="flex items-center gap-2 overflow-hidden">
                            <UploadCloud className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
                            <span className="text-xs text-slate-600 truncate">
                              {repFileName || "No file selected"}
                            </span>
                          </div>
                          <label className="cursor-pointer text-xs font-semibold text-brand-700 hover:text-brand-800 bg-white border border-brand-200 px-2.5 py-1 rounded shadow-xs shrink-0">
                            Browse
                            <input
                              id="rep-file-input"
                              type="file"
                              accept=".pdf,image/*"
                              className="hidden"
                              aria-label="Upload Diagnostic File"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) setRepFileName(file.name);
                              }}
                            />
                          </label>
                        </div>
                      </div>
                    </div>

                    <div>
                      <label htmlFor="rep-notes" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                        Notes / Relevant Clinical Symptoms
                      </label>
                      <textarea
                        id="rep-notes"
                        rows={2}
                        value={repNotes}
                        onChange={(e) => setRepNotes(e.target.value)}
                        placeholder="Mention lab name, test date, or specific questions for the doctor..."
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
                      />
                    </div>

                    <div className="pt-2 flex justify-end">
                      <button
                        type="submit"
                        disabled={repSubmitting}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg shadow-sm transition-colors cursor-pointer"
                      >
                        {repSubmitting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                            <span>Uploading...</span>
                          </>
                        ) : (
                          <>
                            <span>Submit Diagnostic Report</span>
                            <ChevronRight className="w-4 h-4" aria-hidden="true" />
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Patient Footer */}
      <footer className="bg-white border-t border-slate-200 py-8 text-center text-xs text-slate-500">
        <div className="max-w-6xl mx-auto px-4 space-y-2">
          <p className="font-medium text-slate-700">
            {doctor.clinic_name || doctor.full_name} • {BRAND_CONFIG.poweredBy}
          </p>
          <p className="text-slate-400">
            For medical emergencies, please dial your local emergency services (e.g. 911 / 112) immediately.
          </p>
          <nav
            aria-label="Legal links"
            className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 pt-1 text-slate-600"
          >
            <a
              href={buildApexDomainUrl("/privacy")}
              className="hover:text-brand-700 hover:underline transition-colors font-medium"
            >
              Privacy Policy
            </a>
            <span aria-hidden="true" className="text-slate-300">
              •
            </span>
            <a
              href={buildApexDomainUrl("/terms")}
              className="hover:text-brand-700 hover:underline transition-colors font-medium"
            >
              Terms of Service
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
