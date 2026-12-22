"use client";

import React, { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  ClinicSettingsUpdateRequest,
  createDoctorSchedule,
  DoctorMeResponse,
  DoctorProfileResponse,
  getClinicSettings,
  getClinicPractitioners,
  getDoctorSchedule,
  getDoctorWorkingHours,
  updateClinicSettings,
  uploadClinicLogo,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { useBufferedImageUpload } from "@/hooks/useBufferedImageUpload";
import StatusBanner from "@/components/ui/StatusBanner";
import { formatDateToYYYYMMDD } from "./calendar/calendarUtils";
import {
  BreakRow,
  BusyHoursRow,
  CLINIC_MODULE_SECTIONS,
  ClinicModuleSectionId,
  DoctorFeeRow,
  HolidayRow,
  LeaveRow,
  ModuleToggleRow,
  NotificationTriggerRow,
  PaymentMethodRow,
  ServicePriceRow,
  WeeklySessionRow,
  WorkingHoursRow,
} from "./clinic-module/clinicModuleTypes";
import ClinicSectionView from "./clinic-module/ClinicSectionView";
import SchedulesSectionView from "./clinic-module/SchedulesSectionView";
import FeesSectionView from "./clinic-module/FeesSectionView";
import {
  ModulesSectionView,
  NotificationsSectionView,
} from "./clinic-module/ModulesAndNotificationsViews";
import ClinicSubdomainSection from "./settings/ClinicSubdomainSection";

interface ClinicModuleTabProps {
  doctor: DoctorMeResponse;
  profile: DoctorProfileResponse | null;
  activeSection?: ClinicModuleSectionId;
  onClinicSettingsUpdated?: (updated: Awaited<ReturnType<typeof updateClinicSettings>>) => void;
}

export default function ClinicModuleTab({
  doctor,
  profile,
  activeSection = "clinic",
  onClinicSettingsUpdated,
}: ClinicModuleTabProps) {
  const [saving, setSaving] = useState(false);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const contentScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (contentScrollRef.current) contentScrollRef.current.scrollTop = 0;
    setBannerSuccess(null);
    setBannerError(null);
  }, [activeSection]);

  // Clinic profile state (backed by clinic settings API)
  const [clinicName, setClinicName] = useState(
    (doctor.tenant?.clinic_name ?? profile?.clinic_name)?.trim() || ""
  );
  const [address, setAddress] = useState(
    (doctor.tenant?.location ?? profile?.location)?.trim() || ""
  );
  const [phone, setPhone] = useState(
    (doctor.tenant?.clinic_phone ?? profile?.phone ?? doctor.phone)?.trim() || ""
  );
  const [email, setEmail] = useState(
    (doctor.tenant?.clinic_email ?? profile?.email ?? doctor.email)?.trim() || ""
  );
  const [clinicLogoUrl, setClinicLogoUrl] = useState<string | null>(
    doctor.tenant?.clinic_logo_url?.trim() || null
  );
  const [tenantSlug, setTenantSlug] = useState(
    (doctor.tenant?.slug ?? profile?.tenant_slug)?.trim() || ""
  );

  const {
    pendingFile: pendingLogoFile,
    previewUrl: previewLogoUrl,
    selectFile: handleSelectLogoFile,
    clearPending: clearBufferedUpload,
  } = useBufferedImageUpload();

  // Clinic hours, holidays, busy hours
  const [workingHours, setWorkingHours] = useState<WorkingHoursRow[]>([
    { id: "mon-fri", label: "Monday to Friday", summary: "10:00–1:30 · 5:00–8:30" },
    { id: "sat", label: "Saturday", summary: "10:00–2:00" },
    { id: "sun", label: "Sunday", summary: "Closed" },
  ]);
  const [holidays, setHolidays] = useState<HolidayRow[]>([
    { id: "h-1", title: "25 Dec · Christmas", subtitle: "Full day · no bookings" },
    { id: "h-2", title: "26 Jan · Republic Day", subtitle: "Full day · no bookings" },
  ]);
  const [busyHours, setBusyHours] = useState<BusyHoursRow[]>([
    { id: "b-1", title: "Every Tuesday, 5:00–6:00 PM", subtitle: "Staff meeting · booking blocked" },
    { id: "b-2", title: "18 Dec, 11:00–12:00", subtitle: "Camp · booking blocked" },
  ]);

  // Schedules state
  const [doctorOptions, setDoctorOptions] = useState<string[]>([
    doctor.full_name?.trim() || "Dr. A. Sharma",
  ]);
  const [selectedDoctor, setSelectedDoctor] = useState(
    doctor.full_name?.trim() || "Dr. A. Sharma"
  );
  const [slotLength, setSlotLength] = useState("20 min");
  const [walkInsPerSession, setWalkInsPerSession] = useState("10");
  const [sessions, setSessions] = useState<WeeklySessionRow[]>([
    { id: "s-1", days: "Mon, Wed, Fri", timings: "10:00–1:30 · 5:00–8:00" },
    { id: "s-2", days: "Tue, Thu", timings: "10:00–1:30" },
    { id: "s-3", days: "Sat, Sun", timings: "Not available" },
  ]);
  const [breaks, setBreaks] = useState<BreakRow[]>([
    { id: "br-1", title: "Daily break", timings: "11:40–12:00" },
  ]);
  const [leaves, setLeaves] = useState<LeaveRow[]>([
    { id: "lv-1", dates: "22–23 Dec", note: "Booking blocked" },
  ]);

  // Fees & billing state
  const [doctorFees, setDoctorFees] = useState<DoctorFeeRow[]>([
    { id: "df-1", name: "Dr. A. Sharma", newFee: "₹500", followUpFee: "₹300" },
    { id: "df-2", name: "Dr. R. Sen", newFee: "₹600", followUpFee: "₹400" },
  ]);
  const [freeFollowUpDays, setFreeFollowUpDays] = useState("7 days");
  const [services, setServices] = useState<ServicePriceRow[]>([
    { id: "sv-1", name: "Dressing", price: "₹200" },
    { id: "sv-2", name: "ECG", price: "₹350" },
  ]);
  const [payments, setPayments] = useState<PaymentMethodRow[]>([
    { id: "pm-cash", name: "Cash", subtitle: "At counter", enabled: true },
    { id: "pm-upi", name: "UPI", subtitle: "Add your UPI ID", enabled: true },
    { id: "pm-card", name: "Card", subtitle: "At counter", enabled: false },
  ]);
  const [invoicePrefix, setInvoicePrefix] = useState("INV-");
  const [invoiceNextNumber, setInvoiceNextNumber] = useState("0001");
  const [invoiceTaxPct, setInvoiceTaxPct] = useState("0");
  const [invoiceMaxDiscountPct, setInvoiceMaxDiscountPct] = useState("10");

  // Modules state (reflects active platform modules)
  const [modules, setModules] = useState<ModuleToggleRow[]>([
    { id: "m-appt", name: "Appointment booking", subtitle: "Calendar, tokens, reminders", enabled: true },
    { id: "m-emr", name: "EMR", subtitle: "Patient records and prescriptions", enabled: true },
    { id: "m-pharm", name: "Pharmacy & Inventory", subtitle: "Stock, batches and counter sales", enabled: true },
  ]);
  const [labAdded, setLabAdded] = useState(false);

  // Notifications state
  const [triggers, setTriggers] = useState<NotificationTriggerRow[]>([
    { id: "n-1", title: "Appointment booked", channels: "SMS · WhatsApp", enabled: true },
    { id: "n-2", title: "Rescheduled or cancelled", channels: "SMS · WhatsApp", enabled: true },
    { id: "n-3", title: "Reminder", channels: "2 hours before", enabled: true },
    { id: "n-4", title: "Follow-up due", channels: "1 day before", enabled: false },
  ]);
  const [templateText, setTemplateText] = useState(
    "Hi {name}, your token is {token} on {date}."
  );

  // Hydrate clinic settings, practitioners, working hours, and upcoming schedule entries
  useEffect(() => {
    let active = true;
    const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    async function load() {
      try {
        const today = formatDateToYYYYMMDD(new Date());
        const [settingsRes, practitionersRes, whRes, schedRes] =
          await Promise.allSettled([
            getClinicSettings(),
            getClinicPractitioners(),
            getDoctorWorkingHours(),
            getDoctorSchedule({ from: today, page_size: 50 }),
          ]);
        if (!active) return;

        if (settingsRes.status === "fulfilled") {
          const settingsData = settingsRes.value;
          if (settingsData.clinic_name) setClinicName(settingsData.clinic_name);
          if (settingsData.location !== undefined && settingsData.location !== null) {
            setAddress(settingsData.location);
          }
          if (settingsData.clinic_phone !== undefined && settingsData.clinic_phone !== null) {
            setPhone(settingsData.clinic_phone);
          }
          if (settingsData.clinic_email !== undefined && settingsData.clinic_email !== null) {
            setEmail(settingsData.clinic_email);
          }
          if (settingsData.clinic_logo_url) setClinicLogoUrl(settingsData.clinic_logo_url);
          if (settingsData.tenant_slug) setTenantSlug(settingsData.tenant_slug);
        }

        if (practitionersRes.status === "fulfilled") {
          const practitioners = practitionersRes.value;
          if (Array.isArray(practitioners) && practitioners.length > 0) {
            const names = practitioners.map((p) => p.name).filter(Boolean);
            if (names.length > 0) {
              setDoctorOptions(names);
              setSelectedDoctor(names[0]);
              setDoctorFees(
                practitioners.map((p, idx) => ({
                  id: p.id || `doc-${idx}`,
                  name: p.name,
                  newFee: "₹500",
                  followUpFee: "₹300",
                }))
              );
            }
          }
        }

        if (whRes.status === "fulfilled" && whRes.value) {
          const wh = whRes.value;
          const closedSet = new Set(wh.closed_days || []);
          const enabledShifts = (wh.shifts || []).filter((s) => s.enabled);
          const openSummary =
            enabledShifts.length > 0
              ? enabledShifts.map((s) => `${s.start}–${s.end}`).join(" · ")
              : "No active shifts";
          const openDays = DAY_NAMES.filter((_, idx) => !closedSet.has(idx));
          const closedDays = DAY_NAMES.filter((_, idx) => closedSet.has(idx));

          setWorkingHours([
            {
              id: "open-days",
              label: openDays.length > 0 ? openDays.join(", ") : "Open days",
              summary: openSummary,
            },
            {
              id: "closed-days",
              label: "Closed days",
              summary: closedDays.length > 0 ? closedDays.join(", ") : "Open all week",
            },
          ]);

          if ((wh.shifts || []).length > 0) {
            setSessions(
              wh.shifts.map((s) => ({
                id: s.id,
                days: s.enabled
                  ? `${s.label} (${openDays.length > 0 ? openDays.join(", ") : "All days"})`
                  : `${s.label} (Disabled)`,
                timings: `${s.start}–${s.end}`,
              }))
            );
          }
        }

        if (schedRes.status === "fulfilled" && schedRes.value) {
          const entries = schedRes.value.items || [];
          const holidayRows: HolidayRow[] = [];
          const busyRows: BusyHoursRow[] = [];
          const leaveRows: LeaveRow[] = [];

          for (const entry of entries) {
            if (entry.type === "HOLIDAY") {
              holidayRows.push({
                id: entry.id,
                title: entry.reason ? `${entry.date} · ${entry.reason}` : entry.date,
                subtitle: `${entry.start_time.slice(0, 5)}–${entry.end_time.slice(0, 5)} · no bookings`,
              });
            } else if (entry.type === "BLOCKED") {
              busyRows.push({
                id: entry.id,
                title: `${entry.date}, ${entry.start_time.slice(0, 5)}–${entry.end_time.slice(0, 5)}`,
                subtitle: entry.reason || "Booking blocked",
              });
            } else if (entry.type === "LEAVE") {
              leaveRows.push({
                id: entry.id,
                dates: entry.date,
                note: entry.reason || "Booking blocked",
              });
            }
          }

          setHolidays(holidayRows);
          setBusyHours(busyRows);
          setLeaves(leaveRows);
        }
      } catch (err) {
        logger.warn("ClinicModuleTab", "Failed to load clinic settings", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const showSuccess = (msg: string) => {
    setBannerError(null);
    setBannerSuccess(msg);
  };

  const handleSaveChanges = async () => {
    if (activeSection !== "clinic") {
      const meta = CLINIC_MODULE_SECTIONS.find((s) => s.id === activeSection);
      if (activeSection === "schedules") {
        showSuccess("Schedule entries with YYYY-MM-DD dates save immediately. Weekly session edits require working hours API.");
      } else {
        showSuccess(`${meta?.label || "Module"} preview updated locally (not yet saved to server).`);
      }
      return;
    }

    if (!clinicName.trim()) {
      setBannerError("Clinic name is required.");
      return;
    }

    try {
      setSaving(true);
      setBannerError(null);
      let nextLogoUrl = clinicLogoUrl;
      if (pendingLogoFile) {
        const uploaded = await uploadClinicLogo(pendingLogoFile);
        nextLogoUrl = uploaded.clinic_logo_url || null;
        clearBufferedUpload();
      }
      const payload: ClinicSettingsUpdateRequest = {
        clinic_name: clinicName.trim(),
        location: address.trim(),
        clinic_phone: phone.trim(),
        clinic_email: email.trim(),
        clinic_logo_url: nextLogoUrl ?? undefined,
      };
      const updated = await updateClinicSettings(payload);
      setClinicLogoUrl(updated.clinic_logo_url || null);
      onClinicSettingsUpdated?.(updated);
      showSuccess("Clinic settings saved.");
    } catch (err) {
      logger.error("Failed to save clinic module settings", err);
      setBannerError(
        err instanceof Error ? err.message : "Failed to save clinic settings."
      );
    } finally {
      setSaving(false);
    }
  };

  const activeMeta =
    CLINIC_MODULE_SECTIONS.find((s) => s.id === activeSection) ||
    CLINIC_MODULE_SECTIONS[0];

  const persistScheduleEntry = (
    payload: {
      date: string;
      start_time: string;
      end_time: string;
      type: "HOLIDAY" | "BLOCKED" | "LEAVE";
      reason: string;
    },
    label: string,
    onSaved: (createdId: string) => void
  ) => {
    void createDoctorSchedule(payload)
      .then((created) => {
        onSaved(created.id);
        showSuccess(`${label} saved to clinic schedule.`);
      })
      .catch((err: unknown) => {
        setBannerError(
          err instanceof Error ? err.message : `Failed to save ${label.toLowerCase()}.`
        );
      });
  };

  const isPreviewSection =
    activeSection === "fees" ||
    activeSection === "modules" ||
    activeSection === "notifications";

  const renderSectionContent = () => {
    switch (activeSection) {
      case "clinic":
        return (
          <div className="space-y-4">
            <ClinicSectionView
              clinicName={clinicName}
              address={address}
              phone={phone}
              email={email}
              displayLogoUrl={previewLogoUrl || clinicLogoUrl}
              workingHours={workingHours}
              holidays={holidays}
              busyHours={busyHours}
              onClinicNameChange={setClinicName}
              onAddressChange={setAddress}
              onPhoneChange={setPhone}
              onEmailChange={setEmail}
              onSelectLogoFile={handleSelectLogoFile}
              onLogoError={setBannerError}
              onUpdateWorkingHour={(id, summary) =>
                setWorkingHours((prev) =>
                  prev.map((r) => (r.id === id ? { ...r, summary } : r))
                )
              }
              onAddHoliday={(title, subtitle) => {
                const isoMatch = title.match(/\b(\d{4}-\d{2}-\d{2})\b/);
                if (!isoMatch) {
                  setBannerError("Include a date in YYYY-MM-DD format (e.g. 2026-12-25) to save a holiday.");
                  return;
                }
                persistScheduleEntry(
                  {
                    date: isoMatch[1],
                    start_time: "00:00",
                    end_time: "23:59",
                    type: "HOLIDAY",
                    reason: title.replace(isoMatch[1], "").replace(/^[\s·,-]+/, "").trim() || subtitle,
                  },
                  "Holiday",
                  (createdId) =>
                    setHolidays((prev) => [...prev, { id: createdId, title, subtitle }])
                );
              }}
              onUpdateHoliday={(id, title, subtitle) =>
                setHolidays((prev) =>
                  prev.map((r) => (r.id === id ? { ...r, title, subtitle } : r))
                )
              }
              onAddBusyHour={(title, subtitle) => {
                const isoMatch = title.match(/\b(\d{4}-\d{2}-\d{2})\b/);
                if (!isoMatch) {
                  setBannerError("Include a date in YYYY-MM-DD format (e.g. 2026-12-25 09:00-10:00) to save a busy hour.");
                  return;
                }
                const timeMatch = title.match(/(\d{1,2}:\d{2})\s*[–-]\s*(\d{1,2}:\d{2})/);
                const pad = (t: string) => (t.length === 4 ? `0${t}` : t);
                persistScheduleEntry(
                  {
                    date: isoMatch[1],
                    start_time: pad(timeMatch ? timeMatch[1] : "09:00"),
                    end_time: pad(timeMatch ? timeMatch[2] : "10:00"),
                    type: "BLOCKED",
                    reason: subtitle || "Busy hour",
                  },
                  "Busy hour",
                  (createdId) =>
                    setBusyHours((prev) => [...prev, { id: createdId, title, subtitle }])
                );
              }}
              onUpdateBusyHour={(id, title, subtitle) =>
                setBusyHours((prev) =>
                  prev.map((r) => (r.id === id ? { ...r, title, subtitle } : r))
                )
              }
            />
            {doctor.user_type !== "staff" && (
              <ClinicSubdomainSection
                currentSlug={tenantSlug}
                isStaff={false}
                onSuccess={showSuccess}
                onError={setBannerError}
              />
            )}
          </div>
        );
      case "schedules":
        return (
          <SchedulesSectionView
            doctorOptions={doctorOptions}
            selectedDoctor={selectedDoctor}
            slotLength={slotLength}
            walkInsPerSession={walkInsPerSession}
            sessions={sessions}
            breaks={breaks}
            leaves={leaves}
            onSelectedDoctorChange={setSelectedDoctor}
            onSlotLengthChange={setSlotLength}
            onWalkInsChange={setWalkInsPerSession}
            onAddSession={(days, timings) =>
              setSessions((prev) => [
                ...prev,
                { id: `s-${Date.now()}`, days, timings },
              ])
            }
            onUpdateSession={(id, days, timings) =>
              setSessions((prev) =>
                prev.map((r) => (r.id === id ? { ...r, days, timings } : r))
              )
            }
            onAddBreak={(title, timings) =>
              setBreaks((prev) => [
                ...prev,
                { id: `br-${Date.now()}`, title, timings },
              ])
            }
            onUpdateBreak={(id, title, timings) =>
              setBreaks((prev) =>
                prev.map((r) => (r.id === id ? { ...r, title, timings } : r))
              )
            }
            onAddLeave={(dates, note) => {
              const isoMatch = dates.match(/\b(\d{4}-\d{2}-\d{2})\b/);
              if (!isoMatch) {
                setBannerError("Include a date in YYYY-MM-DD format (e.g. 2026-12-25) to save leave.");
                return;
              }
              persistScheduleEntry(
                {
                  date: isoMatch[1],
                  start_time: "00:00",
                  end_time: "23:59",
                  type: "LEAVE",
                  reason: note,
                },
                "Leave",
                (createdId) =>
                  setLeaves((prev) => [...prev, { id: createdId, dates, note }])
              );
            }}
            onUpdateLeave={(id, dates, note) =>
              setLeaves((prev) =>
                prev.map((r) => (r.id === id ? { ...r, dates, note } : r))
              )
            }
          />
        );
      case "fees":
        return (
          <FeesSectionView
            doctorFees={doctorFees}
            freeFollowUpDays={freeFollowUpDays}
            services={services}
            payments={payments}
            invoicePrefix={invoicePrefix}
            invoiceNextNumber={invoiceNextNumber}
            invoiceTaxPct={invoiceTaxPct}
            invoiceMaxDiscountPct={invoiceMaxDiscountPct}
            onUpdateDoctorFee={(id, newFee, followUpFee) =>
              setDoctorFees((prev) =>
                prev.map((d) =>
                  d.id === id ? { ...d, newFee, followUpFee } : d
                )
              )
            }
            onFreeFollowUpDaysChange={setFreeFollowUpDays}
            onAddService={(name, price) =>
              setServices((prev) => [
                ...prev,
                { id: `sv-${Date.now()}`, name, price },
              ])
            }
            onUpdateService={(id, name, price) =>
              setServices((prev) =>
                prev.map((s) => (s.id === id ? { ...s, name, price } : s))
              )
            }
            onTogglePayment={(id) =>
              setPayments((prev) =>
                prev.map((p) =>
                  p.id === id ? { ...p, enabled: !p.enabled } : p
                )
              )
            }
            onInvoicePrefixChange={setInvoicePrefix}
            onInvoiceNextNumberChange={setInvoiceNextNumber}
            onInvoiceTaxPctChange={setInvoiceTaxPct}
            onInvoiceMaxDiscountPctChange={setInvoiceMaxDiscountPct}
          />
        );
      case "modules":
        return (
          <ModulesSectionView
            modules={modules}
            labAdded={labAdded}
            onToggleModule={(id) =>
              setModules((prev) =>
                prev.map((m) =>
                  m.id === id ? { ...m, enabled: !m.enabled } : m
                )
              )
            }
            onToggleLab={() => setLabAdded((v) => !v)}
          />
        );
      case "notifications":
        return (
          <NotificationsSectionView
            triggers={triggers}
            templateText={templateText}
            onToggleTrigger={(id) =>
              setTriggers((prev) =>
                prev.map((t) =>
                  t.id === id ? { ...t, enabled: !t.enabled } : t
                )
              )
            }
            onTemplateChange={setTemplateText}
            onSendTestMessage={() =>
              showSuccess("Test notification queued for preview.")
            }
          />
        );
    }
  };

  return (
    <div className="flex-1 min-h-0 h-full flex flex-col overflow-hidden">
      {/* Pinned Header */}
      <div className="flex items-center justify-between gap-3 pb-3 shrink-0">
        <h1 className="text-xl lg:text-2xl font-bold text-hospital-textMain tracking-tight truncate">
          {activeMeta.label}
        </h1>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSaveChanges()}
          className="hidden sm:inline-flex h-10 px-4 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white text-sm font-semibold items-center justify-center gap-2 shadow-sm transition-colors shrink-0"
        >
          {saving && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>Save changes</span>
        </button>
      </div>

      {/* Scrollable Section Content */}
      <div
        ref={contentScrollRef}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-3.5 pb-4"
      >
        {bannerSuccess && (
          <StatusBanner
            variant="success"
            message={bannerSuccess}
            onDismiss={() => setBannerSuccess(null)}
          />
        )}
        {bannerError && (
          <StatusBanner
            variant="error"
            message={bannerError}
            onDismiss={() => setBannerError(null)}
          />
        )}

        {isPreviewSection && (
          <div
            role="status"
            className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-800"
          >
            Preview only — backend storage for this section is not connected yet, so edits reset on page refresh.
          </div>
        )}

        {renderSectionContent()}
      </div>

      {/* Mobile Fixed Save Bar */}
      <div className="sm:hidden pt-3 pb-1 border-t border-hospital-border bg-hospital-surface shrink-0">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSaveChanges()}
          className="w-full h-11 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
        >
          {saving && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>Save changes</span>
        </button>
      </div>
    </div>
  );
}
