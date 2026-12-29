import { logger } from "./logger";
import { BRAND_CONFIG } from "@/config/brand.config";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "";

export const DEFAULT_DOCTOR_AVATAR =
  "https://images.unsplash.com/photo-1622253692010-333f2da6031d?w=400&auto=format&fit=crop&q=80";

export const DEFAULT_CLINIC_LOGO = BRAND_CONFIG?.assets?.emblem || "/emblem-only.png";
export const DEFAULT_FULL_LOGO = BRAND_CONFIG?.assets?.logo || "/logo.png";

export interface ServicesConfig {
  appointment: boolean;
  video_consultation: boolean;
  medicine_inventory: boolean;
  lab_reports: boolean;
}

export type VitalsTempUnit = "F" | "C";
export type RxPaperSize = "A4" | "A5";
export type RxLetterheadMode = "digital" | "preprinted";

export interface Tenant {
  id: string;
  slug: string;
  status?: "pending" | "active" | "suspended" | "deleted";
  slug_changed_at?: string | null;
  clinic_name?: string | null;
  location?: string | null;
  clinic_phone?: string | null;
  clinic_email?: string | null;
  clinic_bio?: string | null;
  clinic_logo_url?: string | null;
  service_appointment?: boolean;
  service_video_consultation?: boolean;
  service_medicine_inventory?: boolean;
  service_lab_reports?: boolean;
  timezone?: string;
  vitals_temp_unit?: VitalsTempUnit;
  rx_paper_size?: RxPaperSize;
  rx_letterhead_mode?: RxLetterheadMode;
  rx_letterhead_top_margin_mm?: number;
}

export interface Doctor {
  id: string;
  full_name: string;
  email?: string | null;
  username?: string | null;
  phone?: string | null;
  avatar_url?: string | null;
  speciality?: string | null;
  qualification?: string | null;
  registration_number?: string | null;
  bio?: string | null;
  onboarding_completed: boolean;
  email_verified?: boolean;
  email_verified_at?: string | null;
  auth_provider: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  doctor: Doctor;
  tenant: Tenant;
  verification_email_sent?: boolean;
  verification_email_queued?: boolean;
  handoff_code?: string | null;
  redirect_url?: string | null;
}

export interface DoctorMeResponse {
  id: string;
  full_name: string;
  email?: string | null;
  username?: string | null;
  phone?: string | null;
  avatar_url?: string | null;
  speciality?: string | null;
  qualification?: string | null;
  registration_number?: string | null;
  bio?: string | null;
  onboarding_completed: boolean;
  email_verified?: boolean;
  email_verified_at?: string | null;
  auth_provider: string;
  tenant?: Tenant | null;
  role?: string;
  user_type?: "doctor" | "staff";
  staff_id?: string | null;
  can_manage_staff?: boolean;
  can_manage_inventory?: boolean;
  must_change_password?: boolean;
  scope?: "tenant" | "owner_portal";
}

export interface DoctorProfileResponse {
  id: string;
  email: string;
  full_name: string;
  phone?: string | null;
  avatar_url?: string | null;
  app_icon_url?: string | null;
  speciality?: string | null;
  qualification?: string | null;
  registration_number?: string | null;
  bio?: string | null;
  onboarding_completed: boolean;
  tenant_id?: string | null;
  tenant_slug?: string | null;
  clinic_name?: string | null;
  location?: string | null;
  services: ServicesConfig;
}

export interface ClinicSettingsResponse {
  tenant_id?: string | null;
  tenant_slug?: string | null;
  clinic_name?: string | null;
  location?: string | null;
  clinic_phone?: string | null;
  clinic_email?: string | null;
  clinic_bio?: string | null;
  clinic_logo_url?: string | null;
  services: ServicesConfig;
  timezone?: string;
  vitals_temp_unit?: VitalsTempUnit;
  rx_paper_size?: RxPaperSize;
  rx_letterhead_mode?: RxLetterheadMode;
  rx_letterhead_top_margin_mm?: number;
}

export interface ClinicSettingsUpdateRequest {
  clinic_name?: string;
  location?: string;
  clinic_phone?: string;
  clinic_email?: string;
  clinic_bio?: string;
  clinic_logo_url?: string;
  timezone?: string;
  vitals_temp_unit?: VitalsTempUnit;
  rx_paper_size?: RxPaperSize;
  rx_letterhead_mode?: RxLetterheadMode;
  rx_letterhead_top_margin_mm?: number;
}

export interface DoctorProfileUpdateRequest {
  full_name?: string;
  phone?: string;
  avatar_url?: string;
  app_icon_url?: string;
  speciality?: string;
  qualification?: string | null;
  registration_number?: string | null;
  bio?: string;
  clinic_name?: string;
  location?: string;
  services?: ServicesConfig;
  onboarding_completed?: boolean;
}

export interface PublicDoctorProfileResponse {
  full_name: string;
  avatar_url?: string | null;
  speciality?: string | null;
  bio?: string | null;
  clinic_name?: string | null;
  location?: string | null;
  slug: string;
  services: ServicesConfig;
}

export interface AppointmentBookingPayload {
  patient_name: string;
  patient_email?: string;
  patient_phone: string;
  appointment_date: string;
  appointment_time: string;
  start_time?: string;
  end_time?: string;
  appointment_type: "in_clinic" | "video_consultation";
  notes?: string;
  staff_id?: string;
}

export interface ReportUploadPayload {
  patient_name: string;
  patient_phone: string;
  report_type: string;
  file_name: string;
  notes?: string;
}

export interface MedicineOrderPayload {
  patient_name: string;
  patient_phone: string;
  delivery_address: string;
  medicines: string;
  prescription_note?: string;
}

export interface PublicAppointmentResponse {
  message: string;
  booking_id: string;
  appointment_id?: string;
  status?: string;
}

export interface PublicReportResponse {
  message: string;
  report_id: string;
}

export interface PublicMedicineOrderResponse {
  message: string;
  order_id: string;
}

// ==========================================
// Schedule & Appointment System Types (Phase 5)
// ==========================================

// Schedule types
export type ScheduleType = "LEAVE" | "HOLIDAY" | "BLOCKED";

export interface ScheduleEntry {
  id: string;
  doctor_id?: string;
  date: string;
  start_time: string;
  end_time: string;
  type: ScheduleType;
  reason?: string;
  created_at?: string;
  updated_at?: string;
}

export interface ScheduleCreatePayload {
  date: string;
  start_time: string;
  end_time: string;
  type: ScheduleType;
  reason?: string;
}

export interface ScheduleBulkCreatePayload {
  entries: ScheduleCreatePayload[];
}

export interface ScheduleFilterParams {
  from?: string;
  to?: string;
  page?: number;
  page_size?: number;
}

export interface ScheduleListResponse {
  items: ScheduleEntry[];
  page: number;
  page_size: number;
  total: number;
}

export interface AvailableSlot {
  start: string;
  end: string;
}

export interface WorkingHoursShift {
  id: string;
  label: string;
  start: string;
  end: string;
  enabled: boolean;
}

export interface DoctorWorkingHoursResponse {
  shifts: WorkingHoursShift[];
  closed_days: number[];
  day_schedules?: Record<string, WorkingHoursShift[]> | null;
}

export interface DoctorWorkingHoursUpdatePayload {
  shifts: WorkingHoursShift[];
  closed_days?: number[];
  day_schedules?: Record<string, WorkingHoursShift[]> | null;
}

// Practitioner types
export interface Practitioner {
  id: string;
  name: string;
  role: string;
  speciality?: string | null;
  department?: string | null;
}

// Appointment types
export type AppointmentStatus = "BOOKED" | "COMPLETED" | "CANCELLED";

export interface AppointmentEntry {
  id: string;
  doctor_id?: string;
  staff_id?: string | null;
  staff_name?: string | null;
  doctor_name?: string | null;
  patient_id?: string;
  request_id?: string;
  patient_name: string;
  patient_contact?: string;
  patient_gender?: string;
  patient_age?: number;
  patient_height?: string;
  patient_weight?: string;
  patient_blood_group?: string;
  patient_address?: string;
  date: string;
  start_time: string;
  end_time: string;
  reason?: string;
  notes?: string;
  status: AppointmentStatus;
  emr_encounter_id?: string | null;
  emr_encounter_status?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface AppointmentCreatePayload {
  staff_id: string;
  patient_id?: string | null;
  patient_name: string;
  patient_contact?: string;
  patient_gender?: string;
  patient_age?: number;
  patient_height?: string;
  patient_weight?: string;
  patient_blood_group?: string;
  patient_address?: string;
  date: string;
  start_time: string;
  end_time: string;
  reason?: string;
  notes?: string;
}

export interface AppointmentReschedulePayload {
  staff_id?: string | null;
  date: string;
  start_time: string;
  end_time: string;
  reason?: string | null;
  notes?: string | null;
}

export interface AppointmentFilterParams {
  status?: AppointmentStatus | string;
  staff_id?: string;
  from?: string;
  to?: string;
  page?: number;
  page_size?: number;
  cursor?: string;
}

export interface AppointmentListResponse {
  items: AppointmentEntry[];
  page: number;
  page_size: number;
  total: number;
  next_cursor?: string | null;
  has_more?: boolean;
}

// Calendar types
export interface CalendarEvent {
  type: ScheduleType | "APPOINTMENT" | "AVAILABLE";
  start: string;
  end: string;
  reason?: string;
  patient_name?: string;
  patient_contact?: string;
  patient_gender?: string;
  patient_age?: number;
  patient_height?: string;
  patient_weight?: string;
  patient_blood_group?: string;
  patient_address?: string;
  notes?: string;
  status?: AppointmentStatus;
  id?: string;
  appointment_id?: string;
  schedule_id?: string;
  doctor_id?: string;
  staff_id?: string | null;
  staff_name?: string | null;
  doctor_name?: string | null;
  patient_id?: string;
  patient_email?: string;
  emr_encounter_id?: string | null;
  emr_encounter_status?: string | null;
  created_at?: string;
}

export interface CalendarDay {
  date: string;
  events: CalendarEvent[];
}

export interface DoctorCalendarResponse {
  dates: CalendarDay[];
}

export const AUTH_FORBIDDEN_EVENT = "dp:auth-forbidden";
export const AUTH_SESSION_EXPIRED_EVENT = "dp:auth-session-expired";
export const AUTH_BROADCAST_CHANNEL = "clinic_auth_session";

export type AuthSessionEventType = "login" | "logout" | "session_changed" | "session_refreshed";

export interface AuthSessionMessage {
  type: AuthSessionEventType;
  actorId?: string | null;
  userType?: string | null;
  senderTabId?: string;
  timestamp: number;
}

const TAB_INSTANCE_ID = `tab_${Math.random().toString(36).slice(2, 10)}`;
const REFRESH_LOCK_NAME = "clinic_auth_refresh_lock";
let crossTabRefreshOkSeq = 0;
let crossTabRefreshFailedSeq = 0;
let crossTabRefreshChannel: BroadcastChannel | null = null;

function ensureCrossTabRefreshListener(): void {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  if (crossTabRefreshChannel) return;
  try {
    crossTabRefreshChannel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
    crossTabRefreshChannel.onmessage = (event: MessageEvent<AuthSessionMessage>) => {
      const msg = event?.data;
      if (!msg?.type || msg.senderTabId === TAB_INSTANCE_ID) return;
      if (msg.type === "session_refreshed") {
        crossTabRefreshOkSeq += 1;
      } else if (msg.type === "logout") {
        crossTabRefreshFailedSeq += 1;
      }
    };
  } catch {
    crossTabRefreshChannel = null;
  }
}

async function withCrossTabRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks && typeof navigator.locks.request === "function") {
    return navigator.locks.request(REFRESH_LOCK_NAME, async () => fn());
  }
  return fn();
}

/**
 * Remove any legacy localStorage JWT keys left over from pre-cookie builds.
 */
export function clearLegacyAuthStorage(): void {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") return;
  try {
    const authTokenKey = BRAND_CONFIG?.storage?.authTokenKey;
    const legacyAuthTokenKey = BRAND_CONFIG?.storage?.legacyAuthTokenKey;
    if (authTokenKey) window.localStorage.removeItem(authTokenKey);
    if (legacyAuthTokenKey) window.localStorage.removeItem(legacyAuthTokenKey);
  } catch {
    // Ignore storage access errors in restricted browser contexts
  }
}

/**
 * Broadcast an authentication lifecycle event across browser tabs via BroadcastChannel.
 */
export function broadcastAuthSessionEvent(
  type: AuthSessionEventType,
  meta?: { actorId?: string | null; userType?: string | null }
): void {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
    const message: AuthSessionMessage = {
      type,
      actorId: meta?.actorId ?? null,
      userType: meta?.userType ?? null,
      senderTabId: TAB_INSTANCE_ID,
      timestamp: Date.now(),
    };
    channel.postMessage(message);
    channel.close();
  } catch {
    // Ignore BroadcastChannel errors in restricted contexts
  }
}

