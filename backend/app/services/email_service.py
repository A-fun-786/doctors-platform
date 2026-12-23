import abc
import smtplib
import threading
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from typing import Any, Dict, List, Optional
from urllib.parse import quote

import httpx
from tenacity import (
    retry,
    retry_if_exception_type,
    stop_after_attempt,
    wait_exponential,
)

from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger("email_service")

_RESEND_HTTP_TIMEOUT = httpx.Timeout(5.0, connect=3.0, read=5.0)
_resend_client_lock = threading.Lock()
_resend_http_client: Optional[httpx.Client] = None


def get_resend_http_client() -> httpx.Client:
    """Return the shared thread-safe httpx.Client for Resend API dispatches."""
    global _resend_http_client
    with _resend_client_lock:
        if _resend_http_client is None or _resend_http_client.is_closed:
            _resend_http_client = httpx.Client(timeout=_RESEND_HTTP_TIMEOUT)
        return _resend_http_client


def close_resend_http_client() -> None:
    """Close the shared Resend httpx.Client cleanly on application shutdown."""
    global _resend_http_client
    with _resend_client_lock:
        if _resend_http_client is not None:
            try:
                if not _resend_http_client.is_closed:
                    _resend_http_client.close()
            finally:
                _resend_http_client = None


class BaseEmailBackend(abc.ABC):
    """Abstract base class for email delivery backends."""

    @abc.abstractmethod
    def send(
        self,
        to_email: str,
        subject: str,
        text_content: str,
        html_content: Optional[str] = None,
    ) -> bool:
        """Send an email to a single recipient."""
        raise NotImplementedError


class MemoryEmailBackend(BaseEmailBackend):
    """In-memory outbox backend for testing and development assertion."""

    def __init__(self) -> None:
        self.outbox: List[Dict[str, Any]] = []

    def send(
        self,
        to_email: str,
        subject: str,
        text_content: str,
        html_content: Optional[str] = None,
    ) -> bool:
        message_data = {
            "to": to_email,
            "subject": subject,
            "text": text_content,
            "html": html_content,
        }
        self.outbox.append(message_data)
        logger.info("Email recorded in memory outbox", to=to_email, subject=subject)
        return True

    def clear(self) -> None:
        self.outbox.clear()


class ConsoleEmailBackend(BaseEmailBackend):
    """Console logging backend for local development."""

    def __init__(self) -> None:
        self.outbox: List[Dict[str, Any]] = []

    def send(
        self,
        to_email: str,
        subject: str,
        text_content: str,
        html_content: Optional[str] = None,
    ) -> bool:
        message_data = {
            "to": to_email,
            "subject": subject,
            "text": text_content,
            "html": html_content,
        }
        self.outbox.append(message_data)
        logger.info(
            "==== [DEV EMAIL OUTBOX] ====\n"
            f"To: {to_email}\n"
            f"Subject: {subject}\n"
            f"Body:\n{text_content}\n"
            "============================"
        )
        return True

    def clear(self) -> None:
        self.outbox.clear()


class SMTPEmailBackend(BaseEmailBackend):
    """Production SMTP email delivery with tenacity-powered retry resilience."""

    def __init__(self) -> None:
        self.settings = get_settings()

    @retry(
        stop=stop_after_attempt(3),
        wait=wait_exponential(multiplier=0.5, min=0.5, max=4),
        retry=retry_if_exception_type((smtplib.SMTPException, OSError, TimeoutError)),
        reraise=True,
    )
    def _send_smtp(self, msg: MIMEMultipart, to_email: str) -> None:
        host = self.settings.SMTP_HOST
        port = self.settings.SMTP_PORT
        user = self.settings.SMTP_USER
        password = self.settings.SMTP_PASSWORD
        use_ssl = self.settings.SMTP_SSL
        use_tls = self.settings.SMTP_TLS

        if use_ssl:
            server = smtplib.SMTP_SSL(host, port, timeout=10)
        else:
            server = smtplib.SMTP(host, port, timeout=10)

        try:
            if not use_ssl and use_tls:
                server.starttls()
            if user and password:
                server.login(user, password)
            server.sendmail(self.settings.EMAIL_FROM, [to_email], msg.as_string())
        finally:
            try:
                server.quit()
            except Exception:
                pass

    def send(
        self,
        to_email: str,
        subject: str,
        text_content: str,
        html_content: Optional[str] = None,
    ) -> bool:
        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"] = f"{self.settings.EMAIL_FROM_NAME} <{self.settings.EMAIL_FROM}>"
        msg["To"] = to_email

        msg.attach(MIMEText(text_content, "plain", "utf-8"))
        if html_content:
            msg.attach(MIMEText(html_content, "html", "utf-8"))

        try:
            self._send_smtp(msg, to_email)
            logger.info("Email delivered successfully via SMTP", to=to_email, subject=subject)
            return True
        except Exception as exc:
            logger.error("Failed to send email via SMTP after retries", to=to_email, error=str(exc))
            raise


