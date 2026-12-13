"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

/**
 * Clinic onboarding is consolidated inside Owner Insights (`/insights`).
 * Edge middleware redirects `/onboarding` -> `/insights`; this client component
 * provides an immediate fallback redirect.
 */
export default function OnboardingRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/insights");
  }, [router]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-hospital-surface px-4">
      <div className="flex flex-col items-center gap-3 text-slate-600">
        <Loader2 className="w-7 h-7 animate-spin text-brand-600" />
        <p className="text-sm font-medium">Redirecting to Owner Insights…</p>
      </div>
    </div>
  );
}
