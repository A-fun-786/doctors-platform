# Staging Testing Guide & Best Practices (Dev & QA)

*Last updated: December 22, 2026*  
*Related docs:* [`staging_pipeline.md`](./staging_pipeline.md) · [`staging_setup_status.md`](./staging_setup_status.md)

---

## 1. Staging Environment Overview & Access

| Component | URL / Target | Protection / Isolation |
|---|---|---|
| **Frontend (Apex)** | `https://staging.gosmartclinic.com` | Protected by **Vercel Authentication** (SSO) + `X-Robots-Tag: noindex, nofollow` |
| **Frontend (Clinic Subdomains)** | `https://<clinic-slug>.staging.gosmartclinic.com` | Routed via Vercel Edge Middleware (`lib/tenant-edge.ts`) |
| **Backend API (Direct)** | `https://api-staging.gosmartclinic.com` | Railway `staging` (`doctors-platform` service, `ENVIRONMENT=staging`) |
| **Backend API (Proxied)** | `https://staging.gosmartclinic.com/api/v1/*` | Same-origin Vercel proxy injecting `PROXY_SHARED_SECRET` |
| **Database** | Neon PostgreSQL `staging` branch | Isolated from `main`; runtime enforces non-owner `app_user` RLS |
| **Cache / Rate Limit** | Railway `redis-staging` | Isolated from production Redis |

### Current Staging Runtime Configuration & Caveats
- **`ALLOW_MOCK_AUTH=false`**: Real JWT/password authentication is enforced (no mock auth).
- **`EMAIL_BACKEND=console`**: Emails (verification codes, password resets) are **not** sent via Resend; they are printed to Railway runtime logs. Read them with:
  ```bash
  railway logs -e staging -s doctors-platform -n 50
  ```
- **`STORAGE_BACKEND=local`**: File uploads use ephemeral container storage unless `S3_*` R2 credentials are added to Railway `staging`.
- **Google OAuth**: Disabled unless `GOOGLE_CLIENT_ID` is configured in Railway `staging`.

---

## 2. How to Test the Current State on Staging

### A. Quick Health & Security Smoke Checks (CLI)
For automated or CLI requests against `staging.gosmartclinic.com`, either use `vercel curl` (authenticated via Vercel CLI) or pass the `VERCEL_AUTOMATION_BYPASS_SECRET` stored in GitHub Environment `staging`:

```bash
# 1. Direct Railway backend health & DB connectivity
curl -i https://api-staging.gosmartclinic.com/health
curl -i https://api-staging.gosmartclinic.com/api/v1/health/database

# 2. Full Vercel Edge -> Railway proxy health (via Vercel CLI)
vercel curl /api/v1/health --deployment https://staging.gosmartclinic.com

# 3. Verify SEO/crawling guardrails (via Vercel CLI or bypass header)
vercel curl /robots.txt --deployment https://staging.gosmartclinic.com
curl -sS -I -H "x-vercel-protection-bypass: <BYPASS_SECRET>" https://staging.gosmartclinic.com/ | grep -i x-robots-tag
```

Expected results:
- `/health` → `200 {"status":"healthy"}`
- `/api/v1/health/database` → `200 {"status":"healthy","database":"connected"}`
- `/api/v1/health` → `200` with `"environment":"staging"`
- `/robots.txt` → `User-Agent: *` / `Disallow: /`
- `x-robots-tag: noindex, nofollow`

### B. End-to-End Functional Test Checklist (Browser)
Open `https://staging.gosmartclinic.com` in Chrome/Safari and sign in with your Vercel team account when prompted by Vercel Authentication.

1. **Owner Registration & Clinic Setup**
   - Register a new clinic owner using a test email (e.g., `qa.clinic1@example.com`).
   - Fetch the verification code from `railway logs -e staging -s doctors-platform` and complete verification.
   - Claim a clinic slug (e.g., `qa-clinic-1`) in `/portal` or Dashboard Profile, configure working hours, and verify the public page loads at `https://qa-clinic-1.staging.gosmartclinic.com`.
