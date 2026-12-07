const DEFAULT_SITE_URL = "https://gosmartclinic.com";

export function getSiteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL || DEFAULT_SITE_URL;
  return raw.trim().replace(/\/+$/, "");
}

export const SITE_URL = getSiteUrl();

export function getServerApiUrl(): string {
  const raw =
    process.env.API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    "http://127.0.0.1:8000";
  return raw.trim().replace(/\/+$/, "");
}

