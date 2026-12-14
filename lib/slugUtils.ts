/**
 * Zero-import clinic subdomain slug sanitization and validation helpers.
 */

export function sanitizeSlugInput(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+/, "")
    .slice(0, 64);
}

export function normalizeSlugValue(value: string): string {
  return value.trim().replace(/-+$/, "").toLowerCase();
}

export function isValidClinicSlug(slug: string): boolean {
  const clean = normalizeSlugValue(slug);
  return clean.length >= 3 && /^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(clean);
}
