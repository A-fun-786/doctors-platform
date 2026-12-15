"use client";

import React, { useEffect, useState, useMemo } from "react";
import {
  Calendar,
  ClipboardList,
  CalendarDays,
  ArrowRight,
  UserCheck,
  AlertCircle,
  Loader2,
  User,
  Clock,
  Globe,
  ExternalLink,
  Copy,
  Check,
} from "lucide-react";
import {
  DoctorMeResponse,
  DoctorProfileResponse,
  AppointmentEntry,
  buildClinicSubdomainUrl,
  getDoctorAppointments,
  isDoctorRole,
} from "@/lib/api";
import { formatDateToYYYYMMDD } from "./calendar/calendarUtils";
import { DashboardTabId } from "./DashboardShell";
import { ResponsiveGrid, AdaptiveDataView } from "@/components/layout";
import MobileCarousel from "@/components/landing/MobileCarousel";
import { Card } from "@/components/ui/Card";
import StatusBadge from "@/components/ui/StatusBadge";

interface OverviewTabProps {
  doctor: DoctorMeResponse;
  profile?: DoctorProfileResponse | null;
  onNavigateTab: (tab: DashboardTabId) => void;
}

interface KpiCardConfig {
  id: string;
  label: string;
  sublabel: string;
  value: number;
  Icon: React.ComponentType<{ className?: string }>;
  bg: string;
  text: string;
}

