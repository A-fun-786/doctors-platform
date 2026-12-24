"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Loader2,
  Phone,
  Search,
  Stethoscope,
  User,
  UserPlus,
} from "lucide-react";
import Modal from "@/components/ui/Modal";
import Badge from "@/components/ui/Badge";
import StatusBanner from "@/components/ui/StatusBanner";
import { ApiError, Practitioner } from "@/lib/api";
import {
  createOrGetEncounter,
  createPatientForWalkIn,
  EncounterDetailResponse,
  lookupPatientsForWalkIn,
  WalkInPatientSummary,
} from "@/lib/emrEncountersApi";

export interface StartWalkInModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedDate: string;
  practitioners: Practitioner[];
  defaultStaffId?: string | null;
  onCreated: (encounter: EncounterDetailResponse) => void;
  showToast?: (msg: string) => void;
}

const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];

export default function StartWalkInModal({
  isOpen,
  onClose,
  selectedDate,
  practitioners,
  defaultStaffId,
  onCreated,
  showToast,
}: StartWalkInModalProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [lookupResults, setLookupResults] = useState<WalkInPatientSummary[]>([]);
  const [lookupNotice, setLookupNotice] = useState<string | null>(null);
  const [selectedPatient, setSelectedPatient] =
    useState<WalkInPatientSummary | null>(null);

  const [createMode, setCreateMode] = useState(false);
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [gender, setGender] = useState("");
  const [ageYears, setAgeYears] = useState("");
  const [bloodGroup, setBloodGroup] = useState("");

  const [attendingStaffId, setAttendingStaffId] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setLookupNotice(null);
    setSelectedPatient(null);
    setSearchQuery("");
    setLookupResults([]);
    setCreateMode(false);
    setFullName("");
    setPhone("");
    setGender("");
    setAgeYears("");
    setBloodGroup("");

    if (
      defaultStaffId &&
      defaultStaffId !== "ALL" &&
      practitioners.some((p) => p.id === defaultStaffId)
    ) {
      setAttendingStaffId(defaultStaffId);
    } else if (practitioners.length > 0) {
      setAttendingStaffId(practitioners[0].id);
    } else {
      setAttendingStaffId("");
    }
  }, [isOpen, defaultStaffId, practitioners]);

  const handleLookup = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setLookupResults([]);
      setLookupNotice("Enter a patient name or phone number to search.");
      return;
    }

    setSearching(true);
    setErrorMsg(null);
    setLookupNotice(null);
    try {
      const isPhoneLike = /^[+\d\s()-]{4,}$/.test(trimmed);
      const matches = await lookupPatientsForWalkIn(
        isPhoneLike ? { phone: trimmed } : { name: trimmed }
      );
      setLookupResults(matches);
      if (matches.length === 0) {
        setLookupNotice(
          "No matching patient found. You can register a new walk-in patient below."
        );
      }
    } catch (err: unknown) {
      setLookupResults([]);
      if (err instanceof ApiError && err.status === 404) {
        setLookupNotice(
          "Patient lookup is unavailable right now. Register a new walk-in patient below."
        );
        setCreateMode(true);
      } else {
        setLookupNotice(
          "Could not search existing patients. You can still register a new walk-in patient."
        );
      }
    } finally {
      setSearching(false);
    }
  };

  const handleStartWalkIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);

    try {
      setSubmitting(true);
      let patientId = selectedPatient?.id || null;

      if (!patientId) {
        if (!createMode) {
          setErrorMsg("Select an existing patient or switch to Create New Patient.");
          setSubmitting(false);
          return;
        }
        const trimmedName = fullName.trim();
        const trimmedPhone = phone.trim();
        if (!trimmedName || !trimmedPhone) {
          setErrorMsg("Patient full name and phone number are required.");
          setSubmitting(false);
          return;
        }

        const parsedAge = ageYears.trim() ? Number(ageYears.trim()) : null;
        if (parsedAge !== null && (!Number.isInteger(parsedAge) || parsedAge < 0)) {
          setErrorMsg("Age must be a valid non-negative whole number.");
          setSubmitting(false);
          return;
        }

        const createdPatient = await createPatientForWalkIn({
          full_name: trimmedName,
          phone: trimmedPhone,
          gender: gender.trim() || null,
          age_years: parsedAge,
          blood_group: bloodGroup.trim() || null,
        });
        patientId = createdPatient.id;
      }

      const encounter = await createOrGetEncounter({
        visit_type: "WALK_IN",
        patient_id: patientId,
        attending_staff_id: attendingStaffId || null,
        visit_date: selectedDate || null,
      });

      showToast?.("Walk-in visit started");
      onCreated(encounter);
      onClose();
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to start walk-in visit.";
      setErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Start Walk-in Visit"
      icon={
        <div className="w-8 h-8 rounded-xl bg-brand-50 text-brand-700 border border-brand-200 flex items-center justify-center">
          <UserPlus className="w-4 h-4" aria-hidden="true" />
        </div>
      }
      maxWidth="lg"
    >
      <div className="space-y-4">
        {errorMsg && (
          <StatusBanner
            variant="error"
            message={errorMsg}
            onDismiss={() => setErrorMsg(null)}
          />
        )}

        {/* Mode Switcher */}
        <div className="flex items-center gap-2 p-1 bg-slate-100 rounded-xl border border-hospital-border">
          <button
            type="button"
            onClick={() => {
              setCreateMode(false);
              setErrorMsg(null);
            }}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              !createMode
                ? "bg-white text-brand-700 shadow-2xs"
                : "text-hospital-textMuted hover:text-hospital-textMain"
            }`}
          >
            Find Existing Patient
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateMode(true);
              setSelectedPatient(null);
              setErrorMsg(null);
            }}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              createMode
                ? "bg-white text-brand-700 shadow-2xs"
                : "text-hospital-textMuted hover:text-hospital-textMain"
            }`}
          >
            Create New Patient
          </button>
        </div>

        {/* Lookup Section */}
        {!createMode && (
          <div className="space-y-3">
            <form onSubmit={handleLookup} className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search
                  className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by patient name or phone..."
                  className="w-full h-10 pl-11 pr-3.5 text-xs bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
                />
              </div>
              <button
                type="submit"
                disabled={searching}
                className="h-10 px-4 text-xs font-bold text-white bg-brand-600 hover:bg-brand-700 rounded-xl transition-colors disabled:opacity-50 shrink-0 cursor-pointer"
              >
                {searching ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  "Search"
                )}
              </button>
            </form>

            {lookupNotice && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center justify-between gap-2">
                <span>{lookupNotice}</span>
                <button
                  type="button"
                  onClick={() => setCreateMode(true)}
                  className="text-xs font-bold text-brand-700 hover:underline shrink-0 cursor-pointer"
                >
                  New Patient
                </button>
              </div>
            )}

            {lookupResults.length > 0 && (
              <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
                {lookupResults.map((pat) => {
                  const isSelected = selectedPatient?.id === pat.id;
                  return (
                    <button
                      key={pat.id}
                      type="button"
                      onClick={() => setSelectedPatient(pat)}
                      className={`w-full text-left p-3 rounded-xl border transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                        isSelected
                          ? "bg-brand-50 border-brand-500 ring-1 ring-brand-500/30"
                          : "bg-hospital-surface border-hospital-border hover:border-brand-300"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-hospital-textMain truncate">
                            {pat.full_name}
                          </span>
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {pat.patient_code}
                          </Badge>
                        </div>
                        <div className="text-[11px] text-hospital-textMuted mt-0.5">
                          {pat.phone}
                          {pat.age_years !== null && pat.age_years !== undefined
                            ? ` • ${pat.age_years} yrs`
                            : ""}
                          {pat.gender ? ` • ${pat.gender}` : ""}
                          {pat.blood_group ? ` • ${pat.blood_group}` : ""}
                        </div>
                      </div>
                      {isSelected && (
                        <CheckCircle2
                          className="w-4 h-4 text-brand-600 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Main Form (Create fields when in createMode + Attending Doctor + Submit) */}
        <form onSubmit={handleStartWalkIn} className="space-y-4">
          {createMode && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-hospital-surface border border-hospital-border">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-hospital-textMain mb-1">
                  Patient Full Name *
                </label>
                <div className="relative">
                  <User
                    className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    required={createMode}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g., Asha Verma"
                    className="w-full h-10 pl-11 pr-3.5 text-xs bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-hospital-textMain mb-1">
                  Phone Number *
                </label>
                <div className="relative">
                  <Phone
                    className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="tel"
                    required={createMode}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="e.g., +91 9876543210"
                    className="w-full h-10 pl-11 pr-3.5 text-xs bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-hospital-textMain mb-1">
                  Age (Years)
                </label>
                <input
                  type="number"
                  min={0}
                  max={130}
                  value={ageYears}
                  onChange={(e) => setAgeYears(e.target.value)}
                  placeholder="Optional"
                  className="w-full h-10 px-3.5 text-xs bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-hospital-textMain mb-1">
                  Gender
                </label>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                  className="w-full h-10 px-3.5 text-xs bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
                >
                  <option value="">Select gender</option>
                  <option value="Female">Female</option>
                  <option value="Male">Male</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-hospital-textMain mb-1">
                  Blood Group
                </label>
                <select
                  value={bloodGroup}
                  onChange={(e) => setBloodGroup(e.target.value)}
                  className="w-full h-10 px-3.5 text-xs bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
                >
                  <option value="">Unknown</option>
                  {BLOOD_GROUPS.map((bg) => (
                    <option key={bg} value={bg}>
                      {bg}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* Attending Doctor / Practitioner */}
          <div>
            <label className="block text-xs font-semibold text-hospital-textMain mb-1 flex items-center gap-1.5">
              <Stethoscope className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
              <span>Attending Doctor</span>
            </label>
            <select
              value={attendingStaffId}
              onChange={(e) => setAttendingStaffId(e.target.value)}
              className="w-full h-10 px-3.5 text-xs bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
            >
              <option value="">Clinic Owner (Unassigned Staff)</option>
              {practitioners.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.name}
                  {doc.speciality ? ` — ${doc.speciality}` : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="h-10 px-4 text-xs font-semibold text-hospital-textMuted hover:text-hospital-textMain bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || (!createMode && !selectedPatient)}
              className="h-10 px-4 text-xs font-bold text-white bg-brand-600 hover:bg-brand-700 rounded-xl shadow-xs transition-colors inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Starting Visit...</span>
                </>
              ) : (
                <>
                  <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Start Walk-in Visit</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
