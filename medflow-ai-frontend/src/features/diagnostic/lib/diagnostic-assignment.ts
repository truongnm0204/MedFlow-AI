import type {
  MyDiagnosticAssignment,
  MyDiagnosticAssignmentItem,
} from '../types/diagnostic-room-scope.types';

type RawRecord = Record<string, unknown>;

function asRecord(value: unknown): RawRecord | null {
  return value && typeof value === 'object' ? (value as RawRecord) : null;
}

function pick(record: RawRecord, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return null;
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toStringOrNull(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  if (typeof value === 'number') return String(value);
  return null;
}

function normalizeItem(raw: unknown): MyDiagnosticAssignmentItem | null {
  const record = asRecord(raw);
  if (!record) return null;

  const servicePointId = toNumber(
    pick(record, ['servicePointId', 'ServicePointId', 'service_point_id']),
  );
  if (servicePointId == null) return null;

  const roomName = toStringOrNull(pick(record, ['roomName', 'RoomName', 'room_name']));

  return {
    assignmentId:
      toNumber(pick(record, ['assignmentId', 'AssignmentId', 'assignment_id'])) ?? servicePointId,
    servicePointId,
    servicePointCode: toStringOrNull(
      pick(record, ['servicePointCode', 'ServicePointCode', 'service_point_code']),
    ),
    servicePointName:
      toStringOrNull(
        pick(record, ['servicePointName', 'ServicePointName', 'service_point_name']),
      ) ??
      roomName ??
      '',
    roomId: toNumber(pick(record, ['roomId', 'RoomId', 'room_id'])),
    roomCode: toStringOrNull(pick(record, ['roomCode', 'RoomCode', 'room_code'])),
    roomName,
    roomLocation: toStringOrNull(pick(record, ['roomLocation', 'RoomLocation', 'room_location'])),
    effectiveFrom:
      toStringOrNull(pick(record, ['effectiveFrom', 'EffectiveFrom', 'effective_from'])) ?? '',
    effectiveTo: toStringOrNull(pick(record, ['effectiveTo', 'EffectiveTo', 'effective_to'])),
    isActive: pick(record, ['isActive', 'IsActive', 'is_active']) === false ? false : true,
  };
}

/**
 * Chuẩn hoá payload assignment về camelCase. Chịu được key PascalCase/snake_case,
 * phần tử thiếu `servicePointId` bị loại thay vì tạo điểm phục vụ rỗng.
 */
export function normalizeMyDiagnosticAssignment(raw: unknown): MyDiagnosticAssignment {
  const record = asRecord(raw);
  if (!record) return { isAssigned: false, assignments: [], defaultServicePointId: null };

  const rawList = pick(record, ['assignments', 'Assignments']);
  const assignments = (Array.isArray(rawList) ? rawList : [])
    .map(normalizeItem)
    .filter((item): item is MyDiagnosticAssignmentItem => item !== null);

  // BE giữ field đơn cũ ở cấp root để tương thích; payload cũ không có `assignments`.
  // Khi đó dựng 1 item từ field root thay vì coi là chưa phân công.
  const rootServicePointId = toNumber(
    pick(record, ['servicePointId', 'ServicePointId', 'service_point_id']),
  );
  if (assignments.length === 0 && rootServicePointId != null) {
    const rootItem = normalizeItem(record);
    if (rootItem) assignments.push(rootItem);
  }

  return {
    isAssigned: pick(record, ['isAssigned', 'IsAssigned', 'is_assigned']) === true,
    assignments,
    defaultServicePointId: toNumber(
      pick(record, ['defaultServicePointId', 'DefaultServicePointId', 'default_service_point_id']),
    ),
  };
}

/** Chỉ coi là có phân công khi BE báo `isAssigned` và danh sách thật sự có điểm. */
export function isDiagnosticAssigned(
  assignment: MyDiagnosticAssignment | null | undefined,
): boolean {
  return assignment?.isAssigned === true && assignment.assignments.length > 0;
}

export function diagnosticAssignments(
  assignment: MyDiagnosticAssignment | null | undefined,
): MyDiagnosticAssignmentItem[] {
  if (!isDiagnosticAssigned(assignment)) return [];
  return assignment?.assignments ?? [];
}

/** Điểm mặc định của BE nếu còn trong danh sách, ngược lại lấy điểm đầu tiên. */
export function resolveDefaultDiagnosticAssignment(
  assignment: MyDiagnosticAssignment | null | undefined,
): MyDiagnosticAssignmentItem | null {
  const list = diagnosticAssignments(assignment);
  if (list.length === 0) return null;
  return list.find((item) => item.servicePointId === assignment?.defaultServicePointId) ?? list[0];
}
