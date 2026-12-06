import type { Breadcrumb, ErrorEvent, EventHint } from "@sentry/nextjs";

const SENTRY_SENSITIVE_KEYS = new Set([
  "password",
  "current_password",
  "new_password",
  "credential",
  "token",
  "access_token",
  "refresh_token",
  "authorization",
  "secret",
  "apikey",
  "api_key",
  "private_key",
  "cookie",
  "credit_card",
  "cvv",
  "otp",
  "code",
  "email",
  "phone",
  "patient_name",
  "patient_contact",
  "patient_phone",
  "patient_email",
  "patient_address",
  "emergency_contact",
  "full_name",
]);

function scrubSentryValue(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) return value;
  if (typeof value === "string") {
    if (value.startsWith("eyJ") && value.split(".").length === 3) {
      return `${value.slice(0, 10)}...[MASKED_JWT]`;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubSentryValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      clean[key] = SENTRY_SENSITIVE_KEYS.has(key.toLowerCase())
        ? "[REDACTED]"
        : scrubSentryValue(val, depth + 1);
    }
    return clean;
  }
  return value;
}

export function buildSentryOptions(dsn: string) {
  return {
    dsn,
    tracesSampleRate: process.env.NODE_ENV === "production" ? 0.1 : 1.0,
    debug: false,
    sendDefaultPii: false,
    beforeSend(event: ErrorEvent, _hint?: EventHint): ErrorEvent {
      if (event.user) {
        delete event.user.email;
        delete event.user.ip_address;
      }
      if (event.extra) {
        event.extra = scrubSentryValue(event.extra) as Record<string, unknown>;
      }
      if (event.request?.data) {
        event.request.data = scrubSentryValue(event.request.data);
      }
      if (event.breadcrumbs) {
        event.breadcrumbs = event.breadcrumbs.map((crumb) =>
          crumb.data ? { ...crumb, data: scrubSentryValue(crumb.data) as Record<string, unknown> } : crumb
        );
      }
      return event;
    },
    beforeBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
      if (breadcrumb.data) {
        return {
          ...breadcrumb,
          data: scrubSentryValue(breadcrumb.data) as Record<string, unknown>,
        };
      }
      return breadcrumb;
    },
  };
}
