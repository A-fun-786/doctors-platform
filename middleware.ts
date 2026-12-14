import { NextRequest, NextResponse } from "next/server";
import {
  constantTimeSecretMatch,
  evaluateEdgeRequest,
  purgeLocalEdgeHostsFromRevalidatePayload,
} from "@/lib/tenant-edge";

export async function middleware(request: NextRequest) {
  if (
    request.nextUrl.pathname === "/api/revalidate" &&
    request.method === "POST"
  ) {
    const expectedSecret = (process.env.REVALIDATE_SECRET || "").trim();
    const providedSecret = (request.headers.get("x-revalidate-secret") || "").trim();
    if (constantTimeSecretMatch(providedSecret, expectedSecret)) {
      try {
        const payload = await request.clone().json();
        purgeLocalEdgeHostsFromRevalidatePayload(payload);
      } catch {
        // Invalid JSON will be rejected by /api/revalidate route handler
      }
    }
  }

  const rawHost =
    request.headers.get("host") ||
    request.headers.get("x-forwarded-host") ||
    request.nextUrl.host;
  const protocol =
    request.headers.get("x-forwarded-proto") ||
    request.nextUrl.protocol.replace(":", "") ||
    "https";

  const decision = await evaluateEdgeRequest({
    rawHost,
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
    protocol,
  });

  const requestHeaders = new Headers(request.headers);
  for (const headerName of decision.stripRequestHeaders) {
    requestHeaders.delete(headerName);
  }
  if (decision.injectRequestHeaders) {
    for (const [k, v] of Object.entries(decision.injectRequestHeaders)) {
      requestHeaders.set(k, v);
    }
  }

  let response: NextResponse;
  if (decision.action === "redirect") {
    let dest: string | URL;
    if (decision.target.startsWith("http")) {
      dest = decision.target;
    } else {
      const url = request.nextUrl.clone();
      const parsed = new URL(decision.target, "http://internal.local");
      url.pathname = parsed.pathname;
      url.search = parsed.search;
      dest = url;
    }
    response = NextResponse.redirect(dest, { status: decision.status || 307 });
  } else if (decision.action === "rewrite") {
    let dest: URL;
    if (decision.isBackendProxy) {
      // Strip incoming frontend Host so Vercel Edge sets upstream Host/:authority from `dest`
      requestHeaders.delete("host");
      dest = new URL(decision.target);
    } else {
      dest = request.nextUrl.clone();
      const parsed = new URL(decision.target, "http://internal.local");
      dest.pathname = parsed.pathname;
      dest.search = parsed.search;
    }
    response = NextResponse.rewrite(dest, {
      ...(decision.status ? { status: decision.status } : {}),
      request: { headers: requestHeaders },
    });
  } else {
    response = NextResponse.next({
      request: { headers: requestHeaders },
    });
  }

  for (const [k, v] of Object.entries(decision.responseHeaders)) {
    response.headers.set(k, v);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
