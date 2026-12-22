# Component 1: EMR Schema, Migration & RBAC Core

**Status:** Implemented & Verified on branch `emr`  
**Parent Spec:** [EMR_PRD.md](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/docs/emr/EMR_PRD.md) (v1.1)  
**Migration:** [034_emr_foundation.py](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/alembic/versions/034_emr_foundation.py) (`down_revision = "033_inventory_dispatch_and_reversals"`)

---

## 1. Purpose & Scope

Component 1 establishes the **data model, database migration, PostgreSQL Row-Level Security (RLS), and RBAC/timezone foundation** for Electronic Medical Records (EMR). No EMR API routes or UI screens are exposed yet (those are built in Components 2–8); instead, this layer guarantees that every downstream route, service, and UI component shares:

1. A **clean-slate, constraint-enforced schema** across 8 new EMR tables and 4 extended core tables.
2. **Fail-closed multi-tenant isolation** via `tenant_id` foreign keys and PostgreSQL `FORCE ROW LEVEL SECURITY`.
3. **One canonical role & access policy engine** mirrored 1:1 between backend (`staff.py`, `emr_access.py`, `deps.py`) and frontend (`lib/api.ts`).

---

## 2. Architectural Reasoning (Why It Was Built This Way)

### 2.1 Nullable `appointments.patient_id` FK (`ON DELETE RESTRICT`)
Previously, `Appointment.patient_id` had no foreign key and `appointment_service.py` generated a throwaway `uuid.uuid4()`. In Component 1:
- `appointments.patient_id` now references `patients.id` with `ON DELETE RESTRICT` and an index (`ix_appointments_patient_id`).
- `appointment_service.py` defaults `patient_id=None` until dashboard patient linking (Component 3) supplies a verified `Patient.id`.
- **Why keep it nullable?** Unauthenticated public online booking is out of scope for V1; keeping `patient_id` nullable lets future public bookings be stored safely with `patient_id = NULL` and linked to a `Patient` record at check-in without breaking FK integrity.
- **Why `RESTRICT`?** Patients with clinical history must be soft-deactivated (`is_active = false`), never hard-deleted.

### 2.2 Uniform `Uuid` & Dialect-Adaptive `JSON` / `JSONB`
All 8 new models use SQLAlchemy's generic `Uuid` type and `JSON().with_variant(JSONB(astext_type=Text()), "postgresql")`. This ensures identical behavior across **SQLite** (local dev & fast unit tests) and **PostgreSQL** (production & RLS tests), matching `inventory.py`.

### 2.3 Atomic Per-Clinic Patient Codes (`patient_code_counters`)
Human-friendly IDs (`PT-0001`, `PT-0002`, ...) are scoped per clinic (`UniqueConstraint("tenant_id", "patient_code")`). A dedicated `patient_code_counters` table (keyed by `tenant_id`) allows `SELECT ... FOR UPDATE` in PostgreSQL and transaction locking in SQLite so concurrent patient creations in the same clinic never collide.

### 2.4 Nullable `attending_staff_id` & `appointment_id` on `emr_encounters`
- **`appointment_id` (`UniqueConstraint`, nullable, `SET NULL`):** Guarantees at most one EMR encounter per booked appointment, while allowing multiple `NULL` rows for walk-in visits (`visit_type = 'WALK_IN'`).
- **`attending_staff_id` (nullable `StaffMember` FK, `SET NULL`):** Post-migration `023`, `appointments.staff_id` is always `NOT NULL` (pointing to a `StaffMember`). However, a **Clinic Owner** can start and conduct a walk-in visit directly without a `StaffMember` row—so `attending_staff_id = NULL` represents a Clinic Owner walk-in, while non-null represents a Staff Doctor's visit.

### 2.5 Immutable Amendment Diffs vs. PHI-Free Audit Logs
Clinical records are never silently edited after locking or hard-deleted:
- `emr_encounter_amendments` stores `AMEND` / `VOID` events with mandatory `reason` plus `before_snapshot` and `after_snapshot` JSON diffs (restricted to Clinic Owner).
- Application `audit_events` remain strictly **PHI-free** (UUIDs, actor role, action, timestamp only), keeping sensitive clinical text isolated inside `emr_encounter_amendments`.

