import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type APIResponse,
} from '@playwright/test';
import type { Pool } from 'pg';

import { getSystemClock, resetDemoClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool } from '../fixtures/db';

/**
 * OVERLOAD-clinic — quá tải buồng khám / bác sĩ đổi lịch đột xuất (4 tình huống).
 *
 *  S1. Walk-in khi cả hai buồng khám tương thích (RM-001, RM-002 — Tiêu hóa) đã đầy.
 *      - Chọn buồng đầy tường minh → 409 nêu đúng mã buồng và sức chứa.
 *      - Không chọn buồng → lượt khám "chưa điều phối" (CHECKED_IN, room/doctor NULL,
 *        queue entry ServicePointId NULL) — trạng thái chờ điều phối hợp lý, không gán nhầm buồng.
 *      - Giải phóng 1 chỗ → walk-in vào đúng buồng đó thành công.
 *  S2. Bác sĩ nghỉ → admin đóng khung giờ:
 *      a) có booking mà thiếu confirm/action → 409 cảnh báo; đóng với RESCHEDULE_REQUIRED →
 *         booking giữ BOOKED + cờ [RESCHEDULE_REQUIRED] trong ReceptionNote + notification
 *         APPOINTMENT_SLOT_CLOSED; bulk reschedule → booking cũ CANCELLED, booking mới ở slot đích,
 *         notification APPOINTMENT_RESCHEDULED.
 *      b) bulk cancel → CANCELLED, giải phóng sức chứa, notification APPOINTMENT_CANCELLED.
 *  S3. Bệnh nhân vẫn tới khi lịch hẹn RESCHEDULE_REQUIRED / khung giờ đã đóng → check-in bị chặn
 *      bằng 409 `[APPOINTMENT_REQUIRES_RESCHEDULE]`, reception detail báo `rescheduleRequired=true`,
 *      và không có visit nào được tạo.
 *  S4. Bác sĩ bị ngưng hoạt động trước check-in → 409
 *      "Bác sĩ phụ trách lịch hẹn hiện đang tạm ngưng hoạt động."; ghi nhận đường khắc phục.
 *
 * Mọi khẳng định qua API + DB. Setup dùng API thật; các thay đổi shared-state (capacity buồng,
 * doctors.is_active, examination_slots.status) được khôi phục trong afterAll.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';
const WALK_IN_CLOCK = '2026-12-01T08:30';

const RECEPTION_EMAIL = 'reception01@medflow.test';
const ADMIN_EMAIL = 'hospital_admin01@medflow.test';
const PATIENT1_EMAIL = 'patient01@medflow.test';
const PATIENT2_EMAIL = 'patient02@medflow.test';

const DOCTOR1_ID = 1;
const DEPARTMENT_GI = '2';
const SERVICE_GI = '1';
const ROOM_RM001 = 1;
const ROOM_RM002 = 2;

const CHECK_IN_DATA = {
  reasonForVisit: 'Bệnh nhân có mặt theo lịch hẹn đã đặt',
  isIdentityVerified: true,
  isInsuranceVerified: false,
  priority: 'NORMAL',
};

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: {
    id: number;
    email: string;
    roles: string[];
    permissions?: string[];
    patientCode: string | null;
  };
}

interface Session {
  accessToken: string;
  user: LoginResponse['user'];
}

interface BookingSlotRow {
  id: string;
  status: string;
  capacity: number | null;
}

interface AppointmentRow {
  id: string;
  status: string;
  slot_id: string | null;
  reception_note: string | null;
  rescheduled_from_appointment_id: string | null;
}

interface VisitRow {
  id: string;
  status: string;
  examination_room_id: string | null;
  assigned_doctor_id: string | null;
  completed_at: string | null;
}

interface QueueEntryRow {
  id: string;
  status: string;
  service_point_id: string | null;
  current_service_point_id: string | null;
}

interface WalkInResponse {
  visitId: number;
  visitCode: string;
  visitStatus: string;
  roomId: number | null;
  doctorId: number | null;
  servicePointId: number | null;
}

interface CloseSlotResponse {
  id: number;
  status: string;
  success: boolean;
  affectedBookingsCount: number;
  affectedBookingsAction: string | null;
  warningMessage: string | null;
  message: string;
}

interface BulkBookingItem {
  appointmentId: number;
  appointmentCode: string;
  status: string;
  newAppointmentId: number | null;
  targetSlotId: number | null;
}

interface BulkBookingsResponse {
  action: string;
  success: boolean;
  requestedCount: number;
  succeededCount: number;
  items: BulkBookingItem[];
  message: string;
}

test.describe.configure({ mode: 'serial' });

test.describe('OVERLOAD-clinic — overload + doctor change', () => {
  let pool: Pool;
  let api: APIRequestContext;
  let reception: Session;
  let admin: Session;
  let patient1: Session;
  let patient2: Session;

  let today = '';
  let slot1330Id = 0;
  let slot1400Id = 0;
  let slot1430Id = 0;
  let slot1500Id = 0;

  let originalRoomCapacities: Array<{ id: number; capacity: number | null }> = [];
  let originalDoctorActive = true;
  let originalStaffStatus = 'ACTIVE';
  const closedSlotIds: number[] = [];

  // S1
  let rm001VisitIds: number[] = [];
  let rm002VisitIds: number[] = [];

  // S2a
  let s2SourceAppointmentIds: number[] = [];
  let s2ReplacementAppointmentIds: number[] = [];

  // S2b
  let s2CancelledAppointmentIds: number[] = [];

  // S4
  let s4AppointmentId = 0;
  let s4AppointmentCode = '';

  test.beforeAll(async () => {
    pool = createE2EPool();
    api = await playwrightRequest.newContext({ baseURL: API_URL });

    // Pin the demo clock inside the morning reception window (07:30-11:30).
    await setDemoClock(WALK_IN_CLOCK, api);
    const clock = await getSystemClock(api);
    today = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(clock.nowUtc));

    [reception, admin, patient1, patient2] = await Promise.all([
      login(RECEPTION_EMAIL),
      login(ADMIN_EMAIL),
      login(PATIENT1_EMAIL),
      login(PATIENT2_EMAIL),
    ]);
    expect(admin.user.roles).toContain('HOSPITAL_ADMIN');

    // Room capacity is the control knob for S1: the seed holds 2 active visits per room.
    const rooms = await pool.query<{ id: number; capacity: number | null }>(
      `SELECT id, capacity FROM hospital_rooms WHERE id IN ($1, $2) ORDER BY id`,
      [ROOM_RM001, ROOM_RM002],
    );
    expect(rooms.rowCount, 'RM-001 and RM-002 must be seeded').toBe(2);
    originalRoomCapacities = rooms.rows;
    await pool.query(`UPDATE hospital_rooms SET capacity = 2 WHERE id IN ($1, $2)`, [
      ROOM_RM001,
      ROOM_RM002,
    ]);

    const doctor = await pool.query<{ is_active: boolean; staff_status: string }>(
      `SELECT d.is_active, s.status AS staff_status
         FROM doctors d LEFT JOIN staff s ON s.id = d.staff_id
        WHERE d.id = $1`,
      [DOCTOR1_ID],
    );
    expect(doctor.rowCount, 'doctor01 must be seeded').toBe(1);
    originalDoctorActive = doctor.rows[0].is_active;
    originalStaffStatus = doctor.rows[0].staff_status;

    slot1330Id = await resolveSlot('13:30');
    slot1400Id = await resolveSlot('14:00');
    slot1430Id = await resolveSlot('14:30');
    slot1500Id = await resolveSlot('15:00');
  });

  test.afterAll(async () => {
    try {
      await pool.query(`UPDATE doctors SET is_active = $1 WHERE id = $2`, [
        originalDoctorActive,
        DOCTOR1_ID,
      ]);
      await pool.query(`UPDATE staff SET status = $1 WHERE id = (SELECT staff_id FROM doctors WHERE id = $2)`, [
        originalStaffStatus,
        DOCTOR1_ID,
      ]);

      for (const room of originalRoomCapacities) {
        await pool.query(`UPDATE hospital_rooms SET capacity = $1 WHERE id = $2`, [
          room.capacity,
          room.id,
        ]);
      }

      if (closedSlotIds.length > 0) {
        await pool.query(`UPDATE examination_slots SET status = 'OPEN' WHERE id = ANY($1::bigint[])`, [
          closedSlotIds,
        ]);
      }
    } catch (error) {
      console.warn(`[OVERLOAD] shared-state restore failed: ${String(error)}`);
    }

    try {
      await resetDemoClock(api);
      const realClock = await getSystemClock(api);
      if (new Date(`${today}T08:30:00+07:00`).getTime() >= new Date(realClock.nowUtc).getTime()) {
        await setDemoClock(`${today}T08:30`, api);
      }
    } catch (error) {
      console.warn(`[OVERLOAD] demo clock restore failed: ${String(error)}`);
    }

    await closeE2EPool(pool);
    await api.dispose();
  });

  // -------------------------------------------------------------------------
  // S1 — walk-in while every compatible room is full
  // -------------------------------------------------------------------------
  test('S1 walk-in: both compatible rooms full → room-specific 409, unrouted visit is a safe pending state', async () => {
    for (const patient of ['PAT-0005', 'PAT-0006']) {
      const created = await createWalkIn(patient, { roomId: ROOM_RM001 });
      rm001VisitIds.push(created.visitId);
    }
    for (const patient of ['PAT-0007', 'PAT-0008']) {
      const created = await createWalkIn(patient, { roomId: ROOM_RM002 });
      rm002VisitIds.push(created.visitId);
    }

    expect(await activeRoomOccupancy(ROOM_RM001), 'RM-001 filled to capacity 2').toBe(2);
    expect(await activeRoomOccupancy(ROOM_RM002), 'RM-002 filled to capacity 2').toBe(2);

    // Explicit room selection while full: 409 naming the room and its occupancy.
    const fullRm001 = await postWalkIn('PAT-0009', { roomId: ROOM_RM001 });
    expect(fullRm001.status(), await fullRm001.text()).toBe(409);
    expect(await problemDetail(fullRm001)).toBe(
      "Buồng khám 'RM-001' đã đầy (2/2 ca đang hoạt động). Vui lòng chọn buồng khám khác.",
    );

    const fullRm002 = await postWalkIn('PAT-0009', { roomId: ROOM_RM002 });
    expect(fullRm002.status(), await fullRm002.text()).toBe(409);
    expect(await problemDetail(fullRm002)).toBe(
      "Buồng khám 'RM-002' đã đầy (2/2 ca đang hoạt động). Vui lòng chọn buồng khám khác.",
    );

    // Failed attempts create nothing.
    expect(await activeRoomOccupancy(ROOM_RM001)).toBe(2);
    expect(await activeRoomOccupancy(ROOM_RM002)).toBe(2);

    // No room/doctor requested: the visit must be created unrouted, never into a full room.
    const unrouted = await createWalkIn('PAT-0009', {});
    expect(unrouted.visitStatus, 'unrouted walk-in is CHECKED_IN').toBe('CHECKED_IN');
    expect(unrouted.roomId, 'no room is assigned').toBeNull();
    expect(unrouted.doctorId, 'no doctor is assigned').toBeNull();
    expect(unrouted.servicePointId, 'no queue service point is bound').toBeNull();

    const visit = await pool.query<VisitRow>(
      `SELECT id, status, examination_room_id, assigned_doctor_id, completed_at
         FROM visits WHERE id = $1`,
      [unrouted.visitId],
    );
    expect(visit.rowCount).toBe(1);
    expect(visit.rows[0].status).toBe('CHECKED_IN');
    expect(visit.rows[0].examination_room_id).toBeNull();
    expect(visit.rows[0].assigned_doctor_id).toBeNull();

    const queueEntry = await pool.query<QueueEntryRow>(
      `SELECT id, status, service_point_id, current_service_point_id
         FROM queue_entries WHERE visit_id = $1`,
      [unrouted.visitId],
    );
    expect(queueEntry.rowCount).toBe(1);
    expect(queueEntry.rows[0].status).toBe('WAITING');
    expect(queueEntry.rows[0].service_point_id).toBeNull();
    expect(queueEntry.rows[0].current_service_point_id).toBeNull();

    // Free one occupancy in RM-001 by completing a visit, then the room accepts a walk-in again.
    await pool.query(
      `UPDATE visits SET status = 'COMPLETED', completed_at = now()::timestamp WHERE id = $1`,
      [rm001VisitIds[0]],
    );
    expect(await activeRoomOccupancy(ROOM_RM001)).toBe(1);

    const afterFree = await createWalkIn('PAT-0010', { roomId: ROOM_RM001 });
    expect(afterFree.roomId, 'the freed room can be assigned again').toBe(ROOM_RM001);
    expect(afterFree.visitStatus).toBe('CHECKED_IN');
    expect(await activeRoomOccupancy(ROOM_RM001)).toBe(2);
  });

  // -------------------------------------------------------------------------
  // S2 — doctor leaves → admin closes a booked slot
  // -------------------------------------------------------------------------
  test('S2 guard: closing a booked slot without confirmation/action is a 409 warning', async () => {
    const first = await bookAppointment(patient1, '1', slot1330Id);
    const second = await bookAppointment(patient2, '2', slot1330Id);
    s2SourceAppointmentIds = [first.appointmentId, second.appointmentId];

    const response = await closeSlot(slot1330Id, { reasonCode: 'DOCTOR_UNAVAILABLE' });
    expect(response.status(), await response.text()).toBe(409);
    const detail = await problemDetail(response);
    expect(detail).toContain('Cảnh báo:');
    expect(detail).toContain('confirmUnderstood = true');
    expect(detail).toContain('KEEP_EXISTING hoặc RESCHEDULE_REQUIRED');

    // Warning only: the slot and bookings are untouched.
    const slot = await getSlot(slot1330Id);
    expect(slot.status).toBe('OPEN');
    const appts = await getAppointments(s2SourceAppointmentIds);
    expect(appts.every((appointment) => appointment.status === 'BOOKED')).toBe(true);
  });

  test('S2a close with RESCHEDULE_REQUIRED → bulk reschedule moves bookings and notifies patients', async () => {
    const response = await closeSlot(slot1330Id, {
      reasonCode: 'DOCTOR_UNAVAILABLE',
      reasonText: 'Bác sĩ nghỉ đột xuất, khung giờ khám không thể thực hiện',
      affectedBookingsAction: 'RESCHEDULE_REQUIRED',
      confirmUnderstood: true,
      notifyPatients: true,
    });
    expect(response.status(), await response.text()).toBe(200);
    const closed = (await response.json()) as CloseSlotResponse;
    expect(closed.success).toBe(true);
    expect(closed.status).toBe('CLOSED');
    expect(closed.affectedBookingsAction).toBe('RESCHEDULE_REQUIRED');
    expect(closed.affectedBookingsCount).toBe(2);
    expect(closed.warningMessage).toContain('dời lịch');
    closedSlotIds.push(slot1330Id);

    expect((await getSlot(slot1330Id)).status).toBe('CLOSED');

    const affected = await getAppointments(s2SourceAppointmentIds);
    for (const appointment of affected) {
      expect(appointment.status, 'bookings stay BOOKED and are flagged').toBe('BOOKED');
      expect(appointment.reception_note ?? '').toContain('[RESCHEDULE_REQUIRED]');
    }

    const slotClosedNotifications = await countNotifications(
      s2SourceAppointmentIds,
      'APPOINTMENT_SLOT_CLOSED',
    );
    expect(slotClosedNotifications, 'one slot-closed notification per affected booking').toBe(2);

    const reschedule = await bulkReschedule(
      s2SourceAppointmentIds.map((appointmentId) => ({
        appointmentId,
        targetSlotId: slot1400Id,
      })),
    );
    expect(reschedule.status(), await reschedule.text()).toBe(200);
    const rescheduled = (await reschedule.json()) as BulkBookingsResponse;
    expect(rescheduled.action).toBe('RESCHEDULE');
    expect(rescheduled.success).toBe(true);
    expect(rescheduled.succeededCount).toBe(2);
    expect(rescheduled.items).toHaveLength(2);

    s2ReplacementAppointmentIds = rescheduled.items.map((item) => {
      expect(item.status, 'source booking is cancelled').toBe('CANCELLED');
      expect(item.newAppointmentId, 'a replacement booking is created').toBeTruthy();
      expect(item.targetSlotId).toBe(slot1400Id);
      return Number(item.newAppointmentId);
    });

    const replacements = await getAppointments(s2ReplacementAppointmentIds);
    expect(replacements).toHaveLength(2);
    for (const replacement of replacements) {
      expect(replacement.status).toBe('BOOKED');
      expect(Number(replacement.slot_id)).toBe(slot1400Id);
      expect(s2SourceAppointmentIds).toContain(Number(replacement.rescheduled_from_appointment_id));
    }

    const sources = await getAppointments(s2SourceAppointmentIds);
    expect(sources.every((appointment) => appointment.status === 'CANCELLED')).toBe(true);
    expect(await activeAppointmentCount(slot1330Id), 'old slot is freed').toBe(0);
    expect(await activeAppointmentCount(slot1400Id), 'new slot holds both bookings').toBe(2);

    expect(await countNotifications(s2ReplacementAppointmentIds, 'APPOINTMENT_RESCHEDULED')).toBe(2);
  });

  test('S2b bulk cancel affected bookings → CANCELLED, capacity freed, patient notified', async () => {
    const third = await bookAppointment(patient1, '3', slot1430Id);
    const fourth = await bookAppointment(patient2, '4', slot1430Id);
    s2CancelledAppointmentIds = [third.appointmentId, fourth.appointmentId];

    const reason = 'Bác sĩ nghỉ đột xuất, hủy toàn bộ lịch hẹn trong khung giờ';
    const response = await api.post(
      '/api/v1/admin/examination-slots/affected-bookings/cancel',
      {
        headers: authHeader(admin),
        data: { appointmentIds: s2CancelledAppointmentIds.map(String), reasonText: reason, notifyPatients: true },
      },
    );
    expect(response.status(), await response.text()).toBe(200);
    const cancelled = (await response.json()) as BulkBookingsResponse;
    expect(cancelled.action).toBe('CANCEL');
    expect(cancelled.success).toBe(true);
    expect(cancelled.succeededCount).toBe(2);

    const rows = await getAppointments(s2CancelledAppointmentIds);
    for (const row of rows) {
      expect(row.status).toBe('CANCELLED');
    }
    const cancellationRows = await pool.query<{ cancellation_reason: string | null }>(
      `SELECT cancellation_reason FROM appointments WHERE id = ANY($1::bigint[])`,
      [s2CancelledAppointmentIds],
    );
    expect(
      cancellationRows.rows.every((row) => (row.cancellation_reason ?? '').includes(reason)),
    ).toBe(true);

    expect(await activeAppointmentCount(slot1430Id), 'capacity is freed').toBe(0);
    expect(await countNotifications(s2CancelledAppointmentIds, 'APPOINTMENT_CANCELLED')).toBe(2);
  });

  // -------------------------------------------------------------------------
  // S3 — patient still arrives after RESCHEDULE_REQUIRED / closed slot
  // -------------------------------------------------------------------------
  test('S3 patient arrives after reschedule-required: check-in into the closed slot must be blocked', async () => {
    // Fixed by the reception check-in guard: check-in is rejected when the appointment carries the
    // [RESCHEDULE_REQUIRED] marker, since that appointment must be moved to another slot first.
    expect(s2ReplacementAppointmentIds.length, 'S2a must have produced replacement bookings').toBe(2);

    const response = await closeSlot(slot1400Id, {
      reasonCode: 'DOCTOR_UNAVAILABLE',
      reasonText: 'Bác sĩ nghỉ đột xuất, khung giờ khám không thể thực hiện',
      affectedBookingsAction: 'RESCHEDULE_REQUIRED',
      confirmUnderstood: true,
      notifyPatients: true,
    });
    expect(response.status(), await response.text()).toBe(200);
    closedSlotIds.push(slot1400Id);

    const flagged = await getAppointments([s2ReplacementAppointmentIds[0]]);
    expect(flagged[0].status, 'appointment has no terminal state after the close').toBe('BOOKED');
    expect(flagged[0].reception_note ?? '').toContain('[RESCHEDULE_REQUIRED]');

    // Appointment stays BOOKED, but reception is told it must be rescheduled before acceptance.
    const detail = await api.get(
      `/api/v1/reception/appointments/${s2ReplacementAppointmentIds[0]}`,
      { headers: authHeader(reception) },
    );
    expect(detail.status(), await detail.text()).toBe(200);
    const detailBody = (await detail.json()) as { status: string; rescheduleRequired: boolean };
    expect(detailBody.status).toBe('BOOKED');
    expect(detailBody.rescheduleRequired, 'reception detail must flag the appointment').toBe(true);
    console.log(
      `[S3] reception appointment detail status = ${detailBody.status}, rescheduleRequired = ${detailBody.rescheduleRequired}`,
    );

    const checkIn = await api.post(
      `/api/v1/reception/appointments/${s2ReplacementAppointmentIds[0]}/check-in`,
      { headers: authHeader(reception), data: CHECK_IN_DATA },
    );
    const checkInBody = await checkIn.text();
    console.log(`[S3] check-in closed slot → HTTP ${checkIn.status()} ${checkInBody}`);

    // Contract: 409 with the reschedule marker in the problem detail, and no visit created.
    expect(checkIn.status(), `reschedule-required appointment must reject check-in. Actual: ${checkIn.status()} ${checkInBody}`).toBe(409);
    expect(await problemDetail(checkIn)).toBe(
      '[APPOINTMENT_REQUIRES_RESCHEDULE] Lịch hẹn cần được dời sang ca khác trước khi tiếp nhận.',
    );

    const appointment = (await getAppointments([s2ReplacementAppointmentIds[0]]))[0];
    expect(appointment.status, 'appointment must remain BOOKED').toBe('BOOKED');
    const visits = await pool.query<{ id: string }>(
      `SELECT id FROM visits WHERE appointment_id = $1`,
      [s2ReplacementAppointmentIds[0]],
    );
    expect(visits.rowCount, 'no visit may be created for a reschedule-required appointment').toBe(0);
  });

  // -------------------------------------------------------------------------
  // S4 — doctor inactive before check-in
  // -------------------------------------------------------------------------
  test('S4 doctor inactive → check-in 409 with clear message; no same-specialty reassignment path', async () => {
    const booking = await bookAppointment(patient1, '3', slot1500Id);
    s4AppointmentId = booking.appointmentId;
    s4AppointmentCode = booking.appointmentCode;

    await pool.query(`UPDATE doctors SET is_active = FALSE WHERE id = $1`, [DOCTOR1_ID]);

    const checkIn = await api.post(
      `/api/v1/reception/appointments/${s4AppointmentId}/check-in`,
      { headers: authHeader(reception), data: CHECK_IN_DATA },
    );
    expect(checkIn.status(), await checkIn.text()).toBe(409);
    expect(await problemDetail(checkIn)).toBe(
      'Bác sĩ phụ trách lịch hẹn hiện đang tạm ngưng hoạt động.',
    );

    // Nothing was created: the appointment is still BOOKED and has no visit.
    const appointment = (await getAppointments([s4AppointmentId]))[0];
    expect(appointment.status).toBe('BOOKED');
    const visits = await pool.query<{ id: string }>(
      `SELECT id FROM visits WHERE appointment_id = $1`,
      [s4AppointmentId],
    );
    expect(visits.rowCount).toBe(0);

    // Remediation investigation:
    //  - The reception detail exposes only the appointment status/doctor name; no "doctor
    //    unavailable" or reschedule flag.
    const detail = await api.get(`/api/v1/reception/appointments/${s4AppointmentId}`, {
      headers: authHeader(reception),
    });
    expect(detail.status(), await detail.text()).toBe(200);
    console.log(`[S4] appointment detail = ${await detail.text()}`);

    //  - Doctor reassignment exists only for a Visit. Before check-in there is no visit, so the
    //    visit-level endpoint cannot be used. Probe with the appointment code (never a visit code)
    //    so the lookup cannot accidentally resolve an unrelated visit row.
    const reassign = await api.get(
      `/api/v1/reception/visits/${encodeURIComponent(s4AppointmentCode)}/available-doctors`,
      { headers: authHeader(reception) },
    );
    expect(reassign.status(), 'no visit exists before check-in').toBe(404);

    //  - No second active doctor shares doctor01's specialty (Tiêu hóa) in the seeded hospital,
    //    so "assign another same-specialty doctor" cannot be offered; the only remediation is a
    //    cancel + rebook on another day/slot or another service.
    const alternatives = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
         FROM doctors
        WHERE id <> $1 AND specialty_id = (SELECT specialty_id FROM doctors WHERE id = $1)
          AND is_active = TRUE`,
      [DOCTOR1_ID],
    );
    console.log(`[S4] active same-specialty alternative doctors = ${alternatives.rows[0].count}`);
    expect(alternatives.rows[0].count).toBe('0');
  });

  // -------------------------------------------------------------------------
  // helpers
  // -------------------------------------------------------------------------

  async function resolveSlot(time: string): Promise<number> {
    const response = await pool.query<BookingSlotRow>(
      `SELECT id, status, capacity
         FROM examination_slots
        WHERE doctor_id = $1 AND service_id = $2 AND room_id = $3
          AND starts_at = $4::timestamp`,
      [DOCTOR1_ID, Number(SERVICE_GI), ROOM_RM001, `${today} ${time}:00`],
    );
    if (response.rowCount !== 1) {
      throw new Error(
        `OVERLOAD: no unique slot for doctor01/service 1 at ${time} on ${today} ` +
          `(found ${response.rowCount}). Is the database freshly seeded?`,
      );
    }
    expect(response.rows[0].status, `slot ${time} must be OPEN`).toBe('OPEN');
    expect(Number(response.rows[0].capacity)).toBeGreaterThan(0);
    return Number(response.rows[0].id);
  }

  async function postWalkIn(
    patientCode: string,
    options: { roomId?: number },
  ): Promise<APIResponse> {
    return api.post('/api/v1/reception/visits/walk-in', {
      headers: authHeader(reception),
      data: {
        PatientCode: patientCode,
        DepartmentId: DEPARTMENT_GI,
        ServiceId: SERVICE_GI,
        ReasonForVisit: 'Bệnh nhân tới khám ngoài giờ hẹn, buồng khám đang quá tải',
        Priority: 'NORMAL',
        PaymentMethod: 'CASHIER',
        IsIdentityVerified: true,
        ...(options.roomId ? { ExaminationRoomId: String(options.roomId) } : {}),
      },
    });
  }

  async function createWalkIn(
    patientCode: string,
    options: { roomId?: number },
  ): Promise<WalkInResponse> {
    const response = await postWalkIn(patientCode, options);
    if (response.status() !== 201) {
      throw new Error(`walk-in ${patientCode} failed (${response.status()}): ${await response.text()}`);
    }
    return (await response.json()) as WalkInResponse;
  }

  async function activeRoomOccupancy(roomId: number): Promise<number> {
    const result = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
         FROM visits
        WHERE examination_room_id = $1
          AND completed_at IS NULL
          AND status IN ('CHECKED_IN','CONFIRMED','ROUTED','WAITING','CALLED',
                         'IN_PROGRESS','IN_CONSULTATION','AWAITING_DIAGNOSTIC',
                         'AWAITING_RESULTS','RETURN_CONSULTATION')`,
      [roomId],
    );
    return Number(result.rows[0].count);
  }

  async function bookAppointment(
    session: Session,
    patientId: string,
    slotId: number,
  ): Promise<{ appointmentId: number; appointmentCode: string }> {
    const response = await api.post('/api/v1/appointments', {
      headers: authHeader(session),
      data: {
        mode: 'doctor',
        patientId,
        doctorId: String(DOCTOR1_ID),
        serviceId: SERVICE_GI,
        dateIso: today,
        slotOrShiftId: String(slotId),
        symptomNote: `OVERLOAD-clinic booking for PAT-${patientId}`,
      },
    });
    if (response.status() !== 201) {
      throw new Error(`booking patient ${patientId} slot ${slotId} failed (${response.status()}): ${await response.text()}`);
    }
    const body = (await response.json()) as { appointmentId: string; appointmentCode: string };
    return { appointmentId: Number(body.appointmentId), appointmentCode: body.appointmentCode };
  }

  async function closeSlot(
    slotId: number,
    body: Record<string, unknown>,
  ): Promise<APIResponse> {
    return api.post(`/api/v1/admin/examination-slots/${slotId}/close`, {
      headers: authHeader(admin),
      data: body,
    });
  }

  async function bulkReschedule(
    items: Array<{ appointmentId: number; targetSlotId: number }>,
  ): Promise<APIResponse> {
    return api.post('/api/v1/admin/examination-slots/affected-bookings/reschedule', {
      headers: authHeader(admin),
      data: {
        items: items.map((item) => ({
          appointmentId: String(item.appointmentId),
          targetSlotId: String(item.targetSlotId),
        })),
        reasonText: 'Bác sĩ nghỉ đột xuất, chuyển bệnh nhân sang khung giờ khác',
        notifyPatients: true,
      },
    });
  }

  async function getSlot(slotId: number): Promise<BookingSlotRow> {
    const result = await pool.query<BookingSlotRow>(
      `SELECT id, status, capacity FROM examination_slots WHERE id = $1`,
      [slotId],
    );
    if (result.rowCount !== 1) throw new Error(`slot ${slotId} not found`);
    return result.rows[0];
  }

  async function activeAppointmentCount(slotId: number): Promise<number> {
    const result = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
         FROM appointments
        WHERE slot_id = $1 AND COALESCE(UPPER(status), 'BOOKED') <> 'CANCELLED'`,
      [slotId],
    );
    return Number(result.rows[0].count);
  }

  async function getAppointments(ids: number[]): Promise<AppointmentRow[]> {
    const result = await pool.query<AppointmentRow>(
      `SELECT id, status, slot_id, reception_note, rescheduled_from_appointment_id
         FROM appointments
        WHERE id = ANY($1::bigint[])
        ORDER BY id`,
      [ids],
    );
    return result.rows;
  }

  async function countNotifications(ids: number[], type: string): Promise<number> {
    const result = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
         FROM notifications
        WHERE appointment_id = ANY($1::bigint[]) AND notification_type = $2`,
      [ids, type],
    );
    return Number(result.rows[0].count);
  }

  async function login(email: string): Promise<Session> {
    const response = await api.post('/api/v1/auth/login', {
      data: { email, password: DEMO_PASSWORD },
    });
    if (!response.ok()) {
      throw new Error(`Login ${email} failed (${response.status()}): ${await response.text()}`);
    }
    return (await response.json()) as Session;
  }

  function authHeader(session: Session): Record<string, string> {
    return { Authorization: `Bearer ${session.accessToken}` };
  }

  async function problemDetail(response: APIResponse): Promise<string> {
    const text = await response.text();
    try {
      const parsed = JSON.parse(text) as { detail?: string; title?: string };
      return parsed.detail ?? parsed.title ?? text;
    } catch {
      return text;
    }
  }
});
