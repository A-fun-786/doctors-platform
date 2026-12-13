const DEFAULT_SITE_URL = "https://gosmartclinic.com";

export function getTenantBaseDomain(): string {
  const raw =
    process.env.TENANT_BASE_DOMAIN ||
    process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN ||
    (process.env.NODE_ENV === "production" ? "gosmartclinic.com" : "localhost:3000");
  return raw.trim().toLowerCase().replace(/\.+$/, "") || "localhost:3000";
}

export function isStagingDomain(): boolean {
  const base = getTenantBaseDomain();
  return base.includes("staging.") || process.env.VERCEL_ENV === "preview";
}

export function getSiteUrl(): string {
  if (process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL) {
    const raw = process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL || DEFAULT_SITE_URL;
    return raw.trim().replace(/\/+$/, "");
  }
  const base = getTenantBaseDomain();
  const isLocal = base.startsWith("localhost") || base.startsWith("127.0.0.1");
  return `${isLocal ? "http" : "https"}://${base}`;
}

export function getTenantPublicUrl(slug: string): string {
  const cleanSlug = slug.trim().toLowerCase();
  const base = getTenantBaseDomain();
  const isLocal = base.startsWith("localhost") || base.startsWith("127.0.0.1");
  return `${isLocal ? "http" : "https"}://${cleanSlug}.${base}`;
}

export const SITE_URL = getSiteUrl();

export function getServerApiUrl(): string {
  const raw =
    (process.env.BACKEND_INTERNAL_URL || "").trim() ||
    (process.env.API_URL || "").trim() ||
    (process.env.NEXT_PUBLIC_API_URL || "").trim() ||
    "http://127.0.0.1:8000";
  return raw.replace(/\/+$/, "");
}