class ResendEmailBackend(BaseEmailBackend):
    """Resend HTTP API email delivery."""

    def __init__(self) -> None:
        self.settings = get_settings()

    def send(
        self,
        to_email: str,
        subject: str,
        text_content: str,
        html_content: Optional[str] = None,
    ) -> bool:
        api_key = self.settings.RESEND_API_KEY
        if not api_key:
            logger.warning("Resend API key missing; email suppressed", to=to_email)
            return False

        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "User-Agent": f"{self.settings.BRAND_NAME}/1.0",
        }
        payload: Dict[str, Any] = {
            "from": f"{self.settings.EMAIL_FROM_NAME} <{self.settings.EMAIL_FROM}>",
            "to": [to_email],
            "subject": subject,
            "text": text_content,
        }
        if html_content:
            payload["html"] = html_content

        client = get_resend_http_client()
        response = client.post("https://api.resend.com/emails", json=payload, headers=headers)
        if response.status_code in (200, 201):
            logger.info("Email delivered via Resend API", to=to_email)
            return True
        else:
            logger.error("Resend API failed", status_code=response.status_code, body=response.text)
            response.raise_for_status()
            return False


class SESEmailBackend(BaseEmailBackend):
    """AWS SES email delivery using boto3."""

    def __init__(self) -> None:
        self.settings = get_settings()

    def send(
        self,
        to_email: str,
        subject: str,
        text_content: str,
        html_content: Optional[str] = None,
    ) -> bool:
        try:
            import boto3
            from botocore.config import Config
        except ImportError:
            logger.error("boto3 is not installed for SES backend")
            return False

        client = boto3.client(
            "ses",
            region_name=self.settings.AWS_SES_REGION,
            config=Config(
                connect_timeout=5,
                read_timeout=10,
                retries={"max_attempts": 2, "mode": "standard"},
            ),
        )
        body: Dict[str, Any] = {
            "Text": {"Charset": "UTF-8", "Data": text_content},
        }
        if html_content:
            body["Html"] = {"Charset": "UTF-8", "Data": html_content}

        try:
            client.send_email(
                Source=f"{self.settings.EMAIL_FROM_NAME} <{self.settings.EMAIL_FROM}>",
                Destination={"ToAddresses": [to_email]},
                Message={
                    "Subject": {"Charset": "UTF-8", "Data": subject},
                    "Body": body,
                },
            )
            logger.info("Email delivered via AWS SES", to=to_email)
            return True
        except Exception as exc:
            logger.error("Failed to send email via SES", error=str(exc))
            raise


