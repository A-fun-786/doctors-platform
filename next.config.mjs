const isProd = process.env.NODE_ENV === "production";
if (isProd && (process.env.NEXT_PUBLIC_API_URL || "").trim() !== "") {
  throw new Error(
    "NEXT_PUBLIC_API_URL must be empty in production builds so browser requests use same-origin /api/v1/* proxy."
  );
}
const apiUrl =
  (process.env.BACKEND_INTERNAL_URL || "").trim() ||
  (process.env.API_URL || "").trim() ||
  (process.env.NEXT_PUBLIC_API_URL || "").trim() ||
  "http://127.0.0.1:8000";
const storageDomain = (process.env.NEXT_PUBLIC_STORAGE_DOMAIN || "").trim();
const mediaOrigin = (() => {
  const raw = process.env.NEXT_PUBLIC_S3_PUBLIC_DOMAIN || process.env.S3_PUBLIC_CUSTOM_DOMAIN || "";
  if (!raw) return "";
  try {
    return new URL(raw).origin;
  } catch {
    return "";
  }
})();

const connectSrcList = [
  "'self'",
  "https://gosmartclinic.com",
  "https://www.gosmartclinic.com",
  "https://api.gosmartclinic.com",
  "https://accounts.google.com",
  "https://*.sentry.io",
  "https://backend-production-b26c.up.railway.app",
  ...(apiUrl && !apiUrl.includes("localhost") && !apiUrl.includes("127.0.0.1") ? [apiUrl] : []),
  ...(isProd ? [] : ["https://*.railway.app", "http://127.0.0.1:8000", "http://localhost:8000"]),
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: isProd ? ".next" : ".next-dev",
  ...(isProd && process.env.BUILD_STANDALONE === "true" ? { output: "standalone" } : {}),
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
  },
  async rewrites() {
    if (isProd) {
      return [];
    }
    return [
      {
        source: "/uploads/:path*",
        destination: `${apiUrl}/uploads/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "X-DNS-Prefetch-Control",
            value: "on",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(self), geolocation=(), payment=()",
          },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"} https://accounts.google.com https://apis.google.com`,
              "style-src 'self' 'unsafe-inline' https://accounts.google.com",
              `img-src ${Array.from(
                new Set(
                  [
                    "'self'",
                    "data:",
                    "blob:",
                    "https://lh3.googleusercontent.com",
                    "https://images.unsplash.com",
                    "https://*.googleusercontent.com",
                    "https://flagcdn.com",
                    "https://*.amazonaws.com",
                    "https://*.r2.cloudflarestorage.com",
                    mediaOrigin,
                    storageDomain,
                  ].filter(Boolean)
                )
              ).join(" ")}`,
              "font-src 'self' data:",
              `connect-src ${Array.from(new Set(connectSrcList)).join(" ")}`,
              "frame-src 'self' https://accounts.google.com",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
              "frame-ancestors 'none'",
            ].join("; "),
          },
        ],
      },
    ];
  },
};

const sentryWebpackPluginOptions = {
  silent: true,
  widenClientFileUpload: true,
  hideSourceMaps: true,
  disableLogger: true,
};

let exportedConfig = nextConfig;
try {
  const { withSentryConfig } = await import("@sentry/nextjs");
  exportedConfig = withSentryConfig(nextConfig, sentryWebpackPluginOptions);
} catch {
  // Graceful fallback if Sentry package is not available
  exportedConfig = nextConfig;
}

export default exportedConfig;

