import { notFound, permanentRedirect } from "next/navigation";
import { getTenantBaseDomain, getTenantPublicUrl } from "@/lib/seo";
import { buildHostOrigin, resolveEdgeTenant } from "@/lib/tenant-edge";

export const dynamic = "force-dynamic";

function normalizeSlug(rawSlug: string): string {
  try {
    return decodeURIComponent(rawSlug || "").trim().toLowerCase();
  } catch {
    return (rawSlug || "").trim().toLowerCase();
  }
}

export default async function LegacyClinicRedirectPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug: rawSlug } = await params;
  const slug = normalizeSlug(rawSlug);
  if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    notFound();
  }

  const baseDomain = getTenantBaseDomain();
  const resolved = await resolveEdgeTenant(`${slug}.${baseDomain}`);
  if (resolved.backendUnavailable) {
    throw new Error(
      `Tenant lookup temporarily unavailable (HTTP ${resolved.statusCode ?? 503})`
    );
  }
  if (!resolved.found) {
    notFound();
  }

  if (resolved.host_type === "redirect" && resolved.redirect_to_host) {
    permanentRedirect(`${buildHostOrigin(resolved.redirect_to_host)}/`);
  }

  const targetSlug = resolved.slug || slug;
  permanentRedirect(`${getTenantPublicUrl(targetSlug)}/`);
}

