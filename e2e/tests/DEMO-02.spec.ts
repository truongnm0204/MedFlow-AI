import { expect, test, type APIRequestContext, type APIResponse, type Page } from '@playwright/test';
import type { Pool } from 'pg';

import { getSystemClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool, markFeePaid } from '../fixtures/db';

/**
 * DEMO-02 — patient arrives EARLY → reception check-in → Safe Backfill (UC28 / M2-044).
 *
 * Policy source of truth: `ExaminationQueueService.EarlyArrivalBackfill.cs` and
 * `ExaminationQueueOrderingEngine.EvaluateSafeBackfill` (ADR 0014). An early arrival is only
 * moved to READY when the examination fee is settled and the room has a gap of
 * `expected_duration_minutes + safety_buffer_minutes` before the next protected appointment.
 *
 * Selector note: the reception search, check-in dialog and queue card have almost no
 * data-testid. Locators below are the verified role/label/aria-label selectors from
 * `medflow-ai-frontend/src/features/reception`. The queue modal is reached through the
 * existing aria-label `Xử lý đến sớm hoặc Safe Backfill cho <patient>` rather than a testid.
 *
 * Run prerequisites: `medflow_e2e` is built and the backend/frontend are already running.
 * The spec books its own appointments through the real API, pays exam fees through the
 * `markFeePaid()` DB fixture, and moves the demo clock forward only.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';
const PATIENT01 = { email: 'patient01@medflow.test', patientId: '1', patientCode: 'PAT-0001' };
const PATIENT02 = { email: 'patient02@medflow.test', patientId: '2', patientCode: 'PAT-0002' };
const PATIENT03 = { patientId: '3', patientCode: 'PAT-0003' };
const RECEPTION_EMAIL = 'reception01@medflow.test';
const BOOKING_REASON = 'E2E DEMO-02 — đau thượng vị tái phát, cần khám tiêu hóa';
/** Seeded doctor/service pairs; the spec picks whichever has usable slots on the target day. */
const DOCTOR_SERVICES = [
  { doctorId: '1', serviceId: '1' },
  { doctorId: '2', serviceId: '2' },
] as const;
const DEMO02_PATIENT_IDS = [1, 2, 3];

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

interface CreateAppointmentResponse {
  appointmentId: string;
  appointmentCode: string;
  queueNumber: string;
  status: string;
}

interface AvailableSlotsResponse {
  dates: Array<{ dateIso: string; status: string; remainingSlots: number }>;
  morningSlots: Array<{ id: string; timeRange: string; status: string; remainingSlots: number }>;
  afternoonSlots: Array<{ id: string; timeRange: string; status: string; remainingSlots: number }>;
}

interface CheckInResponse {
  visitId: number;
  visitCode: string;
  ticketNo: string;
  queueEntryId: number;
  queueNumber: number;
  queueNumberFormatted: string;
  queueStatus: string;
  presenceStatus: string;
  arrivalClass: string;
  appointmentId: number;
  appointmentCode: string;
  visitType: string;
  patientCode: string;
  patientName: string;
  servicePointId: string;
  roomCode: string;
}

interface QueueEntry {
  id: string;
  queueNumber: number;
  ticketNo: string;
  servingOrder: number;
  status: string;
  presenceStatus: string;
  arrivalClass: string;
  patientCode: string;
  patientName: string;
  visitCode: string;
  roomCode: string;
  scheduledAt: string | null;
  checkedInAt: string;
  canSafeBackfill: boolean;
  holdReason: string | null;
  isBackfilled: boolean;
  backfillReason: string | null;
  blockedReason: string | null;
}

interface QueueBoard {
  servicePoints: Array<{
    servicePointId: string;
    roomCode: string;
    entries: QueueEntry[];
  }>;
}

interface BackfillResponse {
  queueEntryId: string;
  ticketNo: string;
  queueNumber: number;
  previousStatus: string;
  currentStatus: string;
  arrivalClass: string;
  servingOrder: number;
  isBackfilled: boolean;
  appointmentProtected: boolean;
  reason: string;
  updatedEntry: QueueEntry;
}

interface AppointmentPlan {
  targetDay: string;
  doctorId: string;
  serviceId: string;
  patient01Time: string;
  patient02Time: string;
  patient01: { appointmentId: string; appointmentCode: string };
  patient02: { appointmentId: string; appointmentCode: string };
  patient03: { appointmentId: string; appointmentCode: string };
}

