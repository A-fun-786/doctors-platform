import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { getSiteUrl, getTenantPublicUrl } from "@/lib/seo";
import { classifyEdgeHostname, isStagingEnvironment } from "@/lib/tenant-edge";

export const dynamic = "force-dynamic";

export default async function robots(): Promise<MetadataRoute.Robots> {
  if (isStagingEnvironment()) {
    return {
      rules: [
        {
          userAgent: "*",
          disallow: "/",
        },
      ],
    };
  }

  let rawHost: string | null = null;
  try {
    const hdrs = await headers();
    rawHost = hdrs.get("host");
  } catch {
    rawHost = null;
  }

  const classification = classifyEdgeHostname(rawHost);
  if (classification.kind === "subdomain" && classification.slug) {
    const clinicOrigin = getTenantPublicUrl(classification.slug);
    return {
      rules: [
        {
          userAgent: "*",
          allow: "/",
          disallow: [
            "/dashboard",
            "/dashboard/",
            "/login",
            "/staff/",
            "/auth/",
            "/api/",
          ],
        },
      ],
      sitemap: `${clinicOrigin}/sitemap.xml`,
      host: clinicOrigin,
    };
  }

  const siteUrl = getSiteUrl();
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/insights",
          "/insights/",
          "/dashboard",
          "/dashboard/",
          "/onboarding",
          "/onboarding/",
          "/staff/",
          "/auth/",
          "/api/",
        ],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  };
}

