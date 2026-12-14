import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { getSiteUrl, getTenantPublicUrl } from "@/lib/seo";
import {
  classifyEdgeHostname,
  isStagingEnvironment,
  resolveEdgeTenant,
} from "@/lib/tenant-edge";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (isStagingEnvironment()) {
    return [];
  }

  const now = new Date();
  let rawHost: string | null = null;
  try {
    const hdrs = await headers();
    rawHost = hdrs.get("host");
  } catch {
    rawHost = null;
  }

  const classification = classifyEdgeHostname(rawHost);
  if (classification.kind === "subdomain" && classification.slug) {
    const resolved = await resolveEdgeTenant(classification.normalizedHost);
    if (resolved.backendUnavailable) {
      throw new Error(
        `Tenant lookup temporarily unavailable for sitemap (HTTP ${resolved.statusCode ?? 503})`
      );
    }
    if (!resolved.found || resolved.status !== "active" || resolved.host_type !== "primary") {
      return [];
    }
    const clinicUrl = getTenantPublicUrl(resolved.slug || classification.slug);
    return [
      {
        url: `${clinicUrl}/`,
        lastModified: now,
        changeFrequency: "daily",
        priority: 1.0,
      },
    ];
  }

  const siteUrl = getSiteUrl();
  return [
    {
      url: `${siteUrl}/`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 1.0,
    },
    {
      url: `${siteUrl}/register`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.8,
    },
    {
      url: `${siteUrl}/login`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.5,
    },
    {
      url: `${siteUrl}/privacy`,
      lastModified: now,
      changeFrequency: "yearly",
      priority: 0.3,
    },
    {
      url: `${siteUrl}/terms`,
      lastModified: now,
      changeFrequency: "yearly",
      priority: 0.3,
    },
  ];
}

