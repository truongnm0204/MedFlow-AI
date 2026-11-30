import { request as playwrightRequest, type APIRequestContext } from '@playwright/test';

/**
 * Demo-clock helper — real contract (PR #911 merged, develop 889c0fb).
 *
 *   GET  /api/v1/system/clock -> { nowUtc, offsetSeconds, isDemo }
 *   PUT  /api/v1/dev/clock    body { "at": "yyyy-MM-ddTHH:mm" }  (VN local)  -> moved
 *   PUT  /api/v1/dev/clock    body { "reset": true }                         -> real time
 *
 * The dev endpoint returns 404 unless the backend runs Development + DemoClock:Enabled=true
 * + the request arrives from loopback. Business dates are computed by the backend TimeProvider
 * (Asia/Ho_Chi_Minh), so only a backend clock override is correct — never fake it client-side.
 */

export const E2E_API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');

const DEV_CLOCK = '/api/v1/dev/clock';
const SYSTEM_CLOCK = '/api/v1/system/clock';

export interface DemoClockResult {
  status: number;
  body: string;
}

export interface SystemClock {
  nowUtc: string;
  offsetSeconds: number;
  isDemo: boolean;
}

/** Accept "yyyy-MM-ddTHH:mm" (VN local) or any parseable ISO; normalise to VN-local minute. */
function toVnLocalMinute(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error(`setDemoClock: invalid date "${iso}"`);
  const pipe = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d); // "2026-12-01 15:00"
  return pipe.replace(' ', 'T');
}

export async function setDemoClock(
  at: string,
  requestContext?: APIRequestContext,
): Promise<DemoClockResult> {
  return clockRequest('PUT', { at: toVnLocalMinute(at) }, requestContext);
}

export async function resetDemoClock(requestContext?: APIRequestContext): Promise<DemoClockResult> {
  return clockRequest('PUT', { reset: true }, requestContext);
}

export async function getSystemClock(requestContext?: APIRequestContext): Promise<SystemClock> {
  const own = requestContext ? null : await playwrightRequest.newContext();
  const ctx = requestContext ?? own!;
  try {
    const response = await ctx.fetch(`${E2E_API_URL}${SYSTEM_CLOCK}`);
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`GET ${SYSTEM_CLOCK} failed (HTTP ${response.status()}): ${body}`);
    }
    return JSON.parse(body) as SystemClock;
  } finally {
    if (own) await own.dispose();
  }
}

async function clockRequest(
  method: 'PUT' | 'DELETE',
  data: { at: string } | { reset: true } | undefined,
  shared: APIRequestContext | undefined,
): Promise<DemoClockResult> {
  const own = shared ? null : await playwrightRequest.newContext();
  const ctx = shared ?? own!;
  try {
    const response = await ctx.fetch(`${E2E_API_URL}${DEV_CLOCK}`, {
      method,
      ...(data ? { data } : {}),
      headers: { 'Content-Type': 'application/json' },
    });
    const body = await response.text();

    if (response.status() === 404 || response.status() === 405) {
      throw new Error(
        `Demo clock ${method} ${DEV_CLOCK} unavailable (HTTP ${response.status()}). ` +
          'Backend must run Development + DemoClock:Enabled=true on loopback (see backend/docs/demo-clock.md).',
      );
    }
    if (!response.ok()) {
      throw new Error(`Demo clock ${method} ${DEV_CLOCK} failed (HTTP ${response.status()}): ${body}`);
    }
    return { status: response.status(), body };
  } finally {
    if (own) await own.dispose();
  }
}
