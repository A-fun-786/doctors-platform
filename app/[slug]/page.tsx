import type { Metadata } from "next";
import { notFound } from "next/navigation";
import PublicClinicPortal from "@/components/public-booking/PublicClinicPortal";
import { BRAND_CONFIG } from "@/config/brand.config";
import type { Practitioner, PublicDoctorProfileResponse } from "@/lib/api";

export const revalidate = 60;

function getServerApiBase(): string {
  return (
    process.env.API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    "http://127.0.0.1:8000"
  ).replace(/\/+$/, "");
}

function normalizeSlug(rawSlug: string): string {
  try {
    return decodeURIComponent(rawSlug || "").trim().toLowerCase();
  } catch {
    return (rawSlug || "").trim().toLowerCase();
  }
}

async function fetchClinicProfileForISR(slug: string): Promise<{
  doctor: PublicDoctorProfileResponse | null;
  practitioners?: Practitioner[];
  isNotFound: boolean;
}> {
  const apiBase = getServerApiBase();
  const fetchOptions: RequestInit & { next: { revalidate: number; tags: string[] } } = {
    next: { revalidate: 60, tags: [`clinic-${slug}`] },
  };

  const [profileRes, practitionersRes] = await Promise.all([
    fetch(`${apiBase}/api/v1/public/tenants/${encodeURIComponent(slug)}`, fetchOptions),
    fetch(
      `${apiBase}/api/v1/public/tenants/${encodeURIComponent(slug)}/practitioners`,
      fetchOptions
    ).catch(() => null),
  ]);

  if (profileRes.status === 404) {
    return { doctor: null, isNotFound: true };
  }

  if (!profileRes.ok) {
    // Throwing on 5xx avoids caching transient error pages and allows ISR stale-while-revalidate.
    throw new Error(`Failed to fetch public clinic profile '${slug}' (HTTP ${profileRes.status})`);
  }

  const doctor = (await profileRes.json()) as PublicDoctorProfileResponse;
  let practitioners: Practitioner[] | undefined;
  if (practitionersRes && practitionersRes.ok) {
    practitioners = (await practitionersRes.json()) as Practitioner[];
  }

  return { doctor, practitioners, isNotFound: false };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug: rawSlug } = await params;
  const slug = normalizeSlug(rawSlug);
  if (!slug) {
    return { title: BRAND_CONFIG.formatMetaTitle() };
  }

  try {
    const apiBase = getServerApiBase();
    const res = await fetch(
      `${apiBase}/api/v1/public/tenants/${encodeURIComponent(slug)}`,
      { next: { revalidate: 60, tags: [`clinic-${slug}`] } }
    );
    if (!res.ok) {
      return {
        title: BRAND_CONFIG.formatMetaTitle(),
        description: BRAND_CONFIG.description,
      };
    }
    const doctor = (await res.json()) as PublicDoctorProfileResponse;
    const practiceLabel = doctor.clinic_name || doctor.full_name;
    const title = `${practiceLabel} | ${BRAND_CONFIG.name}`;
    const description = doctor.bio
      ? doctor.bio.slice(0, 160)
      : `Book appointments and consultations with ${doctor.full_name}${doctor.speciality ? ` (${doctor.speciality})` : ""} at ${practiceLabel}.`;

    return {
      title,
      description,
      openGraph: {
        title,
        description,
        type: "website",
      },
    };
  } catch {
    return {
      title: BRAND_CONFIG.formatMetaTitle(),
      description: BRAND_CONFIG.description,
    };
  }
}

export default async function PatientDoctorPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug: rawSlug } = await params;
  const slug = normalizeSlug(rawSlug);
  if (!slug) {
    notFound();
  }

  const { doctor, practitioners, isNotFound } = await fetchClinicProfileForISR(slug);
  if (isNotFound || !doctor) {
    notFound();
  }

  return (
    <PublicClinicPortal
      slug={slug}
      initialDoctor={doctor}
      initialPractitioners={practitioners}
    />
  );
}
