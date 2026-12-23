/**
 * Edge-compatible host classification, tenant resolution cache, and proxy utilities.
 * Never import Node-only modules (node:crypto, fs, etc.) here so Edge Middleware bundles cleanly.
 */

export const TENANT_HOST_HEADER = "x-gsc-tenant-host";
export const PROXY_SECRET_HEADER = "x-gsc-proxy-secret";
export const EDGE_CACHE_TTL_SECONDS = 60;
export const EDGE_CACHE_TTL_MS = EDGE_CACHE_TTL_SECONDS * 1000;
export const DEFAULT_KV_TIMEOUT_MS = 1000;
export const DEFAULT_EDGE_RESOLVE_TIMEOUT_MS = 4000;

export const INTERNAL_ONLY_PATH_PREFIXES = [
  "/tenant-site",
  "/tenant-not-found",
  "/apex-dashboard-not-found",
  "/service-unavailable",
];

export type HostKind = "apex" | "subdomain" | "unknown";

export interface HostClassification {
  kind: HostKind;
  normalizedHost: string;
  slug: string | null;
}

export interface EdgeTenantBranding {
  clinic_name?: string | null;
  clinic_logo_url?: string | null;
  clinic_phone?: string | null;
}

export interface EdgeTenantResolution {
  found: boolean;
  backendUnavailable?: boolean;
  statusCode?: number;
  tenant_id?: string;
  slug?: string;
  status?: "active" | "suspended";
  host_type?: "primary" | "redirect";
  redirect_to_host?: string | null;
  branding?: EdgeTenantBranding;
}

export interface PurgeTenantEdgeCacheResult {
  backend: "kv" | "memory";
  purged: number;
  ok: boolean;
}

interface CacheEntry {
  value: EdgeTenantResolution;
  expiresAt: number;
}

// Local development / single-process fallback cache when Upstash/Vercel KV is not configured.
const localMemoryCache = new Map<string, CacheEntry>();

export function getTenantCacheKey(host: string): string {
  return `tenant-host:${host.trim().toLowerCase()}`;
}

export function clearLocalTenantEdgeCache(): void {
  localMemoryCache.clear();
}

function getDefaultBrandDomain(): string {
  const raw = process.env.NEXT_PUBLIC_BRAND_NAME || "GoSmart Clinic";
  const slug = raw.toLowerCase().replace(/[^a-z0-9]/g, "") || "gosmartclinic";
  return `${slug}.com`;
}

export function getConfiguredBaseDomain(override?: string): string {
  const raw =
    override?.trim() ||
    process.env.TENANT_BASE_DOMAIN?.trim() ||
    process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN?.trim() ||
    (process.env.NODE_ENV === "production" ? getDefaultBrandDomain() : "localhost:3000");
  return raw.trim().toLowerCase().replace(/\.+$/, "") || "localhost:3000";
}

export function getBackendInternalUrl(override?: string): string {
  const raw =
    override?.trim() ||
    process.env.BACKEND_INTERNAL_URL?.trim() ||
    process.env.API_URL?.trim() ||
    process.env.NEXT_PUBLIC_API_URL?.trim() ||
    "http://127.0.0.1:8000";
  return raw.replace(/\/+$/, "");
}

export function getProxySharedSecret(override?: string): string {
  return (override ?? process.env.PROXY_SHARED_SECRET ?? "").trim();
}

export function isStagingEnvironment(baseDomainOverride?: string): boolean {
  const base = getConfiguredBaseDomain(baseDomainOverride);
  return base.includes("staging.") || process.env.VERCEL_ENV === "preview";
}

export function normalizeEdgeHost(
  rawHost?: string | null,
  baseDomainOverride?: string
): string {
  if (!rawHost) return "";
  let host = rawHost.trim().toLowerCase().replace(/\.+$/, "");
  if (host.includes(",")) {
    host = host.split(",", 1)[0].trim();
  }
  const base = getConfiguredBaseDomain(baseDomainOverride);
  const baseHasPort = base.includes(":");

  if (host.includes(":")) {
    const idx = host.lastIndexOf(":");
    const hostName = host.slice(0, idx);
    const port = host.slice(idx + 1);
    if ((port === "80" || port === "443") && !baseHasPort) {
      host = hostName;
    } else if (!baseHasPort) {
      host = hostName;
    }
  }
  return host;
}

