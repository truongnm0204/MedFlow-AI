import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import type { Pool } from 'pg';

import { getSystemClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool, markFeePaid } from '../fixtures/db';

/**
 * DEMO-08 — hospital policy configuration (L1).
 *
 * The policy admin screens write a new `hospital_policies` version with `effective_from = demo now`,
 * so the demo clock is pinned first and only moved forward. Every field this spec changes is
 * restored from the values captured in `beforeAll` (API restore in `afterAll`).
 *
 * Observable proofs (all through the real product):
 *  - booking lead 2 → 4: `/appointments/available-slots` returns no morning slot and a booking of
 *    an in-lead slot is rejected with the backend lead-time message;
 *  - queue grace 15 → 10: a check-in 12 minutes after the slot start becomes `LATE`
 *    (`QueueArrivalClassifier`; 12 ≤ 15 would be `ON_TIME_OR_GRACE`);
 *  - Safe Backfill: `canSafeBackfill` on `/reception/examination-queue` flips false when
 *    `expected_duration + safety_buffer` no longer fits before the protected appointment;
 *  - PATIENT / RECEPTION PUT on both policy endpoints returns 403.
 *
 * Selector note: the admin forms expose stable element ids (`policy-booking-lead-hours`,
 * `queue-policy-expected-duration`, `queue-policy-safety-buffer`, `#*-policy-submit`) and
 * `FormField` labels; the reception check-in/backfill UI is the verified DEMO-02 pattern.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';
const DEMO_CLOCK = '2026-12-01T08:30';
const BOOKING_REASON = 'E2E DEMO-08 — kiểm định chính sách đặt lịch/hàng đợi';
const ADMIN_EMAIL = 'hospital_admin01@medflow.test';
const RECEPTION_EMAIL = 'reception01@medflow.test';
const PATIENT01 = { email: 'patient01@medflow.test', patientId: '1', patientCode: 'PAT-0001', name: 'Nguyễn Văn An' };
const PATIENT02 = { email: 'patient02@medflow.test', patientId: '2', patientCode: 'PAT-0002' };
const PATIENT03 = { patientId: '3', patientCode: 'PAT-0003' };
const DEMO08_PATIENT_IDS = [1, 2, 3];

interface SessionUser {
  id: number;
  email: string;
  fullName: string | null;
  roles: string[];
  patientCode: string | null;
  staffCode?: string | null;
  permissions?: string[];
}

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
}

interface AppointmentPolicyDto {
  bookingWindowDays: number;
  bookingLeadHours: number;
  maxActiveBookings: number;
  rescheduleMinimumHours: number;
  maxReschedules: number;
  cancelMinimumHours: number;
  noShowGraceMinutes: number;
  noShowMaxCount: number;
  noShowLookbackDays: number;
  noShowBlockDays: number;
  lastUpdatedAt: string | null;
}

interface QueuePolicyDto {
  graceMinutes: number;
  expectedDurationMinutes: number;
  safetyBufferMinutes: number;
  walkinPriorityRatio: { priority: number; normal: number };
  publicNumberImmutable: boolean;
  manualPriorityRequiresVerification: boolean;
  lastUpdatedAt: string | null;
}

interface AvailableSlotsResponse {
  dates: Array<{ dateIso: string; status: string; remainingSlots: number }>;
  morningSlots: Array<{ id: string; timeRange: string; status: string; remainingSlots: number }>;
  afternoonSlots: Array<{ id: string; timeRange: string; status: string; remainingSlots: number }>;
}

interface CheckInResponse {
  visitId: number;
  visitCode: string;
  queueEntryId: number;
  queueNumber: number;
  queueStatus: string;
  presenceStatus: string;
  arrivalClass: string;
  appointmentCode: string;
  patientCode: string;
  ticketNo: string;
}

interface QueueEntry {
  id: string;
  patientCode: string;
  patientName: string;
  visitCode: string;
  status: string;
  arrivalClass: string;
  canSafeBackfill: boolean;
  holdReason: string | null;
  scheduledAt: string | null;
}

interface QueueBoard {
  servicePoints: Array<{ servicePointId: string; roomCode: string; entries: QueueEntry[] }>;
}

interface AppointmentSlot {
  id: number;
  timeRange: string;
  startsAt: string;
}

interface AppointmentPlan {
  today: string;
  doctorId: string;
  serviceId: string;
  protectedSlot: { id: string; timeRange: string };
  earlySlot: { id: string; timeRange: string };
  appointments: {
    patient01: { appointmentId: string; appointmentCode: string };
    patient02: { appointmentId: string; appointmentCode: string };
    patient03: { appointmentId: string; appointmentCode: string };
  };
}

const sessions = {} as {
  admin: LoginResponse;
  patient01: LoginResponse;
  patient02: LoginResponse;
  reception: LoginResponse;
};

let pool: Pool;
let api: APIRequestContext;
let plan: AppointmentPlan;
let originalAppointmentPolicy: AppointmentPolicyDto;
let originalQueuePolicy: QueuePolicyDto;
const visits = {} as { patient01: CheckInResponse; patient03: CheckInResponse };

test.describe.configure({ mode: 'serial' });

test.describe('DEMO-08 — policy configuration', () => {
  test.beforeAll(async () => {
    pool = createE2EPool();
    // Manual context: the `request` fixture must not be reused across test boundaries.
    api = await playwrightRequest.newContext();
    await cancelPreviousDemo08Rows(pool);

    const clock = await setDemoClock(DEMO_CLOCK, api);
    expect(clock.status).toBe(200);

    sessions.admin = await login(api, ADMIN_EMAIL);
    sessions.patient01 = await login(api, PATIENT01.email);
    sessions.patient02 = await login(api, PATIENT02.email);
    sessions.reception = await login(api, RECEPTION_EMAIL);

    originalAppointmentPolicy = await fetchAppointmentPolicy(api, sessions.admin);
    originalQueuePolicy = await fetchQueuePolicy(api, sessions.admin);

    // Deterministic test baseline regardless of DB history; the originals are restored in afterAll.
    await putAppointmentPolicy(api, sessions.admin, {
      ...originalAppointmentPolicy,
      bookingLeadHours: 2,
    });
    await putQueuePolicy(api, sessions.admin, {
      ...originalQueuePolicy,
      graceMinutes: 15,
      expectedDurationMinutes: 20,
      safetyBufferMinutes: 5,
    });

    const now = await getSystemClock(api);
    const today = vnIsoDate(now.nowUtc);

    const slots = await fetchSlots(api, sessions.patient01, today, '1', '1');
    const bookable = [...slots.morningSlots, ...slots.afternoonSlots].filter(
      (slot) => slot.status !== 'FULL' && slot.remainingSlots > 0,
    );
    // Seeded starts are 07:30..16:00. Lead 2h at 08:30 exposes the afternoon pair; the 120-minute
    // gap between 13:30 (protected) and 14:00 (early arrival) fits 20+5 but not 120+30.
    const protectedSlot = bookable.find((slot) => slot.timeRange.startsWith('13:30'));
    const earlySlot = bookable.find((slot) => slot.timeRange.startsWith('14:00'));
    if (!protectedSlot || !earlySlot) {
      throw new Error(
        `DEMO-08 needs bookable 13:30 and 14:00 slots on ${today}; ` +
          `found ${bookable.map((slot) => slot.timeRange).join(', ')}.`,
      );
    }

    const patient01 = await bookAppointment(api, sessions.patient01, {
      patientId: PATIENT01.patientId,
      doctorId: '1',
      serviceId: '1',
      dateIso: today,
      slotId: earlySlot.id,
    });
    const patient03 = await bookAppointment(api, sessions.patient01, {
      patientId: PATIENT03.patientId,
      doctorId: '1',
      serviceId: '1',
      dateIso: today,
      slotId: protectedSlot.id,
    });
    const patient02 = await bookAppointment(api, sessions.patient02, {
      patientId: PATIENT02.patientId,
      doctorId: '1',
      serviceId: '1',
      dateIso: today,
      slotId: earlySlot.id,
    });

    plan = {
      today,
      doctorId: '1',
      serviceId: '1',
      protectedSlot: { id: protectedSlot.id, timeRange: protectedSlot.timeRange },
      earlySlot: { id: earlySlot.id, timeRange: earlySlot.timeRange },
      appointments: { patient01, patient02, patient03 },
    };
  });

  test.afterAll(async () => {
    try {
      await putAppointmentPolicy(api, sessions.admin, originalAppointmentPolicy);
      await putQueuePolicy(api, sessions.admin, originalQueuePolicy);
    } catch (error) {
      console.warn('[DEMO-08] policy restore skipped:', (error as Error).message);
    }

    try {
      await cancelPreviousDemo08Rows(pool);
    } catch (error) {
      console.warn('[DEMO-08] cleanup skipped:', (error as Error).message);
    }
    await closeE2EPool(pool);
    await api.dispose();
  });

  test('edge: PATIENT and RECEPTION cannot update either policy (403)', async ({ request }) => {
    for (const session of [sessions.patient01, sessions.reception]) {
      const appointmentPut = await request.put(
        `${API_URL}/api/v1/admin/appointment-policy`,
        {
          headers: { Authorization: `Bearer ${session.accessToken}` },
          data: {
            bookingWindowDays: 30,
            bookingLeadHours: 2,
            maxActiveBookings: 3,
            rescheduleMinimumHours: 4,
            maxReschedules: 2,
            cancelMinimumHours: 4,
            noShowGraceMinutes: 15,
            noShowMaxCount: 3,
            noShowLookbackDays: 90,
            noShowBlockDays: 7,
          },
        },
      );
      expect(appointmentPut.status()).toBe(403);

      const queuePut = await request.put(`${API_URL}/api/v1/admin/queue-policy`, {
        headers: { Authorization: `Bearer ${session.accessToken}` },
        data: {
          graceMinutes: 15,
          expectedDurationMinutes: 20,
          safetyBufferMinutes: 5,
          walkinPriorityRatio: { priority: 3, normal: 1 },
          publicNumberImmutable: true,
          manualPriorityRequiresVerification: true,
        },
      });
      expect(queuePut.status()).toBe(403);
    }

    // The stored policy is unchanged: the admin GET still reports the baseline.
    const policy = await fetchAppointmentPolicy(request, sessions.admin);
    expect(policy.bookingLeadHours).toBe(2);
  });

  test('happy: booking lead 2 → 4 hides in-lead slots and rejects booking one', async ({
    page,
    request,
  }) => {
    await seedSession(page, sessions.admin);
    const saved = await saveAppointmentPolicyViaUi(page, { bookingLeadHours: 4 });
    expect(saved.bookingLeadHours).toBe(4);

    // Patient view: no slot within now + 4h. The demo day starts at 08:30, so every morning slot
    // (07:30–11:30) is filtered out; only the 13:30+ afternoon slots remain.
    await seedSession(page, sessions.patient01);
    const slotsResponse = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/appointments/available-slots') && res.status() === 200,
    );
    await page.goto(`/appointment/doctors/${plan.doctorId}/booking`);
    const slotsHttp = await slotsResponse;
    const slots = (await slotsHttp.json()) as AvailableSlotsResponse;

    const today = slots.dates.find((date) => date.dateIso === plan.today);
    expect(today, 'available-slots must resolve the demo day first').toBeTruthy();
    expect(['AVAILABLE', 'FEW_SLOTS']).toContain(today!.status);
    expect(slots.morningSlots).toHaveLength(0);
    const visibleSlots = [...slots.morningSlots, ...slots.afternoonSlots];
    expect(visibleSlots.length).toBeGreaterThan(0);
    for (const slot of visibleSlots) {
      expect(slot.timeRange.slice(0, 5) >= '12:30').toBe(true);
    }

    await expect(page.getByText('CA KHÁM BUỔI SÁNG')).toHaveCount(0);
    await expect(page.getByText('CA KHÁM BUỔI CHIỀU')).toBeVisible();

    // Backend guard: a slot inside the lead time cannot be booked even when its id is known.
    const inLeadSlot = await findSlotInsideLead(pool, plan.today);
    const booking = await request.post(`${API_URL}/api/v1/appointments`, {
      headers: { Authorization: `Bearer ${sessions.patient02.accessToken}` },
      data: {
        mode: 'DOCTOR',
        patientId: PATIENT02.patientId,
        doctorId: plan.doctorId,
        serviceId: plan.serviceId,
        dateIso: plan.today,
        slotOrShiftId: String(inLeadSlot.id),
        symptomNote: BOOKING_REASON,
      },
    });
    expect(booking.status()).toBe(400);
    const problem = (await booking.json()) as { detail?: string };
    expect(problem.detail).toContain('Chỉ được đặt lịch trước giờ khám tối thiểu 4 giờ');

    // Restore the original lead for the remaining cases in this spec.
    await seedSession(page, sessions.admin);
    const restored = await saveAppointmentPolicyViaUi(page, { bookingLeadHours: 2 });
    expect(restored.bookingLeadHours).toBe(2);
  });

  test('happy: Safe Backfill eligibility toggles with expected duration + safety buffer', async ({
    page,
    request,
  }) => {
    const clock = await setDemoClock(`${plan.today}T12:00`, request);
    expect(clock.status).toBe(200);

    // protected appointment at 13:30, early arrival at 14:00 (120-minute gap from "now").
    // Migration 052 allows check-in at most 120 minutes before the slot, so 12:00 is the
    // earliest instant that admits the 14:00 arrival.
    visits.patient03 = await checkIn(request, sessions.reception, plan.appointments.patient03.appointmentId);
    visits.patient01 = await checkIn(request, sessions.reception, plan.appointments.patient01.appointmentId);
    expect(visits.patient03.arrivalClass).toBe('EARLY');
    expect(visits.patient01.arrivalClass).toBe('EARLY');
    await markFeePaid(pool, { visitCode: visits.patient03.visitCode });
    await markFeePaid(pool, { visitCode: visits.patient01.visitCode });

    const before = await findQueueEntryByVisit(request, sessions.reception, plan.today, visits.patient01.visitCode);
    expect(before.status).toBe('WAITING');
    expect(before.canSafeBackfill).toBe(true);
    expect(before.holdReason).toBeNull();

    // 20 phút khám + 5 phút dự phòng = 25 ≤ 120 → allowed. 120 + 30 = 150 > 120 → blocked.
    await seedSession(page, sessions.admin);
    const tighter = await saveQueuePolicyViaUi(page, {
      expectedDurationMinutes: 120,
      safetyBufferMinutes: 30,
    });
    expect(tighter.expectedDurationMinutes).toBe(120);
    expect(tighter.safetyBufferMinutes).toBe(30);

    const after = await findQueueEntryByVisit(request, sessions.reception, plan.today, visits.patient01.visitCode);
    expect(after.canSafeBackfill).toBe(false);
    expect(after.holdReason ?? '').toContain('Không đủ khoảng trống an toàn');

    // Back to the baseline values; the server-computed eligibility becomes true again.
    const looser = await saveQueuePolicyViaUi(page, {
      expectedDurationMinutes: 20,
      safetyBufferMinutes: 5,
    });
    expect(looser.expectedDurationMinutes).toBe(20);
    const restored = await findQueueEntryByVisit(request, sessions.reception, plan.today, visits.patient01.visitCode);
    expect(restored.canSafeBackfill).toBe(true);
  });

  test('regression: reception Safe Backfill modal honours the server canSafeBackfill=false gate', async ({
    page,
    request,
  }) => {
    // Regression for a fixed bug: the modal used to recompute eligibility client-side and enable
    // Safe Backfill while the server returned canSafeBackfill=false. It must now honour the server.

    const current = await fetchQueuePolicy(request, sessions.admin);
    try {
      await seedSession(page, sessions.admin);
      await saveQueuePolicyViaUi(page, {
        expectedDurationMinutes: 120,
        safetyBufferMinutes: 30,
      });

      await seedSession(page, sessions.reception);
      const queueResponse = page.waitForResponse(
        (res) => res.url().includes('/reception/examination-queue') && res.status() === 200,
      );
      await page.goto('/reception/queue');
      await queueResponse;
      await page
        .getByRole('button', {
          name: `Xử lý đến sớm hoặc Safe Backfill cho ${PATIENT01.name}`,
        })
        .click();

      const modal = page
        .locator('[role="dialog"]')
        .filter({ hasText: 'Xử lý bệnh nhân đến sớm & Safe Backfill' });
      await expect(modal).toBeVisible();
      // The server already returned canSafeBackfill=false; the modal must honour it.
      await expect(
        modal.getByRole('radio', { name: /Chèn khám sớm an toàn \(Safe Backfill\)/ }),
      ).toBeDisabled();
      await expect(
        modal.getByText(/Không đủ khoảng trống an toàn trước lịch hẹn được bảo vệ/),
      ).toBeVisible();
    } finally {
      await putQueuePolicy(request, sessions.admin, current);
    }
  });

  test('happy: grace 15 → 10 turns a 12-minute-late check-in into LATE', async ({ page, request }) => {
    await seedSession(page, sessions.admin);
    const policy = await saveQueuePolicyViaUi(page, { graceMinutes: 10 });
    expect(policy.graceMinutes).toBe(10);

    // Appointment 14:00 + 12 minutes late. 12 ≤ 15 (default) would be ON_TIME_OR_GRACE.
    const clock = await setDemoClock(`${plan.today}T14:12`, request);
    expect(clock.status).toBe(200);

    await seedSession(page, sessions.reception);
    await page.goto('/reception/patients');
    const search = page.getByPlaceholder(/Tra cứu theo Mã BN/);
    const searchResponse = page.waitForResponse(
      (res) => res.url().includes('/reception/patients/search') && res.status() === 200,
    );
    await search.fill(PATIENT02.patientCode);
    await searchResponse;

    const row = page.locator('tbody tr').filter({ hasText: PATIENT02.patientCode });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Tiếp nhận' }).click();

    const dialog = page.getByRole('dialog', { name: 'Xác Nhận Check-in Lịch Hẹn Khám' });
    await expect(dialog).toBeVisible();
    await dialog
      .getByLabel(/Lý do đến khám hôm nay/)
      .fill('Đến trễ 12 phút — kiểm định ngưỡng ân hạn grace_minutes');
    await dialog
      .getByRole('checkbox', { name: /Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/ })
      .check();
    // A3b: late arrival requires an explicit confirmation checkbox before submit.
    await dialog
      .getByRole('checkbox', { name: /Tôi xác nhận bệnh nhân đến muộn/ })
      .check();

    const checkInResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/reception/appointments/${plan.appointments.patient02.appointmentId}/check-in`) &&
        res.request().method() === 'POST',
    );
    await dialog.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/ }).click();

    const response = await checkInResponse;
    expect(response.status()).toBe(200);
    const checkIn = (await response.json()) as CheckInResponse;
    expect(checkIn.arrivalClass).toBe('LATE');
    expect(checkIn.patientCode).toBe(PATIENT02.patientCode);
  });
});

async function login(api: APIRequestContext, email: string): Promise<LoginResponse> {
  const response = await api.post(`${API_URL}/api/v1/auth/login`, {
    data: { email, password: DEMO_PASSWORD },
  });
  if (!response.ok()) {
    throw new Error(`Login failed for ${email} (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as LoginResponse;
}

async function seedSession(page: Page, session: LoginResponse): Promise<void> {
  await page.addInitScript(
    ({ accessToken, refreshToken, user }) => {
      localStorage.setItem('medflow.access_token', accessToken);
      localStorage.setItem('medflow.refresh_token', refreshToken);
      localStorage.setItem(
        'medflow.auth',
        JSON.stringify({
          state: { user, accessToken, refreshToken, sessionEpoch: 0 },
          version: 0,
        }),
      );
    },
    session,
  );
}

async function fetchAppointmentPolicy(
  api: APIRequestContext,
  session: LoginResponse,
): Promise<AppointmentPolicyDto> {
  const response = await api.get(`${API_URL}/api/v1/admin/appointment-policy`, {
    headers: { Authorization: `Bearer ${session.accessToken}` },
  });
  if (!response.ok()) {
    throw new Error(`GET appointment-policy failed (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as AppointmentPolicyDto;
}

async function fetchQueuePolicy(
  api: APIRequestContext,
  session: LoginResponse,
): Promise<QueuePolicyDto> {
  const response = await api.get(`${API_URL}/api/v1/admin/queue-policy`, {
    headers: { Authorization: `Bearer ${session.accessToken}` },
  });
  if (!response.ok()) {
    throw new Error(`GET queue-policy failed (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as QueuePolicyDto;
}

async function putAppointmentPolicy(
  api: APIRequestContext,
  session: LoginResponse,
  policy: AppointmentPolicyDto,
): Promise<AppointmentPolicyDto> {
  const response = await api.put(`${API_URL}/api/v1/admin/appointment-policy`, {
    headers: { Authorization: `Bearer ${session.accessToken}` },
    data: {
      bookingWindowDays: policy.bookingWindowDays,
      bookingLeadHours: policy.bookingLeadHours,
      maxActiveBookings: policy.maxActiveBookings,
      rescheduleMinimumHours: policy.rescheduleMinimumHours,
      maxReschedules: policy.maxReschedules,
      cancelMinimumHours: policy.cancelMinimumHours,
      noShowGraceMinutes: policy.noShowGraceMinutes,
      noShowMaxCount: policy.noShowMaxCount,
      noShowLookbackDays: policy.noShowLookbackDays,
      noShowBlockDays: policy.noShowBlockDays,
    },
  });
  if (!response.ok()) {
    throw new Error(`PUT appointment-policy failed (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as AppointmentPolicyDto;
}

async function putQueuePolicy(
  api: APIRequestContext,
  session: LoginResponse,
  policy: QueuePolicyDto,
): Promise<QueuePolicyDto> {
  const response = await api.put(`${API_URL}/api/v1/admin/queue-policy`, {
    headers: { Authorization: `Bearer ${session.accessToken}` },
    data: {
      graceMinutes: policy.graceMinutes,
      expectedDurationMinutes: policy.expectedDurationMinutes,
      safetyBufferMinutes: policy.safetyBufferMinutes,
      walkinPriorityRatio: {
        priority: policy.walkinPriorityRatio.priority,
        normal: policy.walkinPriorityRatio.normal,
      },
      publicNumberImmutable: policy.publicNumberImmutable,
      manualPriorityRequiresVerification: policy.manualPriorityRequiresVerification,
    },
  });
  if (!response.ok()) {
    throw new Error(`PUT queue-policy failed (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as QueuePolicyDto;
}

async function saveAppointmentPolicyViaUi(
  page: Page,
  changes: { bookingLeadHours: number },
): Promise<AppointmentPolicyDto> {
  await page.goto('/admin/appointment-policy');
  const leadInput = page.locator('#policy-booking-lead-hours');
  await expect(leadInput).toBeVisible();
  await leadInput.fill(String(changes.bookingLeadHours));

  const putResponse = page.waitForResponse(
    (res) =>
      res.url().endsWith('/api/v1/admin/appointment-policy') &&
      res.request().method() === 'PUT',
  );
  await page.locator('#appointment-policy-submit').click();
  const response = await putResponse;
  expect(response.status()).toBe(200);
  await expect(page.getByText('Đã lưu cấu hình chính sách đặt lịch thành công.')).toBeVisible();
  return (await response.json()) as AppointmentPolicyDto;
}

async function saveQueuePolicyViaUi(
  page: Page,
  changes: { graceMinutes?: number; expectedDurationMinutes?: number; safetyBufferMinutes?: number },
): Promise<QueuePolicyDto> {
  if (!page.url().includes('/admin/queue-policy')) {
    await page.goto('/admin/queue-policy');
  }
  await expect(page.locator('#queue-policy-grace-minutes')).toBeVisible();

  if (changes.graceMinutes !== undefined) {
    await page.locator('#queue-policy-grace-minutes').fill(String(changes.graceMinutes));
  }
  if (changes.expectedDurationMinutes !== undefined) {
    await page.locator('#queue-policy-expected-duration').fill(String(changes.expectedDurationMinutes));
  }
  if (changes.safetyBufferMinutes !== undefined) {
    await page.locator('#queue-policy-safety-buffer').fill(String(changes.safetyBufferMinutes));
  }

  const putResponse = page.waitForResponse(
    (res) =>
      res.url().endsWith('/api/v1/admin/queue-policy') && res.request().method() === 'PUT',
  );
  await page.locator('#queue-policy-submit').click();
  const response = await putResponse;
  expect(response.status()).toBe(200);
  await expect(page.getByText('Đã lưu cấu hình chính sách hàng đợi thành công.')).toBeVisible();
  return (await response.json()) as QueuePolicyDto;
}

async function fetchSlots(
  api: APIRequestContext,
  session: LoginResponse,
  dateIso: string,
  doctorId: string,
  serviceId: string,
): Promise<AvailableSlotsResponse> {
  const response = await api.get(
    `${API_URL}/api/v1/appointments/available-slots?doctorId=${doctorId}&serviceId=${serviceId}&dateIso=${dateIso}`,
    { headers: { Authorization: `Bearer ${session.accessToken}` } },
  );
  if (!response.ok()) {
    throw new Error(`available-slots failed (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as AvailableSlotsResponse;
}

async function bookAppointment(
  api: APIRequestContext,
  session: LoginResponse,
  input: {
    patientId: string;
    doctorId: string;
    serviceId: string;
    dateIso: string;
    slotId: string;
  },
): Promise<{ appointmentId: string; appointmentCode: string }> {
  const response = await api.post(`${API_URL}/api/v1/appointments`, {
    headers: { Authorization: `Bearer ${session.accessToken}` },
    data: {
      mode: 'DOCTOR',
      patientId: input.patientId,
      doctorId: input.doctorId,
      serviceId: input.serviceId,
      dateIso: input.dateIso,
      slotOrShiftId: input.slotId,
      symptomNote: BOOKING_REASON,
    },
  });
  if (response.status() !== 201) {
    throw new Error(
      `Booking failed for patient ${input.patientId} (${response.status()}): ${await response.text()}`,
    );
  }
  const body = (await response.json()) as {
    appointmentId: string;
    appointmentCode: string;
  };
  return { appointmentId: body.appointmentId, appointmentCode: body.appointmentCode };
}

async function checkIn(
  api: APIRequestContext,
  session: LoginResponse,
  appointmentId: string,
): Promise<CheckInResponse> {
  const response = await api.post(
    `${API_URL}/api/v1/reception/appointments/${appointmentId}/check-in`,
    {
      headers: { Authorization: `Bearer ${session.accessToken}` },
      data: {
        reasonForVisit: 'Đau thượng vị tái phát — kiểm định chính sách hàng đợi DEMO-08',
        isIdentityVerified: true,
        isInsuranceVerified: false,
        priority: 'NORMAL',
      },
    },
  );
  if (!response.ok()) {
    throw new Error(`Check-in failed (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as CheckInResponse;
}

async function fetchQueueBoard(
  api: APIRequestContext,
  session: LoginResponse,
  dateIso: string,
): Promise<QueueBoard> {
  const response = await api.get(
    `${API_URL}/api/v1/reception/examination-queue?queueDate=${dateIso}`,
    { headers: { Authorization: `Bearer ${session.accessToken}` } },
  );
  if (!response.ok()) {
    throw new Error(`examination-queue failed (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as QueueBoard;
}

async function findQueueEntryByVisit(
  api: APIRequestContext,
  session: LoginResponse,
  dateIso: string,
  visitCode: string,
): Promise<QueueEntry> {
  const board = await fetchQueueBoard(api, session, dateIso);
  for (const servicePoint of board.servicePoints) {
    const entry = servicePoint.entries.find((candidate) => candidate.visitCode === visitCode);
    if (entry) return entry;
  }
  throw new Error(`Queue entry for ${visitCode} not found.`);
}

async function findSlotInsideLead(pool: Pool, dateIso: string): Promise<AppointmentSlot> {
  // Demo now is 08:30; with a 4-hour lead every OPEN slot before 12:30 is inside the lead window.
  const result = await pool.query<{ id: string; starts_at: string; ends_at: string }>(
    `SELECT id, starts_at::text, ends_at::text
       FROM examination_slots
      WHERE doctor_id = 1
        AND service_id = 1
        AND status = 'OPEN'
        AND starts_at > $1::timestamp
        AND starts_at < $2::timestamp
      ORDER BY starts_at
      LIMIT 1`,
    [`${dateIso} 08:30:00`, `${dateIso} 12:30:00`],
  );
  if (result.rowCount !== 1) {
    throw new Error(`No OPEN slot inside the 4h lead window on ${dateIso}.`);
  }
  const row = result.rows[0];
  return {
    id: Number(row.id),
    startsAt: row.starts_at,
    timeRange: `${row.starts_at.slice(11, 16)} - ${row.ends_at.slice(11, 16)}`,
  };
}

function vnIsoDate(instant: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(instant));
}

/**
 * Deletes only rows created by this spec (`E2E DEMO-08` marker). Visits are removed in FK order
 * (payments/allocations/queue/charges), appointments are cancelled to keep audit references valid.
 */
