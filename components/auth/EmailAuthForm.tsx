"use client";

import { useState, useEffect, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useRedirectIfAuthenticated } from "@/hooks/useRedirectIfAuthenticated";
import Link from "next/link";
import {
  Loader2,
  ArrowLeft,
  Mail,
  User,
} from "lucide-react";
import {
  loginWithEmail,
  registerWithEmail,
  authenticateWithGoogle,
  verifyEmail,
  resendVerificationEmail,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import AuthSplitShell from "@/components/auth/AuthSplitShell";
import AuthInput from "@/components/auth/AuthInput";
import StatusBanner from "@/components/ui/StatusBanner";
import { PasswordStrengthChecklist, PasswordStrengthMeter, evaluatePasswordStrength } from "@/components/auth/PasswordStrengthChecklist";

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
  const { hasMinLength, hasUpper, hasLower, hasNumber, hasSpecial } =
    evaluatePasswordStrength(password);
  const isValid = hasMinLength && hasUpper && hasLower && hasNumber && hasSpecial;
  return {
    hasMinLength,
    hasUppercase: hasUpper,
    hasLowercase: hasLower,
    hasDigit: hasNumber,
    hasSpecial,
    isValid,
  };
}

function ResetQueryObserver({
  onResetDetected,
  onGoogleTargetDetected,
}: {
  onResetDetected: () => void;
  onGoogleTargetDetected: (targetSlug: string) => void;
}) {
  const searchParams = useSearchParams();
  const isReset = searchParams.get("reset") === "1";
  const googleTarget = (searchParams.get("google_target") || "").trim().toLowerCase();

  useEffect(() => {
    if (isReset) {
      onResetDetected();
    }
  }, [isReset, onResetDetected]);

  useEffect(() => {
    if (googleTarget) {
      onGoogleTargetDetected(googleTarget);
    }
  }, [googleTarget, onGoogleTargetDetected]);

  return null;
}