class EmailService:
    """Unified email service with pluggable backend resolution and templating."""

    def __init__(self, backend: Optional[BaseEmailBackend] = None) -> None:
        self.settings = get_settings()
        self._backend = backend or self._resolve_backend()

    def _resolve_backend(self) -> BaseEmailBackend:
        backend_name = self.settings.EMAIL_BACKEND.lower().strip()
        if backend_name == "memory":
            return MemoryEmailBackend()
        elif backend_name == "smtp":
            return SMTPEmailBackend()
        elif backend_name == "resend":
            return ResendEmailBackend()
        elif backend_name == "ses":
            return SESEmailBackend()
        else:
            return ConsoleEmailBackend()

    @property
    def backend(self) -> BaseEmailBackend:
        return self._backend

    def set_backend(self, backend: BaseEmailBackend) -> None:
        """Dynamically replace backend (useful in unit/integration test suites)."""
        self._backend = backend

    def build_owner_url(self, path: str = "/") -> str:
        """Build an owner-account or billing URL pointing to the main GoSmartClinic apex domain."""
        base = (self.settings.FRONTEND_URL or "").rstrip("/")
        clean_path = f"/{path.lstrip('/')}" if path else "/"
        return f"{base}{clean_path}"

    def build_tenant_url(self, tenant_slug: str, path: str = "/") -> str:
        """Build a tenant-scoped transactional URL pointing to `{slug}.{TENANT_BASE_DOMAIN}` (FR-14)."""
        from app.core.config import tenant_base_url
        base = tenant_base_url(tenant_slug, self.settings).rstrip("/")
        clean_path = f"/{path.lstrip('/')}" if path else "/"
        return f"{base}{clean_path}"

    def send_verification_email(
        self,
        to_email: str,
        doctor_name: str,
        otp: str,
        token: str,
        tenant_slug: Optional[str] = None,
    ) -> bool:
        """
        Build and dispatch verification email containing 6-digit OTP and verification URL.
        """
        clean_name = doctor_name or "Doctor"
        expires_minutes = self.settings.EMAIL_VERIFICATION_EXPIRE_MINUTES
        frontend_url = self.settings.FRONTEND_URL.rstrip("/")
        encoded_email = quote(to_email)
        verify_url = f"{frontend_url}/verify-email?token={token}&email={encoded_email}"

        subject = f"Verify your {self.settings.BRAND_NAME} account"

        text_content = (
            f"Hello {clean_name},\n\n"
            f"Thank you for registering with {self.settings.BRAND_NAME}. "
            "Please verify your email address to complete your clinic account setup.\n\n"
            f"Your 6-digit verification code is: {otp}\n\n"
            "Or verify directly by clicking the link below:\n"
            f"{verify_url}\n\n"
            f"This code and verification link will expire in {expires_minutes} minutes.\n"
            f"If you did not create an account with {self.settings.BRAND_NAME}, you can safely ignore this email.\n"
        )

        html_content = f"""<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Verify your {self.settings.BRAND_NAME} account</title>
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 24px; color: #1e293b; }}
    .container {{ max-width: 540px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; padding: 32px; }}
    .header {{ text-align: center; margin-bottom: 24px; }}
    .header h1 {{ font-size: 22px; font-weight: 700; color: #0f172a; margin: 0; }}
    .otp-card {{ background: #f1f5f9; border-radius: 8px; padding: 18px; text-align: center; margin: 24px 0; }}
    .otp-code {{ font-size: 32px; font-weight: 800; letter-spacing: 6px; color: #2563eb; font-family: monospace; }}
    .btn {{ display: block; width: 100%; box-sizing: border-box; text-align: center; background-color: #2563eb; color: #ffffff !important; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: 600; margin: 20px 0; }}
    .footer {{ font-size: 13px; color: #64748b; line-height: 1.5; margin-top: 24px; border-top: 1px solid #e2e8f0; padding-top: 16px; text-align: center; }}
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>{self.settings.BRAND_NAME}</h1>
    </div>
    <p>Hello <strong>{clean_name}</strong>,</p>
    <p>Thank you for registering. Please verify your email address to complete your clinic account setup.</p>
    
    <div class="otp-card">
      <div style="font-size: 12px; text-transform: uppercase; color: #64748b; font-weight: 600; margin-bottom: 6px;">Your Verification Code</div>
      <div class="otp-code">{otp}</div>
    </div>

    <a href="{verify_url}" class="btn">Verify Email Address</a>

    <p style="font-size: 13px; color: #64748b;">
      This code and link will expire in <strong>{expires_minutes} minutes</strong>.
    </p>

    <div class="footer">
      If you did not create an account with {self.settings.BRAND_NAME}, you can safely ignore this email.
    </div>
  </div>
</body>
</html>"""

        return self.backend.send(
            to_email=to_email,
            subject=subject,
            text_content=text_content,
            html_content=html_content,
        )

    def send_password_reset_email(
        self,
        to_email: str,
        doctor_name: str,
        otp: str,
        token: str,
        tenant_slug: Optional[str] = None,
    ) -> bool:
        """
        Build and dispatch password-reset email containing 6-digit OTP and reset URL.
        Follows the same template pattern as send_verification_email.
        """
        clean_name = doctor_name or "Doctor"
        expires_minutes = self.settings.PASSWORD_RESET_EXPIRE_MINUTES
        frontend_url = self.settings.FRONTEND_URL.rstrip("/")
        encoded_email = quote(to_email)
        reset_url = f"{frontend_url}/auth/reset-password?token={token}&email={encoded_email}"

        subject = f"Reset your {self.settings.BRAND_NAME} password"

        text_content = (
            f"Hello {clean_name},\n\n"
            f"We received a request to reset your {self.settings.BRAND_NAME} password.\n\n"
            f"Your 6-digit reset code is: {otp}\n\n"
            "Or reset your password directly by clicking the link below:\n"
            f"{reset_url}\n\n"
            f"This code and link will expire in {expires_minutes} minutes.\n"
            f"If you did not request a password reset, you can safely ignore this email. "
            "Your password will remain unchanged.\n"
        )

        html_content = f"""<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Reset your {self.settings.BRAND_NAME} password</title>
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 24px; color: #1e293b; }}
    .container {{ max-width: 540px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; padding: 32px; }}
    .header {{ text-align: center; margin-bottom: 24px; }}
    .header h1 {{ font-size: 22px; font-weight: 700; color: #0f172a; margin: 0; }}
    .otp-card {{ background: #f1f5f9; border-radius: 8px; padding: 18px; text-align: center; margin: 24px 0; }}
    .otp-code {{ font-size: 32px; font-weight: 800; letter-spacing: 6px; color: #2563eb; font-family: monospace; }}
    .btn {{ display: block; width: 100%; box-sizing: border-box; text-align: center; background-color: #2563eb; color: #ffffff !important; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: 600; margin: 20px 0; }}
    .footer {{ font-size: 13px; color: #64748b; line-height: 1.5; margin-top: 24px; border-top: 1px solid #e2e8f0; padding-top: 16px; text-align: center; }}
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>{self.settings.BRAND_NAME}</h1>
    </div>
    <p>Hello <strong>{clean_name}</strong>,</p>
    <p>We received a request to reset your password. Use the code below or click the button to set a new password.</p>

    <div class="otp-card">
      <div style="font-size: 12px; text-transform: uppercase; color: #64748b; font-weight: 600; margin-bottom: 6px;">Your Reset Code</div>
      <div class="otp-code">{otp}</div>
    </div>

    <a href="{reset_url}" class="btn">Reset Password</a>

    <p style="font-size: 13px; color: #64748b;">
      This code and link will expire in <strong>{expires_minutes} minutes</strong>.
    </p>

    <div class="footer">
      If you did not request a password reset, you can safely ignore this email. Your password will remain unchanged.
    </div>
  </div>
</body>
</html>"""

        return self.backend.send(
            to_email=to_email,
            subject=subject,
            text_content=text_content,
            html_content=html_content,
        )

    def send_appointment_confirmation_email(
        self,
        to_email: str,
        patient_name: str,
        clinic_name: str,
        doctor_name: str,
        appointment_date: str,
        appointment_time: str,
        tenant_slug: str,
    ) -> bool:
        """Dispatch a tenant-scoped patient appointment confirmation email linking to `{slug}.{TENANT_BASE_DOMAIN}`."""
        clinic_url = self.build_tenant_url(tenant_slug, "/")
        clean_patient = patient_name or "Patient"
        subject = f"Appointment confirmed at {clinic_name}"
        text_content = (
            f"Hello {clean_patient},\n\n"
            f"Your appointment with {doctor_name} at {clinic_name} is confirmed for "
            f"{appointment_date} at {appointment_time}.\n\n"
            f"Clinic portal: {clinic_url}\n"
        )
        html_content = (
            f"<p>Hello <strong>{clean_patient}</strong>,</p>"
            f"<p>Your appointment with <strong>{doctor_name}</strong> at <strong>{clinic_name}</strong> "
            f"is confirmed for <strong>{appointment_date}</strong> at <strong>{appointment_time}</strong>.</p>"
            f'<p><a href="{clinic_url}">Visit {clinic_name}</a></p>'
        )
        return self.backend.send(
            to_email=to_email,
            subject=subject,
            text_content=text_content,
            html_content=html_content,
        )


email_service = EmailService()
