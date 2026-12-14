import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

/**
 * Multi-Scenario k6 Load Test Suite (#87 S5, #91, #101)
 *
 * Scenarios:
 *   1. public_profile_and_slots:     Public tenant profile, practitioners & O(1) cached slot reads
 *   2. authenticated_calendar_month: 31-day operational calendar read (O(1) query budget)
 *   3. concurrent_booking_contention: Concurrent booking race on the same slot (201 vs 409, zero 5xx)
 *   4. auth_login_storm:             Brute-force /login bursts exercising moving-window limiter & lockout
 *
 * Modes:
 *   - K6_MODE=smoke (default: "load"): 1 VU / 1 iteration per scenario for CI/local smoke checks
 *   - K6_MODE=load: Realistic staged / concurrent load profile
 *
 * Optional Environment Variables:
 *   - TARGET_URL (default: http://127.0.0.1:8000)
 *   - TENANT_SLUG (default: dr-smith)
 *   - AUTH_TOKEN (optional Bearer token; if unset, setup() logs in via DOCTOR_EMAIL + DOCTOR_PASSWORD)
 *   - DOCTOR_EMAIL / DOCTOR_PASSWORD (optional doctor credentials for authenticated_calendar_month)
 *   - STAFF_ID (optional practitioner UUID for concurrent_booking_contention)
 *   - QUERY_DATE (default: tomorrow UTC YYYY-MM-DD)
 *   - BOOKING_DATE / BOOKING_START_TIME / BOOKING_END_TIME (defaults: day+7 10:00-10:30)
 *   - STRICT_CONTENTION=true (require 201, 409, or 429 in concurrent_booking_contention)
 *   - SPOOF_CLIENT_IP=true (send per-VU X-Forwarded-For headers when behind TRUSTED_PROXY_COUNT >= 1)
 *   - SCENARIOS (comma-separated subset of scenario names to run)
 */

