import { BRAND_CONFIG } from "@/config/brand.config";
import type { LegalBrandInput, LegalDocumentData } from "./LegalDocumentLayout";

export function buildLegalContact(brand: LegalBrandInput) {
  const brandName = brand.name?.trim() || "Clinic Platform";
  const brandDomain = brand.domain?.trim() || "example.com";
  const brandSiteUrl = brand.siteUrl?.trim() || `https://${brandDomain}`;
  const backToHome = brand.backToHome?.trim() || `Back to ${brandName} Home`;
  const privacyEmail =
    brand.contact?.privacyEmail?.trim() || `privacy@${brandDomain}`;
  const supportEmail =
    brand.contact?.supportEmail?.trim() || `support@${brandDomain}`;

  return {
    brandName,
    brandDomain,
    brandSiteUrl,
    backToHome,
    privacyEmail,
    supportEmail,
  };
}

export function getPrivacyDocumentData(
  brand: LegalBrandInput = BRAND_CONFIG
): LegalDocumentData {
  const contact = buildLegalContact(brand);
  const { brandName, brandDomain, privacyEmail, supportEmail } = contact;

  return {
    title: "Privacy Policy",
    badge: "Legal & Data Protection",
    subtitle: `How ${brandName} collects, uses, isolates, and safeguards clinic, practitioner, staff, and patient appointment information across ${brandDomain} and clinic portals.`,
    effectiveDate: "December 14, 2026",
    lastUpdated: "December 14, 2026",
    companionLink: {
      href: "/terms",
      label: "Read Terms of Service",
      description:
        "Looking for platform usage rules, clinic responsibilities, and medical disclaimers?",
    },
    contactHeading: "Contact & Grievance Redressal",
    contactDescription: `For privacy inquiries, Google OAuth data requests, or grievances under the Digital Personal Data Protection Act, 2023 (DPDP Act), contact the ${brandName} Privacy & Grievance Officer or reach out to platform support.`,
    contact,
    sections: [
      {
        id: "scope-and-data-roles",
        title: "Scope & Data Roles",
        paragraphs: [
          `This Privacy Policy applies to the ${brandName} web platform at ${brandDomain}, clinic owner and staff dashboards, and public clinic booking portals hosted on clinic subdomains.`,
          `Depending on how you interact with ${brandName}, data protection responsibilities are divided clearly between the platform and each participating healthcare clinic:`,
        ],
        bullets: [
          {
            label: "Clinic Owner & Staff Accounts (Data Fiduciary)",
            text: `${brandName} acts as the Data Fiduciary (Controller) for account registration, authentication, workspace configuration, subdomain setup, and security telemetry of clinic owners and staff members.`,
          },
          {
            label: "Patient Appointment Records (Data Processor)",
            text: `Each subscribing clinic acts as the independent Data Fiduciary (Controller) for its patients' personal and clinical visit data. ${brandName} processes patient booking data solely on the clinic's behalf to deliver appointment scheduling and portal services.`,
          },
        ],
      },
      {
        id: "information-we-collect",
        title: "Information We Collect",
        paragraphs: [
          `We collect only the information needed to operate clinic workspaces, authenticate authorized users, and enable patients to book and manage appointments:`,
        ],
        bullets: [
          {
            label: "Clinic Owner & Staff Profile Data",
            text: `Name, clinic owner email address, optional staff login email, clinic-assigned User ID (e.g., name@clinic.${brandDomain}), role and medical speciality, clinic name, address, phone number, working hours, logo, and salted password hashes.`,
          },
          {
            label: "Google OAuth Identity Information",
            text: `When a clinic owner registers or signs in with Google, we receive basic identity attributes from Google Sign-In: full name, email address, email verification status, and profile picture URL.`,
          },
          {
            label: "Patient Booking Information",
            text: `When a patient schedules an appointment on a clinic portal or when clinic reception books an appointment, we collect the patient's name, phone number, optional email address, selected doctor, appointment date and time slot, and optional visit reason or clinical notes.`,
          },
          {
            label: "Technical & Security Logs",
            text: `IP-based rate-limiting counters, authentication session metadata, token-version state, and diagnostic error telemetry used strictly to defend against abuse and keep the platform reliable.`,
          },
        ],
      },
      {
        id: "google-user-data-and-oauth",
        title: "Google User Data & OAuth Limited Use Disclosure",
        callout: {
          variant: "info",
          title: "Google API Services User Data Policy Compliance",
          text: `${brandName}'s use and transfer of information received from Google APIs adheres strictly to the Google API Services User Data Policy, including the Limited Use requirements.`,
        },
        paragraphs: [
          `Clinic owners may optionally use Google Sign-In to create or access their ${brandName} workspace. We limit Google OAuth access exclusively to basic sign-in identity fields (name, email address, and profile image) and do not request access to Gmail, Google Calendar, Google Drive, or contacts.`,
        ],
        bullets: [
          {
            label: "Authentication Only",
            text: `Google user data is used solely to verify your identity, provision or link your clinic owner account, and display your name or avatar inside your clinic workspace.`,
          },
          {
            label: "Zero Sale or Ad Targeting",
            text: `We never sell Google user data, never share it with third-party data brokers or advertisers, and never use it for behavioral advertising or cross-site profiling.`,
          },
          {
            label: "No Unauthorized Human Review",
            text: `Google user data is not read by humans except with your explicit consent for support troubleshooting, for security/abuse investigation, or as required by applicable law.`,
          },
        ],
      },
      {
        id: "how-we-use-personal-data",
        title: "How We Use Personal Data",
        paragraphs: [
          `We process personal data strictly for defined operational, clinical-scheduling, and security purposes:`,
        ],
        bullets: [
          {
            label: "Account Provisioning & Access Control",
            text: `Verifying clinic owner email addresses, issuing staff User IDs and time-limited setup/reset codes, enforcing mandatory initial password changes, and maintaining role-based permissions between clinic owners, staff doctors, and receptionists.`,
          },
          {
            label: "Appointment Scheduling & Clinic Operations",
            text: `Preventing double-booked slots, displaying available practitioner hours, managing booked/completed/cancelled visit workflows, and delivering transactional email confirmations or verification notices.`,
          },
          {
            label: "Multi-Tenant Subdomain Routing",
            text: `Hosting each clinic's public booking website and staff workspace on its dedicated subdomain (${brandDomain} clinic addresses) and handling subdomain rename redirects.`,
          },
          {
            label: "Security & Abuse Prevention",
            text: `Applying moving-window rate limits on authentication and booking endpoints, detecting credential-stuffing attempts, and logging operational diagnostics.`,
          },
        ],
      },
      {
        id: "data-sharing-and-subprocessors",
        title: "Data Sharing & Infrastructure Sub-Processors",
        paragraphs: [
          `${brandName} does not sell, rent, or monetize personal data or patient booking records. We share personal information only in the following limited circumstances:`,
        ],
        bullets: [
          {
            label: "Your Chosen Healthcare Clinic",
            text: `Patient booking details submitted on a clinic's portal are shared with that specific clinic and its authorized practitioners and reception staff.`,
          },
          {
            label: "Vetted Infrastructure Sub-Processors",
            text: `We rely on contracted infrastructure providers bound by confidentiality and security obligations for cloud web hosting, managed PostgreSQL database storage, transactional email delivery, and application error monitoring.`,
          },
          {
            label: "Legal & Regulatory Compliance",
            text: `We may disclose information if required by applicable law, court order, or lawful government request, or to protect the safety and integrity of patients, clinics, and the platform.`,
          },
        ],
      },
      {
        id: "data-security-and-isolation",
        title: "Data Security & Multi-Tenant Isolation",
        paragraphs: [
          `Protecting sensitive clinic and patient booking information is foundational to ${brandName}'s architecture. We implement layered technical and organizational safeguards:`,
        ],
        bullets: [
          {
            label: "Encryption in Transit & at Rest",
            text: `All web traffic across ${brandDomain} and clinic subdomains is encrypted using HTTPS/TLS, and managed database and object storage volumes use encryption at rest.`,
          },
          {
            label: "Strict Tenant & Row-Level Isolation",
            text: `Patient appointments, schedules, and staff rosters are scoped by clinic tenant ID and reinforced with database Row-Level Security (RLS) controls so one clinic cannot access another clinic's data.`,
          },
          {
            label: "Credential & Session Hardening",
            text: `Passwords are stored using salted cryptographic hashing, staff accounts provisioned with temporary reset codes must change passwords before accessing clinical data, and token-version checks immediately invalidate prior sessions upon password changes or resets.`,
          },
        ],
      },
      {
        id: "data-retention-and-deletion",
        title: "Data Retention & Deletion",
        paragraphs: [
          `We retain personal data only for as long as necessary to provide the requested services, satisfy contractual obligations, or comply with applicable laws:`,
        ],
        bullets: [
          {
            label: "Clinic Owner & Staff Accounts",
            text: `Retained while the clinic workspace is active. Upon verified deletion request or workspace closure, account records are deleted or anonymized subject to mandatory audit or legal retention periods.`,
          },
          {
            label: "Patient Appointment Records",
            text: `Managed under the control of the respective clinic. Clinics may be required under healthcare regulations to retain medical consultation and visit histories for statutory periods.`,
          },
          {
            label: "Subdomain Rename Redirects",
            text: `When a clinic updates its clinic subdomain, redirects from the prior subdomain remain active for up to 90 days to avoid broken patient links before the old address is released.`,
          },
        ],
      },
      {
        id: "privacy-rights-and-dpdp",
        title: "Your Privacy Rights & DPDP Act, 2023 Disclosures",
        paragraphs: [
          `In accordance with the Digital Personal Data Protection Act, 2023 (DPDP Act) and applicable privacy standards, individuals have clear rights regarding their personal data:`,
        ],
        bullets: [
          {
            label: "Right to Access & Confirmation",
            text: `Request confirmation of whether your personal data is being processed and obtain a summary of that data.`,
          },
          {
            label: "Right to Correction & Updating",
            text: `Request correction of inaccurate, incomplete, or outdated personal details.`,
          },
          {
            label: "Right to Erasure & Consent Withdrawal",
            text: `Request deletion of personal data or withdraw consent where processing relies on consent, subject to statutory healthcare or legal retention requirements.`,
          },
          {
            label: "How Patients vs. Clinic Users Exercise Rights",
            text: `Patients seeking to update or delete booking or clinical records should contact their clinic directly (as the clinic is the Data Fiduciary for patient records). Clinic owners, staff, or patients with platform-level privacy concerns may contact our Grievance Officer at ${privacyEmail}.`,
          },
        ],
      },
      {
        id: "cookies-and-local-storage",
        title: "Essential Cookies & Local Storage",
        paragraphs: [
          `${brandName} uses strictly necessary browser storage and session mechanisms required to authenticate clinic owners and staff, maintain active sessions, enforce mandatory password-change gates, and synchronize sign-out events across browser tabs.`,
          `We do not deploy third-party advertising cookies, behavioral retargeting pixels, or cross-site ad tracking scripts on clinic portals or legal pages.`,
        ],
      },
      {
        id: "childrens-privacy-and-updates",
        title: "Children's Privacy & Policy Updates",
        paragraphs: [
          `${brandName} clinic owner and staff accounts are intended exclusively for adults (18 years or older) operating or supporting healthcare practices. Where a parent or legal guardian books an appointment on behalf of a minor patient at a clinic, that booking data is processed solely on the clinic's instructions for scheduling care.`,
          `We may update this Privacy Policy from time to time to reflect operational, legal, or regulatory changes. Updates take effect when posted on this page with a revised "Last Updated" date. For assistance, contact ${supportEmail}.`,
        ],
      },
    ],
  };
}
