import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/logger";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/;
const MESSAGE_CONTROL_CHAR_REGEX = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const MAX_PAYLOAD_BYTES = 32 * 1024; // 32 KB
const DELIVERY_TIMEOUT_MS = 10_000;

// Bounded in-memory sliding-window rate limiter (5 requests / 60s per IP)
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 5;
const RATE_LIMIT_MAX_KEYS = 2000;
const rateLimitStore = new Map<string, number[]>();

function getClientIp(request: NextRequest): string {
  const rawCount = Number.parseInt(process.env.TRUSTED_PROXY_COUNT || "0", 10);
  const trustedProxyCount = Number.isFinite(rawCount) && rawCount > 0 ? rawCount : 0;

  if (trustedProxyCount > 0) {
    const xff = request.headers.get("x-forwarded-for");
    if (xff) {
      const hops = xff
        .split(",")
        .map((h) => h.trim())
        .filter(Boolean);
      if (hops.length > 0) {
        const idx = Math.max(0, hops.length - trustedProxyCount);
        return hops[idx];
      }
    }
    const realIp = request.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
  }

  return "direct";
}

function isRateLimited(ip: string, now = Date.now()): boolean {
  if (rateLimitStore.size >= RATE_LIMIT_MAX_KEYS && !rateLimitStore.has(ip)) {
    // Prune expired entries first
    for (const [key, timestamps] of rateLimitStore.entries()) {
      const active = timestamps.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
      if (active.length === 0) {
        rateLimitStore.delete(key);
      } else {
        rateLimitStore.set(key, active);
      }
    }
    // Strictly cap map size by evicting oldest-inserted entries
    while (rateLimitStore.size >= RATE_LIMIT_MAX_KEYS) {
      const oldestKey = rateLimitStore.keys().next().value;
      if (oldestKey === undefined) break;
      rateLimitStore.delete(oldestKey);
    }
  }

  const recent = (rateLimitStore.get(ip) || []).filter(
    (t) => now - t < RATE_LIMIT_WINDOW_MS
  );
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    rateLimitStore.delete(ip);
    rateLimitStore.set(ip, recent);
    return true;
  }
  recent.push(now);
  rateLimitStore.delete(ip);
  rateLimitStore.set(ip, recent);
  return false;
}

class PayloadTooLargeError extends Error {}

async function readBoundedBodyText(
  request: NextRequest,
  maxBytes: number
): Promise<string> {
  if (request.body && typeof request.body.getReader === "function") {
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let totalBytes = 0;
    let result = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new PayloadTooLargeError("Request payload is too large.");
          }
          result += decoder.decode(value, { stream: true });
        }
      }
      result += decoder.decode();
      return result;
    } finally {
      reader.releaseLock();
    }
  }

  // Fallback for environments/tests where request.text() or request.json() is mocked
  if (typeof request.text === "function") {
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > maxBytes) {
      throw new PayloadTooLargeError("Request payload is too large.");
    }
    return raw;
  }

  const parsed = await request.json();
  const serialized = JSON.stringify(parsed);
  if (Buffer.byteLength(serialized, "utf8") > maxBytes) {
    throw new PayloadTooLargeError("Request payload is too large.");
  }
  return serialized;
}

