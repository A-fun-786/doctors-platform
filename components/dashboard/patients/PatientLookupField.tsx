"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Plus,
  Search,
  UserPlus,
  X,
} from "lucide-react";
import {
  DoctorMeResponse,
  PatientLookupItem,
  canUseEmrTriage,
  createPatient,
  lookupPatients,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import {
  BLOOD_GROUP_OPTIONS,
  PATIENT_GENDER_OPTIONS,
  computePatientAge,
} from "./patientUtils";

export interface PatientLookupFieldProps {
  doctor?: Pick<DoctorMeResponse, "user_type" | "scope" | "role"> | null;
  selectedPatient: PatientLookupItem | null;
  onSelectPatient: (patient: PatientLookupItem) => void;
  onClearPatient: () => void;
  phoneValue?: string;
  nameValue?: string;
  disabled?: boolean;
}

const PHONE_QUERY_RE = /^[\d\s+\-()]+$/;

function isPhoneShaped(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || !PHONE_QUERY_RE.test(trimmed)) return false;
  return trimmed.replace(/\D/g, "").length >= 3;
}

export default function PatientLookupField({
  doctor,
  selectedPatient,
  onSelectPatient,
  onClearPatient,
  phoneValue = "",
  nameValue = "",
  disabled = false,
}: PatientLookupFieldProps) {
  const canLookup = canUseEmrTriage(doctor);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PatientLookupItem[]>([]);
  const [hasExactDuplicate, setHasExactDuplicate] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showQuickCreate, setShowQuickCreate] = useState(false);
  const [quickCreating, setQuickCreating] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);

  const [newFullName, setNewFullName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newGender, setNewGender] = useState("");
  const [newAge, setNewAge] = useState("");
  const [newBloodGroup, setNewBloodGroup] = useState("");

  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (!canLookup || disabled || selectedPatient) {
      setLoading(false);
      return;
    }

    const trimmedQuery = query.trim();
    const trimmedPhone = phoneValue.trim();
    const trimmedName = nameValue.trim();

    let lookupParams: { phone?: string; name?: string; limit: number } | null = null;

    if (trimmedQuery.length > 0) {
      if (isPhoneShaped(trimmedQuery)) {
        lookupParams = { phone: trimmedQuery, limit: 8 };
      } else if (trimmedQuery.length >= 2) {
        lookupParams = { name: trimmedQuery, limit: 8 };
      }
    } else {
      const phoneDigits = trimmedPhone.replace(/\D/g, "");
      const hasPhone = phoneDigits.length >= 3;
      const hasName = trimmedName.length >= 2;
      if (hasPhone || hasName) {
        lookupParams = {
          phone: hasPhone ? trimmedPhone : undefined,
          name: hasName ? trimmedName : undefined,
          limit: 8,
        };
      }
    }

    if (!lookupParams) {
      requestSeqRef.current += 1;
      setResults([]);
      setHasExactDuplicate(false);
      setLoading(false);
      return;
    }

    const reqId = ++requestSeqRef.current;
    const controller = new AbortController();
    setLoading(true);

    const timer = setTimeout(async () => {
      try {
        const res = await lookupPatients(lookupParams, { signal: controller.signal });
        if (reqId !== requestSeqRef.current || controller.signal.aborted) return;
        setResults(res.items || []);
        setHasExactDuplicate(Boolean(res.has_exact_duplicate));
      } catch (err: unknown) {
        if (controller.signal.aborted || reqId !== requestSeqRef.current) return;
        logger.warn("PatientLookupField", "Patient lookup failed", {
          error: err instanceof Error ? err.message : String(err),
        });
        setResults([]);
        setHasExactDuplicate(false);
      } finally {
        if (reqId === requestSeqRef.current && !controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [canLookup, disabled, selectedPatient, query, phoneValue, nameValue]);

  if (!canLookup) {
    return null;
  }

  const openQuickCreate = () => {
    const trimmedQuery = query.trim();
    setNewFullName(
      nameValue.trim() || (trimmedQuery && !isPhoneShaped(trimmedQuery) ? trimmedQuery : "")
    );
    setNewPhone(
      phoneValue.trim() || (trimmedQuery && isPhoneShaped(trimmedQuery) ? trimmedQuery : "")
    );
    setNewGender("");
    setNewAge("");
    setNewBloodGroup("");
    setQuickError(null);
    setShowQuickCreate((prev) => !prev);
  };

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
      setDuplicateWarning(created.duplicate_warning || null);
      setShowQuickCreate(false);
      setQuery("");
      setResults([]);
      setHasExactDuplicate(false);
      onSelectPatient(linkedItem);
    } catch (err: unknown) {
      setQuickError(err instanceof Error ? err.message : "Could not create patient record.");
    } finally {
      setQuickCreating(false);
    }
  };

  if (selectedPatient) {
    const age = computePatientAge(selectedPatient);
    const metaParts = [
      selectedPatient.phone,
      age !== null ? `${age}y` : null,
      selectedPatient.gender || null,
      selectedPatient.blood_group || null,
    ].filter(Boolean);

    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-brand-50/80 border border-brand-200">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-brand-700 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-brand-100 text-brand-800 border border-brand-200 text-[10px] font-bold">
                  {selectedPatient.patient_code}
                </span>
                <span className="text-xs font-bold text-hospital-textMain truncate">
                  {selectedPatient.full_name}
                </span>
              </div>
              <p className="text-[11px] text-hospital-textMuted truncate mt-0.5">
                {metaParts.join(" · ")}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setDuplicateWarning(null);
              onClearPatient();
            }}
            aria-label="Clear linked patient"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-brand-200 bg-hospital-card text-[11px] font-semibold text-brand-800 hover:bg-brand-100 transition-colors shrink-0 cursor-pointer disabled:opacity-50"
          >
            <X className="w-3 h-3" aria-hidden="true" />
            <span>Unlink</span>
          </button>
        </div>

        {duplicateWarning && (
          <div className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px]">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{duplicateWarning}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="p-3 rounded-xl bg-hospital-surface border border-hospital-border space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold text-hospital-textMain">
          Link Clinic Patient Record (Optional)
        </span>
        <button
          type="button"
          disabled={disabled}
          onClick={openQuickCreate}
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700 hover:text-brand-800 cursor-pointer disabled:opacity-50"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{showQuickCreate ? "Close Quick Create" : "+ New Patient"}</span>
        </button>
      </div>

      <div className="relative flex items-center">
        <Search
          className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none shrink-0"
          aria-hidden="true"
        />
        <input
          type="text"
          disabled={disabled}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search registered patient by phone or name..."
          aria-label="Search registered patient"
          className="w-full h-10 pl-11 pr-9 text-xs font-medium bg-hospital-card border border-hospital-border rounded-xl focus:outline-hidden focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all"
        />
        {loading && (
          <Loader2
            className="w-3.5 h-3.5 text-brand-600 animate-spin absolute right-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
        )}
      </div>

      {hasExactDuplicate && (
        <div
          role="status"
          className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px]"
        >
          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Exact name and phone match found in clinic registry. Select the existing patient below to avoid duplicate charts.
          </span>
        </div>
      )}

      {results.length > 0 && (
        <div className="max-h-40 overflow-y-auto divide-y divide-hospital-border rounded-xl border border-hospital-border bg-hospital-card">
          {results.map((item) => {
            const age = computePatientAge(item);
            const meta = [
              item.phone,
              age !== null ? `${age}y` : null,
              item.gender || null,
              item.blood_group || null,
            ]
              .filter(Boolean)
              .join(" · ");

            return (
              <button
                key={item.id}
                type="button"
                disabled={disabled}
                onClick={() => {
                  logger.info("PatientLookupField", "Linked existing patient", {
                    patientId: item.id,
                  });
                  setDuplicateWarning(null);
                  setQuery("");
                  setResults([]);
                  setHasExactDuplicate(false);
                  onSelectPatient(item);
                }}
                className="w-full px-3 py-2 text-left hover:bg-brand-50/70 transition-colors flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-brand-50 text-brand-700 border border-brand-200 text-[10px] font-bold shrink-0">
                      {item.patient_code}
                    </span>
                    <span className="text-xs font-semibold text-hospital-textMain truncate">
                      {item.full_name}
                    </span>
                  </div>
                  <p className="text-[11px] text-hospital-textSubtle truncate mt-0.5">{meta}</p>
                </div>
                <span className="text-[11px] font-semibold text-brand-700 shrink-0">Select</span>
              </button>
            );
          })}
        </div>
      )}

      {showQuickCreate && (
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
              onClick={() => setShowQuickCreate(false)}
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
      )}
    </div>
  );
}
