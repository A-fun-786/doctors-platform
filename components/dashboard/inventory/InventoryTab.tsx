"use client";

import React from "react";
import { Package } from "lucide-react";
import type { DoctorMeResponse } from "@/lib/api";

export interface InventoryTabProps {
  doctor?: DoctorMeResponse;
}

export default function InventoryTab({ doctor: _doctor }: InventoryTabProps) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs flex items-center gap-3 text-slate-700">
      <div className="w-10 h-10 rounded-xl bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center shrink-0">
        <Package className="w-5 h-5" aria-hidden="true" />
      </div>
      <div>
        <h2 className="text-base font-bold text-slate-900">Clinic Inventory</h2>
        <p className="text-xs text-slate-500">Inventory workspace ready.</p>
      </div>
    </div>
  );
}
