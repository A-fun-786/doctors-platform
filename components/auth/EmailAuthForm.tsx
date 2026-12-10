"use client";

import { useState, useEffect, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  AlertCircle,
  Loader2,
  ArrowLeft,
  ShieldCheck,
  Mail,
  Lock,
  User,
  Eye,
  EyeOff,
  CheckCircle2,
  Check,
} from "lucide-react";
import {
  loginWithEmail,
  registerWithEmail,
  authenticateWithGoogle,
  verifyEmail,
  resendVerificationEmail,
  getAuthToken,
  getCurrentDoctor,
  removeAuthToken,
  ApiError,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import BrandLogo from "@/components/brand/BrandLogo";
import { BRAND_CONFIG } from "@/config/brand.config";

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: { client_id: string; callback: (response: { credential: string }) => void }) => void;
          renderButton: (parent: HTMLElement, options: Record<string, unknown>) => void;
          prompt: () => void;
        };
      };
    };
  }
}

const GOOGLE_GSI_SRC = "https://accounts.google.com/gsi/client";
let googleGsiLoadPromise: Promise<void> | null = null;

function loadGoogleGsiScript(): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Google Sign-In requires a browser environment."));
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve();
  }
  if (googleGsiLoadPromise) {
    return googleGsiLoadPromise;
  }

  googleGsiLoadPromise = new Promise<void>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${GOOGLE_GSI_SRC}"]`
    );

    if (existingScript) {
      const status = existingScript.dataset.gsiStatus;
      if (status === "error" || (status === "loaded" && !window.google?.accounts?.id)) {
        existingScript.remove();
      } else {
        const cleanup = () => {
          existingScript.removeEventListener("load", onLoad);
          existingScript.removeEventListener("error", onError);
          clearInterval(pollTimer);
        };
        const onLoad = () => {
          cleanup();
          googleGsiLoadPromise = null;
          if (window.google?.accounts?.id) {
            existingScript.dataset.gsiStatus = "loaded";
            resolve();
          } else {
            existingScript.dataset.gsiStatus = "error";
            existingScript.remove();
            reject(new Error("Google Sign-In SDK loaded without initializing."));
          }
        };
        const onError = () => {
          cleanup();
          existingScript.dataset.gsiStatus = "error";
          existingScript.remove();
          googleGsiLoadPromise = null;
          reject(new Error("Failed to load Google Sign-In SDK."));
        };

        existingScript.addEventListener("load", onLoad);
        existingScript.addEventListener("error", onError);

        // Fallback if the script already finished loading before listeners attached
        const pollStart = Date.now();
        const pollTimer = window.setInterval(() => {
          if (window.google?.accounts?.id) {
            existingScript.dataset.gsiStatus = "loaded";
            cleanup();
            googleGsiLoadPromise = null;
            resolve();
          } else if (Date.now() - pollStart > 8000) {
            cleanup();
            googleGsiLoadPromise = null;
            reject(new Error("Timed out waiting for Google Sign-In SDK."));
          }
        }, 100);
        return;
      }
    }

    const script = document.createElement("script");
    script.src = GOOGLE_GSI_SRC;
    script.async = true;
    script.defer = true;
    script.dataset.gsiStatus = "loading";

    script.onload = () => {
      googleGsiLoadPromise = null;
      if (window.google?.accounts?.id) {
        script.dataset.gsiStatus = "loaded";
        resolve();
      } else {
        script.dataset.gsiStatus = "error";
        script.remove();
        reject(new Error("Google Sign-In SDK loaded without initializing."));
      }
    };

    script.onerror = () => {
      script.dataset.gsiStatus = "error";
      script.remove();
      googleGsiLoadPromise = null;
      reject(new Error("Failed to load Google Sign-In SDK."));
    };

    document.body.appendChild(script);
  });

  return googleGsiLoadPromise;
}

interface EmailAuthFormProps {
  mode: "login" | "register" | "verify";
  initialEmail?: string;
  initialToken?: string;
}

const EMAIL_REGEX =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}$/;

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email.trim().toLowerCase());
}

