export const OTP_LENGTH = 6;
export const STAFF_USERNAME_REGEX = /^(?=.{3,}$)[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?::\d{1,5})?)?$/;
export const RATE_LIMIT_MESSAGE =
  "Too many attempts. Ask your clinic admin for a fresh code and try again in a few minutes.";

export interface PasswordStrengthState {
  hasMinLength: boolean;
  hasUpper: boolean;
  hasLower: boolean;
  hasNumber: boolean;
  hasSpecial: boolean;
  passedCount: number;
  isStrong: boolean;
}

/** Evaluates password strength against backend complexity requirements. */
export function evaluatePasswordStrength(password: string): PasswordStrengthState {
  const hasMinLength = password.length >= 8;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasSpecial = /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?~`]/.test(password);
  const passedCount = [hasMinLength, hasUpper, hasLower, hasNumber, hasSpecial].filter(Boolean).length;
  return {
    hasMinLength,
    hasUpper,
    hasLower,
    hasNumber,
    hasSpecial,
    passedCount,
    isStrong: passedCount === 5,
  };
}

export interface OtpUpdateResult {
  digits: string[];
  nextFocus: number;
}

/** Applies pasted or multi-character digit input into the 6-digit OTP array. */
export function applyOtpPaste(
  digits: string[],
  startIndex: number,
  rawText: string
): OtpUpdateResult {
  const cleanDigits = rawText.replace(/\D/g, "").slice(0, OTP_LENGTH);
  if (!cleanDigits) {
    return { digits: [...digits], nextFocus: startIndex };
  }

  const effectiveStart = cleanDigits.length >= OTP_LENGTH ? 0 : startIndex;
  const next = [...digits];
  for (let i = 0; i < cleanDigits.length && effectiveStart + i < OTP_LENGTH; i++) {
    next[effectiveStart + i] = cleanDigits[i];
  }

  const nextFocus = Math.min(effectiveStart + cleanDigits.length, OTP_LENGTH - 1);
  return { digits: next, nextFocus };
}

/** Handles single-box change events, including typing over an already-filled box. */
export function applyOtpChange(
  digits: string[],
  index: number,
  rawValue: string
): OtpUpdateResult {
  const onlyDigits = rawValue.replace(/\D/g, "");
  if (!onlyDigits) {
    const next = [...digits];
    next[index] = "";
    return { digits: next, nextFocus: index };
  }

  if (onlyDigits.length === 2 && digits[index]) {
    let newDigit: string | null = null;
    if (onlyDigits[0] === digits[index]) {
      newDigit = onlyDigits[1];
    } else if (onlyDigits[1] === digits[index]) {
      newDigit = onlyDigits[0];
    }

    if (newDigit !== null) {
      const next = [...digits];
      next[index] = newDigit;
      return { digits: next, nextFocus: Math.min(index + 1, OTP_LENGTH - 1) };
    }
    return applyOtpPaste(digits, index, onlyDigits);
  }

  if (onlyDigits.length > 1) {
    return applyOtpPaste(digits, index, onlyDigits);
  }

  const next = [...digits];
  next[index] = onlyDigits;
  return { digits: next, nextFocus: Math.min(index + 1, OTP_LENGTH - 1) };
}

/** Handles Backspace key behavior across the 6-digit OTP inputs. */
export function applyOtpBackspace(digits: string[], index: number): OtpUpdateResult {
  if (digits[index]) {
    const next = [...digits];
    next[index] = "";
    return { digits: next, nextFocus: index };
  }

  if (index > 0) {
    const next = [...digits];
    next[index - 1] = "";
    return { digits: next, nextFocus: index - 1 };
  }

  return { digits: [...digits], nextFocus: 0 };
}

function getStaffResetBaseDomain(): string {
  const envBase = (process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN || "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");
  if (envBase) return envBase;
  const raw = process.env.NEXT_PUBLIC_BRAND_NAME || "GoSmart Clinic";
  const slug = raw.toLowerCase().replace(/[^a-z0-9]/g, "") || "gosmartclinic";
  return `${slug}.com`;
}

/** Validates staff reset form inputs prior to API submission. */
export function validateStaffResetInput(params: {
  username: string;
  code: string;
  newPassword: string;
  confirmPassword: string;
  isStrong: boolean;
}): string | null {
  const cleanUsername = params.username.trim();

  if (!cleanUsername) {
    return "Please enter your Staff User ID.";
  }
  if (cleanUsername.startsWith("@")) {
    return "Staff User ID cannot start with '@'. Enter the User ID assigned by your clinic.";
  }
  if (!STAFF_USERNAME_REGEX.test(cleanUsername)) {
    const baseDomain = getStaffResetBaseDomain();
    return `Enter a valid Staff User ID (e.g. name@clinic.${baseDomain} or your clinic-assigned ID).`;
  }
  if (!/^\d{6}$/.test(params.code)) {
    return "Please enter the full 6-digit code from your clinic administrator.";
  }
  if (!params.isStrong) {
    return "Please choose a stronger password meeting all requirements below.";
  }
  if (!(params.newPassword.length > 0 && params.newPassword === params.confirmPassword)) {
    return "Passwords do not match. Please verify.";
  }

  return null;
}

/** Maps reset API errors into user-facing messages, handling 429 rate limits cleanly. */
export function formatResetPasswordError(err: unknown): {
  message: string;
  isRateLimited: boolean;
} {
  if (err instanceof Error && "status" in err && (err as { status?: unknown }).status === 429) {
    return { message: RATE_LIMIT_MESSAGE, isRateLimited: true };
  }
  return {
    message: err instanceof Error ? err.message : "Failed to reset password.",
    isRateLimited: false,
  };
}
