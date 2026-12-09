import { logger } from "./logger";
import { BRAND_CONFIG } from "@/config/brand.config";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "";
const TOKEN_STORAGE_KEY = BRAND_CONFIG.storage.authTokenKey;

export const DEFAULT_DOCTOR_AVATAR =
  "https://images.unsplash.com/photo-1622253692010-333f2da6031d?w=400&auto=format&fit=crop&q=80";

export const DEFAULT_CLINIC_LOGO = BRAND_CONFIG.assets.emblem;
export const DEFAULT_FULL_LOGO = BRAND_CONFIG.assets.logo;

export interface ServicesConfig {
  appointment: boolean;
  video_consultation: boolean;
  medicine_inventory: boolean;
  lab_reports: boolean;
}

export interface Tenant {
  id: string;
  slug: string;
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
}

export interface Doctor {
  id: string;
  full_name: string;
  email?: string | null;
  username?: string | null;
  phone?: string | null;
  avatar_url?: string | null;
  speciality?: string | null;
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
}

export interface DoctorMeResponse {
  id: string;
  full_name: string;
  email?: string | null;
  username?: string | null;
  phone?: string | null;
  avatar_url?: string | null;
  speciality?: string | null;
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
  must_change_password?: boolean;
}

export interface DoctorProfileResponse {
  id: string;
  email: string;
  full_name: string;
  phone?: string | null;
  avatar_url?: string | null;
  app_icon_url?: string | null;
  speciality?: string | null;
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
}

export interface ClinicSettingsUpdateRequest {
  clinic_name?: string;
  location?: string;
  clinic_phone?: string;
  clinic_email?: string;
  clinic_bio?: string;
  clinic_logo_url?: string;
}

export interface DoctorProfileUpdateRequest {
  full_name?: string;
  phone?: string;
  avatar_url?: string;
  app_icon_url?: string;
  speciality?: string;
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
  created_at: string;
  updated_at?: string;
}

export interface AppointmentCreatePayload {
  staff_id: string;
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
  type: ScheduleType | "APPOINTMENT";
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
  created_at?: string;
}

export interface CalendarDay {
  date: string;
  events: CalendarEvent[];
}

export interface DoctorCalendarResponse {
  dates: CalendarDay[];
}

/**
 * Retrieve saved JWT access token from localStorage (client-side only).
 */
export function getAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  const currentToken = localStorage.getItem(TOKEN_STORAGE_KEY);
  if (currentToken) return currentToken;
  // Backward compatibility: check legacy token key and auto-migrate
  const legacyToken = localStorage.getItem(BRAND_CONFIG.storage.legacyAuthTokenKey);
  if (legacyToken) {
    localStorage.setItem(TOKEN_STORAGE_KEY, legacyToken);
    return legacyToken;
  }
  return null;
}

/**
 * Store JWT access token in localStorage.
 */
export function setAuthToken(token: string): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
}

/**
 * Remove JWT access token from localStorage (Logout).
 */
export function removeAuthToken(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(BRAND_CONFIG.storage.legacyAuthTokenKey);
}

export const AUTH_FORBIDDEN_EVENT = "dp:auth-forbidden";

/**
 * Returns true if a StorageEvent key affects the active authentication token.
 */
export function isAuthStorageKey(key: string | null): boolean {
  return (
    key === null ||
    key === TOKEN_STORAGE_KEY ||
    key === BRAND_CONFIG.storage.legacyAuthTokenKey
  );
}

/**
 * Subscribe to cross-tab authentication token changes via the browser `storage` event.
 * Returns an unsubscribe cleanup function.
 */
export function subscribeToAuthSessionChanges(
  onSessionChange: (newToken: string | null) => void
): () => void {
  if (typeof window === "undefined") return () => {};
  const handleStorage = (event: StorageEvent) => {
    if (!isAuthStorageKey(event.key)) return;
    onSessionChange(getAuthToken());
  };
  window.addEventListener("storage", handleStorage);
  return () => window.removeEventListener("storage", handleStorage);
}

