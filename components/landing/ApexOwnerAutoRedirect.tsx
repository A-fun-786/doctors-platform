"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { getOptionalCurrentDoctor } from "@/lib/api";

/**
 * Probes session validity via GET /api/v1/auth/me before redirecting logged-in
 * clinic owners visiting apex `/` to `/insights` (never raw cookie presence).
 */
export default function ApexOwnerAutoRedirect() {
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    const probe = async () => {
      const me = await getOptionalCurrentDoctor();
      if (cancelled || !me) return;
      if (me.scope === "owner_portal" || me.user_type !== "staff") {
        router.replace("/insights");
      }
    };
    void probe();
    return () => {
      cancelled = true;
    };
  }, [router]);

  return null;
}
