"use client";

import React from "react";
import type { ModuleToggleRow, NotificationTriggerRow } from "./clinicModuleTypes";
import { ToggleRowListCard } from "./EditableListCard";

interface ModulesSectionViewProps {
  modules: ModuleToggleRow[];
  labAdded: boolean;
  onToggleModule: (id: string) => void;
  onToggleLab: () => void;
}

export function ModulesSectionView({
  modules,
  labAdded,
  onToggleModule,
  onToggleLab,
}: ModulesSectionViewProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
      <div className="flex flex-col gap-3.5 min-w-0">
        <ToggleRowListCard
          heading="Included in your plan"
          items={modules.map((m) => ({
            id: m.id,
            title: m.name,
            subtitle: m.subtitle,
            enabled: m.enabled,
          }))}
          onToggle={onToggleModule}
        />
      </div>

      <div className="flex flex-col gap-3.5 min-w-0">
        <section className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-sm border border-hospital-border/50 flex flex-col gap-2 min-w-0">
          <h2 className="text-base font-bold text-hospital-textMain border-l-4 border-brand-600 pl-2.5 leading-snug mb-1">
            More modules
          </h2>

          <div className="flex items-center justify-between gap-2 py-2 border-t border-slate-100">
            <div className="flex-1 min-w-0">
              <div className="text-sm font-bold text-hospital-textMain truncate">
                Lab
              </div>
              <div className="text-xs text-hospital-textMuted truncate">
                Tests, samples and reports
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleLab}
              aria-pressed={labAdded}
              className={`h-11 px-4 rounded-xl text-sm font-semibold shrink-0 transition-colors ${
                labAdded
                  ? "bg-brand-600 text-white shadow-sm"
                  : "bg-brand-50 text-brand-700 hover:bg-brand-100"
              }`}
            >
              {labAdded ? "Added" : "Add to plan"}
            </button>
          </div>
        </section>

        <section className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-sm border border-hospital-border/50 flex flex-col gap-2 min-w-0">
          <h2 className="text-base font-bold text-hospital-textMain border-l-4 border-brand-600 pl-2.5 leading-snug">
            When a module is off
          </h2>
          <p className="text-sm text-hospital-textMuted">
            It is hidden from menus. Existing data is kept.
          </p>
        </section>
      </div>
    </div>
  );
}

interface NotificationsSectionViewProps {
  triggers: NotificationTriggerRow[];
  templateText: string;
  onToggleTrigger: (id: string) => void;
  onTemplateChange: (val: string) => void;
  onSendTestMessage: () => void;
}

export function NotificationsSectionView({
  triggers,
  templateText,
  onToggleTrigger,
  onTemplateChange,
  onSendTestMessage,
}: NotificationsSectionViewProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
      <div className="flex flex-col gap-3.5 min-w-0">
        <ToggleRowListCard
          heading="Send a message when"
          items={triggers.map((t) => ({
            id: t.id,
            title: t.title,
            subtitle: t.channels,
            enabled: t.enabled,
          }))}
          onToggle={onToggleTrigger}
        />
      </div>

      <div className="flex flex-col gap-3.5 min-w-0">
        <section className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-sm border border-hospital-border/50 flex flex-col gap-3 min-w-0">
          <h2 className="text-base font-bold text-hospital-textMain border-l-4 border-brand-600 pl-2.5 leading-snug">
            Message template
          </h2>

          <label className="flex flex-col gap-1 text-xs font-medium text-hospital-textMuted min-w-0">
            <span>Appointment booked</span>
            <input
              type="text"
              value={templateText}
              onChange={(e) => onTemplateChange(e.target.value)}
              className="h-11 w-full min-w-0 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain"
            />
          </label>

          <button
            type="button"
            onClick={onSendTestMessage}
            className="h-11 px-4 rounded-xl bg-brand-50 text-brand-700 hover:bg-brand-100 text-sm font-semibold transition-colors"
          >
            Send test message
          </button>
        </section>
      </div>
    </div>
  );
}