export function classifyEdgeHostname(
  rawHost?: string | null,
  baseDomainOverride?: string
): HostClassification {
  const base = getConfiguredBaseDomain(baseDomainOverride);
  const norm = normalizeEdgeHost(rawHost, base);

  if (!norm) {
    return { kind: "apex", normalizedHost: "", slug: null };
  }

  if (norm === base || norm === `www.${base}`) {
    return { kind: "apex", normalizedHost: norm, slug: null };
  }

  if (
    process.env.NODE_ENV !== "production" &&
    (norm === "localhost" ||
      norm === "127.0.0.1" ||
      norm.startsWith("localhost:") ||
      norm.startsWith("127.0.0.1:"))
  ) {
    return { kind: "apex", normalizedHost: norm, slug: null };
  }

  const suffix = `.${base}`;
  if (norm.endsWith(suffix)) {
    const sub = norm.slice(0, -suffix.length);
    if (sub && !sub.includes(".") && sub !== "www" && sub !== "api" && sub !== "admin") {
      return { kind: "subdomain", normalizedHost: norm, slug: sub };
    }
  }

  return { kind: "unknown", normalizedHost: norm, slug: null };
}

export function buildHostOrigin(hostname: string, requestProtocol?: string): string {
  const lower = hostname.trim().toLowerCase();
  const isLocal =
    lower === "localhost" ||
    lower.startsWith("localhost:") ||
    lower.endsWith(".localhost") ||
    lower.includes(".localhost:") ||
    lower === "127.0.0.1" ||
    lower.startsWith("127.0.0.1:") ||
    lower.endsWith(".nip.io") ||
    lower.includes(".nip.io:");

  if (isLocal) {
    return `http://${hostname}`;
  }
  const cleanProto = (requestProtocol || "https").replace(/:$/, "").toLowerCase();
  return `${cleanProto === "http" ? "http" : "https"}://${hostname}`;
}

export function buildTenantHostname(slug: string, baseDomainOverride?: string): string {
  const base = getConfiguredBaseDomain(baseDomainOverride);
  return `${slug.trim().toLowerCase()}.${base}`;
}

let warnedPartialKvConfig = false;