const sessions = {} as {
  patient01: LoginResponse;
  patient02: LoginResponse;
  reception: LoginResponse;
};

let pool: Pool;
let plan: AppointmentPlan;

test.describe.configure({ mode: 'serial' });

test.describe('DEMO-02 — early arrival → Safe Backfill', () => {
  test.beforeAll(async ({ request }) => {
    pool = createE2EPool();

    // Cancel only rows this spec created in earlier runs; never touch seeded demo rows.
    await cancelPreviousDemo02Rows(pool);

    sessions.patient01 = await login(request, PATIENT01.email);
    sessions.patient02 = await login(request, PATIENT02.email);
    sessions.reception = await login(request, RECEPTION_EMAIL);

    // Book for tomorrow (demo day + 1): above the 2h booking lead time and still "not today"
    // while the demo clock sits on the current day. Demo clock only moves forward afterwards.
    const now = await getSystemClock(request);
    const demoToday = vnIsoDate(now.nowUtc);
    const busyDates = await loadBusyAppointmentDates(pool, DEMO02_PATIENT_IDS);
    const target = await findBookableDay(
      request,
      sessions.patient01,
      addDaysIso(demoToday, 1),
      busyDates,
    );
    const targetDay = target.dateIso;
    plan = {
      targetDay,
      doctorId: target.doctorId,
      serviceId: target.serviceId,
    } as AppointmentPlan;

    const [firstSlot, secondSlot] = requireBookableSlots(targetDay, target.slots);
    plan.patient01Time = firstSlot.timeRange.slice(0, 5);
    plan.patient02Time = secondSlot.timeRange.slice(0, 5);

    plan.patient01 = await bookAppointment(request, sessions.patient01, {
      patientId: PATIENT01.patientId,
      ...target,
      slotId: firstSlot.id,
    });
    plan.patient03 = await bookAppointment(request, sessions.patient01, {
      patientId: PATIENT03.patientId,
      ...target,
      slotId: firstSlot.id,
    });
    plan.patient02 = await bookAppointment(request, sessions.patient02, {
      patientId: PATIENT02.patientId,
      ...target,
      slotId: secondSlot.id,
    });
  });

  test.afterAll(async () => {
    await closeE2EPool(pool);
  });

  test('edge: check-in an appointment whose date is not today is blocked', async ({
    request,
  }) => {
    // The demo clock is still on the current day here, so the booked target-day appointment is
    // tomorrow. Check-in must refuse it before any visit/queue write happens.
    const response = await postCheckIn(
      request,
      sessions.reception,
      plan.patient02.appointmentId,
    );

    expect(response.status()).toBe(409);
    const problem = (await response.json()) as { detail?: string };
    expect(problem.detail).toContain('Chưa đến ngày hẹn khám');
  });

  test('happy path: check-in early → queue number → Safe Backfill moves the entry to READY', async ({
    page,
    request,
  }) => {
    const clock = await setDemoClock(`${plan.targetDay}T07:00`, request);
    expect(clock.status).toBe(200);

    await seedReceptionSession(page, sessions.reception);
    await page.goto('/reception/patients');

    const search = page.getByPlaceholder(/Tra cứu theo Mã BN/);
    const searchResponse = page.waitForResponse(
      (res) => res.url().includes('/reception/patients/search') && res.status() === 200,
    );
    await search.fill(PATIENT01.patientCode);
    await searchResponse;

    const row = page.locator('tbody tr').filter({ hasText: PATIENT01.patientCode });
    await expect(row).toBeVisible();
    await expect(row).toContainText(plan.patient01Time);

    await row.getByRole('button', { name: 'Tiếp nhận' }).click();

    const dialog = page.getByRole('dialog', { name: 'Xác Nhận Check-in Lịch Hẹn Khám' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(`#${plan.patient01.appointmentId}`);
    await expect(dialog).toContainText(plan.patient01Time);

    await dialog
      .getByLabel(/Lý do đến khám hôm nay/)
      .fill('Đau thượng vị tái phát kèm đầy hơi sau ăn, đến sớm 30 phút');
    await dialog
      .getByRole('checkbox', { name: /Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/ })
      .check();

    const checkInResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/reception/appointments/${plan.patient01.appointmentId}/check-in`) &&
        res.request().method() === 'POST',
    );
    await dialog.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/ }).click();

    const response = await checkInResponse;
    expect(response.status()).toBe(200);
    const checkIn = (await response.json()) as CheckInResponse;

    // Check-in enrolled the early patient: PRESENT, EARLY, WAITING, queue number allocated.
    expect(checkIn.arrivalClass).toBe('EARLY');
    expect(checkIn.queueStatus).toBe('WAITING');
    expect(checkIn.presenceStatus).toBe('PRESENT');
    expect(checkIn.queueNumber).toBeGreaterThan(0);
    expect(checkIn.queueNumberFormatted).toMatch(/^\d{3}$/);
    expect(checkIn.visitCode).toMatch(/^VIS-\d{6}-\d{4}$/);
    await expect(page).toHaveURL(
      new RegExp(`/reception/routing\\?visitId=${checkIn.visitCode}`),
    );

    // ADR-0059 Pay Before Service: the exam fee is a prerequisite for Safe Backfill.
    // Payments are DB writes in this suite (see DEMO-01 scaffold), never SeVietQR/SePay.
    await markFeePaid(pool, { visitCode: checkIn.visitCode });

    const queueResponse = page.waitForResponse(
      (res) => res.url().includes('/reception/examination-queue') && res.status() === 200,
    );
    await page.goto('/reception/queue');
    await queueResponse;

    const backfillButton = page.getByRole('button', {
      name: 'Xử lý đến sớm hoặc Safe Backfill cho Nguyễn Văn An',
    });
    await expect(backfillButton).toBeVisible();

    await backfillButton.click();

    const backfillDialog = page
      .locator('[role="dialog"]')
      .filter({ hasText: 'Xử lý bệnh nhân đến sớm & Safe Backfill' });
    await expect(backfillDialog).toBeVisible();
    await expect(backfillDialog.getByText('Đủ điều kiện áp dụng Safe Backfill.')).toBeVisible();
    await expect(backfillDialog.getByText(/Đến sớm \d+ phút/)).toBeVisible();

    const safeBackfillRadio = backfillDialog.getByRole('radio', {
      name: /Chèn khám sớm an toàn \(Safe Backfill\)/,
    });
    await expect(safeBackfillRadio).toBeEnabled();
    await expect(safeBackfillRadio).toBeChecked();
    await expect(
      backfillDialog.getByRole('checkbox', {
        name: /Tôi xác nhận giữ nguyên số thứ tự đã cấp/,
      }),
    ).toBeChecked();

    await backfillDialog
      .getByLabel(/Lý do điều phối đến sớm \/ Safe Backfill/)
      .fill('Bệnh nhân đến sớm, phòng khám đang trống lượt hẹn đúng giờ');

    const backfillResponse = page.waitForResponse(
      (res) =>
        res.url().includes('/early-arrival-backfill') && res.request().method() === 'POST',
    );
    await backfillDialog.getByRole('button', { name: 'Xác nhận điều phối' }).click();

    const backfillHttp = await backfillResponse;
    expect(backfillHttp.status()).toBe(200);
    const backfill = (await backfillHttp.json()) as BackfillResponse;

    // Policy observable result: same queue number, WAITING → READY, backfilled entry
    // becomes the next entry for this service point instead of staying in slot order.
    expect(backfill.queueNumber).toBe(checkIn.queueNumber);
    expect(backfill.previousStatus).toBe('WAITING');
    expect(backfill.currentStatus).toBe('READY');
    expect(backfill.arrivalClass).toBe('EARLY');
    expect(backfill.isBackfilled).toBe(true);
    expect(backfill.servingOrder).toBe(1);
    expect(backfill.updatedEntry.queueNumber).toBe(checkIn.queueNumber);
    expect(backfill.updatedEntry.status).toBe('READY');

    await expect(
      page.getByText(
        `Đã áp dụng Safe Backfill cho phiếu ${backfill.ticketNo} (Nguyễn Văn An) tại ${backfill.updatedEntry.roomCode}`,
      ),
    ).toBeVisible();

    const queueRow = page.locator('tbody tr').filter({ hasText: 'Nguyễn Văn An' }).first();
    await expect(queueRow).toContainText(backfill.ticketNo);
    await expect(queueRow).toContainText('#1');
    await expect(queueRow.getByText('Sẵn sàng', { exact: true })).toBeVisible();
    await expect(queueRow.getByText('Safe Backfill').first()).toBeVisible();
    await expect(queueRow).toContainText(backfill.reason);
  });

  test('edge: a second check-in of the same appointment is blocked and the row offers no check-in action', async ({
    page,
    request,
  }) => {
    const response = await postCheckIn(
      request,
      sessions.reception,
      plan.patient01.appointmentId,
    );

    expect(response.status()).toBe(409);
    const problem = (await response.json()) as { detail?: string };
    expect(problem.detail).toContain('đã được check-in trước đó');

    await seedReceptionSession(page, sessions.reception);
    await page.goto('/reception/patients');

    const search = page.getByPlaceholder(/Tra cứu theo Mã BN/);
    const searchResponse = page.waitForResponse(
      (res) => res.url().includes('/reception/patients/search') && res.status() === 200,
    );
    await search.fill(PATIENT01.patientCode);
    await searchResponse;

    const row = page.locator('tbody tr').filter({ hasText: PATIENT01.patientCode });
    await expect(row).toBeVisible();
    await expect(row).toContainText('Đã check-in');
    await expect(row.getByRole('button', { name: 'Tiếp nhận' })).toHaveCount(0);
    await expect(row.getByRole('button', { name: 'Xem hồ sơ' })).toBeVisible();
  });

  /**
   * EDGE — early arrival outside the Safe Backfill gap.
   *
   * Product rule: `CheckInScheduledPatientService` only rejects a date mismatch; there is NO
   * clock-time cutoff for arriving ahead of the slot. An early arrival is always accepted as
   * `EARLY`, and the "early window" is enforced by the Safe Backfill safety gate instead
   * (`expected_duration_minutes + safety_buffer_minutes` before the next protected appointment /
   * no due-protected patient). This test asserts that gate: the early patient is held, not
   * backfilled, and both the API and the reception modal block SAFE_BACKFILL.
   */
  test('edge: an early arrival outside the safe gap is held for slot instead of Safe Backfill', async ({
    page,
    request,
  }) => {
    // Move to the protected appointment time. The on-time patient is checked in first so the
    // engine sees a real `isDueProtected`/`protectedNextStartsAt` neighbour for the early arrival.
    const clock = await setDemoClock(`${plan.targetDay}T${plan.patient01Time}`, request);
    expect(clock.status).toBe(200);

    const protectedCheckIn = await postCheckIn(
      request,
      sessions.reception,
      plan.patient03.appointmentId,
    );
    expect(protectedCheckIn.status()).toBe(200);
    const protectedPatient = (await protectedCheckIn.json()) as CheckInResponse;
    expect(protectedPatient.arrivalClass).toBe('ON_TIME_OR_GRACE');
    await markFeePaid(pool, { visitCode: protectedPatient.visitCode });

    const earlyCheckIn = await postCheckIn(
      request,
      sessions.reception,
      plan.patient02.appointmentId,
    );
    expect(earlyCheckIn.status()).toBe(200);
    const earlyPatient = (await earlyCheckIn.json()) as CheckInResponse;
    expect(earlyPatient.arrivalClass).toBe('EARLY');
    expect(earlyPatient.queueStatus).toBe('WAITING');
    await markFeePaid(pool, { visitCode: earlyPatient.visitCode });

    const board = await fetchQueueBoard(request, sessions.reception, plan.targetDay);
    const earlyEntry = findQueueEntry(board, PATIENT02.patientCode, earlyPatient.visitCode);

    expect(earlyEntry.status).toBe('WAITING');
    expect(earlyEntry.arrivalClass).toBe('EARLY');
    expect(earlyEntry.canSafeBackfill).toBe(false);
    expect(earlyEntry.holdReason ?? '').toMatch(
      /đúng lịch đã đến giờ hẹn|khoảng trống an toàn/,
    );

    // Backend guard: the API refuses SAFE_BACKFILL even if a client ignores canSafeBackfill.
    const forced = await postBackfill(request, sessions.reception, earlyEntry.id, {
      servicePointId: earlyEntry.servicePointId,
      actionMode: 'SAFE_BACKFILL',
    });
    expect(forced.status()).toBe(409);
    const forcedProblem = (await forced.json()) as { detail?: string };
    expect(forcedProblem.detail).toContain('Không thể Safe Backfill');

    // UI guard: the modal preselects HOLD_FOR_SLOT and disables Safe Backfill.
    await seedReceptionSession(page, sessions.reception);
    const queueResponse = page.waitForResponse(
      (res) => res.url().includes('/reception/examination-queue') && res.status() === 200,
    );
    await page.goto('/reception/queue');
    await queueResponse;

    await page
      .getByRole('button', {
        name: 'Xử lý đến sớm hoặc Safe Backfill cho Trần Thị Bình',
      })
      .click();

    const dialog = page
      .locator('[role="dialog"]')
      .filter({ hasText: 'Xử lý bệnh nhân đến sớm & Safe Backfill' });
    await expect(dialog).toBeVisible();
    // #926: the modal renders the server holdReason (server-authoritative), not a static string.
    await expect(
      dialog.getByText(/đúng lịch đã đến giờ hẹn|khoảng trống an toàn/),
    ).toBeVisible();

    const safeBackfillRadio = dialog.getByRole('radio', {
      name: /Chèn khám sớm an toàn \(Safe Backfill\)/,
    });
    await expect(safeBackfillRadio).toBeDisabled();
    await expect(
      dialog.getByRole('radio', { name: /Giữ chờ theo khung giờ hẹn \(Hold for Slot\)/ }),
    ).toBeChecked();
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

async function seedReceptionSession(page: Page, session: LoginResponse): Promise<void> {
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

interface BookableDay {
  doctorId: string;
  serviceId: string;
  dateIso: string;
  slots: AvailableSlotsResponse;
}

async function findBookableDay(
  api: APIRequestContext,
  session: LoginResponse,
  notBefore: string,
  busyDates: Set<string>,
): Promise<BookableDay> {
  for (const pair of DOCTOR_SERVICES) {
    const response = await api.get(
      `${API_URL}/api/v1/appointments/available-slots?doctorId=${pair.doctorId}&serviceId=${pair.serviceId}&dateIso=${notBefore}`,
      { headers: { Authorization: `Bearer ${session.accessToken}` } },
    );
    if (!response.ok()) {
      throw new Error(`available-slots failed (${response.status()}): ${await response.text()}`);
    }

    const body = (await response.json()) as AvailableSlotsResponse;
    const candidates = body.dates
      .filter((date) => date.dateIso >= notBefore && date.status === 'AVAILABLE')
      .map((date) => date.dateIso)
      .slice(0, 14);

    // Require BOTH a doctor duty day (`dates[].status`) and real seeded slots. Some dates have
    // slot rows while the doctor calendar is OFF; booking those returns 400.
    for (const dateIso of candidates) {
      if (busyDates.has(dateIso)) continue;
      const slots = await fetchSlots(api, session, dateIso, pair.doctorId, pair.serviceId);
      if (countBookableSlots(slots) >= 2) {
        return { ...pair, dateIso, slots };
      }
    }
  }

  throw new Error(`No examination day with two bookable slots at/after ${notBefore}.`);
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
    throw new Error(`available-slots ${dateIso} failed (${response.status()}).`);
  }
  return (await response.json()) as AvailableSlotsResponse;
}

function countBookableSlots(slots: AvailableSlotsResponse): number {
  return [...slots.morningSlots, ...slots.afternoonSlots].filter(
    (slot) => slot.status === 'AVAILABLE' && slot.remainingSlots > 0,
  ).length;
}

function requireBookableSlots(
  dateIso: string,
  slots: AvailableSlotsResponse,
): Array<{ id: string; timeRange: string; status: string; remainingSlots: number }> {
  const bookable = [...slots.morningSlots, ...slots.afternoonSlots].filter(
    (slot) => slot.status === 'AVAILABLE' && slot.remainingSlots > 0,
  );
  if (bookable.length < 2) {
    throw new Error(`Need two bookable slots on ${dateIso}, found ${bookable.length}.`);
  }
  return bookable;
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
      `Booking failed for patient ${input.patientId} on ${input.dateIso} (${response.status()}): ${await response.text()}`,
    );
  }

  const body = (await response.json()) as CreateAppointmentResponse;
  return { appointmentId: body.appointmentId, appointmentCode: body.appointmentCode };
}

function postCheckIn(
  api: APIRequestContext,
  session: LoginResponse,
  appointmentId: string,
): Promise<APIResponse> {
  return api.post(`${API_URL}/api/v1/reception/appointments/${appointmentId}/check-in`, {
    headers: { Authorization: `Bearer ${session.accessToken}` },
    data: {
      reasonForVisit: 'Đau thượng vị tái phát kèm đầy hơi sau ăn',
      isIdentityVerified: true,
      isInsuranceVerified: false,
      priority: 'NORMAL',
    },
  });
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

function findQueueEntry(
  board: QueueBoard,
  patientCode: string,
  visitCode: string,
): QueueEntry & { servicePointId: string } {
  for (const servicePoint of board.servicePoints) {
    const entry = servicePoint.entries.find(
      (candidate) => candidate.patientCode === patientCode && candidate.visitCode === visitCode,
    );
    if (entry) {
      return { ...entry, servicePointId: servicePoint.servicePointId };
    }
  }
  throw new Error(`Queue entry for ${patientCode} / ${visitCode} not found.`);
}

function postBackfill(
  api: APIRequestContext,
  session: LoginResponse,
  queueEntryId: string,
  input: { servicePointId: string; actionMode: 'SAFE_BACKFILL' | 'HOLD_FOR_SLOT' },
): Promise<APIResponse> {
  return api.post(
    `${API_URL}/api/v1/reception/examination-queue/entries/${queueEntryId}/early-arrival-backfill`,
    {
      headers: { Authorization: `Bearer ${session.accessToken}` },
      data: {
        servicePointId: input.servicePointId,
        actionMode: input.actionMode,
        arrivalClass: 'EARLY',
        reason: 'Bệnh nhân đến sớm, kiểm tra khoảng trống an toàn trước lịch hẹn kế tiếp',
        notes: 'E2E DEMO-02',
        acknowledgeAppointmentProtection: true,
      },
    },
  );
}

function vnIsoDate(instant: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(instant));
}

function addDaysIso(dateIso: string, days: number): string {
  const date = new Date(`${dateIso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Dates where any of the spec's patients already has an active appointment (seeded rows included). */
async function loadBusyAppointmentDates(database: Pool, patientIds: number[]): Promise<Set<string>> {
  const result = await database.query<{ day: string }>(
    `SELECT DISTINCT (s.starts_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS day
       FROM appointments a
       JOIN examination_slots s ON s.id = a.slot_id
      WHERE a.patient_id = ANY($1::bigint[])
        AND upper(coalesce(a.status, 'BOOKED')) NOT IN ('CANCELLED', 'NO_SHOW', 'COMPLETED')`,
    [patientIds],
  );
  return new Set(result.rows.map((row) => row.day));
}

/**
 * Cancels only rows created by this spec (`reason_for_visit` marker) so reruns on the same demo
 * day stay possible. Queue entries are deleted, visits are cancelled instead of deleted because
 * payment/audit rows reference them. Seeded demo appointments are never touched.
 */
async function cancelPreviousDemo02Rows(database: Pool): Promise<void> {
  const appointments = await database.query<{ id: string }>(
    `SELECT id FROM appointments WHERE reason_for_visit LIKE 'E2E DEMO-02%'`,
  );
  const appointmentIds = appointments.rows.map((row) => Number(row.id));
  if (appointmentIds.length === 0) return;

  const visits = await database.query<{ id: string }>(
    `SELECT id FROM visits WHERE appointment_id = ANY($1::bigint[])`,
    [appointmentIds],
  );
  const visitIds = visits.rows.map((row) => Number(row.id));

  await database.query(
    `DELETE FROM queue_entries
      WHERE appointment_id = ANY($1::bigint[])
         OR visit_id = ANY($2::bigint[])`,
    [appointmentIds, visitIds],
  );
  await database.query(
    `UPDATE visits
        SET appointment_id = NULL,
            status = 'CANCELLED',
            completed_at = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')
      WHERE appointment_id = ANY($1::bigint[])`,
    [appointmentIds],
  );
  await database.query(
    `UPDATE appointments SET status = 'CANCELLED' WHERE id = ANY($1::bigint[])`,
    [appointmentIds],
  );
}