const USERNAME_REGEX = /^[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+)?$/;

export function isValidStaffUsername(identifier: string): boolean {
  const cleaned = identifier.trim();
  return !cleaned.startsWith("@") && cleaned.length >= 3 && cleaned.length <= 150 && USERNAME_REGEX.test(cleaned);
}

export interface PasswordValidation {
  hasMinLength: boolean;
  hasUppercase: boolean;
  hasLowercase: boolean;
  hasDigit: boolean;
  hasSpecial: boolean;
  isValid: boolean;
}

export function validatePassword(password: string): PasswordValidation {
  const hasMinLength = password.length >= 8;
  const hasUppercase = /[A-Z]/.test(password);
  const hasLowercase = /[a-z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  const hasSpecial = /[!@#$%^&*(),.?":{}|<>\-_+=\[\]\\\/~`]/.test(password);
  const isValid = hasMinLength && hasUppercase && hasLowercase && hasDigit && hasSpecial;
  return {
    hasMinLength,
    hasUppercase,
    hasLowercase,
    hasDigit,
    hasSpecial,
    isValid,
  };
}

function ResetQueryObserver({ onResetDetected }: { onResetDetected: () => void }) {
  const searchParams = useSearchParams();
  const isReset = searchParams.get("reset") === "1";

  useEffect(() => {
    if (isReset) {
      onResetDetected();
    }
  }, [isReset, onResetDetected]);

  return null;
}

export default function EmailAuthForm({ mode, initialEmail = "", initialToken = "" }: EmailAuthFormProps) {
  const router = useRouter();
  const [step, setStep] = useState<"auth" | "verify">(mode === "verify" ? "verify" : "auth");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [verificationCode, setVerificationCode] = useState(initialToken);
  const [cooldown, setCooldown] = useState(0);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleReady, setGoogleReady] = useState(false);
  const [googleScriptError, setGoogleScriptError] = useState(false);
  const [googleRetryCount, setGoogleRetryCount] = useState(0);
  const [resetSuccess, setResetSuccess] = useState(false);
  const [verifiedRedirecting, setVerifiedRedirecting] = useState(false);
  const [checkingSession, setCheckingSession] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const googleButtonRef = useRef<HTMLDivElement>(null);
  const autoVerifiedTokenRef = useRef<string | null>(null);
  const isVerifyingRef = useRef(false);
  const googleClientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || "";
  const pwdValidation = validatePassword(password);

  const handleResetDetected = useRef(() => {
    setResetSuccess(true);
  }).current;

  // Redirect already-authenticated users away from login/register so back navigation never leaves them on auth screens
  useEffect(() => {
    if (mode === "verify" || step === "verify") return;
    let cancelled = false;

    const verifyAndRedirect = () => {
      const token = getAuthToken();
      if (!token) return;
      setCheckingSession(true);

      getCurrentDoctor()
        .then((meData) => {
          if (cancelled) return;
          router.replace(meData.onboarding_completed ? "/dashboard" : "/onboarding");
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          // Only clear stored token on explicit auth failures (401/403).
          // Preserve token on transient network/5xx errors so users aren't logged out.
          if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
            removeAuthToken();
          }
          setCheckingSession(false);
        });
    };

    verifyAndRedirect();

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        verifyAndRedirect();
      }
    };

    window.addEventListener("pageshow", handlePageShow);

    return () => {
      cancelled = true;
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [mode, step, router]);

  // Cooldown countdown timer for resending verification code
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  // Handle Google Token Authentication
  const handleGoogleAuth = async (credential: string) => {
    try {
      setGoogleLoading(true);
      setError(null);
      const authData = await authenticateWithGoogle(credential);
      if (authData?.doctor && !authData.doctor.onboarding_completed) {
        router.replace("/onboarding");
      } else {
        router.replace("/dashboard");
      }
    } catch (err: unknown) {
      if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Google authentication failed. Please try again.");
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleGoogleAuthRef = useRef(handleGoogleAuth);
  handleGoogleAuthRef.current = handleGoogleAuth;

  useEffect(() => {
    if (!googleClientId || step === "verify" || checkingSession) return;

    let isMounted = true;
    setGoogleScriptError(false);

    const renderGoogleButton = () => {
      if (!isMounted || !window.google?.accounts?.id || !googleButtonRef.current) return;

      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: (res: { credential: string }) => handleGoogleAuthRef.current(res.credential),
      });

      const container = googleButtonRef.current;
      container.innerHTML = "";
      const containerWidth = container.offsetWidth;
      const buttonWidth = containerWidth > 0 ? Math.min(Math.max(containerWidth, 200), 400) : 360;

      window.google.accounts.id.renderButton(container, {
        theme: "outline",
        size: "large",
        width: buttonWidth,
        text: mode === "register" ? "signup_with" : "signin_with",
        shape: "rectangular",
      });

      setGoogleReady(true);
    };

    if (window.google?.accounts?.id) {
      renderGoogleButton();
    } else {
      setGoogleReady(false);
      loadGoogleGsiScript()
        .then(() => {
          renderGoogleButton();
        })
        .catch((err) => {
          if (!isMounted) return;
          logger.warn("Auth", "Failed to load Google Sign-In SDK", {
            error: err instanceof Error ? err.message : String(err),
          });
          setGoogleScriptError(true);
        });
    }

    return () => {
      isMounted = false;
    };
  }, [googleClientId, mode, step, googleRetryCount, checkingSession]);

  const handleVerifyCode = async (codeToVerify?: string) => {
    if (isVerifyingRef.current || verifiedRedirecting) return;

    const rawCode = (codeToVerify || verificationCode).trim();
    const cleanEmail = email.trim();
    if (!rawCode) {
      setError("Please enter the verification code or token.");
      return;
    }

    isVerifyingRef.current = true;
    try {
      setLoading(true);
      setError(null);
      setInfoMessage(null);

      const authData = await verifyEmail({
        email: cleanEmail ? cleanEmail.toLowerCase() : undefined,
        code: rawCode.length === 6 ? rawCode : undefined,
        token: rawCode.length !== 6 ? rawCode : undefined,
      });

      setVerifiedRedirecting(true);
      setInfoMessage("Email verified! Redirecting to your clinic workspace...");

      logger.info("Auth", "Doctor email successfully verified", {
        doctorId: authData?.doctor?.id,
        email: authData?.doctor?.email,
      });

      if (authData?.doctor && !authData.doctor.onboarding_completed) {
        router.replace("/onboarding");
      } else {
        router.replace("/dashboard");
      }
    } catch (err: unknown) {
      isVerifyingRef.current = false;
      const errMsg = err instanceof Error ? err.message : "Email verification failed. Please try again.";
      logger.error("Verification failure", err, { email, code: rawCode }, "Auth");
      setError(errMsg);
    } finally {
      setLoading(false);
    }
  };

  // If page loaded in verify mode with an initial token, automatically attempt verification once per token
  useEffect(() => {
    if (initialToken && mode === "verify" && autoVerifiedTokenRef.current !== initialToken) {
      autoVerifiedTokenRef.current = initialToken;
      handleVerifyCode(initialToken);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialToken, mode]);

  const handleResend = async () => {
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError("Please enter your email address to resend verification code.");
      return;
    }
    if (cooldown > 0 || resending || verifiedRedirecting) return;

    try {
      setResending(true);
      setError(null);
      setInfoMessage(null);

      const res = await resendVerificationEmail(cleanEmail);
      setVerificationCode("");
      setInfoMessage(res.message || "A fresh verification code has been sent to your email.");
      setCooldown(60);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : "Failed to resend code. Please try again.";
      setError(errMsg);
    } finally {
      setResending(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetSuccess(false);
    if (step === "verify") {
      await handleVerifyCode();
      return;
    }

    const cleanEmail = email.trim();
    const cleanName = fullName.trim();
    logger.action("Auth", `User submitted ${mode} form`, {
      email: cleanEmail,
      mode,
    });

    let loginPortalType: "admin" | "staff" = "admin";
    if (mode === "register") {
      if (!cleanName || cleanName.length < 2) {
        setError("Please enter your full name (minimum 2 characters).");
        return;
      }
      if (!cleanEmail) {
        setError("Please enter your email address.");
        return;
      }
      if (!isValidEmail(cleanEmail)) {
        logger.warn("Auth", `Validation rejected invalid email format: ${cleanEmail}`);
        setError("Please enter a valid email address.");
        return;
      }
      if (!pwdValidation.isValid) {
        logger.warn("Auth", "Registration password does not meet required complexity");
        setError("Please ensure your password meets all strength requirements below.");
        return;
      }
      if (password !== confirmPassword) {
        logger.warn("Auth", "Registration password confirmation mismatch");
        setError("Passwords do not match.");
        return;
      }
    } else {
      if (!cleanEmail || !password) {
        logger.warn("Auth", `Validation rejected empty credentials for ${mode}`);
        setError("Please enter your email or Staff User ID and password.");
        return;
      }

      const lowerClean = cleanEmail.toLowerCase();
      if (lowerClean.endsWith(".gosmartclinic.com") && isValidStaffUsername(cleanEmail)) {
        loginPortalType = "staff";
      } else if (isValidEmail(cleanEmail)) {
        loginPortalType = "admin";
      } else if (isValidStaffUsername(cleanEmail)) {
        loginPortalType = "staff";
      } else {
        logger.warn("Auth", `Validation rejected invalid login identifier: ${cleanEmail}`);
        setError("Please enter a valid email address or Staff User ID.");
        return;
      }
    }

    try {
      setLoading(true);
      setError(null);

      let authData;
      if (mode === "register") {
        authData = await registerWithEmail(cleanEmail.toLowerCase(), password, cleanName);
        logger.info("Auth", "Doctor registered successfully via email", {
          doctorId: authData?.doctor?.id,
          email: authData?.doctor?.email,
          emailVerified: authData?.doctor?.email_verified,
        });

        // Transition to verify view if verification is pending
        if (authData?.doctor && !authData.doctor.email_verified) {
          setStep("verify");
          if (authData.verification_email_sent) {
            setCooldown(60);
            setError(null);
            setInfoMessage(`We've sent a 6-digit verification code to ${cleanEmail}. Please enter it below to activate your practice.`);
          } else {
            setCooldown(0);
            setInfoMessage(null);
            setError("Your account was created, but we couldn’t send the verification email. Please try resending the code.");
          }
          return;
        }
      } else {
        authData = await loginWithEmail(cleanEmail.toLowerCase(), password, loginPortalType);
        logger.info("Auth", `Authentication successful via email (${mode})`, {
          doctorId: authData?.doctor?.id,
          email: authData?.doctor?.email,
          portalType: loginPortalType,
          onboardingCompleted: authData?.doctor?.onboarding_completed,
        });
      }

      if (authData?.doctor && !authData.doctor.onboarding_completed) {
        router.replace("/onboarding");
      } else {
        router.replace("/dashboard");
      }
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : "Authentication failed. Please try again.";
      logger.error(`Authentication failure (${mode})`, err, { email, mode }, "Auth");
      setError(errMsg);
    } finally {
      setLoading(false);
    }
  };

  if (checkingSession) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
        <div className="flex items-center gap-2.5 text-slate-600 text-sm font-medium">
          <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
          <span>Restoring your session...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 bg-[radial-gradient(ellipse_80%_60%_at_50%_-10%,rgba(16,185,129,0.12),rgba(248,250,252,0))] px-3 sm:px-4 py-8 sm:py-12">
      <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200/90 shadow-sm shadow-emerald-950/5 p-5 sm:p-8 space-y-6 relative overflow-hidden">
        {/* Subtle top clinical accent bar */}
        <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-brand-500 via-brand-600 to-emerald-700" />

        {step === "verify" ? (
          /* Email Verification Step */
          <div className="space-y-6">
            <div className="text-center space-y-3">
              <BrandLogo size="md" />
              <div className="w-12 h-12 bg-brand-50 text-brand-600 rounded-2xl flex items-center justify-center mx-auto border border-brand-100">
                <Mail className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Verify your email</h1>
                <p className="text-slate-600 text-sm mt-1">
                  We sent a 6-digit code to <span className="font-semibold text-slate-900">{email}</span>.
                </p>
              </div>
            </div>

            {infoMessage && (
              <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600" />
                <p className="leading-tight">{infoMessage}</p>
              </div>
            )}

            {error && (
              <div
                role="alert"
                aria-live="polite"
                className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <p className="leading-tight">{error}</p>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="verification-code">
                  6-Digit Verification Code
                </label>
                <input
                  id="verification-code"
                  type="text"
                  inputMode="numeric"
                  autoFocus
                  required
                  disabled={loading || verifiedRedirecting}
                  value={verificationCode}
                  onChange={(e) => {
                    setVerificationCode(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="123456"
                  className="w-full text-center text-2xl font-mono tracking-[0.25em] py-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-brand-600 focus:bg-white transition-all disabled:opacity-50"
                />
              </div>

              <button
                type="submit"
                disabled={loading || verifiedRedirecting || !verificationCode.trim()}
                className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-brand-600 hover:bg-brand-700 text-white font-medium text-sm rounded-xl shadow-sm hover:shadow transition-all disabled:opacity-50 cursor-pointer"
              >
                {(loading || verifiedRedirecting) && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {verifiedRedirecting
                    ? "Verified! Redirecting..."
                    : loading
                      ? "Verifying..."
                      : "Verify & Activate Practice"}
                </span>
              </button>
            </form>

            <div className="flex flex-col items-center gap-3 pt-2 border-t border-slate-100 text-sm text-slate-600">
              <div className="flex items-center gap-2 text-xs">
                <span>Didn&apos;t receive the code?</span>
                <button
                  type="button"
                  disabled={cooldown > 0 || resending || verifiedRedirecting}
                  onClick={handleResend}
                  className="font-medium text-brand-600 hover:text-brand-700 hover:underline disabled:text-slate-400 disabled:no-underline flex items-center gap-1 cursor-pointer"
                >
                  {resending && <Loader2 className="w-3 h-3 animate-spin" />}
                  <span>{cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}</span>
                </button>
              </div>

              <div className="flex items-center gap-4 mt-1">
                <button
                  type="button"
                  disabled={verifiedRedirecting}
                  onClick={() => {
                    setStep("auth");
                    setError(null);
                    setInfoMessage(null);
                  }}
                  className="text-xs text-slate-500 hover:text-slate-800 transition-colors cursor-pointer inline-flex items-center gap-1 disabled:opacity-50"
                >
                  <ArrowLeft className="w-3 h-3" />
                  <span>Change email address</span>
                </button>

                <Link
                  href="/login"
                  replace
                  className="text-xs font-medium text-brand-600 hover:text-brand-700 hover:underline"
                >
                  Sign in instead
                </Link>
              </div>
            </div>
          </div>
        ) : (
          /* Authentication Form (Login or Register) */
          <>
            {/* Brand Header */}
            <div className="text-center space-y-3">
              <BrandLogo size="md" />

              <div>
                <h1 className="text-2xl font-bold text-slate-900">
                  {mode === "register" ? "Create your Doctor Account" : "Sign In to Clinic"}
                </h1>
                <p className="text-slate-600 text-sm mt-1">
                  {mode === "register"
                    ? "Enter your details to set up your isolated practice workspace."
                    : "Sign in with your Clinic Administrator email or assigned Staff User ID."}
                </p>
              </div>
            </div>

            {mode === "login" && (
              <Suspense fallback={null}>
                <ResetQueryObserver onResetDetected={handleResetDetected} />
              </Suspense>
            )}

            {resetSuccess && !error && (
              <div
                role="status"
                className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex items-start gap-2.5"
              >
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600" />
                <p className="leading-tight font-medium">
                  Password set. Log in with your new password.
                </p>
              </div>
            )}

            {/* Error Alert */}
            {error && (
              <div
                role="alert"
                aria-live="polite"
                className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <p className="leading-tight">{error}</p>
              </div>
            )}

            {/* Identifier & Password Form */}
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              {mode === "register" && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="full-name">
                    Full Name
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="full-name"
                      type="text"
                      required
                      disabled={loading}
                      value={fullName}
                      onChange={(e) => {
                        setFullName(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="Dr. Jane Doe"
                      className="w-full h-11 pl-11 pr-3.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-600 focus:bg-white transition-all disabled:opacity-50"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="email">
                  {mode === "register" ? "Email Address" : "Email or Staff User ID"}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="email"
                    type={mode === "register" ? "email" : "text"}
                    autoComplete={mode === "register" ? "email" : "username"}
                    required
                    disabled={loading}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={
                      mode === "register" ? "doctor@example.com" : "doctor@example.com or name@clinic.gosmartclinic.com"
                    }
                    className="w-full h-11 pl-11 pr-3.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-600 focus:bg-white transition-all disabled:opacity-50"
                  />
                </div>
                {mode === "login" && (
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    Clinic staff: enter your assigned User ID (e.g.{" "}
                    <span className="font-mono text-slate-700 font-medium">name@clinicname.gosmartclinic.com</span>).
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="password">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    required
                    disabled={loading}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={mode === "register" ? "At least 8 characters" : "Enter your password"}
                    className="w-full h-11 pl-11 pr-10 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-600 focus:bg-white transition-all disabled:opacity-50"
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 rounded focus:outline-none"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {mode === "login" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5">
                    <Link
                      href={
                        email.trim() && isValidStaffUsername(email.trim())
                          ? `/staff/reset-password?u=${encodeURIComponent(email.trim())}`
                          : "/staff/reset-password"
                      }
                      className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
                    >
                      Staff? Set up / reset password
                    </Link>
                    <Link
                      href="/auth/forgot-password"
                      className="text-xs font-semibold text-brand-600 hover:text-brand-700 hover:underline"
                    >
                      Forgot password?
                    </Link>
                  </div>
                )}
              </div>

              {mode === "register" && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="confirm-password">
                      Confirm Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="confirm-password"
                        type={showConfirmPassword ? "text" : "password"}
                        required
                        disabled={loading}
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="Re-enter your password"
                        className="w-full h-11 pl-11 pr-10 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-600 focus:bg-white transition-all disabled:opacity-50"
                      />
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={() => setShowConfirmPassword((prev) => !prev)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 rounded focus:outline-none"
                        aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                      >
                        {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    {confirmPassword && password !== confirmPassword && (
                      <p className="text-xs text-amber-600 mt-1">Passwords do not match yet.</p>
                    )}
                  </div>

                  {/* Password Strength Checklist */}
                  <div className="p-3 bg-slate-50 border border-slate-100 rounded-xl space-y-2 text-xs">
                    <p className="font-semibold text-slate-700">Password requirements:</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-slate-600">
                      <div className={`flex items-center gap-1.5 ${pwdValidation.hasMinLength ? "text-emerald-700 font-medium" : "text-slate-500"}`}>
                        {pwdValidation.hasMinLength ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <div className="w-1.5 h-1.5 rounded-full bg-slate-400 mx-1 shrink-0" />
                        )}
                        <span>8+ characters</span>
                      </div>
                      <div className={`flex items-center gap-1.5 ${pwdValidation.hasUppercase ? "text-emerald-700 font-medium" : "text-slate-500"}`}>
                        {pwdValidation.hasUppercase ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <div className="w-1.5 h-1.5 rounded-full bg-slate-400 mx-1 shrink-0" />
                        )}
                        <span>Uppercase letter (A-Z)</span>
                      </div>
                      <div className={`flex items-center gap-1.5 ${pwdValidation.hasLowercase ? "text-emerald-700 font-medium" : "text-slate-500"}`}>
                        {pwdValidation.hasLowercase ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <div className="w-1.5 h-1.5 rounded-full bg-slate-400 mx-1 shrink-0" />
                        )}
                        <span>Lowercase letter (a-z)</span>
                      </div>
                      <div className={`flex items-center gap-1.5 ${pwdValidation.hasDigit ? "text-emerald-700 font-medium" : "text-slate-500"}`}>
                        {pwdValidation.hasDigit ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <div className="w-1.5 h-1.5 rounded-full bg-slate-400 mx-1 shrink-0" />
                        )}
                        <span>At least one number (0-9)</span>
                      </div>
                      <div className={`flex items-center gap-1.5 ${pwdValidation.hasSpecial ? "text-emerald-700 font-medium" : "text-slate-500"}`}>
                        {pwdValidation.hasSpecial ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <div className="w-1.5 h-1.5 rounded-full bg-slate-400 mx-1 shrink-0" />
                        )}
                        <span>Special symbol (!@#$...)</span>
                      </div>
                    </div>
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-brand-600 hover:bg-brand-700 text-white font-medium text-sm rounded-xl shadow-sm hover:shadow transition-all disabled:opacity-50 mt-2 cursor-pointer"
              >
                {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{mode === "register" ? "Create Account" : "Sign In"}</span>
              </button>
            </form>

            {/* Google Sign-In Option */}
            {googleClientId && (
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div className="relative flex py-1 items-center justify-center">
                  <span className="text-xs text-slate-400 uppercase tracking-wider bg-white px-2">or continue with</span>
                </div>

                {googleLoading && (
                  <div className="w-full flex items-center justify-center gap-2 py-2.5 px-4 border border-slate-200 rounded-xl bg-slate-50 text-slate-600 text-sm">
                    <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
                    <span>Authenticating with Google...</span>
                  </div>
                )}

                {!googleLoading && googleScriptError && (
                  <div className="w-full flex items-center justify-between gap-2 py-2.5 px-3.5 border border-slate-200 rounded-xl bg-slate-50 text-slate-600 text-xs">
                    <span>Google Sign-In couldn&apos;t load.</span>
                    <button
                      type="button"
                      onClick={() => setGoogleRetryCount((c) => c + 1)}
                      className="font-semibold text-brand-600 hover:text-brand-700 hover:underline cursor-pointer shrink-0"
                    >
                      Retry
                    </button>
                  </div>
                )}

                {!googleLoading && !googleReady && !googleScriptError && (
                  <div className="w-full h-[44px] flex items-center justify-center gap-2 border border-slate-200 rounded-xl bg-slate-50/70 text-slate-400 text-xs">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Loading Google Sign-In...</span>
                  </div>
                )}

                <div
                  className={
                    googleLoading || googleScriptError
                      ? "hidden"
                      : googleReady
                        ? "w-full flex justify-center min-h-[44px]"
                        : "w-full flex justify-center h-0 overflow-hidden"
                  }
                >
                  <div ref={googleButtonRef} className="w-full flex justify-center" />
                </div>
              </div>
            )}

            {/* Security / Workspace Assurance */}
            <div className="bg-brand-50/60 rounded-xl p-3 border border-brand-100 flex items-start gap-2.5 text-xs text-slate-700">
              <ShieldCheck className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />
              <span>
                {mode === "register"
                  ? "Each doctor automatically receives an isolated tenant workspace with a unique practice slug."
                  : "Practice owners and clinic staff authenticate into isolated clinic records."}
              </span>
            </div>

            {/* Mode Switch & Back to Home */}
            <div className="space-y-3 pt-2 text-center text-sm">
              {mode === "register" ? (
                <p className="text-slate-600">
                  Already registered?{" "}
                  <Link href="/login" replace className="text-brand-600 font-semibold hover:text-brand-700 hover:underline">
                    Sign in here
                  </Link>
                </p>
              ) : (
                <p className="text-slate-600">
                  New doctor?{" "}
                  <Link href="/register" replace className="text-brand-600 font-semibold hover:text-brand-700 hover:underline">
                    Register practice
                  </Link>
                </p>
              )}

              <div>
                <Link
                  href="/"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{BRAND_CONFIG.backToHome}</span>
                </Link>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

