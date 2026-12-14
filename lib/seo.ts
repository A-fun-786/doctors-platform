import { BRAND_CONFIG } from "@/config/brand.config";

function normalizeBrandDomain(raw?: string | null): string {
  return (raw || "").trim().toLowerCase().replace(/\.+$/, "") || "gosmartclinic.com";
}

const DEFAULT_DOMAIN = normalizeBrandDomain(BRAND_CONFIG?.domain);
const DEFAULT_SITE_URL =
  (BRAND_CONFIG?.siteUrl || "").trim().replace(/\/+$/, "") || `https://${DEFAULT_DOMAIN}`;

export function getTenantBaseDomain(): string {
  const defaultDomain = normalizeBrandDomain(BRAND_CONFIG?.domain);
  const raw =
    process.env.TENANT_BASE_DOMAIN?.trim() ||
    process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN?.trim() ||
    (process.env.NODE_ENV === "production" ? defaultDomain : "localhost:3000");
  return raw.trim().toLowerCase().replace(/\.+$/, "") || "localhost:3000";
}

export function isStagingDomain(): boolean {
  const base = getTenantBaseDomain();
  return base.includes("staging.") || process.env.VERCEL_ENV === "preview";
}

export function getSiteUrl(): string {
  const envSiteUrl =
    (process.env.NEXT_PUBLIC_SITE_URL || "").trim() ||
    (process.env.SITE_URL || "").trim();
  if (envSiteUrl) {
    return envSiteUrl.replace(/\/+$/, "") || DEFAULT_SITE_URL;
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