const BASE_URL = (__ENV.TARGET_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
const TENANT_SLUG = __ENV.TENANT_SLUG || 'dr-smith';
const K6_MODE = (__ENV.K6_MODE || 'load').toLowerCase();
const IS_SMOKE = K6_MODE === 'smoke';

const PUBLIC_P95_MS = Number(__ENV.PUBLIC_P95_MS || 300);
const CALENDAR_P95_MS = Number(__ENV.CALENDAR_P95_MS || 800);
const CONTENTION_P95_MS = Number(__ENV.CONTENTION_P95_MS || 1500);
const STRICT_CONTENTION = (__ENV.STRICT_CONTENTION || 'false').toLowerCase() === 'true';
const SPOOF_CLIENT_IP = (__ENV.SPOOF_CLIENT_IP || 'false').toLowerCase() === 'true';

// Custom metrics for scenario-level SLA and 5xx verification
export const serverErrors = new Rate('server_errors');
export const rateLimitedResponses = new Counter('rate_limited_responses');
export const publicReadDuration = new Trend('public_read_duration', true);
export const calendarMonthDuration = new Trend('calendar_month_duration', true);
export const bookingContentionWinners = new Counter('booking_contention_winners');
export const bookingContentionConflicts = new Counter('booking_contention_conflicts');
export const bookingContentionRateLimited = new Counter('booking_contention_rate_limited');
export const bookingContentionUnexpected = new Counter('booking_contention_unexpected');
export const bookingContention5xx = new Counter('booking_contention_5xx');
export const authStormRateLimited = new Counter('auth_storm_rate_limited');
export const authStormUnauthorized = new Counter('auth_storm_unauthorized');

function isoDateOffset(daysFromToday) {
  const d = new Date(Date.now() + daysFromToday * 86400 * 1000);
  return d.toISOString().split('T')[0];
}

const QUERY_DATE = __ENV.QUERY_DATE || isoDateOffset(1);
const CALENDAR_FROM = __ENV.CALENDAR_FROM || isoDateOffset(0);
const CALENDAR_TO = __ENV.CALENDAR_TO || isoDateOffset(30);
const BOOKING_DATE = __ENV.BOOKING_DATE || isoDateOffset(7);
const BOOKING_START_TIME = __ENV.BOOKING_START_TIME || '10:00';
const BOOKING_END_TIME = __ENV.BOOKING_END_TIME || '10:30';
const STAFF_ID = (__ENV.STAFF_ID || '').trim();

const ALL_SCENARIOS = {
  public_profile_and_slots: IS_SMOKE
    ? {
        executor: 'per-vu-iterations',
        exec: 'publicProfileAndSlots',
        vus: 1,
        iterations: 1,
        maxDuration: '30s',
        tags: { scenario_name: 'public_profile_and_slots' },
      }
    : {
        executor: 'ramping-vus',
        exec: 'publicProfileAndSlots',
        startVUs: 1,
        startTime: '5s',
        stages: [
          { duration: '15s', target: 10 },
          { duration: '25s', target: 10 },
          { duration: '10s', target: 0 },
        ],
        gracefulRampDown: '5s',
        tags: { scenario_name: 'public_profile_and_slots' },
      },

  authenticated_calendar_month: IS_SMOKE
    ? {
        executor: 'per-vu-iterations',
        exec: 'authenticatedCalendarMonth',
        vus: 1,
        iterations: 1,
        maxDuration: '30s',
        tags: { scenario_name: 'authenticated_calendar_month' },
      }
    : {
        executor: 'ramping-vus',
        exec: 'authenticatedCalendarMonth',
        startVUs: 1,
        startTime: '5s',
        stages: [
          { duration: '15s', target: 6 },
          { duration: '25s', target: 6 },
          { duration: '10s', target: 0 },
        ],
        gracefulRampDown: '5s',
        tags: { scenario_name: 'authenticated_calendar_month' },
      },

  concurrent_booking_contention: IS_SMOKE
    ? {
        executor: 'per-vu-iterations',
        exec: 'concurrentBookingContention',
        vus: 1,
        iterations: 1,
        maxDuration: '30s',
        tags: { scenario_name: 'concurrent_booking_contention' },
      }
    : {
        executor: 'shared-iterations',
        exec: 'concurrentBookingContention',
        vus: 12,
        iterations: 12,
        startTime: '0s',
        maxDuration: '20s',
        tags: { scenario_name: 'concurrent_booking_contention' },
      },

  auth_login_storm: IS_SMOKE
    ? {
        executor: 'per-vu-iterations',
        exec: 'authLoginStorm',
        vus: 1,
        iterations: 1,
        maxDuration: '30s',
        tags: { scenario_name: 'auth_login_storm' },
      }
    : {
        executor: 'constant-arrival-rate',
        exec: 'authLoginStorm',
        rate: 15,
        timeUnit: '1s',
        duration: '15s',
        preAllocatedVUs: 8,
        maxVUs: 20,
        startTime: '60s',
        tags: { scenario_name: 'auth_login_storm' },
      },
};

function selectScenarios() {
  const raw = (__ENV.SCENARIOS || '').trim();
  if (!raw) return ALL_SCENARIOS;
  const selected = {};
  for (const name of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    if (!ALL_SCENARIOS[name]) {
      throw new Error(`Unknown k6 scenario '${name}'. Valid: ${Object.keys(ALL_SCENARIOS).join(', ')}`);
    }
    selected[name] = ALL_SCENARIOS[name];
  }
  return selected;
}

const activeScenarios = selectScenarios();

export const options = {
  scenarios: activeScenarios,
  thresholds: {
    server_errors: ['rate==0'],
    booking_contention_5xx: ['count==0'],
    ...(activeScenarios.public_profile_and_slots
      ? {
          'http_req_duration{scenario:public_profile_and_slots}': [`p(95)<${PUBLIC_P95_MS}`],
          public_read_duration: [`p(95)<${PUBLIC_P95_MS}`],
        }
      : {}),
    ...(activeScenarios.authenticated_calendar_month
      ? {
          'http_req_duration{scenario:authenticated_calendar_month}': [`p(95)<${CALENDAR_P95_MS}`],
          calendar_month_duration: [`p(95)<${CALENDAR_P95_MS}`],
        }
      : {}),
    ...(activeScenarios.concurrent_booking_contention
      ? {
          'http_req_duration{scenario:concurrent_booking_contention}': [`p(95)<${CONTENTION_P95_MS}`],
        }
      : {}),
  },
};

function recordServerError(res) {
  const is5xxOrTransportError = res.status === 0 || res.status >= 500;
  serverErrors.add(is5xxOrTransportError);
  if (res.status === 429) {
    rateLimitedResponses.add(1);
  }
  return is5xxOrTransportError;
}

function buildClientIpHeaders(fixedIp = '') {
  if (!SPOOF_CLIENT_IP) return {};
  const ip = fixedIp || `198.51.100.${((__VU || 1) % 240) + 1}`;
  return { 'X-Forwarded-For': ip };
}

export function setup() {
  let token = (__ENV.AUTH_TOKEN || '').trim();
  let sessionCookie = '';

  const tenantHost = (__ENV.TENANT_HOST || (TENANT_SLUG ? `${TENANT_SLUG}.localhost:3000` : '')).trim();
  if (!token && __ENV.DOCTOR_EMAIL && __ENV.DOCTOR_PASSWORD) {
    const loginHeaders = { 'Content-Type': 'application/json' };
    if (tenantHost && (BASE_URL.includes('127.0.0.1') || BASE_URL.includes('localhost'))) {
      loginHeaders['X-GSC-Tenant-Host'] = tenantHost;
    }
    const loginRes = http.post(
      `${BASE_URL}/api/v1/auth/login`,
      JSON.stringify({
        email: __ENV.DOCTOR_EMAIL.trim(),
        password: __ENV.DOCTOR_PASSWORD,
        portal_type: 'admin',
        login_tab: 'owner',
      }),
      {
        headers: loginHeaders,
        responseCallback: http.expectedStatuses(200, 401, 423, 429),
      }
    );
    if (loginRes.status === 200) {
      try {
        const parsed = loginRes.json();
        if (parsed && parsed.access_token) {
          token = parsed.access_token;
        }
      } catch (_) {
        // Cookie-only session fallback below
      }
      if (loginRes.cookies && loginRes.cookies.access_token && loginRes.cookies.access_token.length > 0) {
        sessionCookie = loginRes.cookies.access_token[0].value;
      }
    }
  }

  return {
    token,
    sessionCookie,
  };
}

export function publicProfileAndSlots() {
  group('public_profile_and_slots', () => {
    const headers = buildClientIpHeaders();

    const healthRes = http.get(`${BASE_URL}/health`, {
      headers,
      responseCallback: http.expectedStatuses(200, 429),
    });
    recordServerError(healthRes);
    check(healthRes, {
      'health status is 200 or 429 (no 5xx)': (r) => r.status === 200 || r.status === 429,
      'health has x-request-id': (r) =>
        r.status === 429 || Boolean(r.headers['X-Request-Id'] || r.headers['x-request-id']),
    });

    const profileRes = http.get(`${BASE_URL}/api/v1/public/tenants/${TENANT_SLUG}`, {
      headers,
      responseCallback: http.expectedStatuses(200, 404, 429),
    });
    const profileIs5xx = recordServerError(profileRes);
    if (!profileIs5xx && profileRes.status !== 429) {
      publicReadDuration.add(profileRes.timings.duration);
    }
    check(profileRes, {
      'public profile returned 200, 404, or 429 (no 5xx)': (r) =>
        r.status === 200 || r.status === 404 || r.status === 429,
    });

    const practitionersRes = http.get(`${BASE_URL}/api/v1/public/tenants/${TENANT_SLUG}/practitioners`, {
      headers,
      responseCallback: http.expectedStatuses(200, 404, 429),
    });
    const practitionersIs5xx = recordServerError(practitionersRes);
    if (!practitionersIs5xx && practitionersRes.status !== 429) {
      publicReadDuration.add(practitionersRes.timings.duration);
    }
    check(practitionersRes, {
      'public practitioners returned 200, 404, or 429 (no 5xx)': (r) =>
        r.status === 200 || r.status === 404 || r.status === 429,
    });

    const slotsUrl = `${BASE_URL}/api/v1/public/tenants/${TENANT_SLUG}/available-slots?date=${QUERY_DATE}`;
    const slotsRes = http.get(slotsUrl, {
      headers,
      responseCallback: http.expectedStatuses(200, 404, 429),
    });
    const slotsIs5xx = recordServerError(slotsRes);
    if (!slotsIs5xx && slotsRes.status !== 429) {
      publicReadDuration.add(slotsRes.timings.duration);
    }
    check(slotsRes, {
      'public slots returned 200, 404, or 429 (no 5xx)': (r) =>
        r.status === 200 || r.status === 404 || r.status === 429,
    });
  });

  if (!IS_SMOKE) {
    sleep(1);
  }
}

export function authenticatedCalendarMonth(data) {
  group('authenticated_calendar_month', () => {
    const headers = buildClientIpHeaders();
    if (data && data.token) {
      headers.Authorization = `Bearer ${data.token}`;
    } else if (data && data.sessionCookie) {
      headers.Cookie = `access_token=${data.sessionCookie}`;
    }

    const calendarUrl = `${BASE_URL}/api/v1/doctor/calendar?from=${CALENDAR_FROM}&to=${CALENDAR_TO}`;
    const hasAuth = Boolean(headers.Authorization || headers.Cookie);
    const res = http.get(calendarUrl, {
      headers,
      responseCallback: hasAuth ? http.expectedStatuses(200, 429) : http.expectedStatuses(200, 401, 403, 429),
    });

    const is5xx = recordServerError(res);
    if (!is5xx && res.status !== 429) {
      calendarMonthDuration.add(res.timings.duration);
    }

    if (hasAuth) {
      check(res, {
        'calendar 31-day returned 200 (or 429 rate-limit)': (r) => r.status === 200 || r.status === 429,
      });
    } else {
      check(res, {
        'unauthenticated calendar rejected cleanly with 401/403/429 (no 5xx)': (r) =>
          r.status === 401 || r.status === 403 || r.status === 429,
      });
    }
  });

  if (!IS_SMOKE) {
    sleep(1);
  }
}

export function concurrentBookingContention() {
  group('concurrent_booking_contention', () => {
    const payload = {
      patient_name: `Load Test Patient ${__VU}-${__ITER}`,
      patient_phone: `+9198765${String((__VU * 100 + __ITER) % 100000).padStart(5, '0')}`,
      appointment_date: BOOKING_DATE,
      appointment_time: BOOKING_START_TIME,
      start_time: BOOKING_START_TIME,
      end_time: BOOKING_END_TIME,
      appointment_type: 'in_clinic',
      notes: 'k6 concurrent contention probe',
      ...(STAFF_ID ? { staff_id: STAFF_ID } : {}),
    };

    const res = http.post(
      `${BASE_URL}/api/v1/public/tenants/${TENANT_SLUG}/appointments`,
      JSON.stringify(payload),
      {
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': `k6-contention-${__VU}-${__ITER}-${Date.now()}`,
          ...buildClientIpHeaders(),
        },
        responseCallback: http.expectedStatuses(201, 400, 404, 409, 422, 429),
      }
    );

    const is5xx = recordServerError(res);
    if (is5xx) {
      bookingContention5xx.add(1);
    } else if (res.status === 201) {
      bookingContentionWinners.add(1);
    } else if (res.status === 409) {
      bookingContentionConflicts.add(1);
    } else if (res.status === 429) {
      bookingContentionRateLimited.add(1);
    } else {
      bookingContentionUnexpected.add(1);
    }

    check(res, {
      'booking contention produced zero 5xx errors': (r) => r.status > 0 && r.status < 500,
      'booking contention returned expected status': (r) =>
        STRICT_CONTENTION
          ? r.status === 201 || r.status === 409 || r.status === 429
          : r.status === 201 || r.status === 409 || r.status === 400 || r.status === 404 || r.status === 429,
    });
  });
}

export function authLoginStorm() {
  group('auth_login_storm', () => {
    const res = http.post(
      `${BASE_URL}/api/v1/auth/login`,
      JSON.stringify({
        email: __ENV.STORM_EMAIL || 'k6-auth-storm@example.com',
        password: 'WrongPassword!123',
        portal_type: 'admin',
      }),
      {
        headers: {
          'Content-Type': 'application/json',
          ...buildClientIpHeaders('198.51.100.250'),
        },
        responseCallback: http.expectedStatuses(401, 423, 429),
      }
    );

    recordServerError(res);
    if (res.status === 429) {
      authStormRateLimited.add(1);
    } else if (res.status === 401 || res.status === 423) {
      authStormUnauthorized.add(1);
    }

    check(res, {
      'auth login storm handled cleanly (401/423/429, no 5xx)': (r) =>
        r.status === 401 || r.status === 423 || r.status === 429,
    });
  });
}

export default function (data) {
  publicProfileAndSlots();
  authenticatedCalendarMonth(data);
}