/**
 * Subscribe to cross-tab authentication session changes via BroadcastChannel("clinic_auth_session")
 * and same-tab session expiry events. Returns an unsubscribe cleanup function.
 */
export function subscribeToAuthSessionChanges(
  onSessionChange: (event: AuthSessionMessage) => void
): () => void {
  if (typeof window === "undefined") return () => {};

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
      channel.onmessage = (event: MessageEvent<AuthSessionMessage>) => {
        if (event?.data?.type) {
          onSessionChange(event.data);
        }
      };
    } catch {
      channel = null;
    }
  }

  const handleSameTabExpired = () => {
    onSessionChange({
      type: "logout",
      actorId: null,
      userType: null,
      timestamp: Date.now(),
    });
  };
  window.addEventListener(AUTH_SESSION_EXPIRED_EVENT, handleSameTabExpired);

  return () => {
    if (channel) {
      channel.close();
    }
    window.removeEventListener(AUTH_SESSION_EXPIRED_EVENT, handleSameTabExpired);
  };
}

/**
 * Subscribe to authenticated 403 Forbidden API responses so the active shell
 * can verify whether the active session changed in another tab.
 */
export function subscribeToForbiddenResponses(
  onForbidden: () => void
): () => void {
  if (typeof window === "undefined") return () => {};
  const handleForbidden = () => onForbidden();
  window.addEventListener(AUTH_FORBIDDEN_EVENT, handleForbidden);
  return () => window.removeEventListener(AUTH_FORBIDDEN_EVENT, handleForbidden);
}

export interface ApiFetchOptions extends Omit<RequestInit, "headers"> {
  headers?: Record<string, string>;
  requireAuth?: boolean;
  silentAuth?: boolean;
  token?: string;
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
  _retriedAfterRefresh?: boolean;
}

export class SilentAuthError extends Error {
  readonly status = 401;

  constructor(message = "Session unauthenticated") {
    super(message);
    this.name = "SilentAuthError";
  }
}

const NON_REFRESHABLE_AUTH_ENDPOINTS = new Set([
  "/api/v1/auth/login",
  "/api/v1/auth/register",
  "/api/v1/auth/google",
  "/api/v1/auth/verify-email",
  "/api/v1/auth/reset-password",
  "/api/v1/auth/refresh",
  "/api/v1/auth/logout",
  "/api/v1/auth/staff/reset-password",
]);

function getEndpointPathname(endpoint: string): string {
  try {
    if (endpoint.startsWith("http://") || endpoint.startsWith("https://")) {
      return new URL(endpoint).pathname.replace(/\/+$/, "");
    }
    return endpoint.split("?")[0].replace(/\/+$/, "");
  } catch {
    return endpoint.split("?")[0].replace(/\/+$/, "");
  }
}

function isNonRefreshableAuthEndpoint(endpoint: string): boolean {
  return NON_REFRESHABLE_AUTH_ENDPOINTS.has(getEndpointPathname(endpoint));
}

let refreshInFlight: Promise<boolean> | null = null;

/**
 * Single-flight silent session refresh via HttpOnly refresh cookie.
 * Deduplicates concurrent 401 callers both within the current tab and across
 * open browser tabs (via Web Locks + BroadcastChannel coordination) so two
 * tabs never replay the same rotated refresh token.
 */
export async function refreshSession(
  seenCrossTabRefreshOkSeq: number = crossTabRefreshOkSeq,
  seenCrossTabRefreshFailedSeq: number = crossTabRefreshFailedSeq
): Promise<boolean> {
  ensureCrossTabRefreshListener();

  if (crossTabRefreshOkSeq > seenCrossTabRefreshOkSeq) {
    return true;
  }
  if (refreshInFlight) {
    return refreshInFlight;
  }

  const requestId = `req_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  refreshInFlight = withCrossTabRefreshLock(async (): Promise<boolean> => {
    // Allow queued BroadcastChannel messages from a just-finished lock holder to flush
    await new Promise((resolve) => setTimeout(resolve, 0));

    if (crossTabRefreshOkSeq > seenCrossTabRefreshOkSeq) {
      return true;
    }
    if (crossTabRefreshFailedSeq > seenCrossTabRefreshFailedSeq) {
      return false;
    }

    try {
      const response = await fetchWithTimeout(
        `${API_URL}/api/v1/auth/refresh`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            "X-Request-ID": requestId,
            "X-Session-ID": logger.getSessionId(),
            "X-Requested-With": "XMLHttpRequest",
          },
        },
        DEFAULT_MUTATION_TIMEOUT_MS
      );
      void response.body?.cancel().catch(() => {});
      if (!response.ok) {
        return false;
      }
      broadcastAuthSessionEvent("session_refreshed");
      return true;
    } catch {
      return false;
    }
  }).finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

/**
 * Revoke the server-side refresh token family, clear HttpOnly cookies,
 * clean up any legacy storage keys, and notify open tabs.
 */
function matchesHostDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export function getClientTenantBaseDomain(): string {
  const envBase = (process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN || "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");
  if (envBase) return envBase;
  const defaultDomain =
    (BRAND_CONFIG?.domain || "")
      .trim()
      .toLowerCase()
      .replace(/\.+$/, "") || "gosmartclinic.com";
  const stagingDomain =
    (BRAND_CONFIG?.stagingDomain || "")
      .trim()
      .toLowerCase()
      .replace(/\.+$/, "") || `staging.${defaultDomain}`;
  if (typeof window !== "undefined") {
    const host = window.location.host.toLowerCase().replace(/\.+$/, "");
    if (matchesHostDomain(host, "localhost:3000")) return "localhost:3000";
    if (matchesHostDomain(host, stagingDomain)) return stagingDomain;
    if (matchesHostDomain(host, defaultDomain)) return defaultDomain;
    if (host) return host;
  }
  return process.env.NODE_ENV === "production" ? defaultDomain : "localhost:3000";
}

function resolveOriginForHost(host: string): string {
  const lower = host.trim().toLowerCase();
  const isLocal =
    lower === "localhost" ||
    lower.startsWith("localhost:") ||
    lower.endsWith(".localhost") ||
    lower.includes(".localhost:") ||
    lower === "127.0.0.1" ||
    lower.startsWith("127.0.0.1:");
  const proto = isLocal
    ? "http:"
    : typeof window !== "undefined"
      ? window.location.protocol
      : "https:";
  return `${proto}//${lower}`;
}

export function buildClinicSubdomainUrl(slug: string, path = "/"): string {
  const base = getClientTenantBaseDomain();
  const cleanSlug = slug.trim().toLowerCase();
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${resolveOriginForHost(`${cleanSlug}.${base}`)}${cleanPath}`;
}

export function buildApexDomainUrl(path = "/"): string {
  const base = getClientTenantBaseDomain();
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${resolveOriginForHost(base)}${cleanPath}`;
}

export async function logoutSession(options?: { everywhere?: boolean }): Promise<void> {
  const everywhere = Boolean(options?.everywhere);
  try {
    await fetchWithTimeout(
      `${API_URL}/api/v1/auth/logout`,
      {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-Session-ID": logger.getSessionId(),
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({ everywhere }),
      },
      DEFAULT_MUTATION_TIMEOUT_MS
    );
  } catch {
    // Best-effort network call; always clear client session state
  } finally {
    clearLegacyAuthStorage();
    broadcastAuthSessionEvent("logout");
  }
}

const DEFAULT_GET_TIMEOUT_MS = 10_000;
const DEFAULT_MUTATION_TIMEOUT_MS = 20_000;
const RETRYABLE_STATUS_CODES = new Set([502, 503, 504]);

function delay(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason ?? new DOMException("The operation was aborted.", "AbortError")
    );
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("The operation was aborted.", "AbortError"));
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const callerSignal = init.signal;

  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err: unknown) {
    if (timedOut) {
      throw new Error("Request timed out. Please check your connection and try again.");
    }
    throw err;
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (callerSignal) callerSignal.removeEventListener("abort", onCallerAbort);
  }
}

export class ApiError extends Error {
  status: number;
  detail?: unknown;