async function forwardInquiry(payload: {
  name: string;
  email: string;
  clinicName: string;
  message: string;
}): Promise<{ ok: boolean; status: number; error?: string }> {
  const webhookUrl = process.env.CONTACT_WEBHOOK_URL?.trim();
  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  const recipientEmail = process.env.CONTACT_RECIPIENT_EMAIL?.trim();
  const fromEmail =
    process.env.CONTACT_FROM_EMAIL?.trim() || "onboarding@resend.dev";

  if (!webhookUrl && !(resendApiKey && recipientEmail)) {
    if (process.env.NODE_ENV === "production") {
      logger.error("ContactAPI", "Contact delivery is not configured in production");
      return {
        ok: false,
        status: 503,
        error: "Contact service is temporarily unavailable.",
      };
    }
    logger.info("ContactAPI", "Contact inquiry received (non-production mode)", {
      hasClinicName: Boolean(payload.clinicName),
    });
    return { ok: true, status: 200 };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), DELIVERY_TIMEOUT_MS);

  try {
    const response = webhookUrl
      ? await fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            receivedAt: new Date().toISOString(),
          }),
          signal: controller.signal,
        })
      : await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${resendApiKey}`,
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [recipientEmail],
            reply_to: payload.email,
            subject: `Contact Inquiry from ${payload.name}`,
            text: [
              `Name: ${payload.name}`,
              `Email: ${payload.email}`,
              payload.clinicName ? `Clinic: ${payload.clinicName}` : null,
              "",
              payload.message,
            ]
              .filter((line) => line !== null)
              .join("\n"),
          }),
          signal: controller.signal,
        });

    if (!response.ok) {
      logger.error("ContactAPI", "Contact inquiry upstream delivery failed", undefined, {
        status: response.status,
      });
      return {
        ok: false,
        status: 502,
        error: "Unable to deliver your message right now. Please try again later.",
      };
    }

    return { ok: true, status: 200 };
  } catch (err) {
    logger.error("ContactAPI", "Contact inquiry delivery error", err);
    return {
      ok: false,
      status: 502,
      error: "Unable to deliver your message right now. Please try again later.",
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function POST(request: NextRequest) {
  const clientIp = getClientIp(request);
  if (isRateLimited(clientIp)) {
    return NextResponse.json(
      { error: "Too many requests. Please try again in a minute." },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > MAX_PAYLOAD_BYTES) {
      return NextResponse.json(
        { error: "Request payload is too large." },
        { status: 413 }
      );
    }
  }

  let body: unknown;
  try {
    const rawBody = await readBoundedBodyText(request, MAX_PAYLOAD_BYTES);
    body = JSON.parse(rawBody);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return NextResponse.json(
        { error: "Request payload is too large." },
        { status: 413 }
      );
    }
    return NextResponse.json(
      { error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { error: "Request body must be a JSON object." },
      { status: 400 }
    );
  }

  const record = body as Record<string, unknown>;
  const rawName = typeof record.name === "string" ? record.name : "";
  const rawEmail = typeof record.email === "string" ? record.email : "";
  const rawClinicName =
    typeof record.clinicName === "string" ? record.clinicName : "";
  const rawMessage = typeof record.message === "string" ? record.message : "";

  if (
    CONTROL_CHAR_REGEX.test(rawName) ||
    CONTROL_CHAR_REGEX.test(rawEmail) ||
    CONTROL_CHAR_REGEX.test(rawClinicName) ||
    MESSAGE_CONTROL_CHAR_REGEX.test(rawMessage)
  ) {
    return NextResponse.json(
      { error: "Invalid characters in contact fields." },
      { status: 400 }
    );
  }

  const name = rawName.trim();
  const email = rawEmail.trim();
  const clinicName = rawClinicName.trim();
  const message = rawMessage.trim();

  if (!name || name.length < 2) {
    return NextResponse.json(
      { error: "Please enter your name (at least 2 characters)." },
      { status: 400 }
    );
  }

  if (!email || !EMAIL_REGEX.test(email)) {
    return NextResponse.json(
      { error: "Please enter a valid email address." },
      { status: 400 }
    );
  }

  if (!message || message.length < 10) {
    return NextResponse.json(
      { error: "Please enter a message (at least 10 characters)." },
      { status: 400 }
    );
  }

  if (
    name.length > 120 ||
    email.length > 200 ||
    clinicName.length > 150 ||
    message.length > 3000
  ) {
    return NextResponse.json(
      { error: "One or more fields exceed the maximum allowed length." },
      { status: 400 }
    );
  }

  const delivery = await forwardInquiry({ name, email, clinicName, message });
  if (!delivery.ok) {
    return NextResponse.json(
      { error: delivery.error || "Unable to deliver inquiry." },
      { status: delivery.status }
    );
  }

  return NextResponse.json(
    {
      received: true,
      message: "Thank you for contacting us. Your inquiry has been received.",
    },
    { status: 200 }
  );
}