### 2.6 Direct `tenant_id` on All 8 Tables for Uniform Postgres RLS
Even child tables like `emr_prescription_items` carry a direct `tenant_id` column (`NOT NULL`, indexed, `FK -> tenants.id`). This avoids expensive subquery joins inside RLS policies and lets every EMR table share the exact same fail-closed `tenant_isolation` policy (`USING` + `WITH CHECK` on `app.tenant_id`).

### 2.7 Mutually Exclusive Role Precedence (Backend + Frontend SSOT)
Clinic staff roles are free-text strings (e.g., `"Junior Doctor"`, `"Senior Nurse"`, `"Lab Technician"`, `"Lab Tech Triage Assistant"`). To guarantee deterministic, non-overlapping permissions across both Python (`staff.py`) and TypeScript (`lib/api.ts`), classifiers enforce strict precedence:
1. `is_doctor_role` (highest — excludes non-doctor keywords like nurse/assistant/technician)
2. `is_pharmacist_role` (no EMR access in V1)
3. `is_lab_tech_role` (upload/remove attachments on today's drafts)
4. `is_emr_triage_role` (demographics, allergy/blood-group alerts, vitals, draft uploads, today's Rx print)

### 2.8 Clinic-Timezone "Today" & Active Assigned Visit Window
Server UTC midnight (`20:00Z`) is already `01:30` the next day in `Asia/Kolkata`. Using server UTC would prematurely cut off a Staff Doctor's active consultation or a Receptionist's Rx printing.
- `get_clinic_today(tenant)` converts `now_utc` using `ZoneInfo(tenant.timezone)` (defaulting safely to `Asia/Kolkata`).
- `has_active_assigned_visit(...)` grants a Staff Doctor read access to a patient's profile, timeline, and attachments **only** while an assigned non-cancelled `Appointment` or non-voided `EmrEncounter` exists for `clinic_today`—remaining valid until clinic midnight even immediately after locking the visit.

### 2.9 SQLite `batch_alter_table` Trigger Preservation
On SQLite, `op.batch_alter_table("appointments")` recreates the table to add `fk_appointments_patient_id_patients`, which silently drops SQLite triggers (`trg_appointment_no_overlap_insert` and `trg_appointment_no_overlap_update`). Migration `034_emr_foundation.py` explicitly drops those triggers before `batch_alter_table` and recreates them immediately afterward in both `upgrade()` and `downgrade()`.

---

## 3. Entity Relationship Diagram

```mermaid
erDiagram
    TENANTS ||--o{ PATIENTS : owns
    TENANTS ||--|| PATIENT_CODE_COUNTERS : sequences
    DOCTORS ||--o{ PATIENTS : clinic_owner
    PATIENTS ||--o{ APPOINTMENTS : "optional_link (RESTRICT)"
    PATIENTS ||--o{ EMR_ENCOUNTERS : visits
    APPOINTMENTS ||--o| EMR_ENCOUNTERS : "0..1 encounter"
    STAFF_MEMBERS ||--o{ EMR_ENCOUNTERS : "attending_staff (nullable)"
    EMR_ENCOUNTERS ||--o| EMR_VITALS : records
    EMR_ENCOUNTERS ||--o| EMR_PRESCRIPTIONS : generates
    EMR_PRESCRIPTIONS ||--o{ EMR_PRESCRIPTION_ITEMS : contains
    INVENTORY_ITEMS ||--o{ EMR_PRESCRIPTION_ITEMS : "optional_link (SET NULL)"
    EMR_ENCOUNTERS ||--o{ EMR_ATTACHMENTS : attaches
    EMR_ENCOUNTERS ||--o{ EMR_ENCOUNTER_AMENDMENTS : audits
```

---

## 4. Flows & Access Control Diagrams

### 4.1 Actor & Role Resolution (`resolve_emr_actor_role`)

```mermaid
flowchart TD
    A["Authenticated Principal (current_doctor)"] --> B{"_token_scope == 'tenant'?"}
    B -- No --> X["EmrActorRole.NONE (403)"]
    B -- Yes --> C{"_is_staff == True?"}
    C -- No --> O["EmrActorRole.OWNER"]
    C -- Yes --> D{"staff.can_login AND status == 'active'?"}
    D -- No --> X
    D -- Yes --> E{"is_doctor_role?"}
    E -- Yes --> SD["EmrActorRole.STAFF_DOCTOR"]
    E -- No --> F{"is_pharmacist_role?"}
    F -- Yes --> X
    F -- No --> G{"is_lab_tech_role?"}
    G -- Yes --> LT["EmrActorRole.LAB_TECH"]
    G -- No --> H{"is_emr_triage_role?"}
    H -- Yes --> TR["EmrActorRole.TRIAGE"]
    H -- No --> X
```

### 4.2 Encounter Lifecycle & Policy Gates

```mermaid
stateDiagram-v2
    [*] --> DRAFT: "Start Visit (Appointment or Walk-in)"
    DRAFT --> DRAFT: "Triage/Lab Tech: vitals & uploads (clinic_today)\nDoctor/Owner: clinical notes & eRx"
    DRAFT --> LOCKED: "Doctor / Owner: Complete & Lock"
    DRAFT --> VOIDED: "Admin Void / Empty Cancelled Draft"
    LOCKED --> AMENDED: "Admin Amend (reason + before/after snapshot)"
    LOCKED --> VOIDED: "Admin Void (reason + snapshot)"
    AMENDED --> AMENDED: "Admin Amend"
    AMENDED --> VOIDED: "Admin Void"
```

### 4.3 Staff Doctor "Active Assigned Visit" Check (`clinic_today`)

```mermaid
flowchart LR
    Req["Staff Doctor Requests\nProfile / Timeline / Attachment"] --> SameTenant{"Same tenant_id?"}
    SameTenant -- No --> Deny["Deny (403 / 404)"]
    SameTenant -- Yes --> Today["Compute clinic_today in tenant.timezone"]
    Today --> CheckAppt{"Non-CANCELLED Appointment\nfor (patient, staff, clinic_today)?"}
    CheckAppt -- Yes --> Allow["Allow Read-Only Access\n(valid until clinic midnight)"]
    CheckAppt -- No --> CheckEnc{"Non-VOIDED EmrEncounter\nfor (patient, staff, clinic_today)?"}
    CheckEnc -- Yes --> Allow
    CheckEnc -- No --> Deny
```

---

## 5. Policy Matrix (`emr_access.py`)

| Policy Helper | Owner | Staff Doctor | Triage (Receptionist / Nurse) | Lab Tech | Pharmacist / Other |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `can_read_patient_profile` | Always | Active assigned visit today | Always (route filters fields) | No | No |
| `can_read_patient_timeline` | Always | Active assigned visit today | No | No | No |
| `can_edit_encounter_clinical` | `DRAFT` | Own `DRAFT` today | No | No | No |
| `can_edit_encounter_vitals` | `DRAFT` | Own `DRAFT` today | `DRAFT` today | No | No |
| `can_upload_encounter_attachment` | `DRAFT` | Own `DRAFT` today | `DRAFT` today | `DRAFT` today | No |
| `can_print_encounter_rx` | `LOCKED` / `AMENDED` | Own `LOCKED` / `AMENDED` today | `LOCKED` / `AMENDED` today | No | No |
| `can_download_emr_attachment` | Non-deleted | Active assigned visit today | Own upload on `DRAFT` today | Own upload on `DRAFT` today | No |

---

## 6. Verification Summary

- **Backend EMR & Migration Tests:** [test_emr_foundation.py](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/tests/test_emr_foundation.py) (5/5 passed) and [test_migrations_populated.py](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/tests/test_migrations_populated.py) (14 passed, 1 live-Postgres skipped) verify ORM constraints, SQLite `034` upgrade/downgrade/re-upgrade + overlap trigger preservation, offline PostgreSQL DDL & RLS policies, clinic-timezone midnight boundaries, and all RBAC policy helpers.
- **Frontend Role Helpers:** [test_emr_role_helpers.mjs](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/scripts/test_emr_role_helpers.mjs) wired into `npm test` verifies 1:1 parity between `lib/api.ts` and `backend/app/models/staff.py`.
- **Full Frontend Gate:** `npm test`, `npx tsc --noEmit`, `npm run lint`, and `npm run build` all exited `0`.
