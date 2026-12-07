import type { Metadata } from "next";
import PatientDoctorClient from "./PatientDoctorClient";
import { BRAND_CONFIG } from "@/config/brand.config";
import { getServerApiUrl, SITE_URL } from "@/lib/seo";
import type { PublicDoctorProfileResponse } from "@/lib/api";

type PageProps = {
  params: Promise<{ slug: string }>;
};

async function fetchPublicDoctor(slug: string): Promise<PublicDoctorProfileResponse | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(
      `${getServerApiUrl()}/api/v1/public/tenants/${encodeURIComponent(slug)}`,
      {
        next: { revalidate: 300 },
        signal: controller.signal,
      }
    );
    clearTimeout(timer);
    if (!res.ok) return null;
    return (await res.json()) as PublicDoctorProfileResponse;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const doctor = await fetchPublicDoctor(slug);
  const canonicalPath = `/${slug}`;

  if (!doctor) {
    return {
      title: BRAND_CONFIG.formatMetaTitle("Clinic & Doctor Profile"),
      description: `Book appointments online with your clinic on ${BRAND_CONFIG.name}.`,
      alternates: {
        canonical: canonicalPath,
      },
    };
  }

  const clinicTitle = doctor.clinic_name
    ? `${doctor.clinic_name} — ${doctor.full_name}`
    : doctor.full_name;
  const specialityText = doctor.speciality ? ` (${doctor.speciality})` : "";
  const locationText = doctor.location ? ` in ${doctor.location}` : "";
  const description =
    doctor.bio?.trim() ||
    `Book appointments online with ${doctor.full_name}${specialityText} at ${doctor.clinic_name}${locationText}.`;

  const ogImage = doctor.avatar_url || BRAND_CONFIG.assets.logo;

  return {
    title: BRAND_CONFIG.formatMetaTitle(clinicTitle),
    description,
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      type: "website",
      url: `${SITE_URL}${canonicalPath}`,
      title: BRAND_CONFIG.formatMetaTitle(clinicTitle),
      description,
      images: [{ url: ogImage, alt: clinicTitle }],
    },
    twitter: {
      card: "summary_large_image",
      title: BRAND_CONFIG.formatMetaTitle(clinicTitle),
      description,
      images: [ogImage],
    },
  };
}

export default function PatientDoctorPage() {
  return <PatientDoctorClient />;
}

