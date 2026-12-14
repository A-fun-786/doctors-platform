import { NextRequest, NextResponse } from "next/server";
import { BRAND_CONFIG } from "@/config/brand.config";
import { HOSPITAL_THEME_COLORS } from "@/config/theme.config";
import { classifyEdgeHostname, resolveEdgeTenant } from "@/lib/tenant-edge";

export async function GET(request: NextRequest) {
  const rawHost = request.headers.get("host") || request.nextUrl.host;
  const classification = classifyEdgeHostname(rawHost);

  if (classification.kind === "subdomain" && classification.slug) {
    const resolved = await resolveEdgeTenant(classification.normalizedHost);
    if (resolved.backendUnavailable) {
      return NextResponse.json(
        { error: "Service temporarily unavailable" },
        {
          status: 503,
          headers: {
            Vary: "Host",
            "Retry-After": "15",
            "Cache-Control": "no-store",
          },
        }
      );
    }
    const clinicName =
      resolved.found && resolved.branding?.clinic_name
        ? resolved.branding.clinic_name
        : classification.slug;
    const iconUrl = resolved.found ? resolved.branding?.clinic_logo_url : null;

    const manifest = {
      name: clinicName,
      short_name: clinicName.slice(0, 24),
      description: `${clinicName} patient appointment portal`,
      start_url: "/",
      display: "standalone",
      background_color: HOSPITAL_THEME_COLORS.hospital.cardBg,
      theme_color: HOSPITAL_THEME_COLORS.brand[600],
      icons: iconUrl
        ? [
            { src: iconUrl, sizes: "192x192", type: "image/png" },
            { src: iconUrl, sizes: "512x512", type: "image/png" },
          ]
        : [
            { src: BRAND_CONFIG.assets.icon192, sizes: "192x192", type: "image/png" },
            { src: BRAND_CONFIG.assets.icon512, sizes: "512x512", type: "image/png" },
          ],
    };

    return NextResponse.json(manifest, {
      status: 200,
      headers: {
        "Content-Type": "application/manifest+json",
        Vary: "Host",
        "Cache-Control": "public, max-age=300",
      },
    });
  }

  return NextResponse.json(
    {
      name: BRAND_CONFIG.name,
      short_name: BRAND_CONFIG.name,
      description: BRAND_CONFIG.description,
      start_url: "/",
      display: "standalone",
      background_color: HOSPITAL_THEME_COLORS.hospital.cardBg,
      theme_color: HOSPITAL_THEME_COLORS.brand[600],
      icons: [
        { src: BRAND_CONFIG.assets.icon192, sizes: "192x192", type: "image/png" },
        { src: BRAND_CONFIG.assets.icon512, sizes: "512x512", type: "image/png" },
      ],
    },
    {
      status: 200,
      headers: {
        "Content-Type": "application/manifest+json",
        Vary: "Host",
        "Cache-Control": "public, max-age=300",
      },
    }
  );
}
