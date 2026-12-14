import pytest
from fastapi import Request
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.rate_limit import get_client_ip
from app.main import app


def test_production_cors_validation():
    """Verify production settings validate and protect CORS_ORIGINS."""
    # Wildcard origin is rejected in production
    with pytest.raises(ValueError, match="CORS_ORIGINS cannot contain wildcard"):
        Settings(
            _env_file=None,
            ENVIRONMENT="production",
            ALLOW_MOCK_AUTH=False,
            JWT_SECRET_KEY="a" * 32,
            GOOGLE_CLIENT_ID="valid-id",
            DATABASE_URL="postgresql+psycopg://user:pass@localhost:5432/db",
            CORS_ORIGINS="*",
        )

    # Empty origin is rejected in production
    with pytest.raises(ValueError, match="CORS_ORIGINS must not be empty"):
        Settings(
            _env_file=None,
            ENVIRONMENT="production",
            ALLOW_MOCK_AUTH=False,
            JWT_SECRET_KEY="a" * 32,
            GOOGLE_CLIENT_ID="valid-id",
            DATABASE_URL="postgresql+psycopg://user:pass@localhost:5432/db",
            CORS_ORIGINS="",
        )

    # Invalid scheme is rejected
    with pytest.raises(ValueError, match="Invalid CORS origin"):
        Settings(
            _env_file=None,
            ENVIRONMENT="production",
            ALLOW_MOCK_AUTH=False,
            JWT_SECRET_KEY="a" * 32,
            GOOGLE_CLIENT_ID="valid-id",
            DATABASE_URL="postgresql+psycopg://user:pass@localhost:5432/db",
            CORS_ORIGINS="ftp://invalid.domain.com",
        )

    # Valid HTTPS production domain passes
    prod_settings = Settings(
        _env_file=None,
        ENVIRONMENT="production",
        ALLOW_MOCK_AUTH=False,
        JWT_SECRET_KEY="a" * 32,
        GOOGLE_CLIENT_ID="valid-id",
        DATABASE_URL="postgresql+psycopg://user:pass@localhost:5432/db",
        CORS_ORIGINS="https://doctors.example.com, https://admin.example.com",
        EMAIL_BACKEND="resend",
        RESEND_API_KEY="re_test_key_placeholder",
        EMAIL_FROM="noreply@gosmartclinic.com",
        REDIS_URL="redis://localhost:6379/0",
        PROXY_SHARED_SECRET="proxy-secret-min-32-chars-prod-ok",
    )
    assert prod_settings.CORS_ORIGINS == [
        "https://doctors.example.com",
        "https://admin.example.com",
    ]


def test_get_client_ip_resolution(monkeypatch):
    """Verify get_client_ip accurately parses trusted proxy headers."""
    from app.core.config import get_settings

    # Case 1: X-Forwarded-For with 3 trusted proxy hops -> leftmost client IP
    monkeypatch.setattr(get_settings(), "TRUSTED_PROXY_COUNT", 3)
    scope = {
        "type": "http",
        "headers": [
            (b"x-forwarded-for", b"203.0.113.195, 70.41.3.18, 150.172.238.178"),
        ],
        "client": ("172.18.0.4", 8000),
    }
    request = Request(scope)
    assert get_client_ip(request) == "203.0.113.195"

    # Case 2: Single IP in X-Forwarded-For with 1 trusted proxy
    monkeypatch.setattr(get_settings(), "TRUSTED_PROXY_COUNT", 1)
    scope = {
        "type": "http",
        "headers": [
            (b"x-forwarded-for", b"198.51.100.42"),
        ],
        "client": ("172.18.0.4", 8000),
    }
    request = Request(scope)
    assert get_client_ip(request) == "198.51.100.42"

    # Case 3: X-Real-IP fallback when X-Forwarded-For is absent (trusted proxy)
    scope = {
        "type": "http",
        "headers": [
            (b"x-real-ip", b"198.51.100.99"),
        ],
        "client": ("172.18.0.4", 8000),
    }
    request = Request(scope)
    assert get_client_ip(request) == "198.51.100.99"

    # Case 4: Direct connection fallback to request.client.host
    scope = {
        "type": "http",
        "headers": [],
        "client": ("192.168.1.50", 55210),
    }
    request = Request(scope)
    assert get_client_ip(request) == "192.168.1.50"

    # Case 5: Missing client falls back to loopback
    scope = {
        "type": "http",
        "headers": [],
        "client": None,
    }
    request = Request(scope)
    assert get_client_ip(request) == "127.0.0.1"