export default function OverviewTab({
  doctor,
  profile,
  onNavigateTab,
}: OverviewTabProps) {
  const [loading, setLoading] = useState(true);
  const [todayAppointments, setTodayAppointments] = useState<AppointmentEntry[]>([]);
  const [todayTotalCount, setTodayTotalCount] = useState<number>(0);
  const [totalBookedCount, setTotalBookedCount] = useState<number>(0);
  const [completedCount, setCompletedCount] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);

  const isStaff = doctor.user_type === "staff";
  const isStaffDoctor = isStaff && isDoctorRole(doctor.role);
  const isNonDoctorStaff = isStaff && !isStaffDoctor;
  const clinicSlug = doctor.tenant?.slug || profile?.tenant_slug || "";
  const bookingUrl = clinicSlug ? buildClinicSubdomainUrl(clinicSlug, "/") : "";
  const [copiedBookingUrl, setCopiedBookingUrl] = useState(false);

  // Maintain local calendar date state, initialized to current date ("now")
  const [todayStr, setTodayStr] = useState<string>(() =>
    formatDateToYYYYMMDD(new Date())
  );

  const formattedDoctorName = useMemo(() => {
    const name = doctor.full_name?.trim() || (isStaff ? "User" : "Admin");
    if (!isStaffDoctor) return name;
    return name.toLowerCase().startsWith("dr.") ? name : `Dr. ${name}`;
  }, [doctor.full_name, isStaff, isStaffDoctor]);

  const bannerEyebrow = useMemo(() => {
    if (!isStaff) return "Daily Operational Summary";
    const roleLabel = doctor.role?.trim() || (isStaffDoctor ? "Staff Doctor" : "Clinic Staff");
    const clinicName = doctor.tenant?.clinic_name?.trim() || profile?.clinic_name?.trim();
    const contextLabel = isStaffDoctor
      ? doctor.speciality?.trim() || clinicName || "Clinic Team"
      : clinicName || "Clinic Operations";
    return `${roleLabel} • ${contextLabel}`;
  }, [isStaff, isStaffDoctor, doctor.role, doctor.speciality, doctor.tenant?.clinic_name, profile?.clinic_name]);

  const bannerSubtitle = useMemo(() => {
    if (isStaffDoctor) {
      return "Review your assigned patients and track completed visits for today.";
    }
    if (isNonDoctorStaff) {
      return "Coordinate patient check-ins, manage bookings, and monitor doctor schedules.";
    }
    return "Manage working hours, view appointments, and monitor patient bookings.";
  }, [isStaffDoctor, isNonDoctorStaff]);

  useEffect(() => {
    let isMounted = true;
    async function loadOverviewData() {
      try {
        setLoading(true);
        setError(null);

        // Re-evaluate current local date on every refresh
        const currentToday = formatDateToYYYYMMDD(new Date());
        setTodayStr(currentToday);

        // Scalable server-side counting with O(1) payload size
        const [todayApptRes, bookedApptRes, completedApptRes] = await Promise.allSettled([
          getDoctorAppointments({ from: currentToday, to: currentToday, page_size: 100 }),
          getDoctorAppointments({ status: "BOOKED", page_size: 1 }),
          getDoctorAppointments({ status: "COMPLETED", page_size: 1 }),
        ]);

        if (!isMounted) return;

        const fetchErrors: string[] = [];

        if (todayApptRes.status === "fulfilled") {
          const items = todayApptRes.value.items || [];
          setTodayAppointments(items);
          setTodayTotalCount(todayApptRes.value.total ?? items.length);
        } else {
          fetchErrors.push(todayApptRes.reason?.message || "Failed to load today's appointments");
        }

        if (bookedApptRes.status === "fulfilled") {
          const total =
            typeof bookedApptRes.value.total === "number"
              ? bookedApptRes.value.total
              : (bookedApptRes.value.items || []).length;
          setTotalBookedCount(total);
        } else {
          fetchErrors.push(bookedApptRes.reason?.message || "Failed to load booked appointment count");
        }

        if (completedApptRes.status === "fulfilled") {
          const total =
            typeof completedApptRes.value.total === "number"
              ? completedApptRes.value.total
              : (completedApptRes.value.items || []).length;
          setCompletedCount(total);
        } else {
          fetchErrors.push(completedApptRes.reason?.message || "Failed to load completed appointment count");
        }

        if (fetchErrors.length > 0) {
          setError(fetchErrors[0]);
        }
      } catch (err: unknown) {
        if (isMounted) {
          setError(err instanceof Error ? err.message : "Failed to load overview data");
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    loadOverviewData();
    return () => {
      isMounted = false;
    };
  }, []);

  const kpiCards: KpiCardConfig[] = useMemo(
    () => [
      {
        id: "today",
        label: "Today's Appointments",
        sublabel: "Scheduled for today",
        value: todayTotalCount,
        Icon: Calendar,
        bg: "bg-brand-100/80",
        text: "text-brand-700",
      },
      {
        id: "booked",
        label: "Upcoming Booked",
        sublabel: "Confirmed appointments",
        value: totalBookedCount,
        Icon: ClipboardList,
        bg: "bg-brand-100/80",
        text: "text-brand-700",
      },
      {
        id: "completed",
        label: "Completed",
        sublabel: "Consultations finished",
        value: completedCount,
        Icon: UserCheck,
        bg: "bg-brand-100/80",
        text: "text-brand-700",
      },
    ],
    [todayTotalCount, totalBookedCount, completedCount]
  );

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Welcome Banner */}
      <div className="bg-brand-700 rounded-2xl p-5 sm:p-7 text-white shadow-xs relative overflow-hidden">
        <div className="relative z-10 max-w-2xl space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-brand-100 truncate">
            {bannerEyebrow}
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight">
            Welcome back, {formattedDoctorName}
          </h1>
          <p className="text-brand-50/90 text-sm leading-relaxed">
            {bannerSubtitle}
          </p>
          {bookingUrl && (
            <div className="pt-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/15 border border-white/20 text-white font-medium">
                <Globe className="w-3.5 h-3.5 text-brand-200 shrink-0" />
                <a
                  href={bookingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:underline truncate max-w-[230px] sm:max-w-none"
                >
                  {bookingUrl}
                </a>
                <ExternalLink className="w-3 h-3 text-brand-200 shrink-0" />
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(bookingUrl).then(() => {
                    setCopiedBookingUrl(true);
                    setTimeout(() => setCopiedBookingUrl(false), 2000);
                  }).catch(() => {});
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white text-brand-800 hover:bg-brand-50 font-semibold transition-colors cursor-pointer"
              >
                {copiedBookingUrl ? (
                  <Check className="w-3 h-3 text-brand-600" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedBookingUrl ? "Copied" : "Copy link"}</span>
              </button>
            </div>
          )}
        </div>
        <div className="hidden sm:block absolute right-0 bottom-0 translate-x-10 translate-y-10 w-64 h-64 bg-white/10 rounded-full blur-2xl pointer-events-none" />
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Today's Snapshot Section */}
      <section className="space-y-3" aria-label="Today's Snapshot">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[11px] font-bold uppercase tracking-wider text-hospital-textMuted">
            Today&apos;s Snapshot
          </h2>
          <span className="text-xs font-medium text-hospital-textSubtle tabular-nums">
            {todayStr}
          </span>
        </div>

        {/* Mobile Horizontal KPI Carousel */}
        <div className="md:hidden">
          <MobileCarousel
            itemCount={kpiCards.length}
            ariaLabel="Today's snapshot metrics"
            dotsAriaLabel="Snapshot slides"
            itemLabelPrefix="Metric"
            snapAlign="start"
            trackClassName="flex overflow-x-auto snap-x snap-mandatory gap-3 no-scrollbar -mx-3 px-3 pb-1"
          >
            {kpiCards.map(({ id, label, value, Icon, bg, text }) => (
              <Card
                key={id}
                className="w-[44%] min-w-[148px] max-w-[184px] shrink-0 snap-start rounded-2xl border-hospital-border bg-hospital-card p-3.5 flex flex-col justify-between gap-3 shadow-2xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className={`w-8 h-8 rounded-lg ${bg} ${text} flex items-center justify-center shrink-0`}>
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </div>
                  {loading ? (
                    <Loader2 className="w-4 h-4 animate-spin text-hospital-textSubtle" />
                  ) : (
                    <p className="text-xl font-bold text-hospital-textMain tabular-nums leading-none">
                      {value}
                    </p>
                  )}
                </div>
                <p className="text-xs font-medium text-hospital-textMuted leading-snug">
                  {label}
                </p>
              </Card>
            ))}
          </MobileCarousel>
        </div>

        {/* Tablet & Desktop 3-Column KPI Grid */}
        <div className="hidden md:grid md:grid-cols-3 gap-4">
          {kpiCards.map(({ id, label, sublabel, value, Icon, bg, text }) => (
            <Card
              key={id}
              className="rounded-2xl border-hospital-border bg-hospital-card p-5 flex flex-col justify-between gap-3 shadow-2xs"
            >
              <div className="flex items-center justify-between gap-3">
                <div className={`w-10 h-10 rounded-xl ${bg} ${text} flex items-center justify-center shrink-0`}>
                  <Icon className="w-5 h-5" aria-hidden="true" />
                </div>
                {loading ? (
                  <Loader2 className="w-5 h-5 animate-spin text-hospital-textSubtle" />
                ) : (
                  <p className="text-3xl font-bold text-hospital-textMain tabular-nums leading-none">
                    {value}
                  </p>
                )}
              </div>
              <div>
                <p className="text-xs font-semibold text-hospital-textMain leading-tight">
                  {label}
                </p>
                <p className="text-[11px] text-hospital-textSubtle mt-0.5">
                  {sublabel}
                </p>
              </div>
            </Card>
          ))}
        </div>
      </section>

      {/* Today's Appointments Section */}
      <Card className="p-4 sm:p-6 space-y-5 border-hospital-border bg-hospital-card shadow-2xs">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <h2 className="text-base font-bold text-hospital-textMain">
              {isStaffDoctor ? "My Today's Appointments" : "Today's Appointments"}
            </h2>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs bg-hospital-surface border border-hospital-border text-hospital-textMuted font-semibold px-2.5 py-0.5 rounded-full tabular-nums">
                {todayStr}
              </span>
              {isStaff && (
                <span className="text-[11px] bg-brand-50 text-brand-700 border border-brand-200/70 font-semibold px-2 py-0.5 rounded-full">
                  {isStaffDoctor ? "Assigned to You" : "All Practitioners"}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab("appointment")}
            className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:text-brand-800 transition-colors shrink-0 pt-0.5 cursor-pointer"
          >
            <span className="sm:hidden">{isNonDoctorStaff ? "Manage" : "Calendar"}</span>
            <span className="hidden sm:inline">{isNonDoctorStaff ? "Manage Appointments" : "View Full Calendar"}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        {loading ? (
          <div className="py-8 flex items-center justify-center text-hospital-textMuted text-xs gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
            <span>Loading appointments...</span>
          </div>
        ) : todayAppointments.length === 0 ? (
          <div className="text-center py-8 sm:py-10 flex flex-col items-center">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-hospital-textMuted flex items-center justify-center mb-3">
              <CalendarDays className="w-6 h-6" aria-hidden="true" />
            </div>
            <p className="text-sm font-bold text-hospital-textMain">
              {isStaffDoctor
                ? "No appointments assigned to you for today"
                : "No appointments scheduled for today"}
            </p>
            <p className="text-xs text-hospital-textMuted max-w-xs leading-relaxed mt-1">
              {isStaffDoctor
                ? "Consultations assigned to you by reception or booked with you will appear here."
                : isNonDoctorStaff
                ? "When patients book consultations or reception schedules a visit, they appear here."
                : "When patients book consultations on your public page, they appear here."}
            </p>
            <div className="mt-4">
              <button
                type="button"
                onClick={() => onNavigateTab("appointment")}
                className="inline-flex items-center gap-2 px-4 py-2 bg-white hover:bg-brand-50 text-brand-700 border border-brand-600/40 hover:border-brand-700 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
              >
                <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isNonDoctorStaff ? "Open Appointments" : "View Full Calendar"}</span>
              </button>
            </div>
          </div>
        ) : (
          /* Dual-Mode Adaptive Data View (Laptop Table <-> Mobile Cards) */
          <AdaptiveDataView<AppointmentEntry>
            data={todayAppointments}
            renderDesktopTable={() => (
              <table className="w-full text-left text-xs" aria-label="Today's Appointments">
                <thead className="bg-slate-50 text-slate-600 uppercase font-semibold border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">Time</th>
                    <th className="py-3 px-4">Patient</th>
                    {!isStaffDoctor && <th className="py-3 px-4">Doctor</th>}
                    <th className="py-3 px-4">Contact</th>
                    <th className="py-3 px-4">Reason</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {todayAppointments.map((appt) => {
                    const practitionerName = appt.staff_name || appt.doctor_name || "Assigned Doctor";
                    return (
                      <tr key={appt.id} className="hover:bg-slate-50/50">
                        <td className="py-3 px-4 font-semibold text-slate-800 whitespace-nowrap">
                          {appt.start_time} - {appt.end_time}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900">{appt.patient_name}</td>
                        {!isStaffDoctor && (
                          <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                            {practitionerName}
                          </td>
                        )}
                        <td className="py-3 px-4 text-slate-600">{appt.patient_contact || "—"}</td>
                        <td className="py-3 px-4 text-slate-500 max-w-xs truncate">{appt.reason || "General Consultation"}</td>
                        <td className="py-3 px-4">
                          <StatusBadge status={appt.status}>
                            {appt.status}
                          </StatusBadge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            renderMobileCard={(appt) => {
              const practitionerName = appt.staff_name || appt.doctor_name || "Assigned Doctor";
              return (
                <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 truncate">{appt.patient_name}</span>
                    <StatusBadge status={appt.status}>
                      {appt.status}
                    </StatusBadge>
                  </div>
                  <div className="text-xs text-slate-600 flex items-center justify-between gap-2">
                    <span className="font-semibold text-brand-700 flex items-center gap-1 whitespace-nowrap">
                      <Clock className="w-3.5 h-3.5 text-slate-500" /> {appt.start_time} - {appt.end_time}
                    </span>
                    <span className="text-slate-500 truncate">{appt.patient_contact || "No phone"}</span>
                  </div>
                  {!isStaffDoctor && (
                    <div className="text-[11px] text-slate-600 flex items-center gap-1">
                      <span className="font-medium text-slate-500">Doctor:</span>
                      <span className="font-semibold text-slate-800 truncate">{practitionerName}</span>
                    </div>
                  )}
                  {appt.reason && (
                    <p className="text-[11px] text-slate-500 italic bg-white p-2 rounded-lg border border-slate-100">
                      {appt.reason}
                    </p>
                  )}
                </div>
              );
            }}
          />
        )}
      </Card>

      {/* Auto-Responsive Quick Actions Grid */}
      <ResponsiveGrid minItemWidth={260} gap="md">
        <button
          type="button"
          onClick={() => onNavigateTab("appointment")}
          className="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs hover:border-brand-300 hover:shadow-md transition-all text-left flex items-start justify-between group"
        >
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900 group-hover:text-brand-600 transition-colors">
              {isNonDoctorStaff ? "Manage Appointments" : "Operational Calendar"}
            </h3>
            <p className="text-xs text-slate-500">
              {isStaffDoctor
                ? "View your assigned consultations and mark completed patient visits."
                : isNonDoctorStaff
                ? "Schedule patient visits, manage bookings, and coordinate doctor calendars."
                : "Inspect your unified day and week event stream across slots, leaves, and appointments."}
            </p>
          </div>
          <div className="w-8 h-8 rounded-lg bg-brand-50 text-brand-600 flex items-center justify-center shrink-0">
            <Calendar className="w-4 h-4" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab("profile")}
          className="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs hover:border-brand-300 hover:shadow-md transition-all text-left flex items-start justify-between group"
        >
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900 group-hover:text-brand-600 transition-colors">
              {isStaff ? "My Profile" : "Admin Profile"}
            </h3>
            <p className="text-xs text-slate-500">
              {isStaff
                ? "View your personal staff profile, role details, and account settings."
                : "Update clinic address, consultation fees, bio, services offered, and photo."}
            </p>
          </div>
          <div className="w-8 h-8 rounded-lg bg-brand-100/80 text-brand-700 flex items-center justify-center shrink-0">
            <User className="w-4 h-4" />
          </div>
        </button>
      </ResponsiveGrid>
    </div>
  );
}
