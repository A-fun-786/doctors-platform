"use client";

import React, { useState } from "react";
import { Activity } from "lucide-react";
import type { TimelineEncounter, TimelineVitals } from "@/lib/api";
import { Card } from "@/components/ui/Card";
import {
  celsiusToFahrenheit,
  computeBmi,
  evaluateVitalsAlerts,
  formatTemperature,
  VitalsSeverity,
} from "./patientUtils";

export interface PatientVitalsSubTabProps {
  encounters: TimelineEncounter[];
  defaultTempUnit: "F" | "C";
}

interface VitalsRow {
  encounterId: string;
  visitDate: string;
  vitals: TimelineVitals;
}

function formatShortDate(dateStr: string): string {
  const parsed = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function getSeverityTextClass(severity: VitalsSeverity): string {
  if (severity === "danger") return "text-rose-700 bg-rose-50 font-semibold";
  if (severity === "warning") return "text-amber-700 bg-amber-50 font-semibold";
  return "text-hospital-textMain";
}

function buildSparklinePoints(values: number[], width = 120, height = 32): string {
  if (values.length < 2) return "";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const padY = 4;
  const usableHeight = height - padY * 2;
  return values
    .map((val, idx) => {
      const x = (idx / (values.length - 1)) * (width - 8) + 4;
      const y = height - padY - ((val - min) / span) * usableHeight;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

interface SparklineCardProps {
  title: string;
  unitLabel: string;
  values: number[];
  latestLabel: string;
}

function SparklineCard({ title, unitLabel, values, latestLabel }: SparklineCardProps) {
  const hasTrend = values.length >= 2;
  const points = hasTrend ? buildSparklinePoints(values) : "";
  const coords = points ? points.split(" ").map((pair) => pair.split(",")) : [];

  return (
    <Card className="p-4 bg-hospital-card border-hospital-border">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-hospital-textSubtle">{title}</p>
        <span className="text-[11px] font-medium text-hospital-textMuted">{unitLabel}</span>
      </div>
      <p className="mt-1 text-lg font-bold text-hospital-textMain tabular-nums">{latestLabel}</p>
      <div className="mt-2 h-9 flex items-center">
        {hasTrend ? (
          <svg
            role="img"
            aria-label={`${title} trend sparkline`}
            viewBox="0 0 120 32"
            className="w-full h-8 text-brand-600 overflow-visible"
          >
            <title>{`${title} trend (${values.length} readings)`}</title>
            <polyline
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={points}
            />
            {coords.map(([cx, cy], idx) => (
              <circle
                key={`${title}-${idx}`}
                cx={cx}
                cy={cy}
                r="2.2"
                fill="currentColor"
              />
            ))}
          </svg>
        ) : (
          <p className="text-[11px] text-hospital-textSubtle">
            {values.length === 1
              ? "1 reading recorded (2+ needed for trend)"
              : "No readings recorded"}
          </p>
        )}
      </div>
    </Card>
  );
}

export default function PatientVitalsSubTab({
  encounters,
  defaultTempUnit,
}: PatientVitalsSubTabProps) {
  const [tempUnit, setTempUnit] = useState<"F" | "C">(defaultTempUnit);

  const rowsNewestFirst: VitalsRow[] = encounters
    .filter((enc): enc is TimelineEncounter & { vitals: TimelineVitals } => Boolean(enc.vitals))
    .map((enc) => ({
      encounterId: enc.id,
      visitDate: enc.visit_date,
      vitals: enc.vitals,
    }))
    .sort((a, b) => b.visitDate.localeCompare(a.visitDate));

  const rowsOldestFirst = [...rowsNewestFirst].reverse();

  const bpSystolicSeries = rowsOldestFirst
    .map((r) => r.vitals.bp_systolic)
    .filter((v): v is number => v !== null && v !== undefined && !Number.isNaN(v));

  const weightSeries = rowsOldestFirst
    .map((r) => r.vitals.weight_kg)
    .filter((v): v is number => v !== null && v !== undefined && !Number.isNaN(v));

  const tempSeries = rowsOldestFirst
    .map((r) => r.vitals.temperature_c)
    .filter((v): v is number => v !== null && v !== undefined && !Number.isNaN(v))
    .map((c) => (tempUnit === "F" ? celsiusToFahrenheit(c) : c));

  const latestBpRow = rowsNewestFirst.find(
    (r) => r.vitals.bp_systolic != null || r.vitals.bp_diastolic != null
  );
  const latestWeightRow = rowsNewestFirst.find((r) => r.vitals.weight_kg != null);
  const latestTempRow = rowsNewestFirst.find((r) => r.vitals.temperature_c != null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-hospital-textMain">
            Vitals History ({rowsNewestFirst.length})
          </h2>
          <p className="text-xs text-hospital-textSubtle">
            Chronological vital signs with automatic threshold alerts and BMI tracking.
          </p>
        </div>

        <div className="inline-flex items-center rounded-xl border border-hospital-border bg-hospital-surface p-0.5">
          {(["F", "C"] as const).map((unit) => {
            const active = tempUnit === unit;
            return (
              <button
                key={unit}
                type="button"
                aria-pressed={active}
                onClick={() => setTempUnit(unit)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? "bg-brand-600 text-white shadow-2xs"
                    : "text-hospital-textMuted hover:text-hospital-textMain"
                }`}
              >
                °{unit}
              </button>
            );
          })}
        </div>
      </div>

      {rowsNewestFirst.length === 0 ? (
        <Card className="p-8 text-center bg-hospital-card border-hospital-border">
          <div className="mx-auto w-11 h-11 rounded-2xl bg-slate-100 text-hospital-textMuted flex items-center justify-center mb-3">
            <Activity className="w-5 h-5" aria-hidden="true" />
          </div>
          <h3 className="text-sm font-bold text-hospital-textMain">No vitals recorded yet</h3>
          <p className="mt-1 text-xs text-hospital-textSubtle max-w-sm mx-auto">
            Blood pressure, pulse, temperature, SpO2, and weight entries will appear here.
          </p>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <SparklineCard
              title="BP Systolic"
              unitLabel="mmHg"
              values={bpSystolicSeries}
              latestLabel={
                latestBpRow
                  ? `${latestBpRow.vitals.bp_systolic ?? "—"}/${latestBpRow.vitals.bp_diastolic ?? "—"}`
                  : "—"
              }
            />
            <SparklineCard
              title="Weight"
              unitLabel="kg"
              values={weightSeries}
              latestLabel={
                latestWeightRow?.vitals.weight_kg != null
                  ? `${latestWeightRow.vitals.weight_kg} kg`
                  : "—"
              }
            />
            <SparklineCard
              title="Temperature"
              unitLabel={`°${tempUnit}`}
              values={tempSeries}
              latestLabel={
                latestTempRow
                  ? formatTemperature(latestTempRow.vitals.temperature_c, tempUnit)
                  : "—"
              }
            />
          </div>

          <Card className="bg-hospital-card border-hospital-border overflow-hidden">
            <div className="overflow-x-hidden">
              <table className="table-fixed w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-hospital-border bg-hospital-surface text-[11px] font-semibold text-hospital-textSubtle uppercase tracking-wider">
                    <th className="py-2.5 px-3 w-[16%]">Date</th>
                    <th className="py-2.5 px-3 w-[16%]">BP</th>
                    <th className="py-2.5 px-3 w-[12%]">Pulse</th>
                    <th className="py-2.5 px-3 w-[14%]">Temp</th>
                    <th className="py-2.5 px-3 w-[12%]">SpO2</th>
                    <th className="py-2.5 px-3 w-[18%]">Weight / BMI</th>
                    <th className="py-2.5 px-3 w-[12%]">RR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hospital-border text-xs">
                  {rowsNewestFirst.map(({ encounterId, visitDate, vitals }) => {
                    const alerts = evaluateVitalsAlerts(vitals);
                    const bmi = vitals.bmi ?? computeBmi(vitals.weight_kg, vitals.height_cm);
                    const hasBp = vitals.bp_systolic != null || vitals.bp_diastolic != null;
                    return (
                      <tr key={encounterId} className="hover:bg-hospital-surface/60">
                        <td className="py-2.5 px-3 text-hospital-textMain font-medium truncate">
                          {formatShortDate(visitDate)}
                        </td>
                        <td className={`py-2.5 px-3 tabular-nums truncate ${getSeverityTextClass(alerts.bp)}`}>
                          {hasBp
                            ? `${vitals.bp_systolic ?? "—"}/${vitals.bp_diastolic ?? "—"}`
                            : "—"}
                        </td>
                        <td className={`py-2.5 px-3 tabular-nums truncate ${getSeverityTextClass(alerts.pulse)}`}>
                          {vitals.pulse_bpm != null ? `${vitals.pulse_bpm} bpm` : "—"}
                        </td>
                        <td className={`py-2.5 px-3 tabular-nums truncate ${getSeverityTextClass(alerts.temp)}`}>
                          {formatTemperature(vitals.temperature_c, tempUnit)}
                        </td>
                        <td className={`py-2.5 px-3 tabular-nums truncate ${getSeverityTextClass(alerts.spo2)}`}>
                          {vitals.spo2_pct != null ? `${vitals.spo2_pct}%` : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-hospital-textMain tabular-nums truncate">
                          {vitals.weight_kg != null ? `${vitals.weight_kg} kg` : "—"}
                          {bmi !== null ? ` · BMI ${bmi}` : ""}
                        </td>
                        <td className="py-2.5 px-3 text-hospital-textMuted tabular-nums truncate">
                          {vitals.respiratory_rate != null ? `${vitals.respiratory_rate}/m` : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
