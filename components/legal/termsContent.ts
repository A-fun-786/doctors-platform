import { BRAND_CONFIG } from "@/config/brand.config";
import type { LegalBrandInput, LegalDocumentData } from "./LegalDocumentLayout";
import { buildLegalContact } from "./privacyContent";

export function getTermsDocumentData(
  brand: LegalBrandInput = BRAND_CONFIG
): LegalDocumentData {
  const contact = buildLegalContact(brand);
  const { brandName, brandDomain, privacyEmail, supportEmail } = contact;

  return {
    title: "Terms of Service",
    badge: "Platform Terms & Clinic Agreement",
    subtitle: `The terms governing use of ${brandName} (${brandDomain}), clinic owner and staff workspaces, custom clinic subdomains, and patient appointment booking portals.`,
    effectiveDate: "December 14, 2026",
    lastUpdated: "December 14, 2026",
    companionLink: {
      href: "/privacy",
      label: "Read Privacy Policy",
      description:
        "Review how we handle Google OAuth data, patient booking PII, and DPDP Act rights.",
    },
    contactHeading: "Support & Legal Contact",
    contactDescription: `Questions about these Terms of Service, clinic workspace administration, or account closure can be directed to ${brandName} Support. Privacy and data-protection notices may be sent to our Privacy & Grievance Officer.`,
    contact,
    sections: [
      {
        id: "acceptance-and-eligibility",
        title: "Acceptance of Terms & Eligibility",
        paragraphs: [
          `By accessing ${brandDomain}, creating a clinic workspace, signing in as clinic staff, or submitting an appointment request through a clinic portal powered by ${brandName}, you agree to be bound by these Terms of Service and our Privacy Policy.`,
          `Clinic owner and staff accounts may only be registered and operated by individuals who are at least 18 years old and legally authorized to act on behalf of a healthcare clinic or medical practice.`,
        ],
      },
      {
        id: "platform-services",
        title: "Description of Platform Services",
        paragraphs: [
          `${brandName} provides cloud-based clinic management and appointment scheduling software, including:`,
        ],
        bullets: [
          {
            label: "Clinic Websites & Subdomains",
            text: `Public-facing clinic booking portals hosted on dedicated subdomains (such as yourclinic.${brandDomain}) displaying clinic details, practitioner availability, and appointment booking forms.`,
          },
          {
            label: "Scheduling & Calendar Management",
            text: `Tools for clinic owners to configure practitioner working hours, holidays, and leave blocks, and for reception staff to manage booked, rescheduled, completed, and cancelled appointments.`,
          },
          {
            label: "Role-Based Staff Workspaces",
            text: `Dedicated staff User IDs, role permissions separating clinic owners, staff doctors, and receptionists, and an owner management portal.`,
          },
        ],
      },
      {
        id: "not-medical-advice",
        title: "Not Medical Advice & Emergency Disclaimer",
        callout: {
          variant: "warning",
          title: "Medical Emergencies: Do Not Use This Platform",
          text: `${brandName} is scheduling software only and cannot handle urgent medical needs. If you or someone else is experiencing a medical emergency, call your local emergency number immediately (such as 112 in India or 911 in the United States) or visit the nearest hospital emergency room.`,
        },
        paragraphs: [
          `${brandName} is a technology provider and does not practice medicine, provide clinical advice, diagnose medical conditions, prescribe medication, or endorse specific practitioners. Any medical consultation, diagnosis, or treatment occurs exclusively between the patient and the independent clinic or practitioner.`,
          `Submitting an online appointment request does not establish a doctor-patient relationship until the clinic confirms and conducts the consultation.`,
        ],
      },
      {
        id: "accounts-subdomains-security",
        title: "Clinic Accounts, Subdomains & Security Responsibilities",
        paragraphs: [
          `Clinic owners and staff must maintain accurate account information and protect access credentials for their clinic workspace:`,
        ],
        bullets: [
          {
            label: "Account Credentials & Staff Provisioning",
            text: `Clinic owners are responsible for all activity under their workspace, including onboarding authorized staff, securely sharing temporary 6-digit staff setup/reset codes, ensuring staff rotate temporary passwords promptly, and deactivating staff who leave the practice.`,
          },
          {
            label: "Subdomain Rules & Reserved Names",
            text: `Clinics may not register misleading, infringing, or reserved platform subdomains (such as privacy, terms, legal, api, admin, or www) or impersonate another healthcare organization.`,
          },
          {
            label: "Subdomain Rename Policy",
            text: `If a clinic renames its subdomain, ${brandName} maintains a 90-day redirect window from the previous subdomain to the updated address. After 90 days, the prior subdomain may be released.`,
          },
        ],
      },
      {
        id: "healthcare-and-patient-compliance",
        title: "Healthcare & Patient Data Compliance Obligations",
        paragraphs: [
          `Each clinic using ${brandName} acts as the independent Data Fiduciary for its patients and remains solely responsible for:`,
        ],
        bullets: [
          {
            label: "Patient Consent & Transparency",
            text: `Providing appropriate patient notices and obtaining valid consent where required before collecting or recording patient booking and clinical information.`,
          },
          {
            label: "Regulatory Compliance",
            text: `Complying with applicable healthcare, clinical establishment, telemedicine, medical-record retention, and data-protection laws (including India's Digital Personal Data Protection Act, 2023) governing the clinic's practice.`,
          },
          {
            label: "Accuracy of Clinical Listings",
            text: `Ensuring practitioner names, qualifications, specialities, consultation hours, and clinic contact details published on the clinic portal are accurate and up to date.`,
          },
        ],
      },
      {
        id: "acceptable-use",
        title: "Acceptable Use Policy",
        paragraphs: [
          `You agree not to misuse ${brandName} or interfere with other clinics or patients using the platform. Prohibited conduct includes:`,
        ],
        bullets: [
          {
            label: "Unauthorized Access & Tenant Probing",
            text: `Attempting to bypass authentication, probe or circumvent multi-tenant database isolation, enumerate staff credentials, or access data belonging to another clinic.`,
          },
          {
            label: "Automated Abuse & Spam",
            text: `Scraping clinic directories, submitting fraudulent or automated patient bookings, bypassing rate limits, or uploading malware.`,
          },
          {
            label: "Unlawful or Deceptive Activity",
            text: `Misrepresenting medical credentials, impersonating another healthcare provider, or using the platform in violation of applicable laws.`,
          },
        ],
      },
      {
        id: "intellectual-property",
        title: "Intellectual Property & Clinic Content License",
        paragraphs: [
          `${brandName} retains all intellectual property rights in the platform software, user interface, trademarks, logos, and underlying architecture.`,
          `Clinics retain ownership of their clinic branding, logos, practitioner profiles, and patient records. By uploading or configuring clinic content on ${brandName}, the clinic grants us a limited, non-exclusive, revocable license to host, display, and process that content solely to operate the clinic's portal and deliver the platform services.`,
        ],
      },
      {
        id: "availability-and-termination",
        title: "Service Availability, Modifications & Suspension",
        paragraphs: [
          `We strive to maintain high availability across ${brandDomain} and clinic portals, but uninterrupted operation cannot be guaranteed during scheduled maintenance, infrastructure upgrades, or upstream network incidents.`,
          `We reserve the right to suspend or terminate a clinic workspace, subdomain, or user account if we detect security threats, abuse, material violations of these Terms, or non-compliance with lawful directives. Clinic owners may request workspace deactivation or data export support at any time by contacting ${supportEmail}.`,
        ],
      },
      {
        id: "warranties-and-liability",
        title: "Disclaimer of Warranties & Limitation of Liability",
        paragraphs: [
          `To the maximum extent permitted by applicable law, ${brandName} is provided on an "as is" and "as available" basis without warranties of any kind, whether express, implied, or statutory, including implied warranties of merchantability, fitness for a particular purpose, or non-infringement.`,
          `To the fullest extent permitted by law, ${brandName} is not liable for medical or clinical outcomes, missed or delayed patient appointments, clinic scheduling errors, or any indirect, incidental, special, consequential, or punitive damages arising out of or related to use of the platform.`,
        ],
      },
      {
        id: "governing-law-and-contact",
        title: "Governing Law, Changes to Terms & Support Contact",
        paragraphs: [
          `These Terms of Service are governed by applicable laws without regard to conflict-of-law principles, and disputes shall be subject to courts of competent jurisdiction, without limiting mandatory consumer or data-protection rights under applicable law.`,
          `We may revise these Terms periodically by posting an updated version on this page and updating the "Last Updated" date. Continued use of ${brandName} after updated Terms become effective constitutes acceptance of the revised Terms. Contact ${supportEmail} for support inquiries or ${privacyEmail} for privacy matters.`,
        ],
      },
    ],
  };
}
