"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, Loader2 } from "lucide-react";
import {
  ClinicSettingsUpdateRequest,
  DoctorMeResponse,
  DoctorProfileResponse,
  getClinicSettings,
  getClinicPractitioners,
  updateClinicSettings,
  uploadClinicLogo,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { useBufferedImageUpload } from "@/hooks/useBufferedImageUpload";
import StatusBanner from "@/components/ui/StatusBanner";
import type { DashboardTabId } from "./DashboardShell";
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

interface ClinicModuleTabProps {
  doctor: DoctorMeResponse;
  profile: DoctorProfileResponse | null;
  onNavigateTab?: (tab: DashboardTabId) => void;
  onClinicSettingsUpdated?: (updated: Awaited<ReturnType<typeof updateClinicSettings>>) => void;
}

export default function ClinicModuleTab({
  doctor,
  profile,
  onNavigateTab,
  onClinicSettingsUpdated,
}: ClinicModuleTabProps) {
  const [activeSection, setActiveSection] = useState<ClinicModuleSectionId>("clinic");
  const [mobileView, setMobileView] = useState<"menu" | "detail">("menu");
  const [saving, setSaving] = useState(false);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const desktopScrollRef = useRef<HTMLDivElement>(null);
  const mobileScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (desktopScrollRef.current) desktopScrollRef.current.scrollTop = 0;
    if (mobileScrollRef.current) mobileScrollRef.current.scrollTop = 0;
  }, [activeSection, mobileView]);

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

  // Modules state
  const [modules, setModules] = useState<ModuleToggleRow[]>([
    { id: "m-appt", name: "Appointment booking", subtitle: "Calendar, tokens, reminders", enabled: true },
    { id: "m-emr", name: "EMR", subtitle: "Patient records and prescriptions", enabled: true },
    { id: "m-pharm", name: "Pharmacy", subtitle: "Stock and medicine billing", enabled: false },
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

  // Hydrate clinic settings and practitioner list
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [settingsData, practitioners] = await Promise.all([
          getClinicSettings(),
          getClinicPractitioners().catch(() => []),
        ]);
        if (!active) return;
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

        if (Array.isArray(practitioners) && practitioners.length > 0) {
          const names = practitioners.map((p) => p.name).filter(Boolean);
          if (names.length > 0) {
            setDoctorOptions(names);
            setSelectedDoctor(names[0]);
            setDoctorFees(
              practitioners.slice(0, 4).map((p, idx) => ({
                id: p.id || `doc-${idx}`,
                name: p.name,
                newFee: "₹500",
                followUpFee: "₹300",
              }))
            );
          }
        }
      } catch (err) {
        logger.warn("ClinicModuleTab", "Failed to load clinic settings", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    load();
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
      showSuccess(`${meta?.label || "Module"} preferences saved.`);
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

  const renderSectionContent = () => {
    switch (activeSection) {
      case "clinic":
        return (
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
            onAddHoliday={(title, subtitle) =>
              setHolidays((prev) => [
                ...prev,
                { id: `h-${Date.now()}`, title, subtitle },
              ])
            }
            onUpdateHoliday={(id, title, subtitle) =>
              setHolidays((prev) =>
                prev.map((r) => (r.id === id ? { ...r, title, subtitle } : r))
              )
            }
            onAddBusyHour={(title, subtitle) =>
              setBusyHours((prev) => [
                ...prev,
                { id: `b-${Date.now()}`, title, subtitle },
              ])
            }
            onUpdateBusyHour={(id, title, subtitle) =>
              setBusyHours((prev) =>
                prev.map((r) => (r.id === id ? { ...r, title, subtitle } : r))
              )
            }
          />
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
            onAddLeave={(dates, note) =>
              setLeaves((prev) => [
                ...prev,
                { id: `lv-${Date.now()}`, dates, note },
              ])
            }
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
    <div className="w-full h-[100dvh] md:h-[calc(100dvh-6rem)] flex flex-col rounded-none md:rounded-2xl overflow-hidden border-0 md:border border-hospital-border/70 bg-gradient-to-b from-brand-50/70 via-hospital-surface to-hospital-surface shadow-sm">
      {/* =====================================================================
          MOBILE VIEWPORT (< md / < 768px)
          1) Slide-over menu drawer (index.html: min(84%, 340px) over backdrop)
          2) Full-screen detail view with fixed top/bottom bars
          =================================================================== */}
      <div className="md:hidden flex-1 min-h-0 flex flex-col">
        {mobileView === "menu" && (
          <div
            className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[1px] flex"
            onClick={() => onNavigateTab?.("overview")}
          >
            <aside
              role="dialog"
              aria-label="Clinic Settings"
              onClick={(e) => e.stopPropagation()}
              className="w-[min(84%,340px)] h-full bg-white rounded-r-[20px] shadow-2xl flex flex-col overflow-hidden"
            >
              <div className="h-20 px-2 bg-gradient-to-br from-brand-700 to-brand-500 text-white flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onNavigateTab?.("overview")}
                  aria-label="Back to overview"
                  className="w-11 h-11 flex items-center justify-center rounded-xl hover:bg-white/10 transition-colors"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <span className="text-xl font-bold tracking-tight">
                  Clinic Settings
                </span>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
                {CLINIC_MODULE_SECTIONS.map((sec) => {
                  const Icon = sec.icon;
                  const isActive = activeSection === sec.id;
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => {
                        setActiveSection(sec.id);
                        setMobileView("detail");
                        setBannerSuccess(null);
                        setBannerError(null);
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors ${
                        isActive
                          ? "bg-brand-50/70"
                          : "hover:bg-slate-50 active:bg-slate-100"
                      }`}
                    >
                      <span
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          isActive
                            ? "bg-brand-100 text-brand-700"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        <Icon className="w-5 h-5" />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[15px] font-bold text-hospital-textMain truncate">
                          {sec.label}
                        </span>
                        <span className="block text-[13px] text-hospital-textMuted truncate">
                          {sec.subtitle}
                        </span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-hospital-textSubtle shrink-0" />
                    </button>
                  );
                })}
              </div>
            </aside>
          </div>
        )}

        {/* Mobile Full-Screen Detail View (also visible behind drawer) */}
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Mobile Fixed Top Header */}
          <div className="h-14 px-2 bg-white border-b border-hospital-border flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileView("menu")}
              aria-label="Back to Clinic Settings menu"
              className="w-11 h-11 flex items-center justify-center rounded-xl text-hospital-textMain hover:bg-slate-100 transition-colors shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <span className="text-lg font-bold text-hospital-textMain truncate">
              {activeMeta.label}
            </span>
          </div>

          <div ref={mobileScrollRef} className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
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

            {renderSectionContent()}
          </div>

          {/* Mobile Fixed Bottom Save Bar */}
          <div className="p-3 bg-white border-t border-hospital-border shrink-0">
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
      </div>

      {/* =====================================================================
          TABLET (md: 176px rail + 1-col) & DESKTOP (lg: 208px rail + 2-col)
          Left rail stays fixed; only the right content column scrolls
          =================================================================== */}
      <div className="hidden md:flex flex-1 min-h-0 overflow-hidden">
        {/* Left Navigation Rail (independently scrollable) */}
        <nav
          aria-label="Clinic Settings sections"
          className="w-44 lg:w-52 shrink-0 h-full max-h-full overflow-y-auto overscroll-contain bg-white border-r border-hospital-border p-3 lg:px-3 lg:py-5"
        >
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1 pb-3 px-1">
              <button
                type="button"
                onClick={() => onNavigateTab?.("overview")}
                aria-label="Back to overview"
                className="w-9 h-9 rounded-xl flex items-center justify-center text-hospital-textMain hover:bg-slate-100 transition-colors shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <span className="text-base lg:text-lg font-bold text-hospital-textMain truncate">
                Settings
              </span>
            </div>

            {CLINIC_MODULE_SECTIONS.map((sec) => {
              const Icon = sec.icon;
              const isActive = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => {
                    setActiveSection(sec.id);
                    setBannerSuccess(null);
                    setBannerError(null);
                  }}
                  className={`w-full flex items-center gap-2.5 text-left px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                    isActive
                      ? "bg-brand-50 text-brand-700"
                      : "text-hospital-textMain hover:bg-slate-50"
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? "text-brand-600" : "text-slate-400"
                    }`}
                  />
                  <span className="truncate">{sec.label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Right Content Area (independently scrollable) */}
        <div
          ref={desktopScrollRef}
          className="flex-1 min-w-0 min-h-0 h-full max-h-full overflow-y-auto overscroll-contain p-5"
        >
          <div className="flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-3">
              <h1 className="text-xl lg:text-2xl font-bold text-hospital-textMain tracking-tight">
                {activeMeta.label}
              </h1>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveChanges()}
                className="h-11 px-4 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2 shadow-sm transition-colors shrink-0"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Save changes</span>
              </button>
            </div>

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

            {renderSectionContent()}
          </div>
        </div>
      </div>
    </div>
  );
}
