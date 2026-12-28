# GoSmart Clinic — Documentation Index

This directory contains the architecture guides, feature specifications, UI progress trackers, and production runbooks for the **GoSmart Clinic** multi-tenant SaaS platform.

> For repository-wide coding rules, verification commands, and quick file lookups, see [`AGENTS.md`](../AGENTS.md) at the repository root.

---

## Core Architecture & Guides

| Document | Description |
| :--- | :--- |
| [`PROJECT_GUIDE.md`](./PROJECT_GUIDE.md) | Central project & architecture guide covering frontend, backend, database, multi-tenant subdomains, Android APK pipeline, and file-by-file references. |
| [`AGENTS.md`](../AGENTS.md) | Repository-wide coding rules, architecture map, and verification commands. |

---

## Feature & Subsystem Documentation

| Directory / Document | Scope |
| :--- | :--- |
| [`docs/feature/appointment/`](./feature/appointment/) | Appointment concurrency, slot capacity, schedule engine, calendar UI (`APPOINTMENT_SYSTEM.md`, `appointment_system_calender_ui.md`). |
| [`docs/feature/staff management/`](./feature/staff%20management/) | Staff roster architecture, domain-qualified User IDs, RBAC, and authentication (`STAFF_MANAGEMENT_ARCHITECTURE.md`). |
| [`docs/feature/subdomain/`](./feature/subdomain/) | Multi-tenant clinic subdomain routing and workspace PRD (`PRD_CLINIC_SUBDOMAINS.md`, `clinic_subdomains_progress.md`). |
| [`docs/feature/email/`](./feature/email/) | Email registration, verification tokens, and password reset flows. |
| [`docs/features/use-this-plan-users-mdaffanahmed-gem/`](./features/use-this-plan-users-mdaffanahmed-gem/) & [`docs/features/make-implementation-plan-to-implemen/`](./features/make-implementation-plan-to-implemen/) | Clinic inventory module: catalogue, batches & staff inventory flag, then deduction-first pharmacy Dispatch / owner-only Stock Intake / History workspace with FEFO dispatch and reversals. |
| [`docs/features/`](./features/) | Feature execution plans, QA logs, and implementation summaries (e.g., `p0-3-startup-migration-vs-neon-rls-r`, `p0-4-missing-privacy-policy-terms-of`, `p1-high-priority-launch-risks`). |

---

## UI, Refactoring & Bug Architecture

| Directory | Scope |
| :--- | :--- |
| [`docs/ui-progress/`](./ui-progress/) | Desktop dashboard redesign — full-height sidebar with expandable Inventory submenu, analytics Overview & typography (`DESKTOP_DASHBOARD_REDESIGN.md`), Stitch-aligned Appointments, Manage Staff, Settings, Clinic Portal (`/portal` with Clinic Dashboard Overview parity & EMR Service) & Clinic Inventory 5-viewport redesigns + extracted shared `components/ui/*` primitives (`RESPONSIVE_UI_TRANSFORMATION.md`), landing page plan (`LANDING_PAGE_PLAN.md`), floating header architecture (`FLOATING_HEADER_ARCHITECTURE.md`), dashboard menu & settings (`menu-ui.md`), DashboardShell refactor, theme SSOT progress (`theme_ui_progress.md`), and responsive QA. |
| [`docs/refactor/`](./refactor/) | Refactoring implementation plan and progress logs. |
| [`docs/bugs/`](./bugs/) | Root-cause analyses and architecture fixes (e.g., `PORTAL_MOBILE_SERVICES_OVERFLOW.md`, `PORTAL_MOBILE_FILTER_DROPDOWN.md`, `REUSABLE_ICON_COPY_BUTTON.md`, `AUTH_WELCOME_PANEL_BRANDING_REMOVAL.md`, `MOBILE_BACK_NAVIGATION_ARCHITECTURE.md`, `inventory/ADD_ITEM_CATALOGUE_SEARCH_FLINCH.md`). |

---

## Production & Operations

| Document | Description |
| :--- | :--- |
| [`docs/production/deployment.md`](./production/deployment.md) | Production deployment guide and environment configuration. |
| [`docs/production/staging_pipeline.md`](./production/staging_pipeline.md) | Staging deployment and verification pipeline (`staging` branch, Neon RLS, CI smoke checks). |
| [`docs/production/dr_and_cutover_runbook.md`](./production/dr_and_cutover_runbook.md) | Disaster recovery, Neon PostgreSQL RLS provisioning, and production cutover runbook. |
| [`docs/production/architecture_hardening_log.md`](./production/architecture_hardening_log.md) | Architectural hardening log (calendar N+1 fixes, moving-window rate limiting, scheduling row locks, `apiFetch` resilience). |
| [`docs/production/pre_prod_audit_and_hardening.md`](./production/pre_prod_audit_and_hardening.md) | Pre-production security audit and hardening checklist. |
| [`docs/production/account_migration_guide.md`](./production/account_migration_guide.md) | Account and tenant migration procedures. |
| [`docs/production/productionization_progress.md`](./production/productionization_progress.md) | Chronological productionization progress log. |