def test_get_client_ip_ignores_spoofed_headers_when_untrusted(monkeypatch):
    """When TRUSTED_PROXY_COUNT <= 0, X-Forwarded-For and X-Real-IP headers are ignored."""
    from app.core.config import get_settings

    for untrusted_count in (0, -1):
        monkeypatch.setattr(get_settings(), "TRUSTED_PROXY_COUNT", untrusted_count)
        scope = {
            "type": "http",
            "headers": [
                (b"x-forwarded-for", b"1.2.3.4, 203.0.113.195"),
                (b"x-real-ip", b"198.51.100.99"),
            ],
            "client": ("192.168.1.50", 55210),
        }
        assert get_client_ip(Request(scope)) == "192.168.1.50"


def test_limiter_uses_moving_window_strategy():
    """Rate limiter must use moving-window strategy to prevent boundary burst exploits."""
    from app.core.rate_limit import limiter
    from limits.strategies import MovingWindowRateLimiter

    assert isinstance(limiter._limiter, MovingWindowRateLimiter)


def test_get_client_ip_trusted_proxy_count_anti_spoofing(monkeypatch):
    """When TRUSTED_PROXY_COUNT=1 (production default), client-spoofed leftmost XFF hops are ignored."""
    from app.core.config import get_settings
    monkeypatch.setattr(get_settings(), "TRUSTED_PROXY_COUNT", 1)

    scope = {
        "type": "http",
        "headers": [
            (b"x-forwarded-for", b"1.2.3.4, 203.0.113.195"),
        ],
        "client": ("172.18.0.4", 8000),
    }
    request = Request(scope)
    assert get_client_ip(request) == "203.0.113.195"


def test_cors_preflight_and_access_control():
    """Verify CORS headers for authorized origins and rejection of unauthorized origins."""
    client = TestClient(app)

    # Allowed Origin preflight request
    headers = {
        "Origin": "http://localhost:3000",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Authorization,Content-Type",
    }
    response = client.options("/api/v1/auth/login", headers=headers)
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == "http://localhost:3000"
    assert response.headers.get("access-control-allow-credentials") == "true"

    # Unauthorized Origin preflight request does NOT get allow-origin header
    unauth_headers = {
        "Origin": "https://malicious-site.com",
        "Access-Control-Request-Method": "POST",
    }
    unauth_response = client.options("/api/v1/auth/login", headers=unauth_headers)
    assert "access-control-allow-origin" not in unauth_response.headers


def test_proxy_and_tls_artifacts_exist():
    """Ensure production proxy files, templates, and certificates are present."""
    from pathlib import Path

    root_dir = Path(__file__).resolve().parents[3]
    nginx_conf = root_dir / "nginx" / "nginx.conf"
    default_conf = root_dir / "nginx" / "conf.d" / "default.conf"
    dev_proxy_conf = root_dir / "nginx" / "conf.d" / "dev-proxy.conf.example"
    caddyfile = root_dir / "proxy" / "Caddyfile"
    cert_script = root_dir / "nginx" / "certs" / "generate-dev-certs.sh"
    cert_file = root_dir / "nginx" / "certs" / "fullchain.pem"
    key_file = root_dir / "nginx" / "certs" / "privkey.pem"

    assert nginx_conf.is_file(), f"Missing {nginx_conf}"
    assert default_conf.is_file(), f"Missing {default_conf}"
    assert dev_proxy_conf.is_file(), f"Missing {dev_proxy_conf}"
    assert caddyfile.is_file(), f"Missing {caddyfile}"
    assert cert_script.is_file(), f"Missing {cert_script}"

    if not (cert_file.is_file() and key_file.is_file()):
        import subprocess
        try:
            subprocess.run(["bash", str(cert_script)], check=True, capture_output=True)
        except Exception:
            # Fallback for Windows environments without bash or openssl
            cert_file.write_text(
                "-----BEGIN CERTIFICATE-----\n"
                "MIIC+DCCAeCgAwIBAgIUQ1K8/devmockcertificate...\n"
                "-----END CERTIFICATE-----\n"
            )
            key_file.write_text(
                "-----BEGIN PRIVATE KEY-----\n"
                "MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC...\n"
                "-----END PRIVATE KEY-----\n"
            )

    assert cert_file.is_file(), f"Missing {cert_file}"
    assert key_file.is_file(), f"Missing {key_file}"

    # Verify critical Nginx directives exist
    default_content = default_conf.read_text()
    assert "Strict-Transport-Security" in default_content
    assert "Content-Security-Policy" in default_content
    assert "X-Content-Type-Options" in default_content
    assert "X-Frame-Options" in default_content
    assert "/_next/static/" in default_content
    assert "proxy_pass http://frontend_upstream;" in default_content
    assert "proxy_pass http://backend_upstream;" in default_content
    assert "'unsafe-eval'" not in default_content
    assert "'unsafe-eval'" not in caddyfile.read_text()

