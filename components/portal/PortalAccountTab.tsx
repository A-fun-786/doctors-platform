"use client";

import React, { useState } from "react";
import { Clock, PauseCircle, PlayCircle, Trash2 } from "lucide-react";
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
    <div className="space-y-6">
      <Card className="border-hospital-border bg-hospital-card shadow-2xs p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-hospital-textMain">
              Clinic Services &amp; Modules
            </h2>
            <p className="text-xs text-hospital-textMuted mt-0.5">
              Control which internal workflows and clinical capabilities are active in your clinic dashboard.
            </p>
          </div>
          <Badge variant="outline" className="rounded-full px-3 py-1 self-start sm:self-auto">
            {enabledModulesCount} of {SERVICE_MODULES.length} enabled
          </Badge>
        </div>

        <div className="grid sm:grid-cols-2 gap-3.5">
          {SERVICE_MODULES.map((item) => {
            const enabled = portal.services[item.key];
            const Icon = item.icon;
            return (
              <label
                key={item.key}
                className={`flex items-start justify-between gap-3 p-4 rounded-xl border transition-colors cursor-pointer ${
                  enabled
                    ? "bg-brand-50/40 border-brand-200 hover:bg-brand-50/70"
                    : "bg-white border-hospital-border hover:bg-slate-50/70"
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${
                      enabled
                        ? "bg-brand-50 border-brand-200 text-brand-700"
                        : "bg-slate-50 border-slate-200 text-slate-500"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-semibold text-hospital-textMain">
                        {item.label}
                      </p>
                      <Badge
                        variant={enabled ? "default" : "outline"}
                        className="rounded-full text-[10px]"
                      >
                        {enabled ? "Active" : "Off"}
                      </Badge>
                    </div>
                    <p className="text-xs text-hospital-textMuted mt-1">
                      {item.desc}
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={savingServiceKey === item.key}
                  onChange={(e) => void handleToggleService(item.key, e.target.checked)}
                  className="h-4 w-4 accent-brand-600 mt-1 shrink-0 cursor-pointer"
                />
              </label>
            );
          })}
        </div>

        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-slate-50 border border-hospital-border text-xs text-hospital-textMuted">
          <Clock className="w-4 h-4 text-hospital-textSubtle shrink-0 mt-0.5" />
          <span>
            Public-facing clinic websites and online patient self-booking are currently disabled. These toggles configure your internal clinical dashboard and team workflows.
          </span>
        </div>
      </Card>

      {/* Plan Card */}
      <Card className="border-hospital-border bg-hospital-card shadow-2xs p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <Badge variant="default" className="rounded-full px-2.5 font-semibold">
            Standard Clinic Plan
          </Badge>
          <h3 className="text-base font-bold text-hospital-textMain">
            Private Clinic Workspace &amp; Team Portal
          </h3>
          <p className="text-xs text-hospital-textMuted">
            Includes {workspaceDomain || `*.${baseDomain}`}, isolated staff access, and audit logging. Public clinic website support coming soon.
          </p>
        </div>
        <div className="text-left sm:text-right shrink-0">
          <p className="text-sm font-semibold text-hospital-textMain">Active Plan</p>
          <p className="text-xs text-hospital-textSubtle">Billing managed cleanly on apex</p>
        </div>
      </Card>

      {/* Account Suspension & Deletion */}
      <Card className="border-rose-200/80 bg-hospital-card shadow-2xs p-6 space-y-5">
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
                className="inline-flex items-center gap-2 px-4 h-10 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-900 transition-colors cursor-pointer"
              >
                <PauseCircle className="w-4 h-4" />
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
                <div className="flex items-center gap-2">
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
            className="inline-flex items-center gap-2 px-4 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <PlayCircle className="w-4 h-4" />
            <span>Reactivate Clinic</span>
          </button>
        )}

        <div className="pt-4 border-t border-slate-100">
          {!showDeleteConfirm ? (
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              className="inline-flex items-center gap-2 px-4 h-10 rounded-xl border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              <span>Delete Clinic Account</span>
            </button>
          ) : (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 space-y-3">
              <p className="text-xs font-semibold text-rose-900">
                This archives your clinic account and holds{" "}
                <code className="font-mono">{portal.clinic.slug}</code> for 90 days. Type{" "}
                <code className="font-mono">{portal.clinic.slug}</code> to confirm.
              </p>
              <input
                type="text"
                value={deleteConfirmSlug}
                onChange={(e) => setDeleteConfirmSlug(e.target.value)}
                placeholder={portal.clinic.slug}
                className="w-full h-10 px-3.5 rounded-xl border border-rose-200 bg-white text-xs font-mono text-hospital-textMain"
              />
              <div className="flex items-center gap-2">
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
