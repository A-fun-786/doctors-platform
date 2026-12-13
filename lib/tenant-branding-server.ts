import { getTenantBaseDomain } from "@/lib/seo";
import { buildTenantHostname, resolveEdgeTenant } from "@/lib/tenant-edge";

export interface ServerTenantBranding {
  slug: string;
  status: "active" | "suspended";
  clinicName: string;
  clinicLogoUrl: string | null;
  clinicPhone: string | null;
}

export async function fetchServerTenantBranding(
  rawSlug: string
): Promise<ServerTenantBranding | null> {
  const slug = (rawSlug || "").trim().toLowerCase();
  if (!slug) return null;

  const baseDomain = getTenantBaseDomain();
  const host = buildTenantHostname(slug, baseDomain);
  const resolved = await resolveEdgeTenant(host, { baseDomain });
  if (!resolved.found) {
    return null;
  }

  return {
    slug: resolved.slug || slug,
    status: resolved.status || "active",
    clinicName: resolved.branding?.clinic_name?.trim() || slug,
    clinicLogoUrl: resolved.branding?.clinic_logo_url?.trim() || null,
    clinicPhone: resolved.branding?.clinic_phone?.trim() || null,
  };
}
