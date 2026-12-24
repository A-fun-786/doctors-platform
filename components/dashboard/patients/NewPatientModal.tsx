"use client";

import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2, Plus, UserPlus, X } from "lucide-react";
import {
  PatientAllergyStatus,
  PatientDetail,
  PatientLookupItem,
  createPatient,
  lookupPatients,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import Modal from "@/components/ui/Modal";
import { BLOOD_GROUP_OPTIONS, PATIENT_GENDER_OPTIONS } from "./patientUtils";

export interface NewPatientModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (patient: PatientDetail, options: { openChart: boolean }) => void;
  onOpenExistingPatient?: (patientId: string) => void;
}

const INPUT_CLS =
  "w-full h-10 px-3.5 text-xs bg-hospital-card border border-hospital-border rounded-xl focus:outline-hidden focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600";
const SELECT_CLS =
  "w-full h-10 px-3 text-xs bg-hospital-card border border-hospital-border rounded-xl focus:outline-hidden focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600";

function appendUniqueTags(existing: string[], rawInput: string): string[] {
  const parts = rawInput
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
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

interface TagChipListProps {
  items: string[];
  inputValue: string;
  placeholder: string;
  chipTone: "danger" | "brand";
  onInputChange: (val: string) => void;
  onAdd: () => void;
  onRemove: (item: string) => void;
}

function TagChipList({
  items,
  inputValue,
  placeholder,
  chipTone,
  onInputChange,
  onAdd,
  onRemove,
}: TagChipListProps) {
  const chipClasses =
    chipTone === "danger"
      ? "bg-rose-50 border-rose-200 text-rose-800"
      : "bg-brand-50 border-brand-200 text-brand-800";

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={inputValue}
          onChange={(e) => onInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              onAdd();
            }
          }}
          placeholder={placeholder}
          className="flex-1 h-10 px-3.5 text-xs bg-hospital-card border border-hospital-border rounded-xl focus:outline-hidden focus:border-brand-600"
        />
        <button
          type="button"
          onClick={onAdd}
          className="h-10 px-3 rounded-xl border border-brand-200 bg-brand-50 text-brand-800 hover:bg-brand-100 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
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
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${chipClasses}`}
            >
              <span>{item}</span>
              <button
                type="button"
                aria-label={`Remove ${item}`}
                onClick={() => onRemove(item)}
                className="cursor-pointer opacity-80 hover:opacity-100"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export default function NewPatientModal({
  isOpen,
  onClose,
  onCreated,
  onOpenExistingPatient,
}: NewPatientModalProps) {
  const [form, setForm] = useState({
    fullName: "",
    phone: "",
    gender: "",
    ageYears: "",
    dateOfBirth: "",
    bloodGroup: "",
    address: "",
    emergencyContact: "",
    medicalHistoryNotes: "",
  });
  const [allergiesStatus, setAllergiesStatus] = useState<PatientAllergyStatus>("UNASSESSED");
  const [allergies, setAllergies] = useState<string[]>([]);
  const [allergyInput, setAllergyInput] = useState("");
  const [chronicConditions, setChronicConditions] = useState<string[]>([]);
  const [chronicInput, setChronicInput] = useState("");
  const [duplicateMatches, setDuplicateMatches] = useState<PatientLookupItem[]>([]);
  const [hasExactDuplicate, setHasExactDuplicate] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const dupSeqRef = useRef(0);

  const setField = (key: keyof typeof form, value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  useEffect(() => {
    if (!isOpen) return;
    setForm({
      fullName: "",
      phone: "",
      gender: "",
      ageYears: "",
      dateOfBirth: "",
      bloodGroup: "",
      address: "",
      emergencyContact: "",
      medicalHistoryNotes: "",
    });
    setAllergiesStatus("UNASSESSED");
    setAllergies([]);
    setAllergyInput("");
    setChronicConditions([]);
    setChronicInput("");
    setDuplicateMatches([]);
    setHasExactDuplicate(false);
    setSubmitting(false);
    setErrorMsg(null);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const cleanPhone = form.phone.trim();
    const cleanName = form.fullName.trim();
    const phoneDigits = cleanPhone.replace(/\D/g, "");
    if (phoneDigits.length < 7 || cleanName.length < 2) {
      dupSeqRef.current += 1;
      setDuplicateMatches([]);
      setHasExactDuplicate(false);
      return;
    }

    const seq = ++dupSeqRef.current;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await lookupPatients(
          { phone: cleanPhone, name: cleanName, limit: 5 },
          { signal: controller.signal }
        );
        if (seq !== dupSeqRef.current || controller.signal.aborted) return;
        setDuplicateMatches(res.items || []);
        setHasExactDuplicate(Boolean(res.has_exact_duplicate));
      } catch {
        if (seq !== dupSeqRef.current || controller.signal.aborted) return;
        setDuplicateMatches([]);
        setHasExactDuplicate(false);
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, form.phone, form.fullName]);

  const handleAllergyStatusChange = (nextStatus: PatientAllergyStatus) => {
    setAllergiesStatus(nextStatus);
    if (nextStatus !== "RECORDED") {
      setAllergies([]);
      setAllergyInput("");
    }
  };

  const handleSubmit = async (openChart: boolean) => {
    const cleanName = form.fullName.trim();
    const cleanPhone = form.phone.trim();
    const phoneDigits = cleanPhone.replace(/\D/g, "");

    if (!cleanName) {
      setErrorMsg("Patient full name is required.");
      return;
    }
    if (phoneDigits.length < 7 || phoneDigits.length > 20) {
      setErrorMsg("Enter a valid phone number (7–20 digits).");
      return;
    }
    if (form.ageYears.trim() !== "") {
      const parsed = Number(form.ageYears);
      if (Number.isNaN(parsed) || parsed < 0 || parsed > 130) {
        setErrorMsg("Age must be between 0 and 130.");
        return;
      }
    }

    const finalAllergies =
      allergiesStatus === "RECORDED"
        ? appendUniqueTags(allergies, allergyInput)
        : [];
    const finalChronics = appendUniqueTags(chronicConditions, chronicInput);

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const created = await createPatient({
        full_name: cleanName,
        phone: cleanPhone,
        gender: form.gender || undefined,
        date_of_birth: form.dateOfBirth || undefined,
        age_years:
          form.ageYears.trim() !== "" ? Math.floor(Number(form.ageYears)) : undefined,
        blood_group: form.bloodGroup || undefined,
        address: form.address.trim() || undefined,
        emergency_contact: form.emergencyContact.trim() || undefined,
        allergies_status: allergiesStatus,
        allergies: finalAllergies,
        chronic_conditions: finalChronics,
        medical_history_notes: form.medicalHistoryNotes.trim() || undefined,
      });

      logger.info("NewPatientModal", "Created new clinic patient", {
        patientId: created.id,
        openChart,
      });
      onCreated(created, { openChart });
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not register patient."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="lg"
      title="Register New Patient"
      icon={
        <div className="w-8 h-8 rounded-lg bg-brand-50 border border-brand-200 text-brand-700 flex items-center justify-center">
          <UserPlus className="w-4 h-4" aria-hidden="true" />
        </div>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSubmit(true);
        }}
        className="space-y-4"
      >
        {hasExactDuplicate && duplicateMatches.length > 0 && (
          <div role="status" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-bold">Possible duplicate patient found</p>
                <p className="text-[11px] text-amber-800 mt-0.5">
                  A patient with matching name and phone already exists. Open their chart or continue creating a separate record.
                </p>
              </div>
            </div>
            {onOpenExistingPatient && (
              <div className="flex flex-wrap gap-1.5 pl-6">
                {duplicateMatches.map((match) => (
                  <button
                    key={match.id}
                    type="button"
                    onClick={() => onOpenExistingPatient(match.id)}
                    className="px-2.5 py-1 rounded-lg bg-hospital-card border border-amber-300 text-amber-900 hover:bg-amber-100 text-[11px] font-semibold cursor-pointer"
                  >
                    Open {match.patient_code} · {match.full_name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {errorMsg && (
          <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-hospital-textMain mb-1">
              Full Name <span className="text-rose-600">*</span>
            </label>
            <input type="text" required value={form.fullName} onChange={(e) => setField("fullName", e.target.value)} placeholder="e.g. Aarav Sharma" className={INPUT_CLS} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-hospital-textMain mb-1">
              Phone Number <span className="text-rose-600">*</span>
            </label>
            <input type="tel" required value={form.phone} onChange={(e) => setField("phone", e.target.value)} placeholder="+91 98765 43210" className={INPUT_CLS} />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-semibold text-hospital-textMain mb-1">Gender</label>
            <select value={form.gender} onChange={(e) => setField("gender", e.target.value)} className={SELECT_CLS}>
              <option value="">Select</option>
              {PATIENT_GENDER_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-hospital-textMain mb-1">Age (Years)</label>
            <input type="number" min={0} max={130} value={form.ageYears} onChange={(e) => setField("ageYears", e.target.value)} placeholder="e.g. 34" className={INPUT_CLS} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-hospital-textMain mb-1">Date of Birth</label>
            <input type="date" value={form.dateOfBirth} onChange={(e) => setField("dateOfBirth", e.target.value)} className={INPUT_CLS} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-hospital-textMain mb-1">Blood Group</label>
            <select value={form.bloodGroup} onChange={(e) => setField("bloodGroup", e.target.value)} className={SELECT_CLS}>
              <option value="">Select</option>
              {BLOOD_GROUP_OPTIONS.map((bg) => (
                <option key={bg} value={bg}>{bg}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="p-3 rounded-xl bg-hospital-surface border border-hospital-border space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label className="text-xs font-bold text-hospital-textMain">Allergy Status</label>
            <select
              aria-label="Allergy Status"
              value={allergiesStatus}
              onChange={(e) => handleAllergyStatusChange(e.target.value as PatientAllergyStatus)}
              className="h-9 px-3 text-xs font-semibold bg-hospital-card border border-hospital-border rounded-lg focus:outline-hidden focus:border-brand-600"
            >
              <option value="UNASSESSED">Unassessed</option>
              <option value="NKDA">NKDA (No Known Drug Allergies)</option>
              <option value="RECORDED">Recorded Allergies</option>
            </select>
          </div>
          {allergiesStatus === "RECORDED" && (
            <TagChipList
              items={allergies}
              inputValue={allergyInput}
              placeholder="Add allergy (e.g. Penicillin, Peanuts)"
              chipTone="danger"
              onInputChange={setAllergyInput}
              onAdd={() => {
                setAllergies((prev) => appendUniqueTags(prev, allergyInput));
                setAllergyInput("");
              }}
              onRemove={(item) => setAllergies((prev) => prev.filter((a) => a !== item))}
            />
          )}
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-hospital-textMain">Chronic Conditions (Optional)</label>
          <TagChipList
            items={chronicConditions}
            inputValue={chronicInput}
            placeholder="e.g. Type 2 Diabetes, Hypertension"
            chipTone="brand"
            onInputChange={setChronicInput}
            onAdd={() => {
              setChronicConditions((prev) => appendUniqueTags(prev, chronicInput));
              setChronicInput("");
            }}
            onRemove={(item) => setChronicConditions((prev) => prev.filter((c) => c !== item))}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-hospital-textMain mb-1">Address (Optional)</label>
            <input type="text" value={form.address} onChange={(e) => setField("address", e.target.value)} placeholder="Street, city" className={INPUT_CLS} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-hospital-textMain mb-1">Emergency Contact (Optional)</label>
            <input type="text" value={form.emergencyContact} onChange={(e) => setField("emergencyContact", e.target.value)} placeholder="Name & phone" className={INPUT_CLS} />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-hospital-textMain mb-1">Medical History Notes (Optional)</label>
          <textarea
            rows={2}
            value={form.medicalHistoryNotes}
            onChange={(e) => setField("medicalHistoryNotes", e.target.value)}
            placeholder="Past surgeries, relevant clinical background..."
            className="w-full px-3.5 py-2 text-xs bg-hospital-card border border-hospital-border rounded-xl focus:outline-hidden focus:border-brand-600"
          />
        </div>

        <div className="pt-2 flex flex-wrap items-center justify-end gap-2 border-t border-hospital-border">
          <button type="button" disabled={submitting} onClick={onClose} className="px-4 py-2 rounded-xl border border-hospital-border bg-hospital-card text-xs font-semibold text-hospital-textMuted hover:bg-hospital-surface cursor-pointer">
            Cancel
          </button>
          <button type="button" disabled={submitting} onClick={() => void handleSubmit(false)} className="px-4 py-2 rounded-xl border border-brand-200 bg-brand-50 text-brand-800 hover:bg-brand-100 text-xs font-semibold cursor-pointer disabled:opacity-50">
            Save Patient
          </button>
          <button type="submit" disabled={submitting} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold shadow-xs cursor-pointer disabled:opacity-50">
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Save &amp; Open Chart</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}
