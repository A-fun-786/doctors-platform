import * as Sentry from "@sentry/nextjs";
import { buildSentryOptions } from "./lib/sentryConfig";

const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN;

if (SENTRY_DSN) {
  Sentry.init(buildSentryOptions(SENTRY_DSN));
}