async function cancelPreviousDemo08Rows(database: Pool): Promise<void> {
  const appointments = await database.query<{ id: string }>(
    `SELECT id FROM appointments WHERE reason_for_visit LIKE 'E2E DEMO-08%'`,
  );
  const appointmentIds = appointments.rows.map((row) => Number(row.id));
  if (appointmentIds.length === 0) return;

  const visits = await database.query<{ id: string }>(
    `SELECT id FROM visits WHERE appointment_id = ANY($1::bigint[])`,
    [appointmentIds],
  );
  const visitIds = visits.rows.map((row) => Number(row.id));

  if (visitIds.length > 0) {
    await database.query(`DELETE FROM payment_allocations WHERE visit_id = ANY($1::bigint[])`, [visitIds]);
    await database.query(`DELETE FROM payments WHERE visit_id = ANY($1::bigint[])`, [visitIds]);
    await database.query(`DELETE FROM queue_entries WHERE visit_id = ANY($1::bigint[])`, [visitIds]);
    await database.query(`DELETE FROM visit_charges WHERE visit_id = ANY($1::bigint[])`, [visitIds]);
    await database.query(`DELETE FROM visits WHERE id = ANY($1::bigint[])`, [visitIds]);
  }

  await database.query(
    `UPDATE appointments SET status = 'CANCELLED' WHERE id = ANY($1::bigint[])`,
    [appointmentIds],
  );
}
