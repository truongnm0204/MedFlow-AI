import type {
  EarlyArrivalBackfillTarget,
  ExaminationQueueEntryDto,
  LateArrivalMissedTurnTarget,
  ReturnToDoctorModalMode,
  ReturnToDoctorQueueTarget,
  ServicePointQueueDto,
} from '../types/examination-queue.types';
import type { SecondaryActionContext, WorkbenchSecondaryAction } from '../types/workbench.types';
import { isReturnQueuePresencePending } from './examination-queue-presence';
import { queueEntryHasAssignedDoctor } from './workbench-actions';

export function entryActions(
  entry: ExaminationQueueEntryDto,
  servicePoint: ServicePointQueueDto | null,
  context: SecondaryActionContext,
): WorkbenchSecondaryAction[] {
  const actions: WorkbenchSecondaryAction[] = [];
  const needServicePoint = servicePoint ? null : 'Chưa có dữ liệu để thực hiện';

  // Lượt chưa phân buồng (servicePointId rỗng): đường mở khoá quy trình là màn điều phối
  // (/reception/routing) — gán được cả bác sĩ lẫn phòng. Đặt đầu menu, KHÔNG gắn
  // needServicePoint vì entry chưa phân buồng vốn không có servicePoint.
  if (!entry.servicePointId && entry.status !== 'COMPLETED') {
    actions.push({
      label: queueEntryHasAssignedDoctor(entry)
        ? 'Điều phối bác sĩ / phân buồng'
        : 'Điều phối bác sĩ',
      onSelect: () => context.onDoctorRoute(entry.visitCode),
    });
  }

  if (isReturnQueuePresencePending(entry)) {
    actions.push({
      label: 'Xác nhận có mặt',
      onSelect: () =>
        context.openDialog({
          kind: 'confirm-presence',
          entryId: entry.id,
          target: {
            visitCode: entry.visitCode,
            patientName: entry.patientName,
            ticketNo: entry.ticketNo,
            roomCode: entry.roomCode,
          },
        }),
    });
    // Nút chính của ngăn lúc này là "Xác nhận có mặt" (resolveQueuePrimaryAction); "Gọi
    // bệnh nhân" giữ trong menu ở trạng thái khoá kèm lý do — nhất quán pattern
    // disable+reason: KTV vẫn nhìn thấy bước cuối nhưng hiểu vì sao chưa bấm được, thay
    // vì bấm nút gọi rồi nhận lỗi 409 PATIENT_NOT_PRESENT.
    if (entry.status === 'WAITING' || entry.status === 'READY') {
      actions.push({
        label: 'Gọi bệnh nhân',
        disabledReason: 'Cần xác nhận có mặt trước khi gọi.',
        onSelect: () => undefined,
      });
    }
  }

  if (context.canManageQueue) {
    actions.push({
      label: 'Ưu tiên lâm sàng',
      onSelect: () => context.openDialog({ kind: 'priority', entry }),
    });
    if (servicePoint) {
      actions.push({
        label: 'Gọi bệnh nhân tiếp theo của phòng',
        onSelect: () => context.onCallNext(servicePoint),
      });
    }
    actions.push({
      label: 'Xếp chỗ sớm (Safe Backfill)',
      disabledReason: needServicePoint,
      onSelect: () =>
        servicePoint &&
        context.openDialog({
          kind: 'backfill',
          target: { entry, servicePoint } satisfies EarlyArrivalBackfillTarget,
        }),
    });
    actions.push({
      label: entry.status === 'SKIPPED' ? 'Khôi phục lượt bị qua số' : 'Qua lượt (vắng mặt)',
      disabledReason: needServicePoint,
      onSelect: () =>
        servicePoint &&
        context.openDialog({
          kind: 'turn',
          target: {
            entry,
            servicePoint,
            mode: entry.status === 'SKIPPED' ? 'RESTORE_TURN' : 'MISSED_TURN',
          } satisfies LateArrivalMissedTurnTarget,
        }),
    });
    actions.push({
      label: 'Trả về bác sĩ đọc kết quả',
      disabledReason: needServicePoint,
      onSelect: () => {
        if (!servicePoint) return;
        const mode: ReturnToDoctorModalMode =
          entry.queueType === 'RETURN_CONSULTATION' ? 'ACTIVATE_RETURN' : 'CREATE_RETURN';
        context.openDialog({
          kind: 'return-doctor',
          target: { entry, servicePoint, mode } satisfies ReturnToDoctorQueueTarget,
        });
      },
    });
    if (servicePoint) {
      actions.push({
        label: 'Huỷ lượt khám',
        onSelect: () =>
          context.openDialog({ kind: 'cancel-queue', target: { entry, servicePoint } }),
      });
    }
  }

  if (context.canAssignVisit) {
    actions.push({
      label: 'Phân buồng khám',
      onSelect: () =>
        context.openDialog({
          kind: 'assign-room',
          target: {
            visitIdOrCode: entry.visitCode,
            patientCode: entry.patientCode,
            patientName: entry.patientName,
            currentRoomCode: entry.roomCode,
            priority: entry.priority,
            assignedDoctorName: entry.doctorName,
            departmentName: entry.departmentName,
          },
        }),
    });
    actions.push({
      label: 'Chuyển phòng khám',
      onSelect: () =>
        context.openDialog({
          kind: 'transfer',
          target: {
            visitIdOrCode: entry.visitCode,
            patientCode: entry.patientCode,
            patientName: entry.patientName,
            currentRoomCode: entry.roomCode,
            ticketNo: entry.ticketNo,
            departmentName: entry.departmentName,
            assignedDoctorName: entry.doctorName,
          },
        }),
    });
  }

  if (context.canCollectCash && entry.visitCode) {
    actions.push({
      label: 'Thu tiền mặt',
      onSelect: () =>
        context.openDialog({
          kind: 'cash',
          target: {
            visitIdOrCode: entry.visitCode,
            patientName: entry.patientName,
            patientCode: entry.patientCode,
          },
        }),
    });
  }

  actions.push({
    label: 'In phiếu khám',
    onSelect: () => context.openDialog({ kind: 'print', visitCode: entry.visitCode }),
  });
  actions.push({
    label: 'Check-out hành chính',
    onSelect: () =>
      context.openDialog({
        kind: 'checkout',
        visitCode: entry.visitCode,
        patientName: entry.patientName,
      }),
  });
  actions.push({
    label: 'Cập nhật hồ sơ',
    onSelect: () => context.openDialog({ kind: 'edit-patient', patientCode: entry.patientCode }),
  });

  return actions;
}
