"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getOptionalCurrentDoctor } from "@/lib/api";

/**
 * Redirects already-authenticated users away from auth pages on mount and
 * mobile browser Back-Forward Cache (bfcache) restoration (`pageshow`).
 */
export function useRedirectIfAuthenticated(
  enabled = true,
  options?: { skipIfQueryParam?: string }
) {
  const router = useRouter();
  const [redirecting, setRedirecting] = useState(false);
  const skipParam = options?.skipIfQueryParam;

  useEffect(() => {
    if (!enabled) return;
    if (
      skipParam &&
      typeof window !== "undefined" &&
      Boolean(new URLSearchParams(window.location.search).get(skipParam)?.trim())
    ) {
      return;
    }

    let cancelled = false;

    const checkAndRedirect = async () => {
      const me = await getOptionalCurrentDoctor();
      if (cancelled || !me) return;

      setRedirecting(true);
      if (me.scope === "owner_portal") {
        router.replace("/insights");
        return;
      }
      const target = me.scope === "tenant" || me.onboarding_completed ? "/dashboard" : "/insights";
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
  }, [enabled, router, skipParam]);

  return { redirecting };
}
