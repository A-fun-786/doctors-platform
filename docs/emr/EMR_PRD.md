# Electronic Medical Records (EMR) — Product Requirements Document (PRD)

> **Status:** Approved v1.1 (Architecture, E2E Flow, UX & UI Hardened)  
> **Target Audience:** Small to medium outpatient clinics (1–10 doctors)  
> **Rollout Approach:** Clean-slate database setup (platform is not live yet; no legacy appointment migration required; public online booking integration deferred — see Future Comment in §3 & §6)

---

## 1. Overview: Problem, Goal & Scope

### The Problem
Today, patient details (name, phone, age, weight, blood group) are stored inside each individual appointment. If a patient visits a clinic 5 times, there is no single patient file connecting their past visits, doctor notes, medicines, or lab reports.

### The Goal
Give every clinic a **single digital medical folder (EMR)** for each patient so:
- **Receptionists & Nurses** can quickly find returning patients, record basic body checks (vitals), and attach lab reports.
- **Doctors** can see the patient's health context during a visit, write clear visit notes, and create a printable prescription in under 2 minutes.
- **Clinic Admins (Owners)** have complete control to browse all patient records, audit changes, edit locked records when needed, and keep patient data secure from unauthorized browsing.

### Success Metrics (What "Good" Looks Like)
- **Fast check-in:** Finding or creating a patient profile takes **< 15 seconds**.
- **Fast consultation:** Recording vitals + visit notes + printing a prescription takes **< 2 minutes**.
- **Zero data leaks:** 100% of EMR reads/writes respect clinic isolation and role boundaries, backed by audit logs.
- **Zero duplicate clutter:** Phone + Name suggestions prevent accidental duplicate patient files for returning patients.

### Version 1 (MVP) Scope
| In Scope (Version 1) | Out of Scope (Later Versions) |
| :--- | :--- |
| Patient Profiles with auto ID (`PT-0001`) + Phone & Name matching + Admin soft-deactivation | Online Patient Portal (patients logging in themselves) & automated duplicate patient merge (V1.1) |
| Background Health Info (allergies with NKDA/unassessed state, chronic illnesses, blood group, past surgeries) | Direct WhatsApp / SMS auto-sending (V1 uses printable/downloadable PDF) |
| Visit Records linked to Appointments **and** Walk-in Queue Visits visible in Calendar | Public online booking auto-linking (ignored in V1; schema prepared via comment for future enablement) |
| Pre-visit Vitals (BP, temp in °F/°C, pulse, SpO2, weight, height, auto-BMI, abnormal flags) | Automated Inventory stock deduction on prescription (V1 is autocomplete only) |
| Doctor Visit Notes (symptoms, findings, diagnosis, advice, follow-up) + Draft/Lock/Amend/Void | Lab machine integrations / HL7 / ABDM / FHIR external exchange |
| Digital Prescriptions with Inventory + Master Catalogue autocomplete, Repeat Last Rx, A4/A5 & Pre-printed Letterhead PDF | Billing / Invoicing module |
| Lab Reports & Scans upload (PDF/images, Receptionist/Nurse/Lab Tech/Doctor/Admin) in **dedicated private storage** + inline viewer | AI clinical transcription / voice-to-text |
| Admin Full Patient Chart Export PDF + Strict Role RBAC + PHI-free Audit Log + Immutable Amendment History | Multi-branch clinic record sharing & offline mobile sync |

---

## 2. Users & Permissions Matrix

Every clinic has a **Clinic Admin (Owner)** and optional **Staff Members** (Staff Doctors, Receptionists, Nurses, Pharmacists, Lab Technicians).

> [!NOTE]
> **Approved Access Rule (Option A + Lab Tech Support):**  
> Only the **Clinic Admin (Owner)** can browse the full **Patients** directory tab, export full charts, deactivate duplicate patients, or amend/void locked records. During an **active assigned visit**, the **Staff Doctor** can view that specific patient's background info, past visits, and lab files in **read-only** mode for safe treatment. **Receptionists & Nurses** can manage demographics, view/edit allergy & blood-group safety alerts, record vitals, upload/remove draft lab files, and print today's prescription (never browse clinical notes or past history). **Lab Technicians** can upload/remove lab reports & scans on active drafts for today's visits (never view clinical notes, prescriptions, or past history).
>
> **Canonical Role Helpers & Access Predicates (Backend + Frontend SSOT):**
> - **Role Classifiers** (in `backend/app/models/staff.py` & `lib/api.ts`, mirroring `is_doctor_role`):
>   - `is_doctor_role(role)` → Clinic Owner / Staff Doctors
>   - `is_emr_triage_role(role)` → Receptionist, Front Desk, Nurse, Medical Assistant
>   - `is_lab_tech_role(role)` → Lab Technician, Pathology / Diagnostics Staff
>   - Pharmacists, Billing Executives, and other staff have **no EMR access** in V1.
> - **"Today's Visit" Predicate:** `encounter.visit_date == clinic_today`, computed in the clinic's configured `tenants.timezone` (default `Asia/Kolkata`, never server UTC).
> - **"Active Assigned Visit" Predicate (Staff Doctor Read Access):** A Staff Doctor may read `GET /patients/{id}`, `GET /patients/{id}/timeline`, and `GET /emr/attachments/{id}/download` **if and only if** the clinic has a non-cancelled appointment or non-voided encounter for `(patient_id, attending_staff_id == current_staff.id)` on `visit_date == clinic_today`. Read access stays valid until `clinic_today` ends (clinic midnight), even immediately after locking the visit.

