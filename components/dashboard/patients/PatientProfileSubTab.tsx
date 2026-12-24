"use client";

import React, { useEffect, useState } from "react";
import { Loader2, Plus, Save, X } from "lucide-react";
import {
  PatientAllergyStatus,
  PatientDetail,
  PatientUpdatePayload,
  updatePatient,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { Card } from "@/components/ui/Card";
import StatusBanner from "@/components/ui/StatusBanner";
import { BLOOD_GROUP_OPTIONS, PATIENT_GENDER_OPTIONS } from "./patientUtils";

export interface PatientProfileSubTabProps {
  patient: PatientDetail;
  onPatientUpdated: (updated: PatientDetail) => void;
}

const INPUT_CLS =
  "w-full h-10 px-3.5 text-xs bg-hospital-card border border-hospital-border rounded-xl focus:outline-hidden focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 disabled:opacity-60";
const FIELD_LABEL_CLS = "block text-xs font-semibold text-hospital-textMain mb-1";

function appendUniqueTags(existing: string[], rawInput: string): string[] {
  const parts = rawInput.split(",").map((item) => item.trim()).filter(Boolean);
  if (parts.length === 0) return existing;
  const seen = new Set(existing.map((item) => item.toLowerCase()));
  const next = [...existing];
  for (const part of parts) {
    const key = part.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      next.push(part);
    }
  }
  return next;
}