/**
 * Subscribe to authenticated 403 Forbidden API responses so the active shell
 * can verify whether the stored session changed in another tab.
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
  token?: string;
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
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

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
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
  const {
    requireAuth = false,
    token,
    headers = {},
    timeoutMs,
    retries,
    retryDelayMs,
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

  if (requireAuth) {
    const authToken = token || getAuthToken();
    if (!authToken) {
      logger.warn("ApiClient", `Protected request attempted without token: ${method} ${endpoint}`, { requestId });
      throw new Error("No authentication token found");
    }
    requestHeaders["Authorization"] = `Bearer ${authToken}`;
  }

  let body = customInit.body;
  if (
    body &&
    typeof body === "object" &&
    !(body instanceof FormData)
  ) {
    body = JSON.stringify(body);
  }

  if (body && !(body instanceof FormData) && !requestHeaders["Content-Type"]) {
    requestHeaders["Content-Type"] = "application/json";
  }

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
          removeAuthToken();
          logger.warn("ApiClient", `Session expired (${response.status}) on ${method} ${endpoint}`, {
            status: response.status,
            durationMs,
            requestId,
          });
          throw new Error("Session expired. Please log in again.");
        }

        let errorDetail = `Request failed with status ${response.status}`;
        try {
          const errorData = await response.json();
          if (Array.isArray(errorData?.errors) && errorData.errors.length > 0 && errorData.errors[0]?.msg) {
            errorDetail = String(errorData.errors[0].msg).replace(/^Value error,\s*/i, "");
          } else if (errorData?.detail) {
            if (typeof errorData.detail === "string") {
              errorDetail = errorData.detail;
            } else if (Array.isArray(errorData.detail) && errorData.detail.length > 0) {
              const firstErr = errorData.detail[0];
              errorDetail = firstErr?.msg
                ? firstErr.msg.replace(/^Value error,\s*/i, "")
                : JSON.stringify(errorData.detail);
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
          const retryAfter = response.headers.get("Retry-After") || response.headers.get("retry-after");
          let cooldownMsg = "";
          if (retryAfter) {
            const seconds = parseInt(retryAfter, 10);
            if (!isNaN(seconds) && seconds > 0) {
              cooldownMsg = `Please wait ${seconds} second${seconds === 1 ? "" : "s"} before trying again.`;
            }
          }
          if (errorDetail.startsWith("Request failed with status 429")) {
            errorDetail = cooldownMsg || "Too many requests. Please wait a moment before trying again.";
          } else if (cooldownMsg && !errorDetail.toLowerCase().includes("wait") && !errorDetail.toLowerCase().includes("second")) {
            errorDetail = `${errorDetail}. ${cooldownMsg}`;
          }
        }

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

        throw new ApiError(errorDetail, response.status);
      }

      logger.api("ApiClient", `Response ${response.status} ${method} ${endpoint}`, {
        method,
        url: endpoint,
        status: response.status,
        durationMs,
        requestId,
      });

      if (response.status === 204) {
        return undefined as unknown as T;
      }

      return (await response.json()) as T;
    }

    throw new Error("Request failed after maximum retry attempts");
  } catch (err: unknown) {
    const durationMs = performance.now() - startTime;
    if (
      err instanceof Error &&
      !(err instanceof ApiError) &&
      !err.message.includes("Session expired")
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
 * Authenticate or register a doctor using a Google ID token.
 */
export async function authenticateWithGoogle(credential: string): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>("/api/v1/auth/google", {
    method: "POST",
    body: JSON.stringify({ credential }),
  });
  setAuthToken(data.access_token);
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
  if (data?.access_token) {
    setAuthToken(data.access_token);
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
  if (data?.access_token) {
    setAuthToken(data.access_token);
  }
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
  if (data?.access_token) {
    setAuthToken(data.access_token);
  }
  return data;
}

/**
 * Log in an existing doctor using email and password.
 */
export async function loginWithEmail(
  email: string,
  password: string,
  portalType?: "admin" | "staff"
): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password, portal_type: portalType }),
  });
  setAuthToken(data.access_token);
  return data;
}

/**
 * Fetch the currently authenticated doctor profile and tenant workspace.
 */
export async function getCurrentDoctor(token?: string): Promise<DoctorMeResponse> {
  return apiFetch<DoctorMeResponse>("/api/v1/auth/me", {
    method: "GET",
    requireAuth: true,
    token,
  });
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
 * Clears must_change_password and updates stored session token.
 */
export async function changePassword(
  payload: ChangePasswordPayload
): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>("/api/v1/auth/change-password", {
    method: "POST",
    requireAuth: true,
    body: JSON.stringify(payload),
  });
  if (data?.access_token) {
    setAuthToken(data.access_token);
  }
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
  department: string;
  employment_type: string;
  status: string;
  joining_date: string;
  base_salary_paise?: number | null;
  emergency_contact?: string | null;
  notes?: string | null;
  can_login?: boolean;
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
  department?: string;
  employment_type?: string;
  status?: string;
  joining_date?: string;
  base_salary_paise: number;
  emergency_contact?: string;
  notes?: string;
  can_login?: boolean;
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
  department?: string;
  employment_type?: string;
  status?: string;
  joining_date?: string;
  base_salary_paise?: number | null;
  emergency_contact?: string;
  notes?: string;
  can_login?: boolean;
}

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
