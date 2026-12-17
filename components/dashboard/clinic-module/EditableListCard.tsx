"use client";

import React, { useState } from "react";
import { Plus, X } from "lucide-react";

export interface EditableListItem {
  id: string;
  title: string;
  subtitle: string;
}

interface EditableListCardProps {
  heading: string;
  items: EditableListItem[];
  addButtonLabel: string;
  addButtonVariant?: "primary" | "secondary";
  newTitleLabel: string;
  editTitleLabel: string;
  primaryPlaceholder: string;
  secondaryPlaceholder: string;
  defaultSecondary?: string;
  saveLabel: string;
  onAdd: (title: string, subtitle: string) => void;
  onUpdate: (id: string, title: string, subtitle: string) => void;
}

/**
 * Reusable 2-field card for managing clinic lists (holidays, busy hours,
 * weekly sessions, breaks, leave, and service prices) with inline add/edit.
 */
export function EditableListCard({
  heading,
  items,
  addButtonLabel,
  addButtonVariant = "primary",
  newTitleLabel,
  editTitleLabel,
  primaryPlaceholder,
  secondaryPlaceholder,
  defaultSecondary = "",
  saveLabel,
  onAdd,
  onUpdate,
}: EditableListCardProps) {
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [subtitleDraft, setSubtitleDraft] = useState(defaultSecondary);

  const handleSave = () => {
    const trimmedTitle = titleDraft.trim();
    if (!trimmedTitle) return;
    const trimmedSubtitle = subtitleDraft.trim() || defaultSecondary;
    if (editingId === "new") {
      onAdd(trimmedTitle, trimmedSubtitle);
    } else if (editingId) {
      onUpdate(editingId, trimmedTitle, trimmedSubtitle);
    }
    setEditingId(null);
  };

  return (
    <section className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-sm border border-hospital-border/50 flex flex-col gap-2 min-w-0">
      <h2 className="text-base font-bold text-hospital-textMain border-l-4 border-brand-600 pl-2.5 leading-snug mb-1">
        {heading}
      </h2>

      {items.map((item) => (
        <div
          key={item.id}
          className="flex items-center justify-between gap-2 py-2 border-t border-slate-100"
        >
          <div className="flex-1 min-w-0">
            <div className="text-sm font-bold text-hospital-textMain truncate">
              {item.title}
            </div>
            <div className="text-xs text-hospital-textMuted truncate">
              {item.subtitle}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setEditingId(item.id);
              setTitleDraft(item.title);
              setSubtitleDraft(item.subtitle);
            }}
            className="h-11 px-4 rounded-xl bg-brand-50 text-brand-700 hover:bg-brand-100 text-sm font-semibold shrink-0 transition-colors"
          >
            Edit
          </button>
        </div>
      ))}

      {editingId !== null && (
        <div className="p-3 rounded-xl bg-hospital-surface border border-hospital-border space-y-2 mt-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-hospital-textMain">
              {editingId === "new" ? newTitleLabel : editTitleLabel}
            </span>
            <button
              type="button"
              onClick={() => setEditingId(null)}
              aria-label="Close editor"
              className="text-hospital-textMuted hover:text-hospital-textMain"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <input
            type="text"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            placeholder={primaryPlaceholder}
            className="h-10 w-full rounded-xl border border-hospital-border bg-white px-3 text-sm"
          />
          <input
            type="text"
            value={subtitleDraft}
            onChange={(e) => setSubtitleDraft(e.target.value)}
            placeholder={secondaryPlaceholder}
            className="h-10 w-full rounded-xl border border-hospital-border bg-white px-3 text-sm"
          />
          <button
            type="button"
            onClick={handleSave}
            className="h-10 px-4 rounded-xl bg-brand-600 text-white text-xs font-semibold"
          >
            {saveLabel}
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          setEditingId("new");
          setTitleDraft("");
          setSubtitleDraft(defaultSecondary);
        }}
        className={`h-11 px-4 mt-1 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
          addButtonVariant === "primary"
            ? "bg-brand-600 hover:bg-brand-700 text-white shadow-sm"
            : "bg-brand-50 text-brand-700 hover:bg-brand-100"
        }`}
      >
        <Plus className="w-4 h-4" />
        <span>{addButtonLabel}</span>
      </button>
    </section>
  );
}

export interface ToggleRowItem {
  id: string;
  title: string;
  subtitle: string;
  enabled: boolean;
}

interface ToggleRowListCardProps {
  heading: string;
  items: ToggleRowItem[];
  onToggle: (id: string) => void;
}

/**
 * Reusable card rendering On/Off toggle rows (Payments, Modules, Notifications).
 */
export function ToggleRowListCard({
  heading,
  items,
  onToggle,
}: ToggleRowListCardProps) {
  return (
    <section className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-sm border border-hospital-border/50 flex flex-col gap-2 min-w-0">
      <h2 className="text-base font-bold text-hospital-textMain border-l-4 border-brand-600 pl-2.5 leading-snug mb-1">
        {heading}
      </h2>

      {items.map((item) => (
        <div
          key={item.id}
          className="flex items-center justify-between gap-2 py-2 border-t border-slate-100"
        >
          <div className="flex-1 min-w-0">
            <div className="text-sm font-bold text-hospital-textMain truncate">
              {item.title}
            </div>
            <div className="text-xs text-hospital-textMuted truncate">
              {item.subtitle}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onToggle(item.id)}
            aria-pressed={item.enabled}
            className={`h-11 px-4 rounded-xl text-sm font-semibold shrink-0 transition-colors ${
              item.enabled
                ? "bg-brand-600 text-white shadow-sm"
                : "bg-brand-50 text-brand-700 hover:bg-brand-100"
            }`}
          >
            {item.enabled ? "On" : "Off"}
          </button>
        </div>
      ))}
    </section>
  );
}
