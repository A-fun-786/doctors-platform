import { timingSafeEqual } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { buildTenantHostname, purgeTenantEdgeCache } from "@/lib/tenant-edge";

function secretsMatch(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  const expectedSecret = (process.env.REVALIDATE_SECRET || "").trim();
  const providedSecret = (request.headers.get("x-revalidate-secret") || "").trim();

  if (!secretsMatch(providedSecret, expectedSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const rawSlug =
    body && typeof body === "object" && "slug" in body && typeof (body as { slug: unknown }).slug === "string"
      ? (body as { slug: string }).slug
      : "";
  const slug = rawSlug.trim().toLowerCase();

  if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    return NextResponse.json({ error: "Valid clinic slug is required" }, { status: 400 });
  }

  const rawOldSlug =
    body && typeof body === "object" && "old_slug" in body && typeof (body as { old_slug: unknown }).old_slug === "string"
      ? (body as { old_slug: string }).old_slug.trim().toLowerCase()
      : "";

  const rawHosts =
    body && typeof body === "object" && "hosts" in body && Array.isArray((body as { hosts: unknown }).hosts)
      ? ((body as { hosts: unknown[] }).hosts.filter((h): h is string => typeof h === "string"))
      : [];

  const tag = `clinic-${slug}`;
  revalidateTag(tag);
  revalidatePath(`/tenant-site/${slug}`);
  revalidatePath(`/${slug}`);
  revalidatePath(`/dr/${slug}`);

  const hostsToPurge = new Set<string>([buildTenantHostname(slug), ...rawHosts]);

  if (rawOldSlug && /^[a-z0-9][a-z0-9-]*$/.test(rawOldSlug) && rawOldSlug !== slug) {
    revalidateTag(`clinic-${rawOldSlug}`);
    revalidatePath(`/tenant-site/${rawOldSlug}`);
    revalidatePath(`/${rawOldSlug}`);
    revalidatePath(`/dr/${rawOldSlug}`);
    hostsToPurge.add(buildTenantHostname(rawOldSlug));
  }

  const purgeResult = await purgeTenantEdgeCache(Array.from(hostsToPurge));
  const edgeCacheBackend = purgeResult?.backend ?? "memory";
  const kvPurged = edgeCacheBackend === "kv" && Boolean(purgeResult?.ok);

  return NextResponse.json(
    {
      revalidated: true,
      slug,
      ...(rawOldSlug ? { old_slug: rawOldSlug } : {}),
      tag,
      purged_hosts: Array.from(hostsToPurge),
      edge_cache_backend: edgeCacheBackend,
      kv_purged: kvPurged,
    },
    { status: 200 }
  );
}