function TagEditor({
  label,
  items,
  inputValue,
  placeholder,
  disabled,
  chipTone,
  onInputChange,
  onAdd,
  onRemove,
}: {
  label: string;
  items: string[];
  inputValue: string;
  placeholder: string;
  disabled: boolean;
  chipTone: "danger" | "brand";
  onInputChange: (val: string) => void;
  onAdd: () => void;
  onRemove: (tag: string) => void;
}) {
  const chipClass =
    chipTone === "danger"
      ? "bg-rose-50 border-rose-200 text-rose-800"
      : "bg-brand-50 border-brand-200 text-brand-800";
  return (
    <div className="space-y-2">
      <label className="block text-xs font-semibold text-hospital-textMain">{label}</label>
      <div className="flex items-center gap-2">
        <input
          type="text"
          disabled={disabled}
          value={inputValue}
          onChange={(e) => onInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              onAdd();
            }
          }}
          placeholder={placeholder}
          className={INPUT_CLS}
        />
        <button
          type="button"
          disabled={disabled}
          onClick={onAdd}
          className="h-10 px-3 rounded-xl border border-brand-200 bg-brand-50 text-brand-800 hover:bg-brand-100 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Add</span>
        </button>
      </div>
      {items.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {items.map((item) => (
            <span
              key={item}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${chipClass}`}
            >
              <span>{item}</span>
              {!disabled && (
                <button
                  type="button"
                  aria-label={`Remove ${item}`}
                  onClick={() => onRemove(item)}
                  className="cursor-pointer opacity-80 hover:opacity-100"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function buildInitialForm(patient: PatientDetail) {
  return {
    fullName: patient.full_name || "",
    phone: patient.phone || "",
    gender: patient.gender || "",
    ageYears: patient.age_years !== null && patient.age_years !== undefined ? String(patient.age_years) : "",
    dateOfBirth: patient.date_of_birth || "",
    bloodGroup: patient.blood_group || "",
    emergencyContact: patient.emergency_contact || "",
    address: patient.address || "",
    medicalHistoryNotes: patient.medical_history_notes || "",
  };
}

export default function PatientProfileSubTab({
  patient,
  onPatientUpdated,
}: PatientProfileSubTabProps) {
  const [form, setForm] = useState(() => buildInitialForm(patient));
  const [allergiesStatus, setAllergiesStatus] = useState<PatientAllergyStatus>(
    patient.allergies_status || "UNASSESSED"
  );
  const [allergies, setAllergies] = useState<string[]>(patient.allergies || []);
  const [allergyInput, setAllergyInput] = useState("");
  const [chronicConditions, setChronicConditions] = useState<string[]>(patient.chronic_conditions || []);
  const [chronicInput, setChronicInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ variant: "success" | "error"; message: string } | null>(null);

  useEffect(() => {
    setForm(buildInitialForm(patient));
    setAllergiesStatus(patient.allergies_status || "UNASSESSED");
    setAllergies(patient.allergies || []);
    setAllergyInput("");
    setChronicConditions(patient.chronic_conditions || []);
    setChronicInput("");
  }, [patient]);

  const setField = (key: keyof typeof form, value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const handleAllergyStatusChange = (nextStatus: PatientAllergyStatus) => {
    setAllergiesStatus(nextStatus);
    if (nextStatus !== "RECORDED") {
      setAllergies([]);
      setAllergyInput("");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patient.can_edit_demographics && !patient.can_edit_clinical_background) return;

    const payload: PatientUpdatePayload = {};
    if (patient.can_edit_demographics) {
      const cleanName = form.fullName.trim();
      const cleanPhone = form.phone.trim();
      const digits = cleanPhone.replace(/\D/g, "");
      if (!cleanName) {
        setBanner({ variant: "error", message: "Patient full name is required." });
        return;
      }
      if (digits.length < 7 || digits.length > 20) {
        setBanner({ variant: "error", message: "Enter a valid phone number (7–20 digits)." });
        return;
      }
      if (form.ageYears.trim() !== "") {
        const parsedAge = Number(form.ageYears);
        if (Number.isNaN(parsedAge) || parsedAge < 0 || parsedAge > 130) {
          setBanner({ variant: "error", message: "Age must be between 0 and 130." });
          return;
        }
      }

      const finalAllergies =
        allergiesStatus === "RECORDED" ? appendUniqueTags(allergies, allergyInput) : [];
      if (allergiesStatus === "RECORDED" && finalAllergies.length === 0) {
        setBanner({
          variant: "error",
          message: "Add at least one allergy or switch allergy status to NKDA / Unassessed.",
        });
        return;
      }

      payload.full_name = cleanName;
      payload.phone = cleanPhone;
      payload.gender = form.gender || null;
      payload.age_years = form.ageYears.trim() !== "" ? Number(form.ageYears) : null;
      payload.date_of_birth = form.dateOfBirth.trim() || null;
      payload.blood_group = form.bloodGroup || null;
      payload.emergency_contact = form.emergencyContact.trim() || null;
      payload.address = form.address.trim() || null;
      payload.allergies_status = allergiesStatus;
      payload.allergies = finalAllergies;
    }
    if (patient.can_edit_clinical_background) {
      payload.chronic_conditions = appendUniqueTags(chronicConditions, chronicInput);
      payload.medical_history_notes = form.medicalHistoryNotes.trim() || null;
    }

    setSaving(true);
    setBanner(null);
    try {
      const updated = await updatePatient(patient.id, payload);
      setAllergyInput("");
      setChronicInput("");
      onPatientUpdated(updated);
      setBanner({ variant: "success", message: "Patient profile saved." });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to save patient profile.";
      logger.warn("PatientProfileSubTab", "Profile save failed", {
        patientId: patient.id,
        error: msg,
      });
      setBanner({ variant: "error", message: msg });
    } finally {
      setSaving(false);
    }
  };

  const canSave = patient.can_edit_demographics || patient.can_edit_clinical_background;

  const textFields: { id: string; label: string; type: string; key: keyof typeof form; span2?: boolean; min?: number; max?: number }[] = [
    { id: "chart-full-name", label: "Full Name *", type: "text", key: "fullName" },
    { id: "chart-phone", label: "Phone *", type: "text", key: "phone" },
    { id: "chart-age", label: "Age (years)", type: "number", key: "ageYears", min: 0, max: 130 },
    { id: "chart-dob", label: "Date of Birth", type: "date", key: "dateOfBirth" },
    { id: "chart-emergency", label: "Emergency Contact", type: "text", key: "emergencyContact" },
    { id: "chart-address", label: "Address", type: "text", key: "address", span2: true },
  ];

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {banner && <StatusBanner variant={banner.variant} message={banner.message} onDismiss={() => setBanner(null)} />}
      <Card className="p-4 sm:p-5 bg-hospital-card border-hospital-border space-y-4">
        <h3 className="text-sm font-bold text-hospital-textMain">Demographics & Contact</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {textFields.map((f) => (
            <div key={f.id} className={f.span2 ? "sm:col-span-2" : undefined}>
              <label htmlFor={f.id} className={FIELD_LABEL_CLS}>{f.label}</label>
              <input
                id={f.id}
                type={f.type}
                min={f.min}
                max={f.max}
                disabled={!patient.can_edit_demographics}
                value={form[f.key]}
                onChange={(e) => setField(f.key, e.target.value)}
                className={INPUT_CLS}
              />
            </div>
          ))}
          <div>
            <label htmlFor="chart-gender" className={FIELD_LABEL_CLS}>Gender</label>
            <select id="chart-gender" disabled={!patient.can_edit_demographics} value={form.gender} onChange={(e) => setField("gender", e.target.value)} className={INPUT_CLS}>
              <option value="">Select gender</option>
              {PATIENT_GENDER_OPTIONS.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="chart-blood-group" className={FIELD_LABEL_CLS}>Blood Group</label>
            <select id="chart-blood-group" disabled={!patient.can_edit_demographics} value={form.bloodGroup} onChange={(e) => setField("bloodGroup", e.target.value)} className={INPUT_CLS}>
              <option value="">Select blood group</option>
              {BLOOD_GROUP_OPTIONS.map((bg) => <option key={bg} value={bg}>{bg}</option>)}
            </select>
          </div>
        </div>
      </Card>

      <Card className="p-4 sm:p-5 bg-hospital-card border-hospital-border space-y-4">
        <h3 className="text-sm font-bold text-hospital-textMain">Allergies & Clinical Background</h3>
        <div className="space-y-2">
          <label htmlFor="chart-allergy-status" className="block text-xs font-semibold text-hospital-textMain">Allergy Status</label>
          <select id="chart-allergy-status" disabled={!patient.can_edit_demographics} value={allergiesStatus} onChange={(e) => handleAllergyStatusChange(e.target.value as PatientAllergyStatus)} className={INPUT_CLS}>
            <option value="UNASSESSED">Unassessed</option>
            <option value="NKDA">NKDA (No Known Drug Allergies)</option>
            <option value="RECORDED">Recorded Allergies</option>
          </select>
        </div>
        {allergiesStatus === "RECORDED" && (
          <TagEditor
            label="Recorded Allergies"
            items={allergies}
            inputValue={allergyInput}
            placeholder="e.g. Penicillin, Sulfa (press Enter)"
            disabled={!patient.can_edit_demographics}
            chipTone="danger"
            onInputChange={setAllergyInput}
            onAdd={() => { setAllergies((prev) => appendUniqueTags(prev, allergyInput)); setAllergyInput(""); }}
            onRemove={(tag) => setAllergies((prev) => prev.filter((t) => t !== tag))}
          />
        )}
        <TagEditor
          label="Chronic Conditions"
          items={chronicConditions}
          inputValue={chronicInput}
          placeholder="e.g. Type 2 Diabetes, Hypertension (press Enter)"
          disabled={!patient.can_edit_clinical_background}
          chipTone="brand"
          onInputChange={setChronicInput}
          onAdd={() => { setChronicConditions((prev) => appendUniqueTags(prev, chronicInput)); setChronicInput(""); }}
          onRemove={(tag) => setChronicConditions((prev) => prev.filter((t) => t !== tag))}
        />
        <div>
          <label htmlFor="chart-history-notes" className={FIELD_LABEL_CLS}>Medical History Notes</label>
          <textarea
            id="chart-history-notes"
            rows={3}
            disabled={!patient.can_edit_clinical_background}
            value={form.medicalHistoryNotes}
            onChange={(e) => setField("medicalHistoryNotes", e.target.value)}
            placeholder="Past surgeries, long-term therapies, family history..."
            className="w-full p-3 text-xs bg-hospital-card border border-hospital-border rounded-xl focus:outline-hidden focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 disabled:opacity-60"
          />
        </div>
        {canSave && (
          <div className="flex justify-end pt-2">
            <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer">
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Save className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>{saving ? "Saving..." : "Save Profile"}</span>
            </button>
          </div>
        )}
      </Card>
    </form>
  );
}