2. **Public Booking & Double-Booking Guard**
   - On `https://qa-clinic-1.staging.gosmartclinic.com`, select a date and time slot and submit a booking.
   - Confirm the slot disappears / respects capacity and concurrent booking returns `409 Conflict` rather than creating duplicate visits.
3. **Staff Provisioning, Reset Code & RBAC**
   - As clinic owner, create a **Receptionist** and a **Staff Doctor** in the Staff tab.
   - Generate the 6-digit setup/reset code for each, open `/staff/reset-password`, and set their passwords.
   - Log in with the domain-qualified User ID (`name@qa-clinic-1.gosmartclinic.com`) and verify:
     - **Staff Doctor** sees only their own bookings, can mark them completed, and **cannot** book, reschedule, cancel, or edit clinic working hours (`403`).
     - **Receptionist** can book, reschedule, and cancel, **cannot** mark appointments completed (`403`), and **cannot** see masked owner-only HR fields (`base_salary_paise`, emergency contact).
4. **Calendar, Reschedule & Clinical Notes**
   - Reschedule an appointment and update `reason` / `notes`; verify both persist after page reload.
   - Verify primary-doctor rescheduling targets `primary` slots accurately.
5. **Inventory & Stock Ledger**
   - Create an expiry-controlled item, receive stock in two batches, dispatch/consume stock, and verify batch expiry & stock status (`IN_STOCK` / `LOW_STOCK`) update accurately.
6. **Multi-Tenant RLS Isolation**
   - Create a second clinic (`qa-clinic-2`) and confirm neither clinic's appointments, staff, nor inventory items are visible to the other.

---

## 3. Best Practices for Developers

1. **Run Local Gates Before Pushing to `staging`**
   - Backend: `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` and `ruff check backend/`
   - Frontend: `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`
2. **Use the `staging` Branch Pipeline**
   - Push or merge feature branches into `staging`.
   - `CI/CD Pipeline` (`.github/workflows/ci.yml`) automatically runs lint, tests, PostgreSQL RLS verification, Docker build/push (`:staging`), and then invokes `.github/workflows/staging-deploy.yml` (`workflow_call`) to migrate Neon `staging` and run live smoke checks.
   - Never push untested schema migrations directly to `main`/`production`; always validate `alembic upgrade head` + `alembic check` on `staging` first.
3. **Never Cross-Contaminate Environments**
   - Keep local `.env` pointed at local Postgres/SQLite—never point local dev servers at production Neon or production Redis.
   - Keep `NEXT_PUBLIC_API_URL=""` in Vercel `staging` so all browser traffic flows through the same-origin `/api/v1/*` proxy.
4. **Promote Cleanly**
   - Once verified on `staging`, sync fixes back to `develop` and open a PR to `main` / `production`.

---

## 4. Best Practices for Testers (QA)

1. **Test Through the Real Edge Path**
   - Always test UI and API flows through `https://staging.gosmartclinic.com` and `https://<slug>.staging.gosmartclinic.com` (not `api-staging.gosmartclinic.com` directly) so Vercel Middleware, CORS, and `PROXY_SHARED_SECRET` are exercised.
2. **Use Isolated, Clearly Named Test Data**
   - Prefix test clinics and accounts with `qa-` (e.g., `qa-dental-dec22`) so test data is easy to identify and clean up without resetting the whole `staging` DB.
3. **Verify Negative & Permission Paths**
   - Test both happy paths and role/boundary rejections (`401` on revoked/expired tokens, `403` on non-owner schedule edits or cross-role actions, `409` on slot conflicts).
4. **Capture Actionable Bug Reports**
   - Every backend response includes an `x-request-id` header and JSON error details. When filing a bug, include:
     - Exact URL & clinic slug
     - Logged-in role (Owner / Staff Doctor / Receptionist / Public)
     - `x-request-id` from DevTools Network tab + Console errors
     - Matching Railway log snippet (`railway logs -e staging -s doctors-platform`)
     - Steps to reproduce and expected vs. actual behavior
