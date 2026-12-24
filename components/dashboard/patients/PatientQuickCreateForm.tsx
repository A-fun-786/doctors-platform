"use client";

import React, { useState } from "react";
import { Loader2, UserPlus } from "lucide-react";
import { PatientLookupItem, createPatient } from "@/lib/api";
import { logger } from "@/lib/logger";
import { BLOOD_GROUP_OPTIONS, PATIENT_GENDER_OPTIONS } from "./patientUtils";

export interface PatientQuickCreateFormProps {
  initialFullName: string;
  initialPhone: string;
  onCancel: () => void;
  onCreated: (patient: PatientLookupItem, duplicateWarning: string | null) => void;
}

/** Inline non-form quick patient registration panel embedded inside booking lookup. */
export default function PatientQuickCreateForm({
  initialFullName,
  initialPhone,
  onCancel,
  onCreated,
}: PatientQuickCreateFormProps) {
  const [newFullName, setNewFullName] = useState(initialFullName);
  const [newPhone, setNewPhone] = useState(initialPhone);
  const [newGender, setNewGender] = useState("");
  const [newAge, setNewAge] = useState("");
  const [newBloodGroup, setNewBloodGroup] = useState("");
  const [quickCreating, setQuickCreating] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);

  const handleQuickCreate = async () => {
    const cleanName = newFullName.trim();
    const cleanPhone = newPhone.trim();
    const phoneDigits = cleanPhone.replace(/\D/g, "");

    if (!cleanName) {
      setQuickError("Patient full name is required.");
      return;
    }
    if (phoneDigits.length < 7 || phoneDigits.length > 20) {
      setQuickError("Enter a valid phone number (7–20 digits).");
      return;
    }
    if (newAge.trim() !== "") {
      const parsedAge = Number(newAge);
      if (Number.isNaN(parsedAge) || parsedAge < 0 || parsedAge > 130) {
        setQuickError("Age must be between 0 and 130.");
        return;
      }
    }

    setQuickCreating(true);
    setQuickError(null);
    try {
      const created = await createPatient({
        full_name: cleanName,
        phone: cleanPhone,
        gender: newGender || undefined,
        age_years: newAge.trim() !== "" ? Math.floor(Number(newAge)) : undefined,
        blood_group: newBloodGroup || undefined,
      });

      const linkedItem: PatientLookupItem = {
        id: created.id,
        patient_code: created.patient_code,
        full_name: created.full_name,
        phone: created.phone,
        age_years: created.age_years,
        date_of_birth: created.date_of_birth,
        gender: created.gender,
        blood_group: created.blood_group,
        address: created.address,
      };

      logger.info("PatientLookupField", "Quick-created and linked patient", {
        patientId: created.id,
      });
      onCreated(linkedItem, created.duplicate_warning || null);
    } catch (err: unknown) {
      setQuickError(err instanceof Error ? err.message : "Could not create patient record.");
    } finally {
      setQuickCreating(false);
    }
  };

  return (
    <div className="p-3 rounded-xl bg-hospital-card border border-brand-200 space-y-2.5">
      <div className="flex items-center gap-1.5 text-xs font-bold text-hospital-textMain">
        <UserPlus className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
        <span>Quick Register Patient</span>
      </div>

      {quickError && (
        <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px]">
          {quickError}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <input
          type="text"
          value={newFullName}
          onChange={(e) => setNewFullName(e.target.value)}
          placeholder="Full Name *"
          aria-label="Quick create patient full name"
          className="w-full h-10 px-3 text-xs border border-hospital-border rounded-xl bg-hospital-surface focus:bg-hospital-card focus:outline-hidden focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600"
        />
        <input
          type="tel"
          value={newPhone}
          onChange={(e) => setNewPhone(e.target.value)}
          placeholder="Mobile Number *"
          aria-label="Quick create patient phone"
          className="w-full h-10 px-3 text-xs border border-hospital-border rounded-xl bg-hospital-surface focus:bg-hospital-card focus:outline-hidden focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <select
          value={newGender}
          onChange={(e) => setNewGender(e.target.value)}
          aria-label="Quick create patient gender"
          className="w-full h-10 px-2.5 text-xs border border-hospital-border rounded-xl bg-hospital-surface focus:bg-hospital-card focus:outline-hidden focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600"
        >
          <option value="">Gender (Optional)</option>
          {PATIENT_GENDER_OPTIONS.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
        <input
          type="number"
          min="0"
          max="130"
          value={newAge}
          onChange={(e) => setNewAge(e.target.value)}
          placeholder="Age (years)"
          aria-label="Quick create patient age"
          className="w-full h-10 px-3 text-xs border border-hospital-border rounded-xl bg-hospital-surface focus:bg-hospital-card focus:outline-hidden focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600"
        />
        <select
          value={newBloodGroup}
          onChange={(e) => setNewBloodGroup(e.target.value)}
          aria-label="Quick create patient blood group"
          className="w-full h-10 px-2.5 text-xs border border-hospital-border rounded-xl bg-hospital-surface focus:bg-hospital-card focus:outline-hidden focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600"
        >
          <option value="">Blood Group</option>
          {BLOOD_GROUP_OPTIONS.map((bg) => (
            <option key={bg} value={bg}>
              {bg}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="px-3 py-1.5 rounded-lg text-xs font-medium text-hospital-textMuted hover:bg-hospital-surface cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={quickCreating}
          onClick={handleQuickCreate}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
        >
          {quickCreating && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
          <span>Create &amp; Link</span>
        </button>
      </div>
    </div>
  );
}
