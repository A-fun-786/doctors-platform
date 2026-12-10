"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getOptionalCurrentDoctor } from "@/lib/api";

/**
 * Redirects already-authenticated users away from auth pages on mount and
 * mobile browser Back-Forward Cache (bfcache) restoration (`pageshow`).
 */
export function useRedirectIfAuthenticated(enabled = true) {
  const router = useRouter();
  const [redirecting, setRedirecting] = useState(false);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;

    const checkAndRedirect = async () => {
      const me = await getOptionalCurrentDoctor();
      if (cancelled || !me) return;

      setRedirecting(true);
      const target = me.onboarding_completed ? "/dashboard" : "/onboarding";
      router.replace(target);
    };

    void checkAndRedirect();

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        void checkAndRedirect();
      }
    };

    window.addEventListener("pageshow", handlePageShow);
    return () => {
      cancelled = true;
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [enabled, router]);

  return { redirecting };
}