function getKvRestConfig(): { url: string; token: string } | null {
  const url = (
    process.env.KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");
  const token = (
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    ""
  ).trim();
  if (Boolean(url) !== Boolean(token)) {
    if (!warnedPartialKvConfig) {
      warnedPartialKvConfig = true;
      console.warn(
        "[tenant-edge] Partial KV REST config detected (only URL or token is set); falling back to process-local memory cache."
      );
    }
    return null;
  }
  if (!url || !token) return null;
  return { url, token };
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const effectiveTimeout = timeoutMs > 0 ? timeoutMs : DEFAULT_EDGE_RESOLVE_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readEdgeCache(
  key: string,
  fetchImpl: typeof fetch,
  now: number,
  kvTimeoutMs: number = DEFAULT_KV_TIMEOUT_MS
): Promise<EdgeTenantResolution | null> {
  const kv = getKvRestConfig();
  if (kv) {
    try {
      const resp = await fetchWithTimeout(
        fetchImpl,
        `${kv.url}/get/${encodeURIComponent(key)}`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${kv.token}` },
          cache: "no-store",
        },
        kvTimeoutMs
      );
      if (resp.ok) {
        const data = (await resp.json()) as { result?: string | null };
        if (typeof data?.result === "string" && data.result.length > 0) {
          const parsed = JSON.parse(data.result) as EdgeTenantResolution;
          if (
            parsed &&
            typeof parsed === "object" &&
            typeof parsed.found === "boolean" &&
            !parsed.backendUnavailable
          ) {
            return parsed;
          }
        }
      }
    } catch {
      // Non-fatal fallback to backend resolve
    }
    return null;
  }

  const hit = localMemoryCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= now) {
    localMemoryCache.delete(key);
    return null;
  }
  return hit.value;
}

async function writeEdgeCache(
  key: string,
  value: EdgeTenantResolution,
  fetchImpl: typeof fetch,
  now: number,
  kvTimeoutMs: number = DEFAULT_KV_TIMEOUT_MS
): Promise<void> {
  if (value.backendUnavailable) return;

  const kv = getKvRestConfig();
  if (kv) {
    try {
      await fetchWithTimeout(
        fetchImpl,
        kv.url,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${kv.token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify([
            "SET",
            key,
            JSON.stringify(value),
            "EX",
            EDGE_CACHE_TTL_SECONDS,
          ]),
          cache: "no-store",
        },
        kvTimeoutMs
      );
    } catch {
      // Non-fatal cache write failure
    }
    return;
  }

  localMemoryCache.set(key, {
    value,
    expiresAt: now + EDGE_CACHE_TTL_MS,
  });
}

export function constantTimeSecretMatch(provided: string, expected: string): boolean {
  if (!provided || !expected || provided.length !== expected.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < provided.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

export function purgeLocalEdgeHostsFromRevalidatePayload(body: unknown): void {
  if (!body || typeof body !== "object") return;
  const hostsToPurge = new Set<string>();
  const slug =
    "slug" in body && typeof (body as { slug: unknown }).slug === "string"
      ? (body as { slug: string }).slug.trim().toLowerCase()
      : "";
  const oldSlug =
    "old_slug" in body && typeof (body as { old_slug: unknown }).old_slug === "string"
      ? (body as { old_slug: string }).old_slug.trim().toLowerCase()
      : "";
  const rawHosts =
    "hosts" in body && Array.isArray((body as { hosts: unknown }).hosts)
      ? (body as { hosts: unknown[] }).hosts.filter((h): h is string => typeof h === "string")
      : [];

  if (slug) hostsToPurge.add(buildTenantHostname(slug));
  if (oldSlug) hostsToPurge.add(buildTenantHostname(oldSlug));
  for (const h of rawHosts) {
    const clean = h.trim().toLowerCase();
    if (clean) hostsToPurge.add(clean);
  }
  for (const h of hostsToPurge) {
    localMemoryCache.delete(getTenantCacheKey(h));
  }
}

export async function purgeTenantEdgeCache(
  hosts: string[],
  fetchImpl: typeof fetch = fetch,
  kvTimeoutMs: number = DEFAULT_KV_TIMEOUT_MS
): Promise<PurgeTenantEdgeCacheResult> {
  const uniqueHosts = Array.from(
    new Set(hosts.map((h) => h.trim().toLowerCase()).filter(Boolean))
  );
  const kv = getKvRestConfig();
  if (uniqueHosts.length === 0) {
    return { backend: kv ? "kv" : "memory", purged: 0, ok: true };
  }

  let localDeleted = 0;
  const keys: string[] = [];
  for (const h of uniqueHosts) {
    const key = getTenantCacheKey(h);
    keys.push(key);
    if (localMemoryCache.delete(key)) {
      localDeleted++;
    }
  }

  if (!kv) {
    return { backend: "memory", purged: localDeleted, ok: true };
  }

  try {
    const resp = await fetchWithTimeout(
      fetchImpl,
      kv.url,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${kv.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(["DEL", ...keys]),
        cache: "no-store",
      },
      kvTimeoutMs
    );
    if (!resp.ok) {
      return { backend: "kv", purged: 0, ok: false };
    }
    let deleted = keys.length;
    try {
      const data = (await resp.json()) as { result?: unknown };
      if (typeof data?.result === "number") {
        deleted = data.result;
      }
    } catch {
      // Non-JSON 200 response from KV still indicates DEL succeeded
    }
    return { backend: "kv", purged: deleted, ok: true };
  } catch {
    return { backend: "kv", purged: 0, ok: false };
  }
}

export interface ResolveEdgeTenantOptions {
  fetchImpl?: typeof fetch;
  backendUrl?: string;
  proxySecret?: string;
  baseDomain?: string;
  now?: number;
  bypassCache?: boolean;
  timeoutMs?: number;
  kvTimeoutMs?: number;
}

export async function resolveEdgeTenant(
  rawHost: string,
  options: ResolveEdgeTenantOptions = {}
): Promise<EdgeTenantResolution> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseDomain = getConfiguredBaseDomain(options.baseDomain);
  const normHost = normalizeEdgeHost(rawHost, baseDomain);
  if (!normHost) {
    return { found: false };
  }

  const now = options.now ?? Date.now();
  const timeoutMs = options.timeoutMs ?? DEFAULT_EDGE_RESOLVE_TIMEOUT_MS;
  const kvTimeoutMs = options.kvTimeoutMs ?? DEFAULT_KV_TIMEOUT_MS;
  const cacheKey = getTenantCacheKey(normHost);

  if (!options.bypassCache) {
    const cached = await readEdgeCache(cacheKey, fetchImpl, now, kvTimeoutMs);
    if (cached !== null) {
      return cached;
    }
  }

  const backendUrl = getBackendInternalUrl(options.backendUrl);
  const proxySecret = getProxySharedSecret(options.proxySecret);
  const headers: Record<string, string> = {};
  if (proxySecret) {
    headers[PROXY_SECRET_HEADER] = proxySecret;
  }

  try {
    const resp = await fetchWithTimeout(
      fetchImpl,
      `${backendUrl}/api/v1/internal/tenant-resolve?host=${encodeURIComponent(normHost)}`,
      {
        method: "GET",
        headers,
        cache: "no-store",
      },
      timeoutMs
    );

    if (resp.status === 404) {
      const notFound: EdgeTenantResolution = { found: false, statusCode: 404 };
      await writeEdgeCache(cacheKey, notFound, fetchImpl, now, kvTimeoutMs);
      return notFound;
    }

    if (!resp.ok) {
      return { found: false, backendUnavailable: true, statusCode: resp.status };
    }

    let body: unknown;
    try {
      body = await resp.json();
    } catch {
      return { found: false, backendUnavailable: true, statusCode: resp.status };
    }

    if (
      !body ||
      typeof body !== "object" ||
      typeof (body as { slug?: unknown }).slug !== "string" ||
      !(body as { slug: string }).slug.trim()
    ) {
      return { found: false, backendUnavailable: true, statusCode: resp.status };
    }

    const typed = body as Omit<EdgeTenantResolution, "found">;
    const resolved: EdgeTenantResolution = {
      found: true,
      tenant_id: typed.tenant_id,
      slug: typed.slug,
      status: typed.status,
      host_type: typed.host_type,
      redirect_to_host: typed.redirect_to_host ?? null,
      branding: typed.branding,
    };
    await writeEdgeCache(cacheKey, resolved, fetchImpl, now, kvTimeoutMs);
    return resolved;
  } catch {
    return { found: false, backendUnavailable: true };
  }
}

export function isInternalOnlyPath(pathname: string): boolean {
  return INTERNAL_ONLY_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

const STATIC_BYPASS_PREFIXES = [
  "/_next",
  "/api/revalidate",
  "/uploads",
];

const STATIC_BYPASS_EXACT = new Set([
  "/favicon.ico",
  "/robots.txt",
  "/sitemap.xml",
  "/manifest.webmanifest",
  "/icon",
  "/apple-icon",
]);

const STATIC_EXT_REGEX =
  /\.(?:png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|css|js|map|txt|xml|json)$/i;

const APEX_KNOWN_PATHS = new Set([
  "/",
  "/register",
  "/login",
  "/verify-email",
  "/portal",
  "/privacy",
  "/terms",
  "/auth/forgot-password",
  "/auth/reset-password",
  "/auth/handoff",
]);

export interface EdgeRoutingInput {
  rawHost: string | null;
  pathname: string;
  search?: string;
  protocol?: string;
}

export interface EdgeRoutingDecision {
  action: "next" | "rewrite" | "redirect";
  /** External absolute URL when action === "redirect" or proxying to backend; internal path when internal rewrite. */
  target: string;
  status?: number;
  isBackendProxy?: boolean;
  /** Request headers to inject (only when rewriting) */
  injectRequestHeaders?: Record<string, string>;
  /** Headers to strip from forwarded request */
  stripRequestHeaders: string[];
  /** Response headers to set */
  responseHeaders: Record<string, string>;
}

export function normalizeEdgePathname(rawPathname: string): string | null {
  let decoded = rawPathname || "/";
  if (decoded.includes("\0")) {
    return null;
  }

  for (let i = 0; i < 4; i++) {
    let next: string;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      return null;
    }
    if (next.includes("\0")) {
      return null;
    }
    if (next === decoded) {
      break;
    }
    decoded = next;
    if (i === 3 && /%[0-9a-f]{2}/i.test(decoded)) {
      return null;
    }
  }

  const normalizedSlashes = decoded.replace(/\\+/g, "/").replace(/\/+/g, "/");
  const segments: string[] = [];
  for (const part of normalizedSlashes.split("/")) {
    if (!part || part === ".") {
      continue;
    }
    if (part === "..") {
      segments.pop();
      continue;
    }
    segments.push(part);
  }
  return `/${segments.join("/")}`;
}

function buildServiceUnavailableDecision(
  stripRequestHeaders: string[],
  responseHeaders: Record<string, string>
): EdgeRoutingDecision {
  return {
    action: "rewrite",
    target: "/service-unavailable",
    status: 503,
    stripRequestHeaders,
    responseHeaders: {
      ...responseHeaders,
      "Retry-After": "15",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  };
}

export async function evaluateEdgeRequest(
  input: EdgeRoutingInput,
  options: ResolveEdgeTenantOptions = {}
): Promise<EdgeRoutingDecision> {
  const baseDomain = getConfiguredBaseDomain(options.baseDomain);
  const backendUrl = getBackendInternalUrl(options.backendUrl);
  const proxySecret = getProxySharedSecret(options.proxySecret);
  const staging = isStagingEnvironment(baseDomain);

  const rawPathname = input.pathname || "/";
  const pathname = normalizeEdgePathname(rawPathname);
  const search = input.search || "";
  const protocol = input.protocol || "https";

  const responseHeaders: Record<string, string> = {
    Vary: "Host",
  };
  if (staging) {
    responseHeaders["X-Robots-Tag"] = "noindex, nofollow";
  }

  const stripRequestHeaders = [TENANT_HOST_HEADER, PROXY_SECRET_HEADER];
  const classification = classifyEdgeHostname(input.rawHost, baseDomain);

  if (pathname === null) {
    return {
      action: "rewrite",
      target: "/tenant-not-found",
      status: 404,
      stripRequestHeaders,
      responseHeaders,
    };
  }

  const collapsedPathLower = pathname.toLowerCase();

  // 0. Never proxy internal backend-only endpoints (/api/v1/internal/*) from external clients
  if (
    collapsedPathLower === "/api/v1/internal" ||
    collapsedPathLower.startsWith("/api/v1/internal/")
  ) {
    return {
      action: "rewrite",
      target: "/tenant-not-found",
      status: 404,
      stripRequestHeaders,
      responseHeaders,
    };
  }

  // 0b. Keep Next.js static internals and /api/revalidate passing through directly
  if (
    pathname === "/_next" ||
    pathname.startsWith("/_next/") ||
    pathname === "/api/revalidate" ||
    pathname.startsWith("/api/revalidate/")
  ) {
    return {
      action: "next",
      target: `${rawPathname}${search}`,
      stripRequestHeaders,
      responseHeaders: staging ? { "X-Robots-Tag": "noindex, nofollow" } : {},
    };
  }

  const apexOrigin = buildHostOrigin(baseDomain, protocol);

  // 0c. Canonicalize www.<baseDomain> -> https://<baseDomain> (308 Permanent Redirect)
  // Prevents splitting host-only __Host- cookies between www and apex.
  if (!baseDomain.startsWith("www.") && classification.normalizedHost === `www.${baseDomain}`) {
    const canonicalPath =
      rawPathname.endsWith("/") && pathname !== "/" ? `${pathname}/` : pathname;
    return {
      action: "redirect",
      target: `${apexOrigin}${canonicalPath}${search}`,
      status: 308,
      stripRequestHeaders,
      responseHeaders,
    };
  }

  // 1. Proxy /api/v1/* directly to FastAPI with trusted Edge headers (never proxy /api/revalidate)
  if (pathname === "/api/v1" || pathname.startsWith("/api/v1/")) {
    const injectRequestHeaders: Record<string, string> = {
      [TENANT_HOST_HEADER]: classification.normalizedHost,
    };
    if (proxySecret) {
      injectRequestHeaders[PROXY_SECRET_HEADER] = proxySecret;
    }
    const proxyPath =
      rawPathname.endsWith("/") && pathname !== "/" ? `${pathname}/` : pathname;
    return {
      action: "rewrite",
      target: `${backendUrl}${proxyPath}${search}`,
      isBackendProxy: true,
      injectRequestHeaders,
      stripRequestHeaders: [...stripRequestHeaders, "host"],
      responseHeaders,
    };
  }

  // 2. Static / Next internal assets & metadata routes pass through (still stripping spoofed headers)
  if (
    STATIC_BYPASS_EXACT.has(pathname) ||
    STATIC_BYPASS_PREFIXES.some(
      (p) => pathname === p || pathname.startsWith(`${p}/`)
    ) ||
    STATIC_EXT_REGEX.test(pathname)
  ) {
    return {
      action: "next",
      target: `${rawPathname}${search}`,
      stripRequestHeaders,
      responseHeaders: staging ? { "X-Robots-Tag": "noindex, nofollow" } : {},
    };
  }

  // 3. Block direct external access to internal tenant route directories
  if (isInternalOnlyPath(pathname)) {
    return {
      action: "rewrite",
      target: "/tenant-not-found",
      status: 404,
      stripRequestHeaders,
      responseHeaders,
    };
  }

  // 4. Unknown / multi-level / foreign hosts
  if (classification.kind === "unknown") {
    return {
      action: "rewrite",
      target: "/tenant-not-found",
      status: 404,
      stripRequestHeaders,
      responseHeaders,
    };
  }

  // 5. Apex host routing
  if (classification.kind === "apex") {
    if (pathname === "/onboarding") {
      return {
        action: "redirect",
        target: `/portal${search}`,
        status: 307,
        stripRequestHeaders,
        responseHeaders,
      };
    }

    if (pathname === "/insights" || pathname.startsWith("/insights/")) {
      return {
        action: "redirect",
        target: `/portal${search}`,
        status: 308,
        stripRequestHeaders,
        responseHeaders,
      };
    }

    if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) {
      return {
        action: "rewrite",
        target: "/apex-dashboard-not-found",
        status: 404,
        stripRequestHeaders,
        responseHeaders,
      };
    }

    if (pathname === "/staff" || pathname.startsWith("/staff/")) {
      return {
        action: "rewrite",
        target: "/tenant-not-found",
        status: 404,
        stripRequestHeaders,
        responseHeaders,
      };
    }

    if (APEX_KNOWN_PATHS.has(collapsedPathLower)) {
      return {
        action: "next",
        target: `${rawPathname}${search}`,
        stripRequestHeaders,
        responseHeaders,
      };
    }

    // Legacy /{slug} and /dr/{slug} -> 301 to {slug}.{baseDomain}/
    const legacyMatch =
      pathname.match(/^\/dr\/([a-z0-9][a-z0-9-]*)$/i) ||
      pathname.match(/^\/([a-z0-9][a-z0-9-]*)$/i);

    if (legacyMatch) {
      const candidateSlug = legacyMatch[1].toLowerCase();
      const candidateHost = buildTenantHostname(candidateSlug, baseDomain);
      const resolved = await resolveEdgeTenant(candidateHost, options);
      if (resolved.backendUnavailable) {
        return buildServiceUnavailableDecision(stripRequestHeaders, responseHeaders);
      }
      if (resolved.found) {
        if (resolved.host_type === "redirect" && resolved.redirect_to_host) {
          return {
            action: "redirect",
            target: `${buildHostOrigin(resolved.redirect_to_host, protocol)}/`,
            status: 301,
            stripRequestHeaders,
            responseHeaders,
          };
        }
        const targetSlug = resolved.slug || candidateSlug;
        const targetHost = buildTenantHostname(targetSlug, baseDomain);
        return {
          action: "redirect",
          target: `${buildHostOrigin(targetHost, protocol)}/`,
          status: 301,
          stripRequestHeaders,
          responseHeaders,
        };
      }
    }

    return {
      action: "next",
      target: `${rawPathname}${search}`,
      stripRequestHeaders,
      responseHeaders,
    };
  }

  // 6. Clinic Subdomain routing ({slug}.{baseDomain})
  const resolved = await resolveEdgeTenant(classification.normalizedHost, options);
  if (resolved.backendUnavailable) {
    return buildServiceUnavailableDecision(stripRequestHeaders, responseHeaders);
  }
  if (!resolved.found) {
    return {
      action: "rewrite",
      target: "/tenant-not-found",
      status: 404,
      stripRequestHeaders,
      responseHeaders,
    };
  }

  if (resolved.host_type === "redirect" && resolved.redirect_to_host) {
    return {
      action: "redirect",
      target: `${buildHostOrigin(resolved.redirect_to_host, protocol)}${rawPathname}${search}`,
      status: 301,
      stripRequestHeaders,
      responseHeaders,
    };
  }

  const resolvedSlug = resolved.slug || classification.slug!;

  if (collapsedPathLower === "/privacy" || collapsedPathLower === "/terms") {
    return {
      action: "redirect",
      target: `${apexOrigin}${collapsedPathLower}${search}`,
      status: 307,
      stripRequestHeaders,
      responseHeaders,
    };
  }

  if (resolved.status === "suspended") {
    if (pathname === "/register") {
      return {
        action: "redirect",
        target: `${apexOrigin}/register`,
        status: 307,
        stripRequestHeaders,
        responseHeaders,
      };
    }
    if (pathname === "/auth/forgot-password") {
      return {
        action: "redirect",
        target: `${apexOrigin}/auth/forgot-password`,
        status: 307,
        stripRequestHeaders,
        responseHeaders,
      };
    }
    if (pathname === "/login" || pathname === "/staff/reset-password") {
      return {
        action: "rewrite",
        target: `/tenant-site/${resolvedSlug}/suspended-staff`,
        status: 200,
        stripRequestHeaders,
        responseHeaders,
      };
    }
    if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) {
      return {
        action: "rewrite",
        target: `/tenant-site/${resolvedSlug}/suspended-dashboard`,
        status: 200,
        stripRequestHeaders,
        responseHeaders,
      };
    }
    return {
      action: "rewrite",
      target: `/tenant-site/${resolvedSlug}/unavailable`,
      status: 200,
      stripRequestHeaders,
      responseHeaders,
    };
  }

  // Active subdomain workspace
  if (pathname === "/register") {
    return {
      action: "rewrite",
      target: "/tenant-not-found",
      status: 404,
      stripRequestHeaders,
      responseHeaders,
    };
  }

  if (pathname === "/auth/forgot-password") {
    return {
      action: "redirect",
      target: `${apexOrigin}/auth/forgot-password`,
      status: 307,
      stripRequestHeaders,
      responseHeaders,
    };
  }

  if (pathname === "/") {
    return {
      action: "rewrite",
      target: `/tenant-site/${resolvedSlug}${search}`,
      stripRequestHeaders,
      responseHeaders,
    };
  }

  if (
    pathname === "/login" ||
    pathname === "/staff/reset-password" ||
    pathname === "/auth/handoff"
  ) {
    return {
      action: "rewrite",
      target: `/tenant-site/${resolvedSlug}${pathname}${search}`,
      stripRequestHeaders,
      responseHeaders,
    };
  }

  if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) {
    return {
      action: "rewrite",
      target: `/tenant-site/${resolvedSlug}/dashboard${search}`,
      stripRequestHeaders,
      responseHeaders,
    };
  }

  return {
    action: "rewrite",
    target: "/tenant-not-found",
    status: 404,
    stripRequestHeaders,
    responseHeaders,
  };
}