export default function EmailAuthForm({ mode, initialEmail = "", initialToken = "" }: EmailAuthFormProps) {
  const router = useRouter();
  useRedirectIfAuthenticated(mode === "login" || mode === "register", {
    skipIfQueryParam: "google_target",
  });
  const [step, setStep] = useState<"auth" | "verify">(mode === "verify" ? "verify" : "auth");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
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
  const [googleTargetSlug, setGoogleTargetSlug] = useState<string | null>(null);
  const [verifiedRedirecting, setVerifiedRedirecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const googleButtonRef = useRef<HTMLDivElement>(null);
  const autoVerifiedTokenRef = useRef<string | null>(null);
  const isVerifyingRef = useRef(false);
  const googleClientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || "";
  const pwdValidation = validatePassword(password);

  const handleResetDetected = useRef(() => {
    setResetSuccess(true);
  }).current;
  const handleGoogleTargetDetected = useRef((targetSlug: string) => {
    setGoogleTargetSlug(targetSlug);
  }).current;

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
      const authData = await authenticateWithGoogle(
        credential,
        googleTargetSlug || undefined
      );
      if (authData?.redirect_url && authData?.handoff_code) {
        const targetUrl = authData.redirect_url.includes("#code=")
          ? authData.redirect_url
          : `${authData.redirect_url}#code=${encodeURIComponent(authData.handoff_code)}`;
        window.location.assign(targetUrl);
        return;
      }
      router.replace("/portal");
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
    if (!googleClientId || step === "verify") return;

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
        text: "continue_with",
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
  }, [googleClientId, mode, step, googleRetryCount]);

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

      if (authData?.doctor) {
        router.replace("/portal");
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
      const cooldownMatch = errMsg.match(/(\d+)\s+second/i);
      if (cooldownMatch) {
        const remaining = parseInt(cooldownMatch[1], 10);
        if (!Number.isNaN(remaining) && remaining > 0) {
          setCooldown(Math.min(60, remaining));
        }
      }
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

    const loginPortalType: "admin" | "staff" = "admin";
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
        setError("Please enter your clinic owner email and password.");
        return;
      }

      if (!isValidEmail(cleanEmail)) {
        logger.warn("Auth", `Validation rejected invalid owner email on apex: ${cleanEmail}`);
        setError("Please sign in with your clinic owner email address. Staff sign in directly on their clinic web address.");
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
          if (authData.verification_email_queued) {
            // Do not lock Resend behind a 60s client cooldown when delivery runs asynchronously;
            // if delivery fails in the background, the user can immediately request a resend.
            setCooldown(0);
            setError(null);
            setInfoMessage(`We're sending a 6-digit verification code to ${cleanEmail}. Please enter it below to activate your practice.`);
          } else if (authData.verification_email_sent) {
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
        authData = await loginWithEmail(cleanEmail.toLowerCase(), password, loginPortalType, "owner");
        logger.info("Auth", `Authentication successful via email (${mode})`, {
          doctorId: authData?.doctor?.id,
          email: authData?.doctor?.email,
          portalType: loginPortalType,
          onboardingCompleted: authData?.doctor?.onboarding_completed,
        });
      }

      if (authData?.doctor) {
        router.replace("/portal");
      }
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : "Authentication failed. Please try again.";
      logger.error(`Authentication failure (${mode})`, err, { email, mode }, "Auth");
      setError(errMsg);
    } finally {
      setLoading(false);
    }
  };

  const isRegister = mode === "register";

  return (
    <AuthSplitShell
      panelSide={isRegister ? "right" : "left"}
      panelHeading={isRegister ? "Welcome Back!" : "Hello, Welcome!"}
      panelSubtext={isRegister ? "Already have an account?" : "Don\u2019t have an account?"}
      switchLabel={isRegister ? "Login" : "Register"}
      switchHref={isRegister ? "/login" : "/register"}
      showBackToHome={isRegister}
    >
      {step === "verify" ? (
        /* Email Verification Step */
        <div className="w-full space-y-5">
          <div className="text-center space-y-2.5">
            <div className="w-12 h-12 bg-brand-50 text-brand-600 rounded-2xl flex items-center justify-center mx-auto border border-brand-100">
              <Mail className="w-6 h-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-hospital-textMain">Verify your email</h1>
              <p className="text-hospital-textMuted text-sm mt-1">
                We sent a 6-digit code to{" "}
                <span className="font-semibold text-hospital-textMain">{email}</span>.
              </p>
            </div>
          </div>

          {infoMessage && (
            <StatusBanner
              variant="success"
              message={infoMessage}
              onDismiss={() => setInfoMessage(null)}
            />
          )}

          {error && (
            <StatusBanner
              variant="error"
              message={error}
              onDismiss={() => setError(null)}
            />
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <div>
              <label
                className="block text-xs font-semibold text-hospital-textMuted mb-1.5"
                htmlFor="verification-code"
              >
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
                className="w-full text-center text-2xl font-mono tracking-[0.25em] py-3 bg-hospital-surface border border-hospital-border rounded-xl text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-1 focus:ring-brand-600 focus:border-brand-600 focus:bg-hospital-card transition-colors disabled:opacity-50"
              />
            </div>

            <button
              type="submit"
              disabled={loading || verifiedRedirecting || !verificationCode.trim()}
              className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-brand-600 hover:bg-brand-700 text-white font-semibold text-sm rounded-xl shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
            >
              {(loading || verifiedRedirecting) && (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              )}
              <span>
                {verifiedRedirecting
                  ? "Verified! Redirecting..."
                  : loading
                    ? "Verifying..."
                    : "Verify & Activate Practice"}
              </span>
            </button>
          </form>

          <div className="flex flex-col items-center gap-3 pt-3 border-t border-hospital-border text-sm text-hospital-textMuted">
            <div className="flex items-center gap-2 text-xs">
              <span>Didn&apos;t receive the code?</span>
              <button
                type="button"
                disabled={cooldown > 0 || resending || verifiedRedirecting}
                onClick={handleResend}
                className="font-semibold text-brand-600 hover:text-brand-700 hover:underline disabled:text-hospital-textSubtle disabled:no-underline flex items-center gap-1 cursor-pointer"
              >
                {resending && <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />}
                <span>{cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}</span>
              </button>
            </div>

            <div className="flex items-center gap-4">
              <button
                type="button"
                disabled={verifiedRedirecting}
                onClick={() => {
                  setStep("auth");
                  setError(null);
                  setInfoMessage(null);
                }}
                className="text-xs text-hospital-textMuted hover:text-hospital-textMain transition-colors cursor-pointer inline-flex items-center gap-1 disabled:opacity-50"
              >
                <ArrowLeft className="w-3 h-3" aria-hidden="true" />
                <span>Change email address</span>
              </button>

              <Link
                href="/login"
                className="text-xs font-semibold text-brand-600 hover:text-brand-700 hover:underline"
              >
                Sign in instead
              </Link>
            </div>
          </div>
        </div>
      ) : (
        /* Authentication Form (Login or Register) */
        <>
          <div className="w-full text-center">
            <h1 className="text-2xl font-bold tracking-tight text-hospital-textMain">
              {isRegister ? "Registration" : "Login"}
            </h1>
          </div>

          {mode === "login" && (
            <Suspense fallback={null}>
              <ResetQueryObserver
                onResetDetected={handleResetDetected}
                onGoogleTargetDetected={handleGoogleTargetDetected}
              />
            </Suspense>
          )}

          {resetSuccess && !error && (
            <div className="w-full">
              <StatusBanner
                variant="success"
                message="Password set. Log in with your new password."
                onDismiss={() => setResetSuccess(false)}
              />
            </div>
          )}

          {error && (
            <div className="w-full">
              <StatusBanner
                variant="error"
                message={error}
                onDismiss={() => setError(null)}
              />
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="w-full flex flex-col gap-2.5">
            {isRegister && (
              <AuthInput
                id="full-name"
                name="fullName"
                type="text"
                label="Full Name"
                autoComplete="name"
                required
                disabled={loading}
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Full Name (e.g. Dr. Priya Sharma)"
                icon={<User className="w-4 h-4" />}
              />
            )}

            <AuthInput
              id="email"
              name="email"
              type="email"
              label={isRegister ? "Email Address" : "Clinic Owner Email"}
              autoComplete="email"
              required
              disabled={loading}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error) setError(null);
              }}
              placeholder={isRegister ? "Email Address" : "Clinic Owner Email"}
              icon={<Mail className="w-4 h-4" />}
            />

            <AuthInput
              id="password"
              name="password"
              type="password"
              label="Password"
              autoComplete={isRegister ? "new-password" : "current-password"}
              required
              disabled={loading}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError(null);
              }}
              placeholder={isRegister ? "Password (8+ chars, A-z, 0-9, !@#)" : "Password"}
            />

            {!isRegister && (
              <div className="flex flex-col items-center gap-1.5">
                <Link
                  href="/auth/forgot-password"
                  className="text-xs font-semibold text-hospital-textMuted hover:text-brand-600 transition-colors"
                >
                  Forgot Password?
                </Link>
                <p className="text-[11px] text-hospital-textSubtle text-center">
                  Clinic staff? Sign in directly on your clinic&apos;s web address.
                </p>
              </div>
            )}

            {isRegister && (
              <>
                <PasswordStrengthMeter password={password} />
                <AuthInput
                  id="confirm-password"
                  name="confirmPassword"
                  type="password"
                  label="Confirm Password"
                  autoComplete="new-password"
                  required
                  disabled={loading}
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Confirm Password"
                />
                {confirmPassword && password !== confirmPassword && (
                  <p className="text-xs text-amber-600">Passwords do not match yet.</p>
                )}
                {password.length > 0 && <PasswordStrengthChecklist password={password} />}
              </>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-brand-600 hover:bg-brand-700 text-white font-semibold text-sm rounded-xl shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              <span>{isRegister ? "Register" : "Login"}</span>
            </button>
          </form>

          {/* Continue with Google Option */}
          <div className="w-full space-y-2 pt-0.5">
            <div className="relative flex items-center">
              <div className="flex-grow border-t border-hospital-border" />
              <span className="shrink mx-3 text-[11px] font-medium text-hospital-textMuted uppercase tracking-wider">
                Or
              </span>
              <div className="flex-grow border-t border-hospital-border" />
            </div>

            {googleClientId ? (
              <>
                {googleLoading && (
                  <div className="w-full flex items-center justify-center gap-2 py-2.5 px-4 border border-hospital-border rounded-xl bg-hospital-surface text-hospital-textMuted text-sm">
                    <Loader2 className="w-4 h-4 animate-spin text-brand-600" aria-hidden="true" />
                    <span>Authenticating with Google...</span>
                  </div>
                )}

                {!googleLoading && googleScriptError && (
                  <div className="w-full flex items-center justify-between gap-2 py-2.5 px-3.5 border border-hospital-border rounded-xl bg-hospital-surface text-hospital-textMuted text-xs">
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
                  <div className="w-full h-[44px] flex items-center justify-center gap-2 border border-hospital-border rounded-xl bg-hospital-surface text-hospital-textSubtle text-xs">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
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
              </>
            ) : (
              <button
                type="button"
                disabled={loading || googleLoading}
                onClick={() => {
                  setError(
                    "Google Sign-In is not configured for this environment. Please set NEXT_PUBLIC_GOOGLE_CLIENT_ID or continue with email and password."
                  );
                }}
                className="w-full h-10 flex items-center justify-center gap-2.5 px-4 bg-hospital-card hover:bg-hospital-surface border border-hospital-border rounded-xl text-sm font-semibold text-hospital-textMain shadow-2xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
                <span>Continue with Google</span>
              </button>
            )}
          </div>

          {/* Legal Consent Notice */}
          <p className="text-center text-[11px] text-hospital-textMuted leading-relaxed">
            By continuing, you agree to our{" "}
            <Link
              href="/terms"
              className="font-semibold text-brand-600 hover:text-brand-700 hover:underline"
            >
              Terms of Service
            </Link>{" "}
            and{" "}
            <Link
              href="/privacy"
              className="font-semibold text-brand-600 hover:text-brand-700 hover:underline"
            >
              Privacy Policy
            </Link>
            .
          </p>
        </>
      )}
    </AuthSplitShell>
  );
}

