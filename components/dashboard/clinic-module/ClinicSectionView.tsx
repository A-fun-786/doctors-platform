"use client";

import React, { useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { DEFAULT_CLINIC_LOGO } from "@/lib/api";
import type {
  BusyHoursRow,
  HolidayRow,
  WorkingHoursRow,
} from "./clinicModuleTypes";
import { EditableListCard } from "./EditableListCard";

interface ClinicSectionViewProps {
  clinicName: string;
  address: string;
  phone: string;
  email: string;
  displayLogoUrl: string | null;
  workingHours: WorkingHoursRow[];
  holidays: HolidayRow[];
  busyHours: BusyHoursRow[];
  onClinicNameChange: (val: string) => void;
  onAddressChange: (val: string) => void;
  onPhoneChange: (val: string) => void;
  onEmailChange: (val: string) => void;
  onSelectLogoFile: (file: File) => void;
  onLogoError: (msg: string) => void;
  onUpdateWorkingHour: (id: string, summary: string) => void;
  onAddHoliday: (title: string, subtitle: string) => void;
  onUpdateHoliday: (id: string, title: string, subtitle: string) => void;
  onAddBusyHour: (title: string, subtitle: string) => void;
  onUpdateBusyHour: (id: string, title: string, subtitle: string) => void;
}

export default function ClinicSectionView({
  clinicName,
  address,
  phone,
  email,
  displayLogoUrl,
  workingHours,
  holidays,
  busyHours,
  onClinicNameChange,
  onAddressChange,
  onPhoneChange,
  onEmailChange,
  onSelectLogoFile,
  onLogoError,
  onUpdateWorkingHour,
  onAddHoliday,
  onUpdateHoliday,
  onAddBusyHour,
  onUpdateBusyHour,
}: ClinicSectionViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [editingHoursId, setEditingHoursId] = useState<string | null>(null);
  const [hoursDraft, setHoursDraft] = useState("");

  useEffect(() => {
    setImgFailed(false);
  }, [displayLogoUrl]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      onLogoError("Please upload a JPG, PNG, or WebP image.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      onLogoError("Logo file must be under 2 MB.");
      return;
    }
    setImgFailed(false);
    onSelectLogoFile(file);
  };

  const resolvedLogo = !imgFailed && displayLogoUrl ? displayLogoUrl : DEFAULT_CLINIC_LOGO;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
      {/* Left Column: Clinic Profile & Working Hours */}
      <div className="flex flex-col gap-3.5 min-w-0">
        <section className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-sm border border-hospital-border/50 flex flex-col gap-3 min-w-0">
          <h2 className="text-base font-bold text-hospital-textMain border-l-4 border-brand-600 pl-2.5 leading-snug">
            Clinic profile
          </h2>

          <div className="flex items-center gap-3">
            <div className="w-16 h-16 rounded-2xl bg-slate-100 border border-hospital-border/60 flex items-center justify-center overflow-hidden shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={resolvedLogo}
                alt={clinicName || "Clinic icon"}
                onError={() => setImgFailed(true)}
                className="w-full h-full object-contain p-1.5"
              />
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="h-11 px-4 rounded-xl bg-brand-50 text-brand-700 hover:bg-brand-100 text-sm font-semibold inline-flex items-center gap-2 transition-colors"
            >
              <Upload className="w-4 h-4" />
              <span>Upload icon</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="sm:col-span-2 flex flex-col gap-1 text-xs font-medium text-hospital-textMuted min-w-0">
              <span>Clinic name</span>
              <input
                type="text"
                value={clinicName}
                onChange={(e) => onClinicNameChange(e.target.value)}
                placeholder="Enter clinic name"
                className="h-11 w-full min-w-0 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
              />
            </label>

            <label className="sm:col-span-2 flex flex-col gap-1 text-xs font-medium text-hospital-textMuted min-w-0">
              <span>Address</span>
              <input
                type="text"
                value={address}
                onChange={(e) => onAddressChange(e.target.value)}
                placeholder="Enter clinic address"
                className="h-11 w-full min-w-0 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-hospital-textMuted min-w-0">
              <span>Phone</span>
              <input
                type="tel"
                value={phone}
                onChange={(e) => onPhoneChange(e.target.value)}
                placeholder="+91 98765 43210"
                className="h-11 w-full min-w-0 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-hospital-textMuted min-w-0">
              <span>Email</span>
              <input
                type="email"
                value={email}
                onChange={(e) => onEmailChange(e.target.value)}
                placeholder="clinic@example.com"
                className="h-11 w-full min-w-0 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
              />
            </label>
          </div>
        </section>

        <section className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-sm border border-hospital-border/50 flex flex-col gap-2 min-w-0">
          <h2 className="text-base font-bold text-hospital-textMain border-l-4 border-brand-600 pl-2.5 leading-snug mb-1">
            Working hours
          </h2>

          {workingHours.map((row) => (
            <div key={row.id} className="flex flex-col gap-2 py-2 border-t border-slate-100">
              <div className="flex items-center justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-bold text-hospital-textMain truncate">
                    {row.label}
                  </div>
                  <div className="text-xs text-hospital-textMuted truncate">
                    {row.summary}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (editingHoursId === row.id) {
                      setEditingHoursId(null);
                    } else {
                      setEditingHoursId(row.id);
                      setHoursDraft(row.summary);
                    }
                  }}
                  className="h-11 px-4 rounded-xl bg-brand-50 text-brand-700 hover:bg-brand-100 text-sm font-semibold shrink-0 transition-colors"
                >
                  {editingHoursId === row.id ? "Close" : "Edit"}
                </button>
              </div>

              {editingHoursId === row.id && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={hoursDraft}
                    onChange={(e) => setHoursDraft(e.target.value)}
                    className="h-10 flex-1 min-w-0 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (hoursDraft.trim()) {
                        onUpdateWorkingHour(row.id, hoursDraft.trim());
                      }
                      setEditingHoursId(null);
                    }}
                    className="h-10 px-3.5 rounded-xl bg-brand-600 text-white text-xs font-semibold shrink-0"
                  >
                    Apply
                  </button>
                </div>
              )}
            </div>
          ))}
        </section>
      </div>

      {/* Right Column: Holidays & Busy Hours */}
      <div className="flex flex-col gap-3.5 min-w-0">
        <EditableListCard
          heading="Holidays"
          items={holidays}
          addButtonLabel="Add holiday"
          newTitleLabel="New holiday"
          editTitleLabel="Edit holiday"
          primaryPlaceholder="e.g. 15 Aug · Independence Day"
          secondaryPlaceholder="Full day · no bookings"
          defaultSecondary="Full day · no bookings"
          saveLabel="Save holiday"
          onAdd={onAddHoliday}
          onUpdate={onUpdateHoliday}
        />

        <EditableListCard
          heading="Busy hours"
          items={busyHours}
          addButtonLabel="Add busy hours"
          newTitleLabel="New busy hours"
          editTitleLabel="Edit busy hours"
          primaryPlaceholder="e.g. Every Friday, 2:00–3:00 PM"
          secondaryPlaceholder="Staff meeting · booking blocked"
          defaultSecondary="Booking blocked"
          saveLabel="Save busy hours"
          onAdd={onAddBusyHour}
          onUpdate={onUpdateBusyHour}
        />
      </div>
    </div>
  );
}
