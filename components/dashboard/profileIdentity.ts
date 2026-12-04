import {
  DEFAULT_CLINIC_LOGO,
  DEFAULT_DOCTOR_AVATAR,
  DoctorMeResponse,
  DoctorProfileResponse,
  isDoctorRole,
} from "@/lib/api";

export interface ResolvedProfileIdentity {
  isStaff: boolean;
  isStaffDoctor: boolean;
  displayName: string;
  initials: string;
  designation: string;
  userId: string | null;
  email: string | null;
  secondaryIdentifier: string;
  avatarUrl: string | null;
  clinicName: string;
  clinicLogo: string;
}

/**
 * Compute 1–2 uppercase initials from a person's display name.
 * Strips a leading "Dr." honorific so initials reflect the person's actual name.
 */
export function getInitials(name?: string | null): string {
  const cleaned = (name || "")
    .trim()
    .replace(/^dr\.?\s+/i, "")
    .trim();
  if (!cleaned) return "U";

  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Resolve personal identity (name, designation, user ID, email, personal avatar)
 * alongside the active clinic workspace (clinic name, clinic logo).
 */
export function resolveProfileIdentity(
  doctor: DoctorMeResponse,
  profile: DoctorProfileResponse | null
): ResolvedProfileIdentity {
  const isStaff = doctor.user_type === "staff";
  const isStaffDoctor = isStaff && isDoctorRole(doctor.role);

  const rawName = doctor.full_name?.trim() || (isStaff ? "User" : "Admin");
  const displayName = isStaffDoctor
    ? rawName.toLowerCase().startsWith("dr.")
      ? rawName
      : `Dr. ${rawName}`
    : rawName;

  const initials = getInitials(displayName);

  const roleLabel = isStaff
    ? doctor.role?.trim() || "Staff Member"
    : "Clinic Admin";
  const speciality = (isStaff ? doctor.speciality : profile?.speciality || doctor.speciality)?.trim();
  const designation =
    isStaffDoctor && speciality
      ? `${roleLabel} • ${speciality}`
      : !isStaff && speciality
        ? `${roleLabel} • ${speciality}`
        : roleLabel;

  const userId = doctor.username?.trim() || null;

  const rawEmail = doctor.email?.trim() || "";
  const email =
    rawEmail && !rawEmail.toLowerCase().endsWith("@staff.clinic")
      ? rawEmail
      : null;

  const secondaryIdentifier = isStaff
    ? userId
      ? `ID: ${userId}`
      : email || ""
    : email || (userId ? `ID: ${userId}` : "");

  const rawPersonalAvatar = (!isStaff ? profile?.avatar_url : null) || doctor.avatar_url;
  const trimmedAvatar = rawPersonalAvatar?.trim() || "";
  const avatarUrl =
    trimmedAvatar &&
    trimmedAvatar !== DEFAULT_DOCTOR_AVATAR &&
    trimmedAvatar !== DEFAULT_CLINIC_LOGO
      ? trimmedAvatar
      : null;

  const trimmedTenantLogo = doctor.tenant?.clinic_logo_url?.trim();
  const trimmedAppIcon = profile?.app_icon_url?.trim();
  const clinicLogo =
    trimmedTenantLogo && trimmedTenantLogo !== DEFAULT_DOCTOR_AVATAR
      ? trimmedTenantLogo
      : trimmedAppIcon && trimmedAppIcon !== DEFAULT_DOCTOR_AVATAR
        ? trimmedAppIcon
        : DEFAULT_CLINIC_LOGO;

  const clinicName =
    profile?.clinic_name?.trim() ||
    doctor.tenant?.clinic_name?.trim() ||
    (!isStaff && doctor.full_name?.trim()
      ? `${doctor.full_name.trim()}'s Clinic`
      : "My Clinic");

  return {
    isStaff,
    isStaffDoctor,
    displayName,
    initials,
    designation,
    userId,
    email,
    secondaryIdentifier,
    avatarUrl,
    clinicName,
    clinicLogo,
  };
}