  constructor(message: string, status: number, detail?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

export interface RxPdfOptions {
  paper?: RxPaperSize;
  letterhead?: RxLetterheadMode;
  includeVitals?: boolean;
}

export interface PdfBlobResult {
  blob: Blob;
  filename: string;
  contentType: string;
}

export interface ApiFetchBlobOptions extends ApiFetchOptions {
  fallbackFilename?: string;
}

async function parseApiErrorResponse(
  response: Response
): Promise<{ errorDetail: string; rawDetail: unknown }> {
  let errorDetail = `Request failed with status ${response.status}`;
  let rawDetail: unknown = undefined;

  try {
    const errorData = await response.json();
    rawDetail = errorData?.detail;
    if (
      Array.isArray(errorData?.errors) &&
      errorData.errors.length > 0 &&
      errorData.errors[0]?.msg
    ) {
      errorDetail = String(errorData.errors[0].msg).replace(/^Value error,\s*/i, "");
    } else if (errorData?.detail) {
      if (typeof errorData.detail === "string") {
        errorDetail = errorData.detail;
      } else if (Array.isArray(errorData.detail) && errorData.detail.length > 0) {
        const firstErr = errorData.detail[0];
        errorDetail = firstErr?.msg
          ? firstErr.msg.replace(/^Value error,\s*/i, "")
          : JSON.stringify(errorData.detail);
      } else if (
        typeof errorData.detail === "object" &&
        errorData.detail !== null &&
        typeof (errorData.detail as { message?: unknown }).message === "string"
      ) {
        errorDetail = (errorData.detail as { message: string }).message;
      } else {
        errorDetail = JSON.stringify(errorData.detail);
      }
    } else if (errorData?.error && typeof errorData.error === "string") {
      errorDetail = errorData.error;
    }
  } catch {
    // Fallback to generic message
  }

  if (response.status === 429) {
    const retryAfter =
      response.headers.get("Retry-After") || response.headers.get("retry-after");
    let cooldownMsg = "";
    if (retryAfter) {
      const seconds = parseInt(retryAfter, 10);
      if (!isNaN(seconds) && seconds > 0) {
        cooldownMsg = `Please wait ${seconds} second${seconds === 1 ? "" : "s"} before trying again.`;
      }
    }
    if (errorDetail.startsWith("Request failed with status 429")) {
      errorDetail =
        cooldownMsg || "Too many requests. Please wait a moment before trying again.";
    } else if (
      cooldownMsg &&
      !errorDetail.toLowerCase().includes("wait") &&
      !errorDetail.toLowerCase().includes("second")
    ) {
      errorDetail = `${errorDetail}. ${cooldownMsg}`;
    }
  }

  return { errorDetail, rawDetail };
}

function extractFilenameFromContentDisposition(
  disposition: string | null,
  fallbackFilename: string
): string {
  if (!disposition) return fallbackFilename;

  const utf8Match = disposition.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;\s]+)/i);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].replace(/^["']|["']$/g, ""));
      const clean = decoded.replace(/[/\\]/g, "_").trim();
      if (clean) return clean;
    } catch {
      // Fall through to standard filename parameter
    }
  }

  const quotedMatch = disposition.match(/filename\s*=\s*"([^"]+)"/i);
  if (quotedMatch?.[1]) {
    const clean = quotedMatch[1].replace(/[/\\]/g, "_").trim();
    if (clean) return clean;
  }

  const plainMatch = disposition.match(/filename\s*=\s*([^;\s]+)/i);
  if (plainMatch?.[1]) {
    const clean = plainMatch[1]
      .replace(/^["']|["']$/g, "")
      .replace(/[/\\]/g, "_")
      .trim();
    if (clean) return clean;
  }

  return fallbackFilename;
}

async function apiFetchRaw(
  endpoint: string,
  options: ApiFetchOptions = {}
): Promise<{ response: Response; method: string; durationMs: number; requestId: string }> {
  const {
    requireAuth = false,
    silentAuth = false,
    token,
    headers = {},
    timeoutMs,
    retries,
    retryDelayMs,
    _retriedAfterRefresh = false,
    ...customInit
  } = options;
  const requestId = `req_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const method = (customInit.method || "GET").toUpperCase();
  const url = endpoint.startsWith("http") ? endpoint : `${API_URL}${endpoint}`;
  const effectiveTimeoutMs =
    timeoutMs ??
    (method === "GET" || method === "HEAD"
      ? DEFAULT_GET_TIMEOUT_MS
      : DEFAULT_MUTATION_TIMEOUT_MS);
  const maxRetries = method === "GET" ? Math.max(0, retries ?? 2) : 0;
  const baseRetryDelayMs = Math.max(0, retryDelayMs ?? 250);

  const requestHeaders: Record<string, string> = {
    "X-Request-ID": requestId,
    "X-Session-ID": logger.getSessionId(),
    ...headers,
  };

  if (requireAuth && token) {
    requestHeaders["Authorization"] = `Bearer ${token}`;
  }

  let body = customInit.body;
  if (body && typeof body === "object" && !(body instanceof FormData)) {
    body = JSON.stringify(body);
  }

  if (body && !(body instanceof FormData) && !requestHeaders["Content-Type"]) {
    requestHeaders["Content-Type"] = "application/json";
  }

  if (requireAuth) {
    ensureCrossTabRefreshListener();
  }
  const seenCrossTabRefreshOkSeq = crossTabRefreshOkSeq;
  const seenCrossTabRefreshFailedSeq = crossTabRefreshFailedSeq;
  const startTime = performance.now();
  logger.api("ApiClient", `Outgoing ${method} ${endpoint}`, {
    method,
    url: endpoint,
    requestId,
  });

  try {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) {
        const maxJitter = Math.min(100, baseRetryDelayMs);
        const jitter = maxJitter > 0 ? Math.floor(Math.random() * maxJitter) : 0;
        const backoff = Math.min(2000, baseRetryDelayMs * 2 ** (attempt - 1)) + jitter;
        await delay(backoff, customInit.signal);
      }

      let response: Response;
      try {
        response = await fetchWithTimeout(
          url,
          {
            ...customInit,
            credentials: customInit.credentials ?? "include",
            body,
            headers: requestHeaders,
          },
          effectiveTimeoutMs
        );
      } catch (fetchErr: unknown) {
        if (attempt < maxRetries && !customInit.signal?.aborted) {
          logger.warn("ApiClient", `Retrying ${method} ${endpoint} after network/timeout error`, {
            attempt: attempt + 1,
            maxRetries,
            requestId,
          });
          continue;
        }
        throw fetchErr;
      }

      const durationMs = performance.now() - startTime;

      if (
        !response.ok &&
        RETRYABLE_STATUS_CODES.has(response.status) &&
        attempt < maxRetries &&
        !customInit.signal?.aborted
      ) {
        void response.body?.cancel().catch(() => {});
        logger.warn("ApiClient", `Retrying ${method} ${endpoint} after HTTP ${response.status}`, {
          attempt: attempt + 1,
          maxRetries,
          status: response.status,
          requestId,
        });
        continue;
      }

      if (!response.ok) {
        if (requireAuth && response.status === 401) {
          if (
            !_retriedAfterRefresh &&
            !token &&
            !isNonRefreshableAuthEndpoint(endpoint)
          ) {
            void response.body?.cancel().catch(() => {});
            const refreshed = await refreshSession(
              seenCrossTabRefreshOkSeq,
              seenCrossTabRefreshFailedSeq
            );
            if (refreshed) {
              return apiFetchRaw(endpoint, {
                ...options,
                _retriedAfterRefresh: true,
              });
            }
          }

          if (silentAuth) {
            throw new SilentAuthError();
          }

          clearLegacyAuthStorage();
          broadcastAuthSessionEvent("logout");
          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent(AUTH_SESSION_EXPIRED_EVENT));
          }
          logger.warn("ApiClient", `Session expired (${response.status}) on ${method} ${endpoint}`, {
            status: response.status,
            durationMs,
            requestId,
          });
          throw new Error("Session expired. Please log in again.");
        }

        const { errorDetail, rawDetail } = await parseApiErrorResponse(response);

        logger.api(
          "ApiClient",
          `API Error ${response.status} ${method} ${endpoint}: ${errorDetail}`,
          { method, url: endpoint, status: response.status, durationMs, requestId, errorDetail },
          response.status >= 500 ? new Error(errorDetail) : undefined
        );

        if (
          requireAuth &&
          response.status === 403 &&
          typeof window !== "undefined"
        ) {
          window.dispatchEvent(
            new CustomEvent(AUTH_FORBIDDEN_EVENT, {
              detail: { endpoint, status: response.status, message: errorDetail },
            })
          );
        }

        throw new ApiError(errorDetail, response.status, rawDetail);
      }

      logger.api("ApiClient", `Response ${response.status} ${method} ${endpoint}`, {
        method,
        url: endpoint,
        status: response.status,
        durationMs,
        requestId,
      });

      return { response, method, durationMs, requestId };
    }

    throw new Error("Request failed after maximum retry attempts");
  } catch (err: unknown) {
    const durationMs = performance.now() - startTime;
    if (
      err instanceof Error &&
      !(err instanceof ApiError) &&
      !(err instanceof SilentAuthError) &&
      !err.message.includes("Session expired") &&
      !customInit.signal?.aborted
    ) {
      logger.error(
        "ApiClient",
        `Fetch failure for ${method} ${endpoint}: ${err.message}`,
        err,
        { method, url: endpoint, durationMs, requestId }
      );
    }
    throw err;
  }
}

/**
 * Production-ready instrumented HTTP client that automatically tracks latency,
 * correlation IDs, response status codes, sanitized error details, and Sentry breadcrumbs.
 */
export async function apiFetch<T = unknown>(
  endpoint: string,
  options: ApiFetchOptions = {}
): Promise<T> {
  const { response, method, durationMs, requestId } = await apiFetchRaw(endpoint, options);
  if (response.status === 204) {
    return undefined as unknown as T;
  }
  try {
    const text = await response.text();
    if (!text) {
      return undefined as unknown as T;
    }
    return JSON.parse(text) as T;
  } catch (err: unknown) {
    if (err instanceof Error) {
      logger.error(
        "ApiClient",
        `JSON parse failure for ${method} ${endpoint}: ${err.message}`,
        err,
        { method, url: endpoint, durationMs, requestId }
      );
    }
    throw err;
  }
}

/**
 * Binary HTTP client mirroring apiFetch's auth refresh, GET retries, timeout, and
 * structured ApiError handling while returning a typed Blob + Content-Disposition filename.
 */
export async function apiFetchBlob(
  endpoint: string,
  options: ApiFetchBlobOptions = {}
): Promise<PdfBlobResult> {
  const { fallbackFilename = "document.pdf", ...fetchOptions } = options;
  const { response, method, durationMs, requestId } = await apiFetchRaw(endpoint, {
    ...fetchOptions,
    headers: {
      Accept: "application/pdf, application/json",
      ...fetchOptions.headers,
    },
  });
  try {
    const blob = await response.blob();
    const contentType =
      response.headers.get("Content-Type") || blob.type || "application/pdf";
    const filename = extractFilenameFromContentDisposition(
      response.headers.get("Content-Disposition"),
      fallbackFilename
    );
    return { blob, filename, contentType };
  } catch (err: unknown) {
    if (err instanceof Error) {
      logger.error(
        "ApiClient",
        `Blob read failure for ${method} ${endpoint}: ${err.message}`,
        err,
        { method, url: endpoint, durationMs, requestId }
      );
    }
    throw err;
  }
}

/**
 * Authenticate or register a doctor using a Google ID token.
 */
export async function authenticateWithGoogle(
  credential: string,
  targetSlug?: string
): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>("/api/v1/auth/google", {
    method: "POST",
    body: JSON.stringify({
      credential,
      ...(targetSlug ? { target_slug: targetSlug } : {}),
    }),
  });
  clearLegacyAuthStorage();
  broadcastAuthSessionEvent("login", {
    actorId: data?.doctor?.id,
    userType: (data?.doctor as { user_type?: string } | undefined)?.user_type ?? "doctor",
  });
  return data;
}

export interface RegisterWithEmailPayload {
  email: string;
  password: string;
  fullName?: string;
  full_name?: string;
}

/**
 * Register a new doctor using email and password.
 * Supports either positional parameters (email, password, fullName) or an options object.
 */
export async function registerWithEmail(
  emailOrPayload: string | RegisterWithEmailPayload,
  password?: string,
  fullName?: string
): Promise<AuthResponse> {
  let emailValue = "";
  let passwordValue = "";
  let fullNameValue: string | undefined;

  if (typeof emailOrPayload === "object") {
    emailValue = emailOrPayload.email;
    passwordValue = emailOrPayload.password;
    fullNameValue = emailOrPayload.fullName || emailOrPayload.full_name;
  } else {
    emailValue = emailOrPayload;
    passwordValue = password || "";
    fullNameValue = fullName;
  }

  const data = await apiFetch<AuthResponse>("/api/v1/auth/register", {
    method: "POST",
    body: JSON.stringify({
      email: emailValue.trim().toLowerCase(),
      password: passwordValue,
      full_name: fullNameValue?.trim() || undefined,
    }),
  });
  clearLegacyAuthStorage();
  if (data?.doctor?.email_verified) {
    broadcastAuthSessionEvent("login", {
      actorId: data.doctor.id,
      userType: (data.doctor as { user_type?: string }).user_type ?? "doctor",
    });
  }
  return data;
}

export interface VerifyEmailPayload {
  email?: string;
  code?: string;
  token?: string;
}

/**
 * Verify doctor email address via 6-digit OTP code or URL token.
 * Supports verifyEmail(email, code) or verifyEmail({ email, code, token }).
 */
export async function verifyEmail(
  emailOrPayload: string | VerifyEmailPayload,
  code?: string
): Promise<AuthResponse> {
  let bodyPayload: VerifyEmailPayload;
  if (typeof emailOrPayload === "object") {
    bodyPayload = emailOrPayload;
  } else if (code !== undefined) {
    bodyPayload = {
      email: emailOrPayload.trim().toLowerCase(),
      code: code.trim(),
    };
  } else {
    bodyPayload = {
      code: emailOrPayload.trim(),
    };
  }

  const data = await apiFetch<AuthResponse>("/api/v1/auth/verify-email", {
    method: "POST",
    body: JSON.stringify(bodyPayload),
  });
  clearLegacyAuthStorage();
  broadcastAuthSessionEvent("login", {
    actorId: data?.doctor?.id,
    userType: (data?.doctor as { user_type?: string } | undefined)?.user_type ?? "doctor",
  });
  return data;
}

/**
 * Request a fresh verification code / email with 60s cooldown.
 */
export async function resendVerificationEmail(
  email: string
): Promise<{ message: string; email?: string }> {
  return apiFetch<{ message: string; email?: string }>("/api/v1/auth/resend-verification", {
    method: "POST",
    body: JSON.stringify({ email: email.trim().toLowerCase() }),
  });
}

export interface ForgotPasswordResponse {
  message: string;
}

export interface ResetPasswordPayload {
  new_password: string;
  email?: string;
  code?: string;
  token?: string;
}

/**
 * Request password reset OTP and magic link.
 */
export async function forgotPassword(email: string): Promise<ForgotPasswordResponse> {
  return apiFetch<ForgotPasswordResponse>("/api/v1/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify({ email: email.trim().toLowerCase() }),
  });
}

/**
 * Reset password using 6-digit OTP code or URL token.
 * Sets auth token in local storage / cookie on success.
 */
export async function resetPassword(
  params: ResetPasswordPayload
): Promise<AuthResponse> {
  const bodyPayload: Record<string, string> = {
    new_password: params.new_password,
  };
  if (params.email?.trim()) {
    bodyPayload.email = params.email.trim().toLowerCase();
  }
  if (params.code?.trim()) {
    bodyPayload.code = params.code.trim();
  }
  if (params.token?.trim()) {
    bodyPayload.token = params.token.trim();
  }

  const data = await apiFetch<AuthResponse>("/api/v1/auth/reset-password", {
    method: "POST",
    body: JSON.stringify(bodyPayload),
  });
  clearLegacyAuthStorage();
  broadcastAuthSessionEvent("login", {
    actorId: data?.doctor?.id,
    userType: (data?.doctor as { user_type?: string } | undefined)?.user_type ?? "doctor",
  });
  return data;
}

/**
 * Log in an existing doctor using email and password.
 */
export async function loginWithEmail(
  email: string,
  password: string,
  portalType?: "admin" | "staff",
  loginTab?: "staff" | "owner"
): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({
      email,
      password,
      portal_type: portalType,
      ...(loginTab ? { login_tab: loginTab } : {}),
    }),
  });
  clearLegacyAuthStorage();
  broadcastAuthSessionEvent("login", {
    actorId: data?.doctor?.id,
    userType: (data?.doctor as { user_type?: string } | undefined)?.user_type ?? "doctor",
  });
  return data;
}

/**
 * Fetch the currently authenticated doctor profile and tenant workspace.
 */
export async function getCurrentDoctor(
  token?: string,
  options: Pick<ApiFetchOptions, "silentAuth"> = {}
): Promise<DoctorMeResponse> {
  return apiFetch<DoctorMeResponse>("/api/v1/auth/me", {
    method: "GET",
    requireAuth: true,
    silentAuth: options.silentAuth,
    token,
  });
}

/**
 * Silent session probe for auth pages and bfcache restoration.
 * Returns null when unauthenticated without dispatching logout/session-expired events.
 */
export async function getOptionalCurrentDoctor(): Promise<DoctorMeResponse | null> {
  try {
    return await getCurrentDoctor(undefined, { silentAuth: true });
  } catch (err: unknown) {
    if (err instanceof SilentAuthError) {
      return null;
    }
    return null;
  }
}

export interface ChangePasswordPayload {
  new_password: string;
  current_password?: string;
}

export interface StaffCodeResetRequest {
  username: string;
  code: string;
  new_password: string;
}

export interface StaffCodeResetResponse {
  detail: string;
}

/**
 * Self-service password change for authenticated staff or doctors.
 * Clears must_change_password and notifies other tabs of the rotated session.
 */
export async function changePassword(
  payload: ChangePasswordPayload
): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>("/api/v1/auth/change-password", {
    method: "POST",
    requireAuth: true,
    body: JSON.stringify(payload),
  });
  clearLegacyAuthStorage();
  broadcastAuthSessionEvent("session_changed", {
    actorId: data?.doctor?.id,
    userType: (data?.doctor as { user_type?: string } | undefined)?.user_type ?? "doctor",
  });
  return data;
}

/**
 * Public self-service staff password setup/reset using clinic-issued 6-digit code.
 */
export async function resetStaffPasswordWithCode(
  payload: StaffCodeResetRequest
): Promise<StaffCodeResetResponse> {
  return apiFetch<StaffCodeResetResponse>("/api/v1/auth/staff/reset-password", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/**
 * Fetch detailed doctor profile with services settings.
 */
export async function getDoctorProfile(): Promise<DoctorProfileResponse> {
  return apiFetch<DoctorProfileResponse>("/api/v1/doctor/profile", {
    method: "GET",
    requireAuth: true,
  });
}

/**
 * Update practice profile, clinic details, and platform services.
 */
export async function updateDoctorProfile(
  payload: DoctorProfileUpdateRequest
): Promise<DoctorProfileResponse> {
  return apiFetch<DoctorProfileResponse>("/api/v1/doctor/profile", {
    method: "PUT",
    requireAuth: true,
    body: JSON.stringify(payload),
  });
}

/**
 * Retrieve clinic-centric settings shared across clinic owner and staff members.
 */
export async function getClinicSettings(): Promise<ClinicSettingsResponse> {
  return apiFetch<ClinicSettingsResponse>("/api/v1/doctor/clinic-settings", {
    method: "GET",
    requireAuth: true,
    cache: "no-store",
  });
}

/**
 * Update clinic-centric settings (owner only) without mutating doctor personal bio or onboarding.
 */
export async function updateClinicSettings(
  payload: ClinicSettingsUpdateRequest
): Promise<ClinicSettingsResponse> {
  return apiFetch<ClinicSettingsResponse>("/api/v1/doctor/clinic-settings", {
    method: "PUT",
    requireAuth: true,
    body: JSON.stringify(payload),
  });
}

/**
 * Upload a clinic logo image (returns URL without committing until clinic settings are saved).
 */
export async function uploadClinicLogo(
  file: File
): Promise<{ message: string; clinic_logo_url: string; storage_path?: string }> {
  const formData = new FormData();
  formData.append("file", file);

  return apiFetch<{ message: string; clinic_logo_url: string; storage_path?: string }>("/api/v1/doctor/clinic-logo", {
    method: "POST",
    requireAuth: true,
    body: formData,
  });
}

/**
 * Fetch public doctor and practice info for the patient-facing page.
 */
export async function getPublicDoctorProfile(
  slug: string
): Promise<PublicDoctorProfileResponse> {
  return apiFetch<PublicDoctorProfileResponse>(`/api/v1/public/tenants/${encodeURIComponent(slug)}`, {
    method: "GET",
    cache: "no-store",
  });
}

/**
 * Submit a real persisted appointment booking request on the public patient page.
 */
export async function bookPublicAppointment(
  slug: string,
  payload: AppointmentBookingPayload,
  idempotencyKey?: string
): Promise<PublicAppointmentResponse> {
  const headers: Record<string, string> = {};
  if (idempotencyKey) {
    headers["Idempotency-Key"] = idempotencyKey;
  }
  return apiFetch<PublicAppointmentResponse>(`/api/v1/public/tenants/${encodeURIComponent(slug)}/appointments`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
}

/**
 * Upload a lab report from the patient page.
 */
export async function uploadPublicReport(
  slug: string,
  payload: ReportUploadPayload
): Promise<PublicReportResponse> {
  return apiFetch<PublicReportResponse>(`/api/v1/public/tenants/${encodeURIComponent(slug)}/reports`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/**
 * Order medicines from the patient page.
 */
export async function orderPublicMedicine(
  slug: string,
  payload: MedicineOrderPayload
): Promise<PublicMedicineOrderResponse> {
  return apiFetch<PublicMedicineOrderResponse>(`/api/v1/public/tenants/${encodeURIComponent(slug)}/medicine-orders`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

// ==========================================
// Schedule Management API (Phase 5)
// ==========================================

/**
 * Create one or more schedule entries (working hours, leave, holiday, block) for the authenticated doctor.
 */
export async function createDoctorSchedule(
  payload: ScheduleCreatePayload
): Promise<ScheduleEntry>;
export async function createDoctorSchedule(
  payload: ScheduleCreatePayload[]
): Promise<ScheduleEntry[]>;
export async function createDoctorSchedule(
  payload: ScheduleCreatePayload | ScheduleCreatePayload[]
): Promise<ScheduleEntry | ScheduleEntry[]> {
  return apiFetch<ScheduleEntry | ScheduleEntry[]>("/api/v1/doctor/schedule", {
    method: "POST",
    requireAuth: true,
    body: JSON.stringify(payload),
  });
}

/**
 * Retrieve paginated schedule entries for the authenticated doctor.
 * Supports date range filtering (from, to) and pagination.
 */
export async function getDoctorSchedule(
  fromOrFilters?: string | ScheduleFilterParams,
  to?: string,
  page?: number,
  pageSize?: number
): Promise<ScheduleListResponse> {
  const params = new URLSearchParams();
  if (typeof fromOrFilters === "object" && fromOrFilters !== null) {
    if (fromOrFilters.from) params.set("from", fromOrFilters.from);
    if (fromOrFilters.to) params.set("to", fromOrFilters.to);
    if (fromOrFilters.page) params.set("page", String(fromOrFilters.page));
    if (fromOrFilters.page_size) params.set("page_size", String(fromOrFilters.page_size));
  } else {
    if (fromOrFilters) params.set("from", fromOrFilters);
    if (to) params.set("to", to);
    if (page) params.set("page", String(page));
    if (pageSize) params.set("page_size", String(pageSize));
  }

  const queryStr = params.toString() ? `?${params.toString()}` : "";
  return apiFetch<ScheduleListResponse>(`/api/v1/doctor/schedule${queryStr}`, {
    method: "GET",
    requireAuth: true,
  });
}

/**
 * Delete a specific schedule entry by ID for the authenticated doctor.
 */
export async function deleteDoctorSchedule(id: string): Promise<void> {
  return apiFetch<void>(`/api/v1/doctor/schedule/${encodeURIComponent(id)}`, {
    method: "DELETE",
    requireAuth: true,
  });
}

/**
 * Generate available 30-minute booking slots for the authenticated doctor practice or specific practitioner on a specific date.
 */
export async function getDoctorAvailableSlots(
  date: string,
  staffId?: string | null
): Promise<AvailableSlot[]> {
  const params = new URLSearchParams({ date });
  if (staffId) params.set("staff_id", staffId);
  return apiFetch<AvailableSlot[]>(`/api/v1/doctor/available-slots?${params.toString()}`, {
    method: "GET",
    requireAuth: true,
  });
}

/**
 * Retrieve public available booking slots for a tenant practice by slug on a specific date, optionally for a specific practitioner.
 */
export async function getPublicAvailableSlots(
  slug: string,
  date: string,
  staffId?: string | null
): Promise<AvailableSlot[]> {
  const params = new URLSearchParams({ date });
  if (staffId) params.set("staff_id", staffId);
  return apiFetch<AvailableSlot[]>(
    `/api/v1/public/tenants/${encodeURIComponent(slug)}/available-slots?${params.toString()}`,
    {
      method: "GET",
    }
  );
}

/**
 * Retrieve clinic practitioners (active Staff Doctors/Specialists) for the authenticated clinic.
 */
export async function getClinicPractitioners(): Promise<Practitioner[]> {
  return apiFetch<Practitioner[]>("/api/v1/doctor/practitioners", {
    method: "GET",
    requireAuth: true,
  });
}

/**
 * Retrieve public clinic practitioners (Doctors & Specialists) for patient appointment booking.
 */
export async function getPublicPractitioners(slug: string): Promise<Practitioner[]> {
  return apiFetch<Practitioner[]>(
    `/api/v1/public/tenants/${encodeURIComponent(slug)}/practitioners`,
    {
      method: "GET",
    }
  );
}

/**
 * Retrieve recurring working hours and shifts for the authenticated doctor.
 */
export async function getDoctorWorkingHours(): Promise<DoctorWorkingHoursResponse> {
  return apiFetch<DoctorWorkingHoursResponse>("/api/v1/doctor/working-hours", {
    method: "GET",
    requireAuth: true,
  });
}

/**
 * Update recurring shift schedule and closed days for the authenticated doctor.
 */
export async function updateDoctorWorkingHours(
  payload: DoctorWorkingHoursUpdatePayload
): Promise<DoctorWorkingHoursResponse> {
  return apiFetch<DoctorWorkingHoursResponse>("/api/v1/doctor/working-hours", {
    method: "PUT",
    requireAuth: true,
    body: JSON.stringify(payload),
  });
}

// ==========================================
// Appointment Management API (Phase 5)
// ==========================================

/**
 * Create a new appointment for the authenticated doctor.
 */
export async function createAppointment(
  payload: AppointmentCreatePayload
): Promise<AppointmentEntry> {
  return apiFetch<AppointmentEntry>("/api/v1/doctor/appointments", {
    method: "POST",
    requireAuth: true,
    body: JSON.stringify(payload),
  });
}

/**
 * List appointments for the authenticated doctor with pagination and optional filters.
 */
export async function getDoctorAppointments(
  filters?: AppointmentFilterParams
): Promise<AppointmentListResponse> {
  const params = new URLSearchParams();
  if (filters?.status) params.set("status", filters.status);
  if (filters?.staff_id) params.set("staff_id", filters.staff_id);
  if (filters?.from) params.set("from", filters.from);
  if (filters?.to) params.set("to", filters.to);
  if (filters?.page) params.set("page", String(filters.page));
  if (filters?.page_size) params.set("page_size", String(filters.page_size));
  if (filters?.cursor) params.set("cursor", filters.cursor);

  const queryStr = params.toString() ? `?${params.toString()}` : "";
  return apiFetch<AppointmentListResponse>(`/api/v1/doctor/appointments${queryStr}`, {
    method: "GET",
    requireAuth: true,
  });
}

/**
 * Retrieve a single appointment by ID for the authenticated doctor.
 */
export async function getAppointment(id: string): Promise<AppointmentEntry> {
  return apiFetch<AppointmentEntry>(`/api/v1/doctor/appointments/${encodeURIComponent(id)}`, {
    method: "GET",
    requireAuth: true,
  });
}

/**
 * Cancel an existing BOOKED appointment.
 */
export async function cancelAppointment(id: string, reason?: string): Promise<AppointmentEntry> {
  return apiFetch<AppointmentEntry>(`/api/v1/doctor/appointments/${encodeURIComponent(id)}/cancel`, {
    method: "POST",
    requireAuth: true,
  });
}

/**
 * Complete an existing BOOKED appointment.
 */
export async function completeAppointment(id: string): Promise<AppointmentEntry> {
  return apiFetch<AppointmentEntry>(`/api/v1/doctor/appointments/${encodeURIComponent(id)}/complete`, {
    method: "POST",
    requireAuth: true,
  });
}

/**
 * Reschedule an existing BOOKED appointment to a new date and time slot.
 */
export async function rescheduleAppointment(
  id: string,
  payload: AppointmentReschedulePayload
): Promise<AppointmentEntry> {
  return apiFetch<AppointmentEntry>(`/api/v1/doctor/appointments/${encodeURIComponent(id)}`, {
    method: "PATCH",
    requireAuth: true,
    body: JSON.stringify(payload),
  });
}

// ==========================================
// Calendar Aggregator API (Phase 5)
// ==========================================

/**
 * Retrieve unified operational calendar for the authenticated doctor,
 * aggregating working hours, available slots, bookings, leave, holidays, and blocks.
 */
export async function getDoctorCalendar(
  from: string,
  to: string,
  staffId?: string | null
): Promise<DoctorCalendarResponse> {
  const params = new URLSearchParams({
    from,
    to,
  });
  if (staffId && staffId !== "ALL") {
    params.set("staff_id", staffId);
  }

  return apiFetch<DoctorCalendarResponse>(`/api/v1/doctor/calendar?${params.toString()}`, {
    method: "GET",
    requireAuth: true,
  });
}

export interface AppPreviewResponse {
  app_name: string;
  package_name: string;
  has_custom_icon: boolean;
  app_icon_url?: string | null;
  latest_apk?: AppBuildStatusResponse | null;
  builds_enabled?: boolean;
}

export type AppBuildStatus = "preparing" | "queued" | "compiling" | "completed" | "failed";

export interface AppBuildStartResponse {
  message: string;
  task_id: string;
  status: AppBuildStatus;
  app_name: string;
  package_name: string;
}

export interface AppBuildStatusResponse {
  task_id: string;
  status: AppBuildStatus;
  progress: number;
  app_name: string;
  package_name: string;
  apk_filename?: string;
  file_size?: number;
  error?: string;
}

/**
 * Fetch Android app branding preview (clinic name & package name).
 */
export async function getAppPreview(): Promise<AppPreviewResponse> {
  return apiFetch<AppPreviewResponse>("/api/v1/doctor/app/preview", {
    method: "GET",
    requireAuth: true,
  });
}

/**
 * Upload a custom app launcher icon for the doctor's Android app.
 */
export async function uploadAppIcon(file: File): Promise<{ message: string; app_icon_url: string }> {
  const formData = new FormData();
  formData.append("file", file);

  return apiFetch<{ message: string; app_icon_url: string }>("/api/v1/doctor/app/icon", {
    method: "POST",
    requireAuth: true,
    body: formData,
  });
}

/**
 * Upload a custom profile avatar image for the doctor.
 */
export async function uploadDoctorAvatar(file: File): Promise<{ message: string; avatar_url: string }> {
  const formData = new FormData();
  formData.append("file", file);

  return apiFetch<{ message: string; avatar_url: string }>("/api/v1/doctor/avatar", {
    method: "POST",
    requireAuth: true,
    body: formData,
  });
}

/**
 * Upload a personal profile image for the authenticated user (staff or clinic admin).
 */
export async function uploadMyAvatar(file: File): Promise<{ message: string; avatar_url: string }> {
  const formData = new FormData();
  formData.append("file", file);

  return apiFetch<{ message: string; avatar_url: string }>("/api/v1/auth/avatar", {
    method: "POST",
    requireAuth: true,
    body: formData,
  });
}

/**
 * Remove the personal profile image for the authenticated user (staff or clinic admin).
 */
export async function removeMyAvatar(): Promise<{ message: string; avatar_url: string | null }> {
  return apiFetch<{ message: string; avatar_url: string | null }>("/api/v1/auth/avatar", {
    method: "DELETE",
    requireAuth: true,
  });
}

/**
 * Trigger background build of doctor's native Android app APK.
 */
export async function triggerAppBuild(): Promise<AppBuildStartResponse> {
  return apiFetch<AppBuildStartResponse>("/api/v1/doctor/app/build", {
    method: "POST",
    requireAuth: true,
  });
}

/**
 * Check compilation and packaging status of doctor's Android app.
 */
export async function getAppBuildStatus(taskId: string): Promise<AppBuildStatusResponse> {
  return apiFetch<AppBuildStatusResponse>(`/api/v1/doctor/app/build/${encodeURIComponent(taskId)}/status`, {
    method: "GET",
    requireAuth: true,
  });
}

/**
 * Get direct download URL for the built Android APK.
 */
export function getAppDownloadUrl(taskId: string): string {
  return `${API_URL}/api/v1/doctor/app/download/${encodeURIComponent(taskId)}`;
}

/**
 * Fetch raw compilation logs for an APK build.
 */
export async function getAppBuildLogs(taskId: string): Promise<{ task_id: string; logs: string }> {
  return apiFetch<{ task_id: string; logs: string }>(`/api/v1/doctor/app/build/${encodeURIComponent(taskId)}/logs`, {
    method: "GET",
    requireAuth: true,
  });
}



// ==========================================
// Manage Staff (Roster & Personnel Directory)
// ==========================================

export interface StaffMember {
  id: string;
  doctor_id: string;
  full_name: string;
  username?: string | null;
  email?: string | null;
  phone?: string | null;
  role: string;
  speciality?: string | null;
  qualification?: string | null;
  registration_number?: string | null;
  department: string;
  employment_type: string;
  status: string;
  joining_date: string;
  base_salary_paise?: number | null;
  emergency_contact?: string | null;
  notes?: string | null;
  can_login?: boolean;
  can_manage_inventory?: boolean;
  has_password?: boolean;
  must_change_password?: boolean;
  last_login_at?: string | null;
  token_version?: number;
  created_at: string;
  updated_at: string;
}

export interface StaffMemberCreatePayload {
  full_name: string;
  username?: string;
  email?: string | null;
  phone?: string | null;
  role: string;
  speciality?: string;
  qualification?: string | null;
  registration_number?: string | null;
  department?: string;
  employment_type?: string;
  status?: string;
  joining_date?: string;
  base_salary_paise: number;
  emergency_contact?: string | null;
  notes?: string | null;
  can_login?: boolean;
  can_manage_inventory?: boolean;
}

export const DOCTOR_ROLE_KEYWORDS = [
  "doctor",
  "physician",
  "specialist",
  "consultant",
  "surgeon",
  "pediatrician",
  "cardiologist",
  "dermatologist",
  "gynecologist",
  "orthopedic",
  "neurologist",
  "dentist",
  "practitioner",
  "resident",
  "fellow",
] as const;

export const NON_DOCTOR_ROLE_KEYWORDS = [
  "assistant",
  "technician",
  "nurse",
  "receptionist",
  "pharmacist",
  "billing",
  "admin",
  "clerk",
  "attendant",
] as const;

/**
 * Canonical practitioner classifier matching backend is_doctor_role() in app.models.staff.
 * Returns true if the role string represents a medical doctor/practitioner.
 * Excludes support personnel (nurses, assistants, technicians, etc.) even if their role
 * contains clinical keywords.
 */
export function isDoctorRole(role?: string | null): boolean {
  if (!role) return false;
  const r = role.trim().toLowerCase();
  if (NON_DOCTOR_ROLE_KEYWORDS.some((kw) => r.includes(kw))) {
    return false;
  }
  return DOCTOR_ROLE_KEYWORDS.some((kw) => r.includes(kw));
}

export interface StaffMemberUpdatePayload {
  full_name?: string;
  username?: string;
  email?: string | null;
  phone?: string | null;
  role?: string;
  speciality?: string | null;
  qualification?: string | null;
  registration_number?: string | null;
  department?: string;
  employment_type?: string;
  status?: string;
  joining_date?: string;
  base_salary_paise?: number | null;
  emergency_contact?: string | null;
  notes?: string | null;
  can_login?: boolean;
  can_manage_inventory?: boolean;
}

export type StaffCreateInput = StaffMemberCreatePayload;
export type StaffUpdateInput = StaffMemberUpdatePayload;

export interface StaffResetCodeResponse {
  code: string;
  expires_at: number;
  step_seconds: number;
}

export async function listStaff(params?: {
  department?: string;
  role?: string;
  status?: string;
  search?: string;
}): Promise<StaffMember[]> {
  const query = new URLSearchParams();
  if (params?.department) query.set("department", params.department);
  if (params?.role) query.set("role", params.role);
  if (params?.status) query.set("status", params.status);
  if (params?.search) query.set("search", params.search);
  const qs = query.toString();
  return apiFetch<StaffMember[]>(`/api/v1/staff${qs ? `?${qs}` : ""}`, {
    method: "GET",
    requireAuth: true,
  });
}

export async function createStaffMember(payload: StaffMemberCreatePayload): Promise<StaffMember> {
  return apiFetch<StaffMember>("/api/v1/staff", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    requireAuth: true,
  });
}

export async function updateStaffMember(
  staffId: string,
  payload: StaffMemberUpdatePayload
): Promise<StaffMember> {
  return apiFetch<StaffMember>(`/api/v1/staff/${encodeURIComponent(staffId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    requireAuth: true,
  });
}

export async function getStaffResetCode(staffId: string): Promise<StaffResetCodeResponse> {
  return apiFetch<StaffResetCodeResponse>(`/api/v1/staff/${encodeURIComponent(staffId)}/reset-code`, {
    method: "GET",
    requireAuth: true,
  });
}

export async function suggestStaffUsername(
  fullName: string,
  excludeStaffId?: string
): Promise<{ username: string }> {
  const query = new URLSearchParams();
  query.set("full_name", fullName);
  if (excludeStaffId) query.set("exclude_staff_id", excludeStaffId);
  return apiFetch<{ username: string }>(`/api/v1/staff/suggest-username?${query.toString()}`, {
    method: "GET",
    requireAuth: true,
  });
}

export async function deleteStaffMember(staffId: string): Promise<void> {
  return apiFetch<void>(`/api/v1/staff/${encodeURIComponent(staffId)}`, {
    method: "DELETE",
    requireAuth: true,
  });
}

// ==========================================
// Subdomain Branding, Handoff, Owner Portal & Slug Lifecycle
// ==========================================

export interface PublicTenantBrandingResponse {
  slug: string;
  status: "active" | "suspended";
  clinic_name?: string | null;
  clinic_logo_url?: string | null;
  clinic_phone?: string | null;
}

export async function getPublicTenantBranding(): Promise<PublicTenantBrandingResponse> {
  return apiFetch<PublicTenantBrandingResponse>("/api/v1/public/tenant-branding", {
    method: "GET",
  });
}

export interface AuthHandoffCreateResponse {
  code: string;
  redirect_url: string;
  expires_in: number;
}

export async function createAuthHandoff(
  targetScope: "tenant" | "owner_portal" = "tenant"
): Promise<AuthHandoffCreateResponse> {
  return apiFetch<AuthHandoffCreateResponse>("/api/v1/auth/handoff", {
    method: "POST",
    requireAuth: true,
    body: JSON.stringify({ target_scope: targetScope }),
  });
}

export async function redeemAuthHandoff(code: string): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>("/api/v1/auth/handoff/redeem", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
  clearLegacyAuthStorage();
  broadcastAuthSessionEvent("login", {
    actorId: data?.doctor?.id,
    userType: (data?.doctor as { user_type?: string } | undefined)?.user_type ?? "doctor",
  });
  return data;
}

export interface OwnerPortalKpis {
  appointments_today: number;
  appointments_7d: number;
  appointments_30d: number;
  booked_30d: number;
  completed_30d: number;
  cancelled_30d: number;
  completion_rate_30d: number;
  active_staff_count: number;
  active_doctors_count: number;
  staff_utilisation_30d: number;
}

export interface OwnerClinicProfileSummary {
  tenant_id: string;
  clinic_name?: string | null;
  location?: string | null;
  clinic_phone?: string | null;
  clinic_logo_url?: string | null;
  slug: string;
  clinic_url?: string | null;
}

export interface OwnerPortalResponse {
  status: "pending" | "active" | "suspended" | "deleted";
  onboarding_completed: boolean;
  suggested_slugs: string[];
  clinic: OwnerClinicProfileSummary;
  services: OwnerServicesFlags;
  kpis: OwnerPortalKpis;
}

export interface OwnerOnboardingPayload {
  clinic_name: string;
  location: string;
  clinic_phone: string;
  slug: string;
}

export interface OwnerOnboardingResponse {
  tenant_id: string;
  status: "active";
  clinic_name: string;
  location: string;
  clinic_phone: string;
  slug: string;
  clinic_url: string;
}

export interface OwnerServicesUpdatePayload {
  service_appointment?: boolean;
  service_video_consultation?: boolean;
  service_medicine_inventory?: boolean;
  service_lab_reports?: boolean;
}

export interface OwnerServicesFlags {
  service_appointment: boolean;
  service_video_consultation: boolean;
  service_medicine_inventory: boolean;
  service_lab_reports: boolean;
}

export interface OwnerStatusUpdatePayload {
  status: "active" | "suspended" | "deleted";
  reason?: string;
}

export interface OwnerStatusUpdateResponse {
  tenant_id: string;
  status: "pending" | "active" | "suspended" | "deleted";
  slug: string;
  hold_expires_at?: string | null;
}

export async function getOwnerPortal(): Promise<OwnerPortalResponse> {
  return apiFetch<OwnerPortalResponse>("/api/v1/owner/portal", {
    method: "GET",
    requireAuth: true,
  });
}

export async function submitOwnerOnboarding(
  payload: OwnerOnboardingPayload,
  method: "POST" | "PATCH" = "POST"
): Promise<OwnerOnboardingResponse> {
  return apiFetch<OwnerOnboardingResponse>("/api/v1/owner/onboarding", {
    method,
    requireAuth: true,
    body: JSON.stringify(payload),
  });
}

export async function updateOwnerServices(
  payload: OwnerServicesUpdatePayload
): Promise<OwnerServicesFlags> {
  return apiFetch<OwnerServicesFlags>("/api/v1/owner/services", {
    method: "PATCH",
    requireAuth: true,
    body: JSON.stringify(payload),
  });
}

export async function updateOwnerClinicStatus(
  payload: OwnerStatusUpdatePayload
): Promise<OwnerStatusUpdateResponse> {
  return apiFetch<OwnerStatusUpdateResponse>("/api/v1/owner/status", {
    method: "POST",
    requireAuth: true,
    body: JSON.stringify(payload),
  });
}

export interface SlugAvailabilityResponse {
  available: boolean;
  normalized_slug: string;
  reason?: string | null;
  suggestions: string[];
  affected_staff_count: number;
  has_android_build: boolean;
}

export interface StaffUsernameRewriteItem {
  staff_id: string;
  full_name: string;
  old_username?: string | null;
  new_username?: string | null;
}

export interface SlugRenameResponse {
  old_slug: string;
  new_slug: string;
  new_url: string;
  redirect_expires_at: string;
  affected_staff_count: number;
  has_android_build: boolean;
  staff_rewrites: StaffUsernameRewriteItem[];
  staff_instructions: string;
}

export interface AuditEventItem {
  id: string;
  tenant_id: string;
  actor_type: string;
  actor_id?: string | null;
  action: string;
  ip?: string | null;
  user_agent?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
}

export interface AuditEventsListResponse {
  items: AuditEventItem[];
  total: number;
  page: number;
  page_size: number;
}

export interface AuditEventsQuery {
  page?: number;
  page_size?: number;
  from_date?: string;
  to_date?: string;
  actor_type?: string;
  actor_id?: string;
  action?: string;
}

export async function checkTenantSlugAvailability(
  slug: string
): Promise<SlugAvailabilityResponse> {
  const qs = new URLSearchParams({ slug });
  return apiFetch<SlugAvailabilityResponse>(
    `/api/v1/tenant/slug-availability?${qs.toString()}`,
    {
      method: "GET",
      requireAuth: true,
    }
  );
}

export async function renameTenantSlug(slug: string): Promise<SlugRenameResponse> {
  return apiFetch<SlugRenameResponse>("/api/v1/tenant/slug", {
    method: "PATCH",
    requireAuth: true,
    body: JSON.stringify({ slug }),
  });
}

export async function getTenantAuditEvents(
  params: AuditEventsQuery = {}
): Promise<AuditEventsListResponse> {
  const qs = new URLSearchParams();
  if (params.page) qs.set("page", String(params.page));
  if (params.page_size) qs.set("page_size", String(params.page_size));
  if (params.from_date) qs.set("from_date", params.from_date);
  if (params.to_date) qs.set("to_date", params.to_date);
  if (params.actor_type) qs.set("actor_type", params.actor_type);
  if (params.actor_id) qs.set("actor_id", params.actor_id);
  if (params.action) qs.set("action", params.action);
  const query = qs.toString();
  return apiFetch<AuditEventsListResponse>(
    `/api/v1/tenant/audit-events${query ? `?${query}` : ""}`,
    {
      method: "GET",
      requireAuth: true,
    }
  );
}

// ==========================================
// Clinic Inventory Management & Global Catalogue
// ==========================================

export type InventoryCategory =
  | "Medicines"
  | "Medical Consumables"
  | "Procedure Supplies"
  | "Lab Supplies"
  | "General Supplies";

export type InventoryUnit =
  | "Piece"
  | "Box"
  | "Strip"
  | "Bottle"
  | "Pack"
  | "Vial"
  | "Tube"
  | "ml"
  | "Litre"
  | "Pair"
  | "Roll";

export type InventoryTransactionType =
  | "OPENING_STOCK"
  | "STOCK_RECEIVED"
  | "STOCK_DISPATCHED"
  | "STOCK_ADJUSTMENT"
  | "DAMAGED_STOCK"
  | "EXPIRED_STOCK"
  | "STOCK_RETURN";

export type InventoryTransactionReversalStatus =
  | "ACTIVE"
  | "PARTIALLY_REVERSED"
  | "REVERSED";

export type InventoryReceiveType = "OPENING_STOCK" | "STOCK_RECEIVED";

export type InventoryAdjustType =
  | "STOCK_ADJUSTMENT"
  | "DAMAGED_STOCK"
  | "EXPIRED_STOCK"
  | "STOCK_RETURN";

export type InventoryStockStatus = "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK";

export type InventoryTransactionDirectionFilter =
  | "all"
  | "dispatched"
  | "added"
  | "returns"
  | "adjustments";

export interface InventoryCatalogueItem {
  id: string;
  catalogue_code: string;
  name: string;
  category: InventoryCategory;
  default_unit: InventoryUnit;
  brand?: string | null;
  generic_name?: string | null;
  composition?: string | null;
  strength?: string | null;
  formulation?: string | null;
  synonyms?: string[] | null;
  is_expiry_controlled: boolean;
  description?: string | null;
  already_added: boolean;
  existing_item_id?: string | null;
}

export interface InventoryCatalogueListResponse {
  items: InventoryCatalogueItem[];
  total: number;
  page: number;
  page_size: number;
}

export interface InventoryBatch {
  id: string;
  item_id: string;
  batch_number?: string | null;
  expiry_date?: string | null;
  purchase_price_paise: number;
  supplier?: string | null;
  invoice_number?: string | null;
  initial_quantity: string | number;
  remaining_quantity: string | number;
  received_at: string;
  is_expired: boolean;
  is_expiring_soon: boolean;
  created_at: string;
  updated_at: string;
}

export interface InventoryBatchListResponse {
  items: InventoryBatch[];
  total: number;
}

export interface InventoryItem {
  id: string;
  doctor_id: string;
  tenant_id: string;
  catalogue_item_id?: string | null;
  name: string;
  category: InventoryCategory;
  unit: InventoryUnit;
  brand?: string | null;
  sku?: string | null;
  min_stock_threshold: string | number;
  is_expiry_controlled: boolean;
  description?: string | null;
  generic_name?: string | null;
  composition?: string | null;
  strength?: string | null;
  formulation?: string | null;
  is_active: boolean;
  usable_quantity: string | number;
  expired_quantity: string | number;
  total_quantity: string | number;
  expiring_soon_quantity: string | number;
  stock_status: InventoryStockStatus;
  nearest_expiry_date?: string | null;
  batch_count: number;
  transaction_count: number;
  created_at: string;
  updated_at: string;
}

export interface InventoryItemDetail extends InventoryItem {
  batches: InventoryBatch[];
}

export interface InventoryItemListResponse {
  items: InventoryItem[];
  total: number;
  page: number;
  page_size: number;
}

export interface InventorySummaryResponse {
  total_items: number;
  inactive_items: number;
  total_available_stock: string | number;
  total_expired_stock: string | number;
  in_stock_count: number;
  low_stock_count: number;
  out_of_stock_count: number;
  expiring_soon_count: number;
}

export interface InventoryItemCreatePayload {
  catalogue_item_id?: string | null;
  name: string;
  category: InventoryCategory;
  unit: InventoryUnit;
  brand?: string | null;
  sku?: string | null;
  min_stock_threshold?: string | number;
  is_expiry_controlled?: boolean;
  description?: string | null;
  generic_name?: string | null;
  composition?: string | null;
  strength?: string | null;
  formulation?: string | null;
}

export interface InventoryItemUpdatePayload {
  name?: string;
  category?: InventoryCategory;
  unit?: InventoryUnit;
  brand?: string | null;
  sku?: string | null;
  min_stock_threshold?: string | number;
  is_expiry_controlled?: boolean;
  description?: string | null;
  generic_name?: string | null;
  composition?: string | null;
  strength?: string | null;
  formulation?: string | null;
  is_active?: boolean;
}

export interface InventoryStockReceivePayload {
  item_id: string;
  transaction_type?: InventoryReceiveType;
  quantity: string | number;
  purchase_price_paise?: number;
  expiry_date?: string | null;
  received_date?: string | null;
  batch_number?: string | null;
  supplier?: string | null;
  invoice_number?: string | null;
  reason?: string | null;
  notes?: string | null;
}

export interface InventoryStockAdjustPayload {
  item_id: string;
  batch_id?: string | null;
  transaction_type: InventoryAdjustType;
  quantity_delta: string | number;
  reason: string;
  reference_number?: string | null;
}

export interface InventoryTransaction {
  id: string;
  item_id: string;
  item_name?: string | null;
  item_unit?: string | null;
  batch_id: string;
  batch_number?: string | null;
  expiry_date?: string | null;
  transaction_type: InventoryTransactionType;
  quantity_delta: string | number;
  balance_after_batch: string | number;
  unit_price_paise?: number | null;
  reason?: string | null;
  reference_number?: string | null;
  dispatch_group_id?: string | null;
  parent_transaction_id?: string | null;
  performed_by_type: string;
  performed_by_id: string;
  performed_by_name: string;
  performed_by_role?: string | null;
  reversed_quantity?: string | number;
  net_quantity_delta?: string | number | null;
  reversal_status?: InventoryTransactionReversalStatus | null;
  child_reversal_ids?: string[];
  created_at: string;
}

export interface InventoryTransactionListResponse {
  items: InventoryTransaction[];
  total: number;
  page: number;
  page_size: number;
}

export interface InventoryStockMutationResponse {
  item: InventoryItem;
  batch: InventoryBatch;
  transaction: InventoryTransaction;
}

export interface InventoryDispatchLinePayload {
  item_id: string;
  quantity: string | number;
}

export interface InventoryDispatchPayload {
  items: InventoryDispatchLinePayload[];
  reference_number?: string | null;
  reason?: string | null;
  notes?: string | null;
}

export interface InventoryDispatchResponse {
  dispatch_group_id: string;
  items: InventoryItem[];
  transactions: InventoryTransaction[];
}

export interface InventoryTransactionReversePayload {
  return_quantity?: string | number | null;
  reason: string;
}

export interface InventoryTransactionReverseResponse {
  item: InventoryItem;
  batch: InventoryBatch;
  reversal_transaction: InventoryTransaction;
  original_transaction: InventoryTransaction;
}

export interface InventoryBatchUpdatePayload {
  batch_number?: string | null;
  expiry_date?: string | null;
  purchase_price_paise?: number;
  supplier?: string | null;
  invoice_number?: string | null;
  initial_quantity?: string | number;
  received_date?: string;
}

export interface InventoryBatchMutationResponse {
  item: InventoryItem;
  batch: InventoryBatch;
}

export function hasInventoryAccess(
  doctor?: Pick<DoctorMeResponse, "user_type" | "can_manage_inventory" | "scope"> | null
): boolean {
  if (!doctor) return false;
  if (doctor.scope === "owner_portal") return false;
  return doctor.user_type !== "staff" || Boolean(doctor.can_manage_inventory);
}

/** Return true when the role string represents a pharmacist. */
export function isPharmacistRole(role?: string | null): boolean {
  if (!role) return false;
  return role.trim().toLowerCase().includes("pharmacist");
}

/** Return true only for a tenant-scoped clinic owner (not staff or owner_portal). */
export function isInventoryOwner(
  doctor?: Pick<DoctorMeResponse, "user_type" | "scope"> | null
): boolean {
  if (!doctor) return false;
  if (doctor.scope === "owner_portal") return false;
  return doctor.user_type === "doctor";
}

/** Return true for a tenant-scoped clinic owner or an active permitted Pharmacist staff member. */
export function canDispatchInventory(
  doctor?: Pick<
    DoctorMeResponse,
    "user_type" | "can_manage_inventory" | "scope" | "role"
  > | null
): boolean {
  if (!hasInventoryAccess(doctor)) return false;
  if (isInventoryOwner(doctor)) return true;
  return isPharmacistRole(doctor?.role);
}

// =========================================================================
// EMR ROLE & PERMISSION HELPERS (mirrors backend/app/models/staff.py)
// =========================================================================

export const EMR_TRIAGE_ROLE_KEYWORDS = [
  "receptionist",
  "front desk",
  "nurse",
  "nursing",
  "medical assistant",
  "triage",
] as const;

export const LAB_TECH_ROLE_KEYWORDS = [
  "lab technician",
  "lab tech",
  "laboratory",
  "pathology",
  "pathologist assistant",
  "diagnostic",
  "phlebotomist",
  "radiographer",
  "x-ray technician",
] as const;

/** Return true if the role string represents laboratory/diagnostics staff. */
export function isLabTechRole(role?: string | null): boolean {
  if (!role || isDoctorRole(role) || isPharmacistRole(role)) return false;
  const r = role.trim().toLowerCase();
  return LAB_TECH_ROLE_KEYWORDS.some((kw) => r.includes(kw));
}

/** Return true if the role string represents EMR triage/front-desk/nursing staff. */
export function isEmrTriageRole(role?: string | null): boolean {
  if (
    !role ||
    isDoctorRole(role) ||
    isPharmacistRole(role) ||
    isLabTechRole(role)
  ) {
    return false;
  }
  const r = role.trim().toLowerCase();
  return EMR_TRIAGE_ROLE_KEYWORDS.some((kw) => r.includes(kw));
}

function isTenantScopedActor(
  doctor?: Pick<DoctorMeResponse, "scope"> | null
): boolean {
  return Boolean(doctor && doctor.scope !== "owner_portal");
}

/** Return true only for a tenant-scoped clinic owner (full Patients directory access). */
export function canAccessPatientsDirectory(
  doctor?: Pick<DoctorMeResponse, "user_type" | "scope"> | null
): boolean {
  if (!isTenantScopedActor(doctor)) return false;
  return doctor?.user_type === "doctor";
}

/** Return true for tenant-scoped clinic owner or active staff doctor. */
export function canWriteEmrClinical(
  doctor?: Pick<DoctorMeResponse, "user_type" | "scope" | "role"> | null
): boolean {
  if (!isTenantScopedActor(doctor)) return false;
  if (doctor?.user_type === "doctor") return true;
  return doctor?.user_type === "staff" && isDoctorRole(doctor.role);
}

/** Return true for tenant-scoped owner, staff doctor, or triage (receptionist/nurse). */
export function canUseEmrTriage(
  doctor?: Pick<DoctorMeResponse, "user_type" | "scope" | "role"> | null
): boolean {
  if (canWriteEmrClinical(doctor)) return true;
  if (!isTenantScopedActor(doctor)) return false;
  return doctor?.user_type === "staff" && isEmrTriageRole(doctor.role);
}

/** Return true for tenant-scoped owner, staff doctor, triage, or lab technician. */
export function canUploadEmrAttachments(
  doctor?: Pick<DoctorMeResponse, "user_type" | "scope" | "role"> | null
): boolean {
  if (canUseEmrTriage(doctor)) return true;
  if (!isTenantScopedActor(doctor)) return false;
  return doctor?.user_type === "staff" && isLabTechRole(doctor.role);
}

export type EmrAttachmentCategory =
  | "LAB_REPORT"
  | "SCAN_IMAGING"
  | "OLD_PRESCRIPTION"
  | "DISCHARGE_SUMMARY"
  | "OTHER";

export interface EmrAttachmentItem {
  id: string;
  encounter_id: string;
  patient_id: string;
  category: EmrAttachmentCategory;
  title?: string | null;
  original_filename?: string | null;
  mime_type?: string | null;
  file_size_bytes?: number | null;
  uploaded_by_id?: string | null;
  uploaded_by_role?: string | null;
  created_at: string;
  can_download: boolean;
  can_delete: boolean;
}

export interface EmrAttachmentListResponse {
  items: EmrAttachmentItem[];
  total: number;
  max_attachments: number;
}

export interface EmrAttachmentDeleteResponse {
  id: string;
  encounter_id: string;
  deleted_at: string;
  delete_reason?: string | null;
}

function parseContentDispositionFilename(header: string | null): string {
  if (!header) return "";
  const utf8Match = header.match(/filename\*\s*=\s*UTF-8''([^;\r\n]+)/i);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(
        utf8Match[1].trim().replace(/^["']|["']$/g, "")
      );
      if (decoded) return decoded;
    } catch {
      // Fall back to standard filename parameter
    }
  }
  const quotedMatch = header.match(/filename\s*=\s*"([^"\r\n]+)"/i);
  if (quotedMatch?.[1]) {
    return quotedMatch[1].trim();
  }
  const unquotedMatch = header.match(/filename\s*=\s*([^;\r\n]+)/i);
  if (unquotedMatch?.[1]) {
    return unquotedMatch[1].trim().replace(/^["']|["']$/g, "");
  }
  return "";
}

/** List non-deleted private EMR attachments for an encounter. */
export async function listEmrAttachments(
  encounterId: string
): Promise<EmrAttachmentListResponse> {
  return apiFetch<EmrAttachmentListResponse>(
    `/api/v1/emr/encounters/${encodeURIComponent(encounterId)}/attachments`,
    {
      method: "GET",
      requireAuth: true,
    }
  );
}

/** Upload a private EMR attachment (PDF/JPG/PNG/WEBP, <= 10 MB) to a DRAFT encounter. */
export async function uploadEmrAttachment(
  encounterId: string,
  payload: { file: File; category: EmrAttachmentCategory; title?: string }
): Promise<EmrAttachmentItem> {
  const formData = new FormData();
  formData.append("file", payload.file);
  formData.append("category", payload.category);
  const trimmedTitle = payload.title?.trim();
  if (trimmedTitle) {
    formData.append("title", trimmedTitle);
  }
  return apiFetch<EmrAttachmentItem>(
    `/api/v1/emr/encounters/${encodeURIComponent(encounterId)}/attachments`,
    {
      method: "POST",
      body: formData,
      requireAuth: true,
    }
  );
}

/** Soft-delete a private EMR attachment; non-draft deletions require a deleteReason. */
export async function deleteEmrAttachment(
  attachmentId: string,
  deleteReason?: string
): Promise<EmrAttachmentDeleteResponse> {
  const options: ApiFetchOptions = {
    method: "DELETE",
    requireAuth: true,
  };
  if (deleteReason !== undefined) {
    options.body = JSON.stringify({ delete_reason: deleteReason });
  }
  return apiFetch<EmrAttachmentDeleteResponse>(
    `/api/v1/emr/attachments/${encodeURIComponent(attachmentId)}`,
    options
  );
}

/** Fetch an authenticated binary EMR attachment stream as a Blob with 401 refresh parity. */
export async function fetchEmrAttachmentBlob(
  attachmentId: string,
  options?: { disposition?: "inline" | "attachment"; signal?: AbortSignal }
): Promise<{ blob: Blob; contentType: string; filename: string }> {
  const disposition = options?.disposition ?? "inline";
  const qs = new URLSearchParams({ disposition, mode: "stream" });
  const endpoint = `/api/v1/emr/attachments/${encodeURIComponent(attachmentId)}/download?${qs.toString()}`;
  const { response } = await apiFetchRaw(endpoint, {
    method: "GET",
    requireAuth: true,
    signal: options?.signal,
  });
  const blob = await response.blob();
  const contentType =
    response.headers.get("Content-Type")?.split(";")[0]?.trim() ||
    blob.type ||
    "application/octet-stream";
  const filename =
    parseContentDispositionFilename(response.headers.get("Content-Disposition")) ||
    "attachment";
  return { blob, contentType, filename };
}

export async function getInventoryCatalogue(params?: {
  q?: string;
  category?: InventoryCategory;
  page?: number;
  page_size?: number;
}): Promise<InventoryCatalogueListResponse> {
  const qs = new URLSearchParams();
  if (params?.q) qs.set("q", params.q);
  if (params?.category) qs.set("category", params.category);
  if (params?.page) qs.set("page", String(params.page));
  if (params?.page_size) qs.set("page_size", String(params.page_size));
  const query = qs.toString();
  return apiFetch<InventoryCatalogueListResponse>(
    `/api/v1/inventory/catalogue${query ? `?${query}` : ""}`,
    {
      method: "GET",
      requireAuth: true,
    }
  );
}

export async function getInventorySummary(): Promise<InventorySummaryResponse> {
  return apiFetch<InventorySummaryResponse>("/api/v1/inventory/summary", {
    method: "GET",
    requireAuth: true,
  });
}

export async function getInventoryItems(params?: {
  search?: string;
  category?: InventoryCategory;
  stock_status?: InventoryStockStatus;
  include_inactive?: boolean;
  page?: number;
  page_size?: number;
}): Promise<InventoryItemListResponse> {
  const qs = new URLSearchParams();
  if (params?.search) qs.set("search", params.search);
  if (params?.category) qs.set("category", params.category);
  if (params?.stock_status) qs.set("stock_status", params.stock_status);
  if (params?.include_inactive !== undefined) {
    qs.set("include_inactive", String(params.include_inactive));
  }
  if (params?.page) qs.set("page", String(params.page));
  if (params?.page_size) qs.set("page_size", String(params.page_size));
  const query = qs.toString();
  return apiFetch<InventoryItemListResponse>(
    `/api/v1/inventory/items${query ? `?${query}` : ""}`,
    {
      method: "GET",
      requireAuth: true,
    }
  );
}

export async function createInventoryItem(
  payload: InventoryItemCreatePayload
): Promise<InventoryItem> {
  return apiFetch<InventoryItem>("/api/v1/inventory/items", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    requireAuth: true,
  });
}

export async function getInventoryItem(itemId: string): Promise<InventoryItemDetail> {
  return apiFetch<InventoryItemDetail>(
    `/api/v1/inventory/items/${encodeURIComponent(itemId)}`,
    {
      method: "GET",
      requireAuth: true,
    }
  );
}

export async function updateInventoryItem(
  itemId: string,
  payload: InventoryItemUpdatePayload
): Promise<InventoryItemDetail> {
  return apiFetch<InventoryItemDetail>(
    `/api/v1/inventory/items/${encodeURIComponent(itemId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      requireAuth: true,
    }
  );
}

export async function deleteInventoryItem(itemId: string): Promise<void> {
  return apiFetch<void>(`/api/v1/inventory/items/${encodeURIComponent(itemId)}`, {
    method: "DELETE",
    requireAuth: true,
  });
}

export interface InventoryTransactionQueryParams {
  transaction_type?: InventoryTransactionType;
  direction?: InventoryTransactionDirectionFilter;
  search?: string;
  date_from?: string;
  date_to?: string;
  performed_by_id?: string;
  dispatch_group_id?: string;
  page?: number;
  page_size?: number;
}

function buildInventoryMutationHeaders(idempotencyKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (idempotencyKey) {
    headers["Idempotency-Key"] = idempotencyKey;
  }
  return headers;
}

function buildInventoryTransactionQueryString(
  params?: InventoryTransactionQueryParams & { item_id?: string }
): string {
  const qs = new URLSearchParams();
  if (params?.item_id) qs.set("item_id", params.item_id);
  if (params?.transaction_type) qs.set("transaction_type", params.transaction_type);
  if (params?.direction) qs.set("direction", params.direction);
  if (params?.search) qs.set("search", params.search);
  if (params?.date_from) qs.set("date_from", params.date_from);
  if (params?.date_to) qs.set("date_to", params.date_to);
  if (params?.performed_by_id) qs.set("performed_by_id", params.performed_by_id);
  if (params?.dispatch_group_id) qs.set("dispatch_group_id", params.dispatch_group_id);
  if (params?.page) qs.set("page", String(params.page));
  if (params?.page_size) qs.set("page_size", String(params.page_size));
  return qs.toString();
}

export async function receiveInventoryStock(
  payload: InventoryStockReceivePayload,
  idempotencyKey?: string
): Promise<InventoryStockMutationResponse> {
  return apiFetch<InventoryStockMutationResponse>("/api/v1/inventory/stock/receive", {
    method: "POST",
    headers: buildInventoryMutationHeaders(idempotencyKey),
    body: JSON.stringify(payload),
    requireAuth: true,
  });
}

export async function adjustInventoryStock(
  payload: InventoryStockAdjustPayload,
  idempotencyKey?: string
): Promise<InventoryStockMutationResponse> {
  return apiFetch<InventoryStockMutationResponse>("/api/v1/inventory/stock/adjust", {
    method: "POST",
    headers: buildInventoryMutationHeaders(idempotencyKey),
    body: JSON.stringify(payload),
    requireAuth: true,
  });
}

export async function dispatchInventoryStock(
  payload: InventoryDispatchPayload,
  idempotencyKey?: string
): Promise<InventoryDispatchResponse> {
  return apiFetch<InventoryDispatchResponse>("/api/v1/inventory/dispatch", {
    method: "POST",
    headers: buildInventoryMutationHeaders(idempotencyKey),
    body: JSON.stringify(payload),
    requireAuth: true,
  });
}

export async function reverseInventoryTransaction(
  txId: string,
  payload: InventoryTransactionReversePayload,
  idempotencyKey?: string
): Promise<InventoryTransactionReverseResponse> {
  return apiFetch<InventoryTransactionReverseResponse>(
    `/api/v1/inventory/transactions/${encodeURIComponent(txId)}/reverse`,
    {
      method: "POST",
      headers: buildInventoryMutationHeaders(idempotencyKey),
      body: JSON.stringify(payload),
      requireAuth: true,
    }
  );
}

export async function updateInventoryBatch(
  batchId: string,
  payload: InventoryBatchUpdatePayload
): Promise<InventoryBatchMutationResponse> {
  return apiFetch<InventoryBatchMutationResponse>(
    `/api/v1/inventory/batches/${encodeURIComponent(batchId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      requireAuth: true,
    }
  );
}

export async function getInventoryItemBatches(
  itemId: string,
  params?: { include_empty?: boolean }
): Promise<InventoryBatchListResponse> {
  const qs = new URLSearchParams();
  if (params?.include_empty !== undefined) {
    qs.set("include_empty", String(params.include_empty));
  }
  const query = qs.toString();
  return apiFetch<InventoryBatchListResponse>(
    `/api/v1/inventory/items/${encodeURIComponent(itemId)}/batches${query ? `?${query}` : ""}`,
    {
      method: "GET",
      requireAuth: true,
    }
  );
}

export async function getInventoryItemTransactions(
  itemId: string,
  params?: InventoryTransactionQueryParams
): Promise<InventoryTransactionListResponse> {
  const query = buildInventoryTransactionQueryString(params);
  return apiFetch<InventoryTransactionListResponse>(
    `/api/v1/inventory/items/${encodeURIComponent(itemId)}/transactions${query ? `?${query}` : ""}`,
    {
      method: "GET",
      requireAuth: true,
    }
  );
}

export async function getInventoryTransactions(
  params?: InventoryTransactionQueryParams & { item_id?: string }
): Promise<InventoryTransactionListResponse> {
  const query = buildInventoryTransactionQueryString(params);
  return apiFetch<InventoryTransactionListResponse>(
    `/api/v1/inventory/transactions${query ? `?${query}` : ""}`,
    {
      method: "GET",
      requireAuth: true,
    }
  );
}

// ==========================================
// Patient Registry & EMR Timeline API
// ==========================================

export type PatientAllergyStatus = "UNASSESSED" | "NKDA" | "RECORDED";
export type PatientGender = "Male" | "Female" | "Other";

export interface PatientLookupItem {
  id: string;
  patient_code: string;
  full_name: string;
  phone: string;
  age_years?: number | null;
  date_of_birth?: string | null;
  gender?: string | null;
  blood_group?: string | null;
  address?: string | null;
}

export interface PatientLookupResponse {
  items: PatientLookupItem[];
  has_exact_duplicate: boolean;
}

export interface PatientSummary {
  id: string;
  patient_code: string;
  full_name: string;
  phone: string;
  gender?: string | null;
  date_of_birth?: string | null;
  age_years?: number | null;
  blood_group?: string | null;
  allergies_status: PatientAllergyStatus;
  allergies: string[];
  chronic_conditions: string[];
  is_active: boolean;
  last_visit_date?: string | null;
  has_open_draft: boolean;
  total_visits: number;
  created_at: string;
}

export interface PatientDirectoryStats {
  total_patients: number;
  visits_today: number;
  open_drafts_count: number;
}

export interface PatientDirectoryResponse {
  items: PatientSummary[];
  page: number;
  page_size: number;
  total: number;
  stats: PatientDirectoryStats;
}

export interface PatientDetail {
  id: string;
  tenant_id: string;
  doctor_id: string;
  patient_code: string;
  full_name: string;
  phone: string;
  gender?: string | null;
  date_of_birth?: string | null;
  age_years?: number | null;
  blood_group?: string | null;
  address?: string | null;
  emergency_contact?: string | null;
  allergies_status: PatientAllergyStatus;
  allergies: string[];
  chronic_conditions: string[];
  medical_history_notes?: string | null;
  is_active: boolean;
  created_by_id?: string | null;
  created_at: string;
  updated_at: string;
  total_visits: number;
  last_visit_date?: string | null;
  has_open_draft: boolean;
  duplicate_warning?: string | null;
  can_edit_demographics: boolean;
  can_edit_clinical_background: boolean;
  can_view_timeline: boolean;
  can_deactivate: boolean;
}

export interface PatientCreatePayload {
  full_name: string;
  phone: string;
  gender?: string | null;
  date_of_birth?: string | null;
  age_years?: number | null;
  blood_group?: string | null;
  address?: string | null;
  emergency_contact?: string | null;
  allergies_status?: PatientAllergyStatus;
  allergies?: string[];
  chronic_conditions?: string[];
  medical_history_notes?: string | null;
}

export interface PatientUpdatePayload {
  full_name?: string;
  phone?: string;
  gender?: string | null;
  date_of_birth?: string | null;
  age_years?: number | null;
  blood_group?: string | null;
  address?: string | null;
  emergency_contact?: string | null;
  allergies_status?: PatientAllergyStatus;
  allergies?: string[];
  chronic_conditions?: string[];
  medical_history_notes?: string | null;
}

export interface TimelineVitals {
  id: string;
  bp_systolic?: number | null;
  bp_diastolic?: number | null;
  pulse_bpm?: number | null;
  temperature_c?: number | null;
  spo2_pct?: number | null;
  weight_kg?: number | null;
  height_cm?: number | null;
  bmi?: number | null;
  respiratory_rate?: number | null;
  recorded_by_id?: string | null;
  recorded_by_role?: string | null;
  recorded_at: string;
  updated_at: string;
}

export interface TimelinePrescriptionItem {
  id: string;
  inventory_item_id?: string | null;
  medicine_name: string;
  dosage?: string | null;
  frequency?: string | null;
  meal_timing?: string | null;
  duration?: string | null;
  notes?: string | null;
  sort_order: number;
}

export interface TimelinePrescription {
  id: string;
  prescribed_by_id?: string | null;
  prescribed_by_name?: string | null;
  prescribed_by_qualification?: string | null;
  prescribed_by_registration_no?: string | null;
  general_instructions?: string | null;
  created_at: string;
  updated_at: string;
  items: TimelinePrescriptionItem[];
}

export interface TimelineAttachment {
  id: string;
  category: string;
  title?: string | null;
  original_filename?: string | null;
  mime_type?: string | null;
  file_size_bytes?: number | null;
  uploaded_by_id?: string | null;
  uploaded_by_role?: string | null;
  created_at: string;
}

export interface TimelineAmendment {
  id: string;
  action: string;
  actor_id: string;
  reason: string;
  before_snapshot?: Record<string, unknown> | null;
  after_snapshot?: Record<string, unknown> | null;
  created_at: string;
}

export interface TimelineEncounter {
  id: string;
  tenant_id: string;
  doctor_id: string;
  patient_id: string;
  appointment_id?: string | null;
  attending_staff_id?: string | null;
  attending_doctor_name?: string | null;
  attending_doctor_speciality?: string | null;
  visit_type: string;
  visit_date: string;
  status: string;
  chief_complaint?: string | null;
  clinical_findings?: string | null;
  diagnosis?: string | null;
  advice?: string | null;
  follow_up_date?: string | null;
  appointment_start_time?: string | null;
  appointment_end_time?: string | null;
  locked_at?: string | null;
  last_amended_at?: string | null;
  amendment_reason?: string | null;
  voided_at?: string | null;
  void_reason?: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  vitals?: TimelineVitals | null;
  prescription?: TimelinePrescription | null;
  attachments: TimelineAttachment[];
  amendments: TimelineAmendment[];
}

export interface PatientTimelineResponse {
  items: TimelineEncounter[];
  page: number;
  page_size: number;
  total: number;
  vitals_temp_unit: "F" | "C";
}

export async function listPatients(
  params?: {
    q?: string;
    has_open_draft?: boolean;
    include_inactive?: boolean;
    chronic_condition?: string;
    page?: number;
    page_size?: number;
  },
  options?: { signal?: AbortSignal }
): Promise<PatientDirectoryResponse> {
  const qs = new URLSearchParams();
  if (params?.q) qs.set("q", params.q);
  if (params?.has_open_draft !== undefined) {
    qs.set("has_open_draft", String(params.has_open_draft));
  }
  if (params?.include_inactive !== undefined) {
    qs.set("include_inactive", String(params.include_inactive));
  }
  if (params?.chronic_condition) {
    qs.set("chronic_condition", params.chronic_condition);
  }
  if (params?.page !== undefined) qs.set("page", String(params.page));
  if (params?.page_size !== undefined) qs.set("page_size", String(params.page_size));
  const query = qs.toString();
  return apiFetch<PatientDirectoryResponse>(
    `/api/v1/patients${query ? `?${query}` : ""}`,
    {
      method: "GET",
      requireAuth: true,
      signal: options?.signal,
    }
  );
}

export async function lookupPatients(
  params?: {
    phone?: string;
    name?: string;
    limit?: number;
  },
  options?: { signal?: AbortSignal }
): Promise<PatientLookupResponse> {
  const qs = new URLSearchParams();
  if (params?.phone) qs.set("phone", params.phone);
  if (params?.name) qs.set("name", params.name);
  if (params?.limit !== undefined) qs.set("limit", String(params.limit));
  const query = qs.toString();
  return apiFetch<PatientLookupResponse>(
    `/api/v1/patients/lookup${query ? `?${query}` : ""}`,
    {
      method: "GET",
      requireAuth: true,
      signal: options?.signal,
    }
  );
}

export async function createPatient(
  payload: PatientCreatePayload
): Promise<PatientDetail> {
  return apiFetch<PatientDetail>("/api/v1/patients", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    requireAuth: true,
  });
}

export async function getPatient(
  patientId: string,
  options?: { signal?: AbortSignal }
): Promise<PatientDetail> {
  return apiFetch<PatientDetail>(
    `/api/v1/patients/${encodeURIComponent(patientId)}`,
    {
      method: "GET",
      requireAuth: true,
      signal: options?.signal,
    }
  );
}

export async function updatePatient(
  patientId: string,
  payload: PatientUpdatePayload
): Promise<PatientDetail> {
  return apiFetch<PatientDetail>(
    `/api/v1/patients/${encodeURIComponent(patientId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      requireAuth: true,
    }
  );
}

export async function deactivatePatient(
  patientId: string
): Promise<PatientDetail> {
  return apiFetch<PatientDetail>(
    `/api/v1/patients/${encodeURIComponent(patientId)}/deactivate`,
    {
      method: "PATCH",
      requireAuth: true,
    }
  );
}

export async function getPatientTimeline(
  patientId: string,
  params?: {
    include_voided?: boolean;
    page?: number;
    page_size?: number;
  },
  options?: { signal?: AbortSignal }
): Promise<PatientTimelineResponse> {
  const qs = new URLSearchParams();
  if (params?.include_voided !== undefined) {
    qs.set("include_voided", String(params.include_voided));
  }
  if (params?.page !== undefined) qs.set("page", String(params.page));
  if (params?.page_size !== undefined) qs.set("page_size", String(params.page_size));
  const query = qs.toString();
  return apiFetch<PatientTimelineResponse>(
    `/api/v1/patients/${encodeURIComponent(patientId)}/timeline${query ? `?${query}` : ""}`,
    {
      method: "GET",
      requireAuth: true,
      signal: options?.signal,
    }
  );
}

/**
 * Fetch an encounter's printable prescription PDF with optional layout overrides.
 */
export async function fetchEncounterPrescriptionPdf(
  encounterId: string,
  options?: RxPdfOptions
): Promise<PdfBlobResult> {
  const params = new URLSearchParams();
  if (options?.paper) {
    params.set("paper", options.paper);
  }
  if (options?.letterhead) {
    params.set("letterhead", String(options.letterhead === "preprinted"));
  }
  if (options?.includeVitals !== undefined) {
    params.set("include_vitals", String(options.includeVitals));
  }
  const query = params.toString();
  return apiFetchBlob(
    `/api/v1/emr/encounters/${encodeURIComponent(encounterId)}/prescription/pdf${query ? `?${query}` : ""}`,
    {
      method: "GET",
      requireAuth: true,
      fallbackFilename: "prescription.pdf",
    }
  );
}

/**
 * Fetch a patient's full chronological medical chart export PDF (clinic owner only).
 */
export async function fetchPatientChartExportPdf(
  patientId: string
): Promise<PdfBlobResult> {
  return apiFetchBlob(
    `/api/v1/patients/${encodeURIComponent(patientId)}/export/pdf`,
    {
      method: "GET",
      requireAuth: true,
      fallbackFilename: "patient-chart.pdf",
    }
  );
}