| Action | Clinic Admin (Owner) | Staff Doctor | Receptionist / Nurse | Lab Technician | Pharmacist / Other Staff |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Browse & search full **Patients** directory tab | Yes | No | Limited *(lookup to book / check-in only, no chart)* | Limited *(today's queue lookup to attach reports)* | No |
| Create / find patient profile & edit basic demographics | Yes | No | Yes | No | No |
| View & edit basic safety alerts (allergies, blood group) | Yes | Yes *(during active assigned visit)* | Yes *(demographics + allergy/blood-group alerts only)* | No | No |
| View & edit chronic conditions / medical history notes | Yes | Yes *(during active assigned visit)* | No | No | No |
| View past visit history, old notes & old lab reports | Yes | Yes *(read-only during active assigned visit)* | No | No | No |
| Record **Vitals** (BP, temp, weight, height, pulse, SpO2) | Yes | Yes *(today's draft)* | Yes *(today's draft)* | No | No |
| Upload / remove **Lab Reports & Scans** on **Draft** | Yes | Yes *(today's draft)* | Yes *(today's draft)* | Yes *(today's draft)* | No |
| Write **Doctor Visit Notes** & **Prescriptions** | Yes | Yes *(own today's draft)* | No | No | No |
| Print/Download **today's** Prescription PDF | Yes | Yes *(today's visit only)* | Yes *(today's visit only, to hand to patient)* | No | No |
| Edit a visit while in **Draft** (before Submit/Complete) | Yes | Yes *(own draft)* | Yes *(vitals/files on active draft)* | Yes *(files on active draft)* | No |
| **Amend** or **Void** a **Submitted (Locked)** visit | Yes *(with reason + amendment history)* | No | No | No | No |
| Export patient medical summary / **full chart PDF** | Yes | No | No | No | No |
| Soft-deactivate duplicate patient profile | Yes | No | No | No | No |

---

## 3. End-to-End User Journeys (How It Works Day-to-Day)

```mermaid
flowchart LR
    A["1. Patient Arrives or Books"] --> B{"Existing Patient?"}
    B -- "Match by Phone + Name" --> C["Select Patient (PT-0001)"]
    B -- "New Patient" --> D["Create Patient Profile"]
    C --> E["2. Start Visit (Appointment or Walk-in)"]
    D --> E
    E --> F["3. Receptionist / Nurse: Enter Vitals & Upload Reports"]
    F --> G["4. Doctor: Review Context, Write Notes & Prescription"]
    G --> H["5. Submit & Lock Visit"]
    H --> I["6. Print Today's Prescription PDF"]
    H --> J["7. Saved to Permanent Patient Timeline (Admin Full Access)"]
```

### Journey 1: Booked Appointment → Full EMR Visit
1. **Booking / Check-in:** Receptionist books an appointment in the dashboard. When entering phone number, the system suggests matching patients (e.g., *"Rahul Sharma — PT-0042"*, *"Priya Sharma — PT-0043"* sharing the same family phone). Receptionist selects the patient (prefilling appointment name, contact, age, gender, blood group) or clicks **"+ New Patient"**.
   > *Future Note (Public Booking):* Unauthenticated public booking (`POST /api/v1/public/tenants/{slug}/appointments`) is out of scope for V1. `appointments.patient_id` remains nullable so that when public booking is enabled later, online bookings stay unlinked (`patient_id = NULL`) until Receptionist/Doctor is prompted to link or create a `Patient` profile at check-in / *"Start Visit"*.
2. **Pre-visit Triage (Receptionist / Nurse / Lab Technician):** Opens today's appointment → clicks **"Add Vitals / Reports"** → Receptionist/Nurse enters BP, temperature (°F/°C), pulse, weight, height (BMI auto-calculates, seeded from appointment height/weight if vitals are empty) and confirms/updates allergy alerts; Receptionist, Nurse, or Lab Technician uploads any blood test PDF or X-ray photo. Saves as **Draft**.
3. **Doctor Consultation:** Doctor opens the appointment from the Calendar → clicks **"Open Visit"**. Sees sticky patient allergy/background banner at the top, today's vitals & uploaded reports (with inline viewer and live refresh), and a read-only sidebar/drawer of that patient's past visits. Doctor types symptoms, diagnosis, follow-up date, and builds the prescription (with Inventory + Master Catalogue autocomplete or 1-click **"Repeat Last Rx"**).
4. **Submit & Lock:** Doctor clicks **"Complete & Lock Visit"**.
   - The visit locks permanently for staff (prevents silent tampering later).
   - The linked Appointment automatically marks as **Completed**.
   - **"Download Rx PDF"** and **"Print Rx"** buttons (supporting A4/A5 and Pre-printed Letterhead mode) appear immediately for both the Doctor and Receptionist (for today's visit only).

### Journey 2: Walk-in Patient (No Prior Appointment)
1. Receptionist or Clinic Admin clicks **"+ Walk-in Visit"** from the Calendar or Patients screen.
2. Searches/selects existing patient or creates a new profile (`PT-XXXX`) and picks the attending doctor.
3. System creates an EMR Visit (`visit_type = WALK_IN`, `status = DRAFT`) and **always surfaces it in the "Today's Walk-ins / Queue" strip inside `CalendarTab`** (filtered to the attending doctor for Staff Doctors, visible to Admin/Receptionist/Lab Tech for triage/uploads) and includes it in daily visit counts.
4. Follows the exact same Vitals/Reports → Doctor Notes → Lock → Print flow.

### Journey 3: Clinic Admin Reviewing, Exporting, or Amending/Voiding Past Records
1. Clinic Admin opens the **Patients** tab in the dashboard sidebar (including quick filters for **Open Drafts** to clean up unsubmitted visits from previous days).
2. Searches by **Patient ID (`PT-0042`)**, **Name**, or **Phone number**.
3. Opens the **Patient Chart** to view:
   - Patient header (demographics, allergies, chronic conditions, blood group) + **"Export Full Chart PDF"** button
   - Chronological **Visit Timeline** (all past consultations, doctors seen, vitals trends, prescriptions, uploaded reports, and any amendment badges)
4. If a correction is needed on a locked visit, only the Admin sees **"Amend Record"** or **"Void Visit"**, must enter a mandatory **Reason**, and the system saves the change along with an immutable entry in `emr_encounter_amendments` and a PHI-free audit log entry.

### Appointment ↔ EMR Lifecycle Edge Cases (Explicit Rules)
- **Cancelling an appointment with a Draft:** If the draft has no doctor clinical notes or prescription items, cancelling the appointment automatically transitions the draft to `VOIDED`. If clinical notes or Rx items exist, cancellation is blocked (`409 Conflict`) and must be handled by the Clinic Admin.
- **Rescheduling / Reassigning an appointment:** Updating `staff_id` or `date` on a `BOOKED` appointment automatically syncs `attending_staff_id` / `visit_date` on any linked `DRAFT` encounter.
- **Completing via existing Calendar "Complete" button:** If a `DRAFT` encounter exists, the Calendar prompts **"Open & Lock Visit"** so notes aren't left hanging; if completed without EMR, the attending doctor/Admin may still create and lock an EMR encounter for that appointment on `clinic_today`.
- **Abandoned Drafts:** Drafts left open past midnight are flagged under Admin's **"Open Drafts"** filter in `PatientsTab` so the Clinic Admin can review, lock, or void them.

---

## 4. Functional Requirements (Simple Breakdown)

### 4.1 Patient Registry & Identity
- **Clinic-scoped Patient ID:** Auto-generated human-friendly code per clinic: `PT-0001`, `PT-0002`, etc. (unique per clinic, never collides across clinics).
- **Basic Profile Fields:** Full Name (required), Phone Number (required), Gender, Date of Birth or Age, Blood Group, Address, Emergency Contact.
- **Smart Duplicate Prevention:**
  - When typing a phone number, show matching profiles in that clinic so family members sharing one phone can be picked cleanly without creating duplicates.
  - Warn (soft warning, not hard block) if exact `Phone + Full Name` already exists in the clinic.
- **Background Medical Profile:**
  - **Allergies** (e.g., Penicillin, Sulfa, Peanuts) with explicit clinical state (`allergies_status`: `UNASSESSED` | `NKDA` [No Known Drug Allergies] | `RECORDED`) — highlighted in a sticky red/amber safety banner.
  - **Chronic Conditions** (e.g., Diabetes Type 2, Hypertension, Asthma).
  - **Past Surgeries / Family History / Notes**.
- **Search, Filter & Deactivation (Admin):** Fast search by Patient ID, name, or phone; filter by last visit date, chronic condition tag, or **Open Drafts**. Admin can soft-deactivate (`is_active = false`) accidental duplicate profiles that have no active visits (full record merge deferred to V1.1).

### 4.2 Clinical Visit (Encounter) & Draft/Lock Lifecycle
- **Two Visit Types:** `APPOINTMENT` (linked to `appointments.id`) or `WALK_IN` (standalone visit displayed in Today's Walk-ins Queue).
- **Status Lifecycle:**
  1. `DRAFT`: Created when triage staff adds vitals/files or doctor starts the consult. Autosaves every few seconds (and on explicit save) with clear recovery state on network failure.
  2. `LOCKED` (Submitted): Set when doctor clicks **"Complete & Lock Visit"**. Records `locked_at` and `locked_by_id`. No staff member can edit after locking.
  3. `AMENDED`: Only Clinic Admin can edit a locked visit, which requires an `amendment_reason`, appends an immutable before/after snapshot to `emr_encounter_amendments`, and writes a PHI-free event to `audit_events`.
  4. `VOIDED`: Only Clinic Admin can void a locked/erroneous visit (or auto-void on empty cancelled draft) with a mandatory `void_reason`. Medical records are never hard-deleted; voided visits are hidden from default timelines with an Admin *"Show voided"* toggle.
- **Visit Note Fields (Simple & Fast):**
  - Chief Complaint / Symptoms (what the patient came for)
  - Clinical Findings / Examination notes
  - Diagnosis (free text + optional common tags)
  - Advice / Instructions (diet, rest, tests to get done)
  - Follow-up Date (optional — e.g., *"Review after 7 days"*)

### 4.3 Vitals & Body Checks
- **Fields:** Blood Pressure (Systolic / Diastolic mmHg), Pulse (bpm), Temperature (entered in clinic's default `°F` or `°C` with UI toggle; persisted canonically in `temperature_c`), SpO2 (%), Weight (kg), Height (cm), Respiratory Rate (optional).
- **Auto-Calculations & Visual Cues:**
  - Automatically calculates **BMI** when height and weight are entered.
  - Highlights out-of-range readings subtly using semantic warning/error colors (`amber-*` / `rose-*`) based on clear adult defaults: Fever (`>= 38.0 °C / 100.4 °F`), Elevated/High BP (`>= 140/90` or `< 90/60`), Low SpO2 (`< 95%`), Abnormal Pulse (`< 50` or `> 110 bpm`).
- **Trends (Admin & Doctor view):** Simple table or mini-chart showing how BP, weight, or temperature changed across visits.

### 4.4 Digital Prescriptions (eRx), Autocomplete & Print Formats
- **Medicine Search:** Typing a medicine name searches the clinic's `InventoryItem` list first (showing form/strength like *"Paracetamol 500mg Tablet"*), then falls back to the platform's master `InventoryCatalogueItem` catalog (using `generic_name`, `strength`, `formulation`, `synonyms`), and always lets the doctor type any custom medicine.
- **Repeat Last Prescription:** For returning patients with a prior prescription, doctors get a 1-click **"Repeat Last Rx"** button to copy previous medicines into the current draft and adjust dosages/durations.
- **Per-Medicine Structured Fields:**
  - Medicine Name (and optional `inventory_item_id` link)
  - Dosage / Strength (e.g., `1 tablet`, `5 ml`)
  - Timing / Frequency (quick-pick buttons like `1-0-1`, `1-1-1`, `0-0-1`, `SOS` + Before/After Food)
  - Duration (e.g., `5 days`, `2 weeks`)
  - Special Instructions (optional)
  - Row reorder & delete (`sort_order`)
- **Printable & Downloadable Prescription PDF (A4 / A5 & Pre-printed Letterhead):**
  - **Paper Size & Letterhead Mode:** Clinic Admin configures defaults in Settings (`rx_paper_size`: `A4` or `A5`; `rx_letterhead_mode`: `digital` or `preprinted`; `rx_letterhead_top_margin_mm`: e.g. `35mm` blank top margin for physical clinic letterheads), with per-print override toggles in the print dialog.
  - **Digital Header Contents:** Clinic Name, Logo, Address/Location, Phone (from `tenants` & `BRAND_CONFIG`), Attending Doctor Name, **Qualification**, **Registration Number** (from `doctors` / `staff_members`), Patient Name, Patient ID (`PT-0042`), Age/Gender, Visit Date.
  - **Body Contents:** Vitals summary (optional toggle), Diagnosis, clean Medicine table, Advice, Follow-up Date, Signature line.
  - Accessible immediately after locking today's visit (Doctor & Receptionist), and anytime later by Clinic Admin.

### 4.5 Lab Reports, Scans, Full Chart Export & Private File Uploads
- **Supported Files:** PDF, JPG, JPEG, PNG, WEBP.
- **Limits:** Max **10 MB per file**, up to **10 files per visit**.
- **Metadata:** File category (`Lab Report`, `X-Ray / Scan`, `Old Prescription`, `Discharge Summary`, `Other`), short title/caption, uploaded by, timestamp.
- **Inline Preview & Draft Removal:** Doctors and Admins can view uploaded images and PDFs inside an inline lightbox/viewer modal without downloading files to local disk. Uploaders, Doctors, and Admins can soft-delete misuploaded files while the encounter is in `DRAFT` (Admin can soft-delete anytime with reason).
- **Dedicated Private Storage:** Stored in a **dedicated private R2/S3 bucket** (`EMR_S3_BUCKET`, with public domain & public ACL disabled) in production, and a **separate unmounted local directory** (`PRIVATE_STORAGE_LOCAL_DIR`, outside `/uploads`) in dev — **never** stored in the public logo bucket or `/uploads` static mount. Accessed strictly via authenticated streaming or 5-minute presigned URLs.
- **Full Patient Chart Export PDF (Clinic Admin Only):** Single-click export compiling patient demographics, allergies/chronic conditions, vitals history table, chronological visits (diagnoses, notes, prescriptions), and attachment index into a clinic-branded PDF.

---

## 5. UX & UI Design Plan

All UI must strictly follow our platform's existing design system:
- Semantic theme tokens only (`brand-*`, `hospital-*`, `amber-*` / `rose-*` for warnings/allergies).
- Reuse `Card`, `Badge`, `StatusBanner`, `Modal` from `components/ui/`.
- Dynamically load new dashboard tabs with `next/dynamic` in `app/dashboard/page.tsx` to keep initial page load fast.
- Modular components (keep each component under ~350–450 lines).

### Navigation, Routing & Entry Points
1. **New Sidebar Tab — `Patients` (Clinic Admin only):**
   - Added in `DashboardShell.tsx` alongside `Appointments`, `Inventory`, `Manage Staff`, registered in `ALLOWED_DASHBOARD_TABS` with owner-only redirect guard in `app/dashboard/page.tsx` (matching `settings`/`android`), and lazy-loaded via `next/dynamic`.
   - Hidden from Staff roles (`!isStaff`), keeping the strict Admin-only directory rule intact.
2. **URL-Backed Workspace State & Unsaved-Changes Protection:**
   - Extend the existing `useUrlTabState` query-param model (`?tab=patients&patient=<id>` for `PatientChartView`; `?tab=calendar&visit=<id>` for `VisitWorkspace`) so browser Back/Forward and accidental page refreshes restore the exact chart or visit without losing context.
   - Attach `beforeunload` and tab-switch confirmation dialogs whenever unsaved draft edits exist.
3. **Inside `CalendarTab` (Appointments + Today's Walk-ins Queue) — For Clinical Staff & Admin:**
   - Every booked appointment row/panel and every row in the **"Today's Walk-ins / Queue"** strip gets a role-aware action button:
     - **Receptionist / Nurse:** `"Add Vitals / Reports"` (and `"Print Today's Rx"` once locked).
     - **Lab Technician:** `"Upload Lab Report"` (for today's visits only).
     - **Doctor / Admin:** `"Start / Open Visit"` (opens `VisitWorkspace` directly).
     - **Pharmacist / Other Staff:** EMR action buttons hidden.
   - Header gets a **"+ Walk-in Visit"** button (for Admin & Receptionist).
4. **Clinic Settings & Doctor Profile Additions:**
   - Add `Qualification` and `Registration Number` inputs in `ProfileTab` (Clinic Owner) and `StaffTab` (for Doctor roles).
   - Add EMR Print & Clinic Preferences card in `SettingsTab`: Clinic Timezone, Default Temperature Unit (`°F` / `°C`), Default Rx Paper Size (`A4` / `A5`), and Letterhead Mode (`Digital Header` / `Pre-printed Letterhead` + top margin mm).

### Key Screens (4 Core Views)
1. **Patients Directory (`PatientsTab.tsx` — Admin Only):**
   - Search bar (`Name`, `Phone`, `PT-XXXX`), filter pills (`All`, `Open Drafts`, `Inactive`), quick stat cards (Total Patients, Visits Today, Active Drafts), and **"+ New Patient"** modal.
   - Fixed-width table (`table-fixed w-full overflow-x-hidden`) with explicit column budget: `Patient ID (11%)`, `Patient Name & Alerts (28%)`, `Phone (16%)`, `Age / Gender (12%)`, `Last Visit (15%)`, `Actions (18%)`.
2. **Patient Chart (`PatientChartView.tsx` — Admin Full View):**
   - **Top Patient Banner:** Name, `PT-0042` badge, Age/Gender, Phone, Blood Group, prominent **Allergy & Chronic Condition pills** (`amber-*` / `rose-*`), plus **"Export Full Chart PDF"** and **"Deactivate"** actions.
   - **Sub-tabs:** `Timeline (Visits)` *(with Amend/Void controls & amendment history accordion)* | `Vitals History` | `Prescriptions` | `Lab Reports & Files` *(inline lightbox viewer)* | `Profile & Health Info`.
3. **In-Visit Workspace (`VisitWorkspace.tsx` — Responsive Split-Pane Screen):**
   - **Sticky Top Safety Bar:** Patient identity + **always-visible Allergy Banner** (explicitly shows recorded allergies in `rose-*`, `"No Known Allergies (NKDA)"`, or `"Allergies Not Assessed"` in `amber-*` — never silent).
   - **Responsive Context Pane:** Left sidebar on desktop (`>= lg`) / slide-over drawer on tablet & smaller screens (`< lg`), containing patient background summary and collapsible **Past Visits** timeline (read-only for attending Doctor & Admin).
   - **Main Form (Role-Aware Sections):**
     - *Section 1 — Vitals & Reports* (Vitals editable by Receptionist/Nurse/Doctor/Admin; Files uploadable/removable on Draft by Receptionist/Nurse/Lab Tech/Doctor/Admin; inline Lightbox/PDF preview + **"Refresh Vitals & Files"** button & focus-revalidation for live Nurse/Lab → Doctor handoff).
     - *Section 2 — Clinical Notes* (editable by Doctor/Admin while Draft; completely hidden from Receptionist/Nurse/Lab Tech).
     - *Section 3 — Prescription Builder* (Inventory + Master Catalogue autocomplete, 1-click **"Repeat Last Rx"** button, frequency chips like `1-0-1`, `After Food`, row reorder/delete; editable by Doctor/Admin).
   - **Sticky Footer Bar:** Explicit autosave state (`"Saved 4s ago"` / `"Saving..."` / `"Save failed — Retry"` keeping in-memory form state safe since `apiFetch` never auto-retries writes, plus `409 Conflict` reload prompt), **"Save Draft"**, **"Complete & Lock Visit"** (Doctor/Admin), **"Download Rx PDF"** (with A4/A5 & Letterhead quick toggle), and **"Print Rx"**.
4. **Printable & Downloadable Prescription & Chart Export (`PrescriptionPrintControls.tsx` + Backend PDF):**
   - Backend generates consistent, clinic-branded **A4/A5 `.pdf` files** (pure-Python **ReportLab** with bundled Unicode font e.g. Noto Sans / DejaVu Sans for regional names and symbols) supporting both **Digital Clinic Header** and **Pre-printed Letterhead** (configurable blank top margin).
   - Frontend provides 1-click **"Download PDF"** (for WhatsApp sharing) and **"Print"** (opens the generated PDF directly in the browser print dialog so physical prints match downloaded PDFs pixel-for-pixel).

---

## 6. Technical Architecture & Database Design

### High-Level Architecture
- **Frontend:** Next.js App Router + React + Tailwind semantic tokens; new `PatientsTab` + `VisitWorkspace` components calling typed helpers in `lib/api.ts` (respecting existing timeout and `GET`-only retry rules).
- **Backend:** FastAPI routes under `/api/v1/patients` and `/api/v1/emr`, cleanly separated into `models/`, `schemas/`, `services/`, and `api/routes/` just like `appointment` and `inventory`.
- **Database:** PostgreSQL (SQLAlchemy 2.0 + Alembic) with strict `tenant_id` scoping, composite indexes, and cross-DB `JSON` columns (ensuring full parity with the SQLite `:memory:` pytest suite).
- **Dedicated Private File Storage:** Because the existing `STORAGE_BACKEND` serves `STORAGE_LOCAL_DIR` publicly at `/uploads` (`main.py`) and serves S3/R2 via `S3_PUBLIC_CUSTOM_DOMAIN` (`storage.py`), EMR files MUST use a separate `get_private_storage()` backend backed by a **dedicated private R2/S3 bucket** (`EMR_S3_BUCKET`, public access disabled) in production and an **unmounted local directory** (`PRIVATE_STORAGE_LOCAL_DIR`, outside `/uploads`) in dev. Downloads go exclusively through authenticated streaming or short-lived (5-minute) presigned URLs from the private bucket.
- **PDF Engine:** Pure-Python **ReportLab** (added to `backend/requirements.txt`) with bundled Unicode TTF font (Noto Sans / DejaVu Sans) for reliable A4/A5, Pre-printed Letterhead, and Full Chart Export rendering.
- **PHI-Free Audit Trail + Dedicated Amendment Log:** Operational events (IDs, actor, role, IP, action, changed field names) write to `audit_events` with **zero PHI**; clinical before/after amendment snapshots are stored strictly in `emr_encounter_amendments` (Admin-only access).

### Entity Relationship Diagram

```mermaid
erDiagram
    TENANTS ||--o{ PATIENTS : owns
    TENANTS ||--o{ EMR_ENCOUNTERS : owns
    PATIENTS ||--o{ APPOINTMENTS : books
    PATIENTS ||--o{ EMR_ENCOUNTERS : has
    APPOINTMENTS ||--o| EMR_ENCOUNTERS : links_to
    DOCTORS ||--o{ EMR_ENCOUNTERS : clinic_owner
    STAFF_MEMBERS ||--o{ EMR_ENCOUNTERS : attending_doctor
    EMR_ENCOUNTERS ||--o| EMR_VITALS : records
    EMR_ENCOUNTERS ||--o| EMR_PRESCRIPTIONS : issues
    EMR_PRESCRIPTIONS ||--o{ EMR_PRESCRIPTION_ITEMS : contains
    INVENTORY_ITEMS ||--o{ EMR_PRESCRIPTION_ITEMS : optional_link
    EMR_ENCOUNTERS ||--o{ EMR_ATTACHMENTS : attaches
    EMR_ENCOUNTERS ||--o{ EMR_ENCOUNTER_AMENDMENTS : records_amendments
```

### New & Updated Database Tables (Clean-Slate Schema)

1. **`patients`**
   - `id` (UUID PK), `tenant_id` (FK → `tenants.id`, indexed), `doctor_id` (FK → `doctors.id`, clinic owner)
   - `patient_code` (String, e.g., `PT-0001` — unique per `(tenant_id, patient_code)`)
   - `full_name` (String, required), `phone` (String, normalized digits, indexed with `tenant_id`)
   - `gender`, `date_of_birth`, `age_years`, `blood_group`, `address`, `emergency_contact`
   - `allergies_status` (`UNASSESSED` | `NKDA` | `RECORDED`, default `UNASSESSED`)
   - `allergies` (`JSON` list of strings), `chronic_conditions` (`JSON` list of strings), `medical_history_notes` (Text)
   - `is_active` (Boolean, default `true`), `created_by_id`, `created_at`, `updated_at`
   - *Indexes:* `(tenant_id, patient_code)` unique, `(tenant_id, phone)`, `(tenant_id, lower(full_name))`

2. **`patient_code_counters`**
   - `tenant_id` (UUID PK, FK → `tenants.id`), `next_seq` (Integer, atomic `SELECT ... FOR UPDATE` increment in Postgres / transaction lock in SQLite so simultaneous patient creates never collide).

3. **`emr_encounters` (Visits)**
   - `id` (UUID PK), `tenant_id` (FK), `doctor_id` (FK → clinic owner), `patient_id` (FK → `patients.id`)
   - `appointment_id` (UUID, nullable, unique FK → `appointments.id` — prevents duplicate EMR records for the same appointment)
   - `attending_staff_id` (UUID, nullable FK → `staff_members.id`; `NULL` means Clinic Owner Doctor)
   - `visit_type` (`APPOINTMENT` | `WALK_IN`), `visit_date` (Date in clinic timezone, indexed)
   - `status` (`DRAFT` | `LOCKED` | `AMENDED` | `VOIDED`)
   - `chief_complaint`, `clinical_findings`, `diagnosis`, `advice`, `follow_up_date`
   - `locked_at`, `locked_by_id`, `last_amended_at`, `last_amended_by_id`, `amendment_reason`, `voided_at`, `voided_by_id`, `void_reason`
   - `version` (Integer, optimistic concurrency lock on draft notes)
   - `created_at`, `updated_at`

4. **`emr_encounter_amendments` (Immutable Clinical Diff Log — Admin Only)**
   - `id` (UUID PK), `tenant_id` (FK), `encounter_id` (FK → `emr_encounters.id`, indexed)
   - `action` (`AMEND` | `VOID`), `actor_id` (UUID), `reason` (Text, required)
   - `before_snapshot` (`JSON`), `after_snapshot` (`JSON`), `created_at` (DateTime)

5. **`emr_vitals`**
   - `id` (UUID PK), `tenant_id` (FK), `encounter_id` (unique FK → `emr_encounters.id`), `patient_id` (FK)
   - `bp_systolic` (Int), `bp_diastolic` (Int), `pulse_bpm` (Int), `temperature_c` (Numeric), `spo2_pct` (Int), `weight_kg` (Numeric), `height_cm` (Numeric), `bmi` (Numeric, computed), `respiratory_rate` (Int)
   - `recorded_by_id`, `recorded_by_role`, `recorded_at`, `updated_at`

6. **`emr_prescriptions` & `emr_prescription_items`**
   - `emr_prescriptions`: `id`, `tenant_id`, `encounter_id` (unique FK), `patient_id`, `prescribed_by_id`, `prescribed_by_name`, `prescribed_by_qualification`, `prescribed_by_registration_no`, `general_instructions`, `created_at`, `updated_at`
   - `emr_prescription_items`: `id`, `prescription_id` (FK), `inventory_item_id` (nullable FK → `inventory_items.id`), `medicine_name` (required), `dosage`, `frequency` (e.g., `1-0-1`), `meal_timing` (`Before Food` | `After Food` | `Anytime`), `duration`, `notes`, `sort_order`

7. **`emr_attachments` (Lab Reports & Scans)**
   - `id` (UUID PK), `tenant_id` (FK), `encounter_id` (FK), `patient_id` (FK)
   - `category` (`LAB_REPORT` | `SCAN_IMAGING` | `OLD_PRESCRIPTION` | `DISCHARGE_SUMMARY` | `OTHER`)
   - `title`, `original_filename`, `mime_type`, `file_size_bytes`, `storage_key` (private bucket/dir key)
   - `uploaded_by_id`, `uploaded_by_role`, `created_at`, `deleted_at`, `deleted_by_id`, `delete_reason` (soft delete)

8. **Updates to Existing Tables (Clean-Slate)**
   - **`appointments`:** Add nullable Foreign Key constraint on `appointments.patient_id` → `patients.id` (`ON DELETE RESTRICT` when non-null; replace current random `uuid.uuid4()` assignment in `appointment_service.py` with real `patient_id` from booking or `NULL`). Keep snapshot `patient_name` / `patient_contact` for fast Calendar rendering.
     - *Future Public Booking Comment:* Keep `appointments.patient_id` nullable so if unauthenticated public booking is enabled later, online bookings are stored with `patient_id = NULL` and linked to a `Patient` at check-in without breaking the FK constraint.
   - **`doctors` & `staff_members`:** Add nullable `qualification` (String(120), e.g., `MBBS, MD`) and `registration_number` (String(80), e.g., NMC / State Medical Council reg no.) for Prescription PDF headers.
   - **`tenants`:** Add `timezone` (String(64), default `"Asia/Kolkata"`), `vitals_temp_unit` (`"F"` | `"C"`, default `"F"`), `rx_paper_size` (`"A4"` | `"A5"`, default `"A4"`), `rx_letterhead_mode` (`"digital"` | `"preprinted"`, default `"digital"`), and `rx_letterhead_top_margin_mm` (Integer, default `35`).

---

## 7. API Endpoints Overview

All endpoints require authentication, enforce `tenant_id` isolation, and respect `must_change_password` and `token_version` checks.

### Patient Endpoints (`/api/v1/patients`)
- `GET /api/v1/patients` — Paginated directory + search (`q` by ID/name/phone) + filter (`has_open_draft`, `include_inactive`). **Clinic Admin only** (returns `403` for staff).
- `GET /api/v1/patients/lookup?phone=...&name=...` — Lightweight match suggestions for booking/check-in (returns only ID, `patient_code`, name, age/gender, blood group — **no clinical notes or history**). Allowed for Admin & Receptionist/Nurse.
- `POST /api/v1/patients` — Create new patient & generate `PT-XXXX`. Allowed for Admin & Receptionist/Nurse.
- `GET /api/v1/patients/{patient_id}` — Patient profile + summary counts (filtered by role: Receptionist/Nurse sees demographics + allergies/blood-group alerts only; attending Doctor during active assigned visit & Admin see full background).
- `PATCH /api/v1/patients/{patient_id}` — Field-level RBAC: Receptionist/Nurse may update demographics + `allergies`/`allergies_status`/`blood_group`; Doctor (during active assigned visit) may update `allergies`, `chronic_conditions`, `medical_history_notes`; Admin may update all fields.
- `PATCH /api/v1/patients/{patient_id}/deactivate` — **Clinic Admin only**. Soft-deactivates (`is_active = false`) an accidental duplicate patient (blocked with `400` if active/booked visits exist).
- `GET /api/v1/patients/{patient_id}/timeline` — Chronological paginated history of visits, vitals, prescriptions, attachments, and amendment badges. **Admin only** (or read-only for attending Doctor during an active assigned visit).
- `GET /api/v1/patients/{patient_id}/export/pdf` — **Clinic Admin only**. Streams full patient medical summary & timeline PDF (`application/pdf`, `Cache-Control: private, no-store`).

### EMR Visit Endpoints (`/api/v1/emr`)
- `GET /api/v1/emr/walk-ins?date=YYYY-MM-DD` — Lists today's Walk-in visits for the `CalendarTab` queue strip (filtered to attending doctor for Staff Doctors; all clinic walk-ins for Admin, Receptionist/Nurse, and Lab Technician).
- `POST /api/v1/emr/encounters` — Create or fetch existing Draft encounter for an `appointment_id`, or create a new `WALK_IN` encounter.
- `GET /api/v1/emr/encounters/{encounter_id}` — Fetch encounter details (strictly filtered by role: Receptionist/Nurse sees vitals, attachments, allergy alerts & today's Rx print availability; Lab Technician sees patient code/name + attachments only; attending Doctor & Admin see full notes/Rx/context).
- `PUT /api/v1/emr/encounters/{encounter_id}/vitals` — Create/update vitals on a `DRAFT` visit (Receptionist/Nurse, Doctor, Admin).
- `PATCH /api/v1/emr/encounters/{encounter_id}/notes` — Autosave/update clinical notes on a `DRAFT` visit (Attending Doctor or Admin only; checks `version` and returns `409 Conflict` on mismatch).
- `PUT /api/v1/emr/encounters/{encounter_id}/prescription` — Save/update structured prescription items on a `DRAFT` visit (Attending Doctor or Admin only).
- `GET /api/v1/emr/patients/{patient_id}/last-prescription` — Fetches the most recent locked prescription items to power **"Repeat Last Rx"** (Attending Doctor during active assigned visit or Admin only).
- `POST /api/v1/emr/encounters/{encounter_id}/lock` — Lock & complete the visit (Attending Doctor or Admin only; marks linked appointment `COMPLETED`).
- `POST /api/v1/emr/encounters/{encounter_id}/amend` — **Clinic Admin only**. Updates a `LOCKED` visit with mandatory `amendment_reason`, records immutable snapshot in `emr_encounter_amendments`, and writes PHI-free event to `audit_events`.
- `POST /api/v1/emr/encounters/{encounter_id}/void` — **Clinic Admin only**. Marks an erroneous/abandoned visit `VOIDED` with mandatory `void_reason` (never hard-deletes).
- `GET /api/v1/emr/encounters/{encounter_id}/prescription/pdf?paper=A4|A5&letterhead=true|false` — Generates and streams a clinic-branded `.pdf` via ReportLab (`application/pdf`, `Cache-Control: private, no-store`), defaulting to clinic's `rx_paper_size` and `rx_letterhead_mode`. Allowed for **Admin** anytime, and for **Doctor / Receptionist / Nurse** only on `visit_date == clinic_today`.
- `POST /api/v1/emr/encounters/{encounter_id}/attachments` — Upload lab report/scan (validates MIME, magic bytes, <= 10 MB, max 10 files) to **dedicated private storage**. Allowed on `DRAFT` visits for Receptionist/Nurse, Lab Technician, Doctor, and Admin.
- `DELETE /api/v1/emr/attachments/{attachment_id}` — Soft-deletes a misuploaded file (`deleted_at`). Allowed on `DRAFT` visits for uploader, attending Doctor, or Admin; Admin anytime with reason.
- `GET /api/v1/emr/attachments/{attachment_id}/download` — Streams file or returns 5-minute presigned URL from **private storage** (`Cache-Control: private, no-store`). Allowed for **Admin**, **attending Doctor** (during active assigned visit), and on `DRAFT` for the uploader to verify upload.
- `GET /api/v1/emr/medicines/autocomplete?q=...` — Searches clinic `InventoryItem` first, then falls back to master `InventoryCatalogueItem` (name, generic, composition, strength, synonyms).

---

## 8. Security, Privacy & Reliability

- **Strict Role & Tenant Boundaries:** Every SQL query filters by `tenant_id == current_tenant_id`. Role checks happen on the backend (`require_doctor_owner`, `is_doctor_role`, `is_emr_triage_role`, `is_lab_tech_role`)—never rely on hiding buttons in the frontend alone.
- **Dedicated Private Medical Storage (Zero Public Exposure):** EMR attachments are NEVER stored in the public logo bucket (`S3_PUBLIC_CUSTOM_DOMAIN`) or under the `/uploads` static mount. They live in `EMR_S3_BUCKET` (private bucket) / `PRIVATE_STORAGE_LOCAL_DIR` (unmounted), served strictly after tenant + role checks via authenticated stream or 5-minute presigned URL with `Cache-Control: private, no-store`.
- **Safe File Uploads:** Validate actual file headers (magic bytes for PDF/JPG/PNG/WEBP), strip EXIF metadata on images via Pillow, enforce 10 MB size cap, and sanitize filenames.
- **PHI-Free Audit Logs + Immutable Clinical Amendment Log:** Every sensitive EMR action (`PATIENT_CREATED`, `PATIENT_DEACTIVATED`, `EMR_VIEWED`, `EMR_LOCKED`, `EMR_AMENDED`, `EMR_VOIDED`, `ATTACHMENT_UPLOADED`, `ATTACHMENT_DELETED`, `ATTACHMENT_DOWNLOADED`, `RX_PRINTED`, `CHART_EXPORTED`) writes to `audit_events` with UUIDs, actor role, tenant ID, changed field names, timestamp, and IP (**zero PHI**). Before/after clinical text diffs live exclusively in `emr_encounter_amendments`.
- **Zero PHI in Application Logs:** Never log patient names, diagnoses, or prescriptions in server stdout, `audit_events`, or browser `logger.*` calls; log UUIDs only.
- **Concurrency Safety:** Use optimistic locking (`version` field → `409 Conflict`) on draft notes and atomic locking on `patient_code_counters` and appointment-to-encounter creation.

---

## 9. Testing & Verification Strategy

Because the platform is not live yet, we will apply a clean Alembic migration and verify every layer:
1. **Backend Pytest Suite (`backend/tests/test_patients.py`, `test_emr_encounters.py`, `test_emr_permissions.py`, `test_emr_attachments.py`, `test_emr_pdfs.py`):**
   - Tenant isolation (Clinic A cannot access Clinic B's patients, encounters, amendments, or attachments).
   - Full 5-role RBAC matrix (Admin, Staff Doctor, Receptionist/Nurse, Lab Technician, Pharmacist/Other), including clinic-timezone `"today"` and `"active assigned visit"` window boundaries.
   - Patient code atomic sequencing (`PT-0001`, `PT-0002`), phone+name lookup, and Admin soft-deactivation.
   - Draft → Lock → Admin Amend (`emr_encounter_amendments` + PHI-free `audit_events`) → Void lifecycle, optimistic locking `409`, and appointment cancel/reassign sync.
   - Dedicated private storage isolation (assert EMR files are never reachable via `/uploads/...`), upload size/magic-byte validation, draft soft-delete, and A4/A5/letterhead Rx PDF + Full Chart Export PDF generation.
2. **Frontend Tests & Checks:**
   - Unit/component tests for `PatientsTab`, `PatientChartView`, `VisitWorkspace` (autosave failure recovery, `409` handling, Repeat Last Rx, role-gated sections), and URL tab/visit state restoration.
   - Run `npm test`, `npm run test:subdomains` (SSOT brand/theme guard), `npx tsc --noEmit`, `npm run lint`, and `npm run build`.

---

## 10. Phased Delivery Plan (Recommended Build Order)

| Phase | What Gets Built | Deliverable |
| :--- | :--- | :--- |
| **Phase 1: Foundation & Patient Registry** | Clean DB tables + Alembic migration (`patients`, `patient_code_counters`, `doctors`/`staff_members` qualification & reg no, `tenants` timezone/Rx prefs, nullable `appointments.patient_id` FK), canonical role helpers, `patients` API (lookup, CRUD, deactivate), Admin `PatientsTab` | Clinics can create, search, deactivate duplicates, and link every dashboard appointment to a single Patient profile |
| **Phase 2: Visit Workspace, Vitals & Notes** | `emr_encounters`, `emr_encounter_amendments`, `emr_vitals` APIs, Draft/Autosave/Lock/Amend/Void workflow, Walk-in Queue in `CalendarTab`, Appointment ↔ Draft sync, responsive URL-backed `VisitWorkspace` UI | Nurses record vitals; Doctors view context, write notes, and lock visits; Admins amend/void with full auditability |
| **Phase 3: Prescriptions (eRx) & Backend PDF** | `emr_prescriptions` API, Inventory + Master Catalogue autocomplete, **Repeat Last Rx**, Prescription Builder UI, ReportLab A4/A5 & **Pre-printed Letterhead** `.pdf` (Unicode font) + Print dialog | Doctors generate, download (for WhatsApp), and print clinic-branded or letterhead-aligned prescriptions in seconds |
| **Phase 4: Private Lab Uploads, Full Chart Export & Hardening** | Dedicated private storage (`EMR_S3_BUCKET` / unmounted local dir), Lab Tech + Triage upload/draft-delete + inline Lightbox viewer, full Admin `PatientChartView` timeline + vitals trends + **Full Chart Export PDF**, complete RBAC & E2E QA | Full end-to-end EMR ready for clinic launch |

---

## Finalized Product Decisions Log
- **Target Clinic:** Small to medium outpatient clinics (1–10 doctors).
- **Database Rollout:** Clean-slate schema (platform is not live yet; no legacy appointment backfill needed).
- **Public Booking:** Ignored in V1; `appointments.patient_id` remains nullable with explicit schema/doc comments so future public booking links patients at check-in cleanly.
- **Patient Identity:** Auto-generated clinic ID (`PT-0001`) + Phone & Name match suggestions (supports shared family phones) + Admin soft-deactivation for duplicates (full merge deferred to V1.1).
- **Role Split & Privacy (Option A + Lab Tech):** Clinic Admin has full EMR directory, Full Chart Export PDF, Amend/Void, and deactivation control. Receptionist/Nurse manages demographics, allergy/blood-group safety alerts, vitals, draft lab uploads, and today's Rx printing. Lab Technicians upload/remove lab reports on today's drafts only. Staff Doctor sees the assigned patient's background & past visits (read-only) during clinic-timezone today's assigned visit, writes notes/prescriptions, and locks the visit. Pharmacists/other staff have no EMR access.
- **Private Storage:** Dedicated private R2/S3 bucket (`EMR_S3_BUCKET`) + unmounted local directory (`PRIVATE_STORAGE_LOCAL_DIR`), completely separate from public `/uploads` and `S3_PUBLIC_CUSTOM_DOMAIN`.
- **Draft, Lock, Amend & Void Lifecycle:** Editable as a draft during the visit; locks permanently for staff on submit; Admin-only Amend (snapshot in `emr_encounter_amendments`, PHI-free event in `audit_events`) and Void (soft-void with reason, never hard-deleted).
- **Walk-in Support:** Supported alongside booked appointments and always surfaced in `CalendarTab`'s *"Today's Walk-ins / Queue"* strip.
- **Inventory & Catalogue Integration:** Autocomplete searches clinic `InventoryItem` first, then master `InventoryCatalogueItem`, plus custom entry and 1-click *"Repeat Last Rx"*.
- **Prescription & Chart PDF Output:** Backend-generated ReportLab `.pdf` (Unicode font) supporting A4/A5, Digital Header vs. Pre-printed Letterhead mode, and Admin Full Chart Export PDF.
