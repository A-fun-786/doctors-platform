"use client";

import React, { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Clock,
  PauseCircle,
  PlayCircle,
  Trash2,
} from "lucide-react";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import {
  getOwnerPortal,
  updateOwnerClinicStatus,
  updateOwnerServices,
  type OwnerPortalResponse,
} from "@/lib/api";
import {
  SERVICE_MODULES,
  type ServiceModuleKey,
} from "./portalConfig";

export interface PortalAccountTabProps {
  portal: OwnerPortalResponse;
  baseDomain: string;
  workspaceDomain: string | null;
  enabledModulesCount: number;
  onPortalUpdated: (portal: OwnerPortalResponse, successMessage?: string) => void;
  onAccountDeleted: () => Promise<void>;
  onError: (message: string | null) => void;
}

export default function PortalAccountTab({
  portal,
  baseDomain,
  workspaceDomain,
  enabledModulesCount,
  onPortalUpdated,
  onAccountDeleted,
  onError,
}: PortalAccountTabProps) {
  const [savingServiceKey, setSavingServiceKey] = useState<string | null>(null);
  const [expandedModuleKey, setExpandedModuleKey] = useState<string | null>(
    "service_appointment"
  );
  const [statusReason, setStatusReason] = useState("");
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [showSuspendConfirm, setShowSuspendConfirm] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmSlug, setDeleteConfirmSlug] = useState("");

  const handleToggleService = async (
    key: ServiceModuleKey,
    nextVal: boolean
  ) => {
    setSavingServiceKey(key);
    onError(null);
    try {
      const updated = await updateOwnerServices({ [key]: nextVal });
      onPortalUpdated({ ...portal, services: updated });
    } catch (err: unknown) {
      onError(
        err instanceof Error ? err.message : "Failed to update service settings."
      );
    } finally {
      setSavingServiceKey(null);
    }
  };

  const handleStatusChange = async (
    nextStatus: "active" | "suspended" | "deleted"
  ) => {
    setUpdatingStatus(true);
    onError(null);
    try {
      await updateOwnerClinicStatus({
        status: nextStatus,
        reason: statusReason.trim() || undefined,
      });
      if (nextStatus === "deleted") {
        await onAccountDeleted();
        return;
      }
      const refreshed = await getOwnerPortal();
      setShowSuspendConfirm(false);
      setStatusReason("");
      onPortalUpdated(
        refreshed,
        nextStatus === "suspended"
          ? "Clinic suspended. Workspace access and staff logins are now paused."
          : "Clinic reactivated! Your private clinic workspace and staff portal are live again."
      );
    } catch (err: unknown) {
      onError(
        err instanceof Error ? err.message : "Failed to update clinic status."
      );
    } finally {
      setUpdatingStatus(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5 min-w-0">
      {/* Clinic Services & Modules (Matches Stitch #tab-services expandable cards) */}
      <Card className="rounded-xl border-hospital-border bg-hospital-card shadow-2xs p-4 sm:p-6 space-y-4 min-w-0 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 min-w-0">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold text-hospital-textMain">
              Clinic Services &amp; Modules
            </h2>
            <p className="text-xs text-hospital-textMuted mt-0.5 break-words">
              Control which internal workflows and clinical capabilities are active in{" "}
              <span className="font-mono text-hospital-textMain break-all">
                {workspaceDomain || `*.${baseDomain}`}
              </span>
              .
            </p>
          </div>
          <Badge
            variant="default"
            className="rounded-full px-3 py-1 font-semibold self-start sm:self-auto shrink-0 whitespace-nowrap"
          >
            {enabledModulesCount} of {SERVICE_MODULES.length} enabled
          </Badge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-3.5 items-start">
          {SERVICE_MODULES.map((item) => {
            const enabled = portal.services[item.key];
            const isExpanded = expandedModuleKey === item.key;
            const Icon = item.icon;

            return (
              <div
                key={item.key}
                className={`min-w-0 overflow-hidden rounded-xl border transition-colors ${
                  enabled
                    ? "bg-brand-50/40 border-brand-200"
                    : "bg-white border-hospital-border"
                }`}
              >
                <div className="flex items-start sm:items-center justify-between gap-2.5 sm:gap-3 p-3 sm:p-3.5 min-w-0">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedModuleKey((prev) =>
                        prev === item.key ? null : item.key
                      )
                    }
                    aria-expanded={isExpanded}
                    className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0 flex-1 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-lg"
                  >
                    <div
                      className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                        enabled
                          ? "bg-brand-50 border-brand-200 text-brand-700"
                          : "bg-slate-50 border-slate-200 text-hospital-textSubtle"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                        <p className="text-sm font-semibold text-hospital-textMain leading-snug">
                          {item.label}
                        </p>
                        <Badge
                          variant={enabled ? "default" : "outline"}
                          className="rounded-full text-[10px] shrink-0 whitespace-nowrap"
                        >
                          {enabled ? "Active" : "Off"}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-hospital-textMuted leading-snug line-clamp-2 sm:line-clamp-1 mt-0.5">
                        {item.benefit}
                      </p>
                    </div>
                    {isExpanded ? (
                      <ChevronUp className="w-4 h-4 text-hospital-textSubtle shrink-0 mt-2.5 sm:mt-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-hospital-textSubtle shrink-0 mt-2.5 sm:mt-0" />
                    )}
                  </button>

                  <input
                    type="checkbox"
                    aria-label={`Enable ${item.label}`}
                    checked={enabled}
                    disabled={savingServiceKey === item.key}
                    onChange={(e) =>
                      void handleToggleService(item.key, e.target.checked)
                    }
                    className="h-4 w-4 accent-brand-600 shrink-0 mt-2.5 sm:mt-0 cursor-pointer"
                  />
                </div>

                {isExpanded && (
                  <div className="px-3 pb-3 sm:px-3.5 sm:pb-3.5 pt-2.5 border-t border-hospital-border/70 space-y-1.5 text-xs break-words">
                    <p className="font-medium text-hospital-textMain leading-snug">
                      {item.desc}
                    </p>
                    <p className="text-hospital-textMuted leading-relaxed">
                      {item.detail}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-hospital-surface border border-hospital-border text-xs text-hospital-textMuted">
          <Clock className="w-4 h-4 text-hospital-textSubtle shrink-0 mt-0.5" />
          <span className="min-w-0 leading-relaxed">
            Changes apply immediately across your clinic dashboard and staff workspace.
          </span>
        </div>
      </Card>

      {/* Clinic Workspace Status (Suspend / Reactivate / Delete) */}
      <Card className="rounded-xl border-rose-200/80 bg-hospital-card shadow-2xs p-4 sm:p-6 space-y-4 min-w-0 overflow-hidden">
        <div>
          <h2 className="text-base font-bold text-hospital-textMain">
            Clinic Workspace Status
          </h2>
          <p className="text-xs text-hospital-textMuted mt-0.5">
            Temporarily pause your clinic workspace or permanently close your clinic account.
          </p>
        </div>

        {portal.status === "active" && (
          <div className="space-y-3">
            {!showSuspendConfirm ? (
              <button
                type="button"
                onClick={() => setShowSuspendConfirm(true)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 h-10 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-900 transition-colors cursor-pointer"
              >
                <PauseCircle className="w-4 h-4 shrink-0" />
                <span>Suspend Clinic</span>
              </button>
            ) : (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3">
                <p className="text-xs font-semibold text-amber-950">
                  Suspending your clinic pauses clinic workspace access and all staff dashboard logins. You can reactivate anytime from here.
                </p>
                <input
                  type="text"
                  value={statusReason}
                  onChange={(e) => setStatusReason(e.target.value)}
                  placeholder="Optional reason (e.g. seasonal maintenance)"
                  className="w-full h-10 px-3.5 rounded-xl border border-amber-200 bg-white text-xs text-hospital-textMain"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={updatingStatus}
                    onClick={() => void handleStatusChange("suspended")}
                    className="px-4 h-9 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    {updatingStatus ? "Suspending…" : "Confirm Suspend"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSuspendConfirm(false)}
                    className="px-3 h-9 rounded-lg border border-hospital-border bg-white text-xs font-medium text-hospital-textMain cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {portal.status === "suspended" && (
          <button
            type="button"
            disabled={updatingStatus}
            onClick={() => void handleStatusChange("active")}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <PlayCircle className="w-4 h-4 shrink-0" />
            <span>Reactivate Clinic</span>
          </button>
        )}

        <div className="pt-4 border-t border-slate-100">
          {!showDeleteConfirm ? (
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 h-10 rounded-xl border border-rose-200 bg-rose-50/60 text-rose-700 hover:bg-rose-100 text-xs font-semibold transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4 shrink-0" />
              <span>Delete Clinic Account</span>
            </button>
          ) : (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 space-y-3">
              <p className="text-xs font-semibold text-rose-900 break-words">
                This archives your clinic account and holds{" "}
                <code className="font-mono break-all">{portal.clinic.slug}</code> for 90 days. Type{" "}
                <code className="font-mono break-all">{portal.clinic.slug}</code> to confirm.
              </p>
              <input
                type="text"
                value={deleteConfirmSlug}
                onChange={(e) => setDeleteConfirmSlug(e.target.value)}
                placeholder={portal.clinic.slug}
                className="w-full h-10 px-3.5 rounded-xl border border-rose-200 bg-white text-xs font-mono text-hospital-textMain"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={
                    updatingStatus ||
                    deleteConfirmSlug.trim().toLowerCase() !== portal.clinic.slug
                  }
                  onClick={() => void handleStatusChange("deleted")}
                  className="px-4 h-9 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  Permanently Delete Clinic
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowDeleteConfirm(false);
                    setDeleteConfirmSlug("");
                  }}
                  className="px-3 h-9 rounded-lg border border-hospital-border bg-white text-xs font-medium text-hospital-textMain cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
