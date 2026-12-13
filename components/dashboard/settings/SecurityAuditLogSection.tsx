"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import {
  getTenantAuditEvents,
  type AuditEventItem,
} from "@/lib/api";

export interface SecurityAuditLogSectionProps {
  isStaff: boolean;
}

const AUDIT_ACTIONS = [
  "",
  "login_succeeded",
  "login_failed",
  "logout",
  "handoff_issued",
  "handoff_redeemed",
  "password_changed",
  "staff_reset_code_issued",
  "slug_renamed",
  "clinic_onboarded",
  "services_updated",
  "clinic_suspended",
  "clinic_reactivated",
  "clinic_deleted",
  "staff_created",
  "staff_role_changed",
  "staff_deactivated",
  "refresh_scope_mismatch_revoked",
];

export default function SecurityAuditLogSection({
  isStaff,
}: SecurityAuditLogSectionProps) {
  const [items, setItems] = useState<AuditEventItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 15;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [actorTypeFilter, setActorTypeFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const fetchEvents = useCallback(async () => {
    if (isStaff) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getTenantAuditEvents({
        page,
        page_size: pageSize,
        actor_type: actorTypeFilter || undefined,
        action: actionFilter || undefined,
        from_date: fromDate || undefined,
        to_date: toDate || undefined,
      });
      setItems(res.items || []);
      setTotal(res.total || 0);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to load audit events."
      );
    } finally {
      setLoading(false);
    }
  }, [isStaff, page, actorTypeFilter, actionFilter, fromDate, toDate]);

  useEffect(() => {
    void fetchEvents();
  }, [fetchEvents]);

  if (isStaff) {
    return null;
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <section
      data-testid="security-audit-log-section"
      className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-brand-600 shrink-0" />
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Security &amp; Audit Log
            </h2>
            <p className="text-xs text-slate-500">
              Immutable activity log for sign-ins, handoffs, staff changes, and subdomain updates.
            </p>
          </div>
        </div>
        <span className="text-xs font-medium text-slate-500">
          {total} {total === 1 ? "event" : "events"}
        </span>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
        <select
          aria-label="Filter by actor type"
          value={actorTypeFilter}
          onChange={(e) => {
            setActorTypeFilter(e.target.value);
            setPage(1);
          }}
          className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-800 focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600"
        >
          <option value="">All Actors</option>
          <option value="doctor">Clinic Owner (Doctor)</option>
          <option value="staff">Staff</option>
          <option value="system">System</option>
        </select>

        <select
          aria-label="Filter by audit action"
          value={actionFilter}
          onChange={(e) => {
            setActionFilter(e.target.value);
            setPage(1);
          }}
          className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-800 focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600"
        >
          <option value="">All Actions</option>
          {AUDIT_ACTIONS.filter(Boolean).map((act) => (
            <option key={act} value={act}>
              {act}
            </option>
          ))}
        </select>

        <input
          type="date"
          aria-label="Filter from date"
          value={fromDate}
          onChange={(e) => {
            setFromDate(e.target.value);
            setPage(1);
          }}
          className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-800 focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600"
        />

        <input
          type="date"
          aria-label="Filter to date"
          value={toDate}
          onChange={(e) => {
            setToDate(e.target.value);
            setPage(1);
          }}
          className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-800 focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600"
        />
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
          {error}
        </div>
      )}

      {loading ? (
        <div className="py-8 flex items-center justify-center text-xs text-slate-500 gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
          <span>Loading audit events…</span>
        </div>
      ) : items.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
          No audit events match the selected filters.
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="py-2.5 px-3">Timestamp</th>
                <th className="py-2.5 px-3">Action</th>
                <th className="py-2.5 px-3">Actor</th>
                <th className="py-2.5 px-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((ev) => (
                <tr key={ev.id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-3 whitespace-nowrap text-slate-500 font-mono text-[11px]">
                    {new Date(ev.created_at).toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                    {ev.action}
                  </td>
                  <td className="py-2.5 px-3 text-slate-700">
                    <span className="capitalize font-medium">{ev.actor_type}</span>
                    {ev.ip ? (
                      <span className="block text-[10px] text-slate-400 font-mono">
                        {ev.ip}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2.5 px-3 text-slate-600 font-mono text-[11px] max-w-xs truncate">
                    {ev.metadata ? JSON.stringify(ev.metadata) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-1 text-xs text-slate-600">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 h-8 rounded-lg border border-slate-200 bg-white disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 h-8 rounded-lg border border-slate-200 bg-white disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
