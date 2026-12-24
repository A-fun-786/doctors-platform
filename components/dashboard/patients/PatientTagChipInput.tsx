"use client";

import React from "react";
import { Plus, X } from "lucide-react";

export function appendUniqueTags(existing: string[], rawInput: string): string[] {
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

export interface PatientTagChipInputProps {
  items: string[];
  inputValue: string;
  placeholder: string;
  chipTone: "danger" | "brand";
  onInputChange: (val: string) => void;
  onAdd: () => void;
  onRemove: (item: string) => void;
}

/** Comma/Enter-aware tag chip input for allergies and chronic conditions. */
export default function PatientTagChipInput({
  items,
  inputValue,
  placeholder,
  chipTone,
  onInputChange,
  onAdd,
  onRemove,
}: PatientTagChipInputProps) {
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
