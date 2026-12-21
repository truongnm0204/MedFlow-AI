using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;

namespace MedFlow.Application.Services.Visits.Journey;

/// <summary>
/// Timeline lượt khám dựng từ cùng batch dữ liệu và cùng currentStep với <see cref="VisitJourneyService"/>.
/// Không lưu trạng thái mới; mọi mốc thời gian đọc từ visits/queue_entries/payments/
/// diagnostic_orders/diagnostic_results/prescriptions/medical_records/visit_return_schedules.
/// </summary>
public sealed partial class VisitJourneyService
{
    private const string CashierLocation = "Quầy thu ngân";

    private VisitTimelineDto BuildTimeline(
        Visit visit,
        VisitJourneyDto journey,
        JourneyBatch batch,
        DateTime nowLocal)
    {
        var queues = batch.QueuesByVisitId.GetValueOrDefault(visit.Id) ?? [];
        var orders = (batch.OrdersByVisitId.GetValueOrDefault(visit.Id) ?? [])
            .Where(o => VisitBillingReadModel.Normalize(o.Status) != "CANCELLED")
            .Where(o => VisitBillingReadModel.Normalize(o.SelectionStatus) is not
                (DiagnosticSelectionStatuses.Declined or DiagnosticSelectionStatuses.SkippedAfterPaid))
            .ToList();
        var charges = batch.ChargesByVisitId.GetValueOrDefault(visit.Id) ?? [];
        var payments = batch.PaymentsByVisitId.GetValueOrDefault(visit.Id) ?? [];
        var allocations = batch.AllocationsByVisitId.GetValueOrDefault(visit.Id) ?? [];
        var prescriptions = batch.PrescriptionsByVisitId.GetValueOrDefault(visit.Id) ?? [];

        var activeCharges = charges
            .Where(c => VisitBillingReadModel.Normalize(c.Status) == VisitChargeStatuses.Active)
            .ToList();
        var (effectiveAllocations, _) =
            PaymentAllocationLookup.BuildEffectiveAllocations(visit.Id, payments, allocations);

        var activePrescription = ResolveActivePrescription(prescriptions);
        var hasPrescription = activePrescription is not null;
        var medicineCharges = activeCharges
            .Where(c => VisitBillingReadModel.Normalize(c.ChargeType) == VisitChargeTypes.Medicine)
            .Where(c => activePrescription is null || c.PrescriptionId == activePrescription.Id)
            .ToList();
        var hasMedicinePayment = medicineCharges.Count > 0;
        var hasPharmacy = hasPrescription &&
            (string.IsNullOrWhiteSpace(activePrescription!.FulfillmentChoice) ||
             VisitBillingReadModel.Normalize(activePrescription.FulfillmentChoice) is "HOSPITAL" or "HOSPITAL_PHARMACY");

        var appointment = visit.AppointmentId is long appointmentId
            ? batch.AppointmentsById.GetValueOrDefault(appointmentId)
            : null;
        var slot = appointment?.SlotId is long slotId
            ? batch.SlotsById.GetValueOrDefault(slotId)
            : null;
        var appointmentRoom = slot?.RoomId is long slotRoomId
            ? batch.RoomsById.GetValueOrDefault(slotRoomId)
            : null;

        var examRoom = ResolveExaminationRoom(visit, queues, batch);
        var examLocation = FormatRoomLocation(examRoom) ?? "Phòng khám";
        var examQueue = queues
            .Where(q => string.Equals(q.QueueType?.Trim(), "EXAMINATION", StringComparison.OrdinalIgnoreCase))
            .OrderBy(IsClosedUnserved) // vé đóng mà chưa phục vụ không được che vé khám thật
            .ThenBy(q => q.StartedAt ?? q.CalledAt ?? q.CompletedAt ?? DateTime.MaxValue)
            .ThenBy(q => q.Id)
            .FirstOrDefault();
        var returnQueue = queues
            .Where(q => string.Equals(q.QueueType?.Trim(), "RETURN_CONSULTATION", StringComparison.OrdinalIgnoreCase))
            .OrderBy(IsClosedUnserved) // vé đóng mà chưa phục vụ không được che vé khám thật
            .ThenBy(q => q.StartedAt ?? q.CalledAt ?? q.CompletedAt ?? DateTime.MaxValue)
            .ThenBy(q => q.Id)
            .FirstOrDefault();
        var pharmacyQueue = queues
            .Where(q => string.Equals(q.QueueType?.Trim(), "PHARMACY", StringComparison.OrdinalIgnoreCase))
            .OrderByDescending(q => ActiveQueueStatuses.Contains(VisitBillingReadModel.Normalize(q.Status)))
            .ThenByDescending(q => q.Id)
            .FirstOrDefault();
        var pharmacyDestination = ResolvePharmacyDestination(queues, activePrescription, batch);

        var todayLocal = DateOnly.FromDateTime(nowLocal);
        var diagnosticOrders = orders;
        // #998: toàn bộ chỉ định đã hoãn có chủ đích thì không còn giai đoạn CLS nào đang chờ; chỉ
        // định vẫn nằm trong Diagnostics của giai đoạn để FE hiển thị.
        var allDiagnosticsDeferred = diagnosticOrders.Count > 0 &&
            diagnosticOrders.All(o => IsDiagnosticOrderIntentionallyDeferred(o, queues, todayLocal));
        var hasCls = (diagnosticOrders.Count > 0 && !allDiagnosticsDeferred) ||
            (diagnosticOrders.Count == 0 &&
             (queues.Any(q => string.Equals(q.QueueType?.Trim(), "DIAGNOSTIC", StringComparison.OrdinalIgnoreCase)) ||
              VisitBillingReadModel.Normalize(visit.Status) is "AWAITING_DIAGNOSTIC" or "AWAITING_RESULTS"));

        var examCharge = activeCharges
            .FirstOrDefault(c => VisitBillingReadModel.Normalize(c.ChargeType) == VisitChargeTypes.Examination);
        var examSettlement = VisitBillingReadModel.Resolve(
            examCharge,
            effectiveAllocations,
            activeCharges,
            payments,
            nowLocal);
        var examSettledAt = ResolveSettlementTime(examCharge, examSettlement, effectiveAllocations);

        var checkInStartedAt = visit.CheckedInAt;
        var checkInCompletedAt = Max(visit.CheckedInAt, examSettledAt);
        // CompletedAt cũng được job đóng ngày set cho vé chưa khám, nên chỉ tính khi vé đã được phục vụ.
        var liveExamQueue = examQueue is null || IsClosedUnserved(examQueue) ? null : examQueue;
        var consultationStartedAt = liveExamQueue?.StartedAt ?? liveExamQueue?.CalledAt ?? ServedCompletedAt(liveExamQueue);
        var consultationCompletedAt = ServedCompletedAt(liveExamQueue) ??
            (diagnosticOrders.Count > 0 && !allDiagnosticsDeferred
                ? diagnosticOrders.Min(o => o.OrderedAt)
                : null);
        var waitingCompletedAt = consultationStartedAt ?? consultationCompletedAt;

        var diagnosticItems = BuildTimelineDiagnostics(
            diagnosticOrders,
            charges,
            activeCharges,
            payments,
            effectiveAllocations,
            queues,
            batch,
            nowLocal);
        var diagnosticCharges = charges
            .Where(c => VisitBillingReadModel.Normalize(c.ChargeType) == VisitChargeTypes.Diagnostic)
            .Where(c => c.DiagnosticOrderId is long orderId && diagnosticOrders.Any(o => o.Id == orderId))
            .ToList();
        var diagnosticSettlements = diagnosticCharges
            .Select(c => VisitBillingReadModel.Resolve(c, effectiveAllocations, activeCharges, payments, nowLocal))
            .ToList();
        var diagnosticAllSettled = diagnosticCharges.Count > 0 &&
            diagnosticSettlements.All(s => s.Status is
                VisitJourneyDiagnosticPaymentStatuses.Paid or VisitJourneyDiagnosticPaymentStatuses.Waived);
        var diagnosticUnpaidCount = diagnosticSettlements.Count(s => s.Status is
            VisitJourneyDiagnosticPaymentStatuses.Unpaid or VisitJourneyDiagnosticPaymentStatuses.PaymentPending);
        var clsPaymentStartedAt = MinDateTime(diagnosticCharges.Select(c => c.CreatedAt))
            ?? MinDateTime(diagnosticOrders.Select(o => o.OrderedAt));
        DateTime? clsPaymentCompletedAt = null;
        if (diagnosticAllSettled)
        {
            clsPaymentCompletedAt = MaxDateTime(diagnosticCharges.Select(c => ResolveSettlementTime(
                c,
                VisitBillingReadModel.Resolve(c, effectiveAllocations, activeCharges, payments, nowLocal),
                effectiveAllocations)));
        }

        var clsExecutionStartedAt = MinDateTime(diagnosticItems.Select(i => i.StartedAt));
        DateTime? clsExecutionCompletedAt = null;
        if (diagnosticItems.Count > 0 &&
            diagnosticItems.All(i => i.SubState is
                VisitTimelineDiagnosticSubStates.TechnicalCompleted or VisitTimelineDiagnosticSubStates.ResultReady))
        {
            clsExecutionCompletedAt = MaxDateTime(diagnosticItems.Select(i => i.CompletedAt));
        }

        var resultItems = diagnosticOrders
            .Select(o => batch.DiagnosticResultsByOrderId.GetValueOrDefault(o.Id))
            .ToList();
        var allResultsFinalized = diagnosticOrders.Count > 0 && resultItems.All(IsResultFinalized);
        var clsResultsStartedAt = clsExecutionCompletedAt;
        var clsResultsCompletedAt = allResultsFinalized
            ? MaxDateTime(resultItems.Select(r => r?.FinalizedAt)) ?? clsResultsStartedAt
            : null;

        var liveReturnQueue = returnQueue is null || IsClosedUnserved(returnQueue) ? null : returnQueue;
        var returnStartedAt = liveReturnQueue?.ArrivedAt ?? liveReturnQueue?.StartedAt ?? liveReturnQueue?.CalledAt;
        var returnCompletedAt = ServedCompletedAt(liveReturnQueue);

        var medicalRecord = batch.MedicalRecordsByVisitId.GetValueOrDefault(visit.Id);
        var prescriptionIssuedAt = MaxDateTime(prescriptions
            .Where(p => VisitBillingReadModel.Normalize(p.Status) is not ("CANCELLED" or "DRAFT"))
            .Select(p => p.IssuedAt));
        // Kết luận chỉ bắt đầu khi bệnh nhân thực sự được gọi vào lượt quay lại bác sĩ.
        // Không mượn giờ khám lần 1 hay giờ kê đơn để tránh startedAt giả.
        var conclusionStartedAt = liveReturnQueue?.StartedAt ?? liveReturnQueue?.CalledAt;
        var conclusionCompletedAt = conclusionStartedAt.HasValue
            ? Max(medicalRecord?.FinalizedAt, Max(visit.CompletedAt, prescriptionIssuedAt))
            : null;

        var medicineSettlements = medicineCharges
            .Select(c => VisitBillingReadModel.Resolve(c, effectiveAllocations, activeCharges, payments, nowLocal))
            .ToList();
        var medicineAllSettled = medicineCharges.Count > 0 &&
            medicineSettlements.All(s => s.Status is
                VisitJourneyDiagnosticPaymentStatuses.Paid or VisitJourneyDiagnosticPaymentStatuses.Waived);
        var medicineUnpaidCount = medicineSettlements.Count(s => s.Status is
            VisitJourneyDiagnosticPaymentStatuses.Unpaid or VisitJourneyDiagnosticPaymentStatuses.PaymentPending);
        var medicinePaymentStartedAt = MinDateTime(medicineCharges.Select(c => c.CreatedAt));
        DateTime? medicinePaymentCompletedAt = null;
        if (medicineAllSettled)
        {
            medicinePaymentCompletedAt = MaxDateTime(medicineCharges.Select(c => ResolveSettlementTime(
                c,
                VisitBillingReadModel.Resolve(c, effectiveAllocations, activeCharges, payments, nowLocal),
                effectiveAllocations)));
        }

        var dispenses = activePrescription is null
            ? []
            : batch.DispensesByPrescriptionId.GetValueOrDefault(activePrescription.Id) ?? [];
        var dispensed = dispenses
            .Where(d => VisitBillingReadModel.Normalize(d.Status) == "DISPENSED")
            .ToList();
        var pharmacyStartedAt = pharmacyQueue?.ArrivedAt ?? pharmacyQueue?.StartedAt;
        var pharmacyCompletedAt = MaxDateTime(dispensed.Select(d => d.DispensedAt))
            ?? (VisitBillingReadModel.Normalize(activePrescription?.Status) == "DISPENSED"
                ? pharmacyQueue?.CompletedAt
                : null);
        // Hoàn tất không thể trước lần cấp phát thuốc cuối: khi hoàn tất hành chính trước rồi
        // nhà thuốc phát thuốc sau (checkout sớm), mốc hoàn tất phải dời theo giờ phát thuốc.
        var visitCompletedAt = Max(visit.CompletedAt, pharmacyCompletedAt);

        var returnSchedule = batch.ReturnSchedules
            .Where(r => r.VisitId == visit.Id)
            .OrderByDescending(r => r.ScheduledReturnAt)
            .ThenByDescending(r => r.Id)
            .FirstOrDefault();
        var returnScheduledAt = returnSchedule is null ? (DateTime?)null : returnSchedule.ScheduledReturnAt;
        var returnArrivedAt = returnSchedule?.ArrivedAt;
        var returnSkipped = returnSchedule is not null &&
            VisitBillingReadModel.Normalize(returnSchedule.Status) is
                VisitReturnScheduleStatuses.NoShow or VisitReturnScheduleStatuses.Incomplete or VisitReturnScheduleStatuses.Cancelled;

        var phases = new List<TimelinePhaseDraft>(13)
        {
            new(
                VisitTimelinePhases.Booked,
                "Đặt lịch",
                IsApplicable: appointment is not null,
                StartedAt: null,
                CompletedAt: appointment?.BookedAt,
                Location: FormatRoomLocation(appointmentRoom),
                Note: appointment is null
                    ? "Lượt khám vãng lai không có bước đặt lịch."
                    : string.IsNullOrWhiteSpace(appointment.AppointmentCode)
                        ? "Lịch hẹn đã được tạo."
                        : $"Mã lịch hẹn {appointment.AppointmentCode}.",
                Diagnostics: []),
            new(
                VisitTimelinePhases.CheckIn,
                "Check-in & thanh toán phí khám",
                IsApplicable: true,
                StartedAt: checkInStartedAt,
                CompletedAt: checkInCompletedAt,
                Location: examLocation,
                Note: ResolveExaminationPaymentNote(examCharge, examSettlement),
                Diagnostics: []),
            new(
                VisitTimelinePhases.WaitingConsultation,
                "Chờ khám",
                IsApplicable: true,
                StartedAt: checkInCompletedAt,
                CompletedAt: waitingCompletedAt,
                Location: examLocation,
                Note: examQueue?.QueueNumber is int queueNumber
                    ? $"Số thứ tự A{queueNumber:D3}."
                    : null,
                Diagnostics: []),
            new(
                VisitTimelinePhases.FirstConsultation,
                "Khám lần 1",
                IsApplicable: true,
                StartedAt: consultationStartedAt,
                CompletedAt: consultationCompletedAt,
                Location: examLocation,
                Note: null,
                Diagnostics: []),
            new(
                VisitTimelinePhases.ClsPayment,
                "Thanh toán CLS",
                IsApplicable: hasCls,
                StartedAt: clsPaymentStartedAt,
                CompletedAt: clsPaymentCompletedAt,
                Location: CashierLocation,
                Note: hasCls
                    ? diagnosticAllSettled
                        ? "Đã thanh toán đủ phí cận lâm sàng."
                        : diagnosticUnpaidCount > 0
                            ? $"{diagnosticUnpaidCount} chỉ định còn chờ thanh toán."
                            : null
                    : "Không có chỉ định cận lâm sàng.",
                Diagnostics: []),
            new(
                VisitTimelinePhases.ClsExecution,
                "Thực hiện CLS",
                IsApplicable: hasCls,
                StartedAt: clsExecutionStartedAt,
                CompletedAt: clsExecutionCompletedAt,
                Location: diagnosticItems
                    .Select(i => i.RoomName)
                    .Where(n => !string.IsNullOrWhiteSpace(n))
                    .Distinct()
                    .DefaultIfEmpty("Khu cận lâm sàng")
                    .FirstOrDefault(),
                Note: diagnosticItems.Count == 0
                    ? null
                    : $"{diagnosticItems.Count(i => i.SubState is VisitTimelineDiagnosticSubStates.TechnicalCompleted or VisitTimelineDiagnosticSubStates.ResultReady)}/{diagnosticItems.Count} chỉ định đã xong kỹ thuật.",
                Diagnostics: diagnosticItems),
            new(
                VisitTimelinePhases.ClsResults,
                "Chờ kết quả",
                IsApplicable: hasCls,
                StartedAt: clsResultsStartedAt,
                CompletedAt: clsResultsCompletedAt,
                Location: examLocation,
                Note: diagnosticOrders.Count == 0
                    ? null
                    : allResultsFinalized
                        ? "Đã có đủ kết quả cận lâm sàng."
                        : BuildPendingResultsNote(journey.PendingResults, resultItems.Count(IsResultFinalized), diagnosticOrders.Count),
                Diagnostics: []),
            new(
                VisitTimelinePhases.ReturnConsultation,
                "Quay lại bác sĩ đọc kết quả",
                IsApplicable: hasCls,
                StartedAt: returnStartedAt,
                CompletedAt: returnCompletedAt,
                Location: examLocation,
                Note: returnQueue?.QueueNumber is int returnNumber
                    ? $"Số thứ tự A{returnNumber:D3}."
                    : null,
                Diagnostics: []),
            new(
                VisitTimelinePhases.Conclusion,
                "Kết luận & kê đơn",
                IsApplicable: true,
                StartedAt: conclusionStartedAt,
                CompletedAt: conclusionCompletedAt,
                Location: examLocation,
                Note: activePrescription is null
                    ? "Không có đơn thuốc."
                    : string.IsNullOrWhiteSpace(activePrescription.PrescriptionCode)
                        ? "Đã kê đơn thuốc."
                        : $"Đơn thuốc {activePrescription.PrescriptionCode}.",
                Diagnostics: []),
            new(
                VisitTimelinePhases.MedicinePayment,
                "Thanh toán thuốc",
                IsApplicable: hasMedicinePayment,
                StartedAt: medicinePaymentStartedAt,
                CompletedAt: medicinePaymentCompletedAt,
                Location: CashierLocation,
                Note: hasMedicinePayment
                    ? medicineAllSettled
                        ? "Đã thanh toán đủ tiền thuốc."
                        : medicineUnpaidCount > 0
                            ? $"{medicineUnpaidCount} khoản tiền thuốc còn chờ thanh toán."
                            : null
                    : "Không phát sinh chi phí thuốc tại bệnh viện.",
                Diagnostics: []),
            new(
                VisitTimelinePhases.Pharmacy,
                "Nhận thuốc",
                IsApplicable: hasPharmacy,
                StartedAt: pharmacyStartedAt,
                CompletedAt: pharmacyCompletedAt,
                Location: FormatDestination(pharmacyDestination),
                Note: hasPharmacy
                    ? dispensed.Count > 0
                        ? "Đã cấp phát thuốc."
                        : "Đang chờ cấp phát thuốc."
                    : hasPrescription
                        ? "Đơn thuốc nhận ngoài bệnh viện."
                        : "Không có đơn thuốc.",
                Diagnostics: []),
            new(
                VisitTimelinePhases.Completed,
                "Hoàn tất",
                IsApplicable: true,
                StartedAt: null,
                CompletedAt: visitCompletedAt,
                Location: null,
                Note: VisitBillingReadModel.Normalize(visit.AdministrativeStatus) == "COMPLETED"
                    ? "Đã hoàn tất thủ tục ra về."
                    : null,
                Diagnostics: [])
        };

        if (returnSchedule is not null)
        {
            phases.Add(new TimelinePhaseDraft(
                VisitTimelinePhases.FollowUp,
                "Hẹn tái khám",
                IsApplicable: true,
                StartedAt: null,
                CompletedAt: returnArrivedAt,
                Location: null,
                Note: returnSkipped
                    ? $"Lịch tái khám không thực hiện ({returnSchedule.Status})."
                    : returnScheduledAt is DateTime scheduled
                        ? $"Dự kiến quay lại {scheduled:dd/MM/yyyy HH:mm}."
                        : returnSchedule.Instructions,
                Diagnostics: []));
        }

        var currentIndex = ResolveCurrentPhaseIndex(journey.CurrentStep, phases);
        var isCompletedJourney = journey.CurrentStep == VisitJourneySteps.Completed;
        var isTerminatedJourney = journey.CurrentStep is VisitJourneySteps.Cancelled or VisitJourneySteps.NoShow;

        var result = new List<VisitTimelinePhaseDto>(phases.Count);
        for (var index = 0; index < phases.Count; index++)
        {
            var phase = phases[index];
            string state;
            if (phase.Code == VisitTimelinePhases.FollowUp)
            {
                state = returnSkipped
                    ? VisitTimelineStates.Skipped
                    : returnArrivedAt.HasValue
                        ? VisitTimelineStates.Done
                        : VisitTimelineStates.Upcoming;
            }
            else if (!phase.IsApplicable)
                state = VisitTimelineStates.Skipped;
            else if (isCompletedJourney)
                state = VisitTimelineStates.Done;
            else if (isTerminatedJourney)
                state = phase.CompletedAt.HasValue ? VisitTimelineStates.Done : VisitTimelineStates.Skipped;
            // Một stage đã có mốc hoàn tất thì luôn DONE, không bao giờ CURRENT.
            else if (phase.CompletedAt.HasValue)
                state = VisitTimelineStates.Done;
            else if (currentIndex.HasValue)
            {
                state = index == currentIndex.Value
                    ? VisitTimelineStates.Current
                    : index < currentIndex.Value
                        ? VisitTimelineStates.Done
                        : VisitTimelineStates.Upcoming;
            }
            else
            {
                state = VisitTimelineStates.Upcoming;
            }

            result.Add(new VisitTimelinePhaseDto(
                Code: phase.Code,
                Label: phase.Label,
                State: state,
                StartedAt: phase.StartedAt,
                CompletedAt: phase.CompletedAt,
                Location: phase.Location,
                Note: phase.Note,
                Diagnostics: phase.Diagnostics));
        }

        return new VisitTimelineDto(
            VisitId: visit.Id,
            VisitCode: string.IsNullOrWhiteSpace(visit.VisitCode) ? $"#{visit.Id}" : visit.VisitCode!.Trim(),
            VisitStatus: journey.VisitStatus,
            CurrentStageCode: isCompletedJourney
                ? VisitTimelinePhases.Completed
                : currentIndex.HasValue && currentIndex.Value < phases.Count
                    ? phases[currentIndex.Value].Code
                    : null,
            GeneratedAt: nowLocal,
            Stages: result);
    }

    private static List<VisitTimelineDiagnosticDto> BuildTimelineDiagnostics(
        IReadOnlyList<DiagnosticOrder> orders,
        IReadOnlyList<VisitCharge> charges,
        IReadOnlyList<VisitCharge> activeCharges,
        IReadOnlyList<Payment> payments,
        IReadOnlyList<EffectiveChargeAllocation> effectiveAllocations,
        IReadOnlyList<QueueEntry> queues,
        JourneyBatch batch,
        DateTime nowLocal)
    {
        var result = new List<VisitTimelineDiagnosticDto>(orders.Count);
        foreach (var order in orders)
        {
            var charge = charges.FirstOrDefault(c => c.DiagnosticOrderId == order.Id);
            var settlement = VisitBillingReadModel.Resolve(
                charge,
                effectiveAllocations,
                activeCharges,
                payments,
                nowLocal);
            batch.ServicesById.TryGetValue(order.ServiceId ?? 0, out var service);
            var queue = ResolveDiagnosticOrderQueue(order, queues, DateOnly.FromDateTime(nowLocal));
            var point = ResolveServicePoint(queue, order, batch.PointsById);
            var room = point?.RoomId is long roomId ? batch.RoomsById.GetValueOrDefault(roomId) : null;
            var resultRow = batch.DiagnosticResultsByOrderId.GetValueOrDefault(order.Id);
            var subState = ResolveDiagnosticSubState(order, queue, resultRow, settlement);

            result.Add(new VisitTimelineDiagnosticDto(
                OrderId: order.Id,
                OrderCode: order.OrderCode,
                ServiceCode: service?.ServiceCode ?? string.Empty,
                ServiceName: service?.Name ?? string.Empty,
                SubState: subState,
                SubStateLabel: DiagnosticSubStateLabel(subState),
                ServicePointName: point?.Name,
                RoomName: room?.Name ?? point?.Name,
                RoomLocation: room?.Location,
                StartedAt: queue?.ArrivedAt ?? queue?.ReadyAt ?? queue?.StartedAt ?? order.ConfirmedAt,
                CompletedAt: resultRow?.FinalizedAt ?? ServedCompletedAt(queue)));
        }

        return result;
    }

    private static bool WasServed(QueueEntry queue)
        => queue.StartedAt.HasValue ||
           VisitBillingReadModel.Normalize(queue.Status) is "COMPLETED" or "DONE";

    private static bool IsClosedUnserved(QueueEntry queue)
        => !WasServed(queue) &&
           VisitBillingReadModel.Normalize(queue.Status) is "DEFERRED" or "CANCELLED";

    private static DateTime? ServedCompletedAt(QueueEntry? queue)
        => queue is not null && WasServed(queue) ? queue.CompletedAt : null;

    private static string ResolveDiagnosticSubState(
        DiagnosticOrder order,
        QueueEntry? queue,
        DiagnosticResult? result,
        VisitBillingReadModel.ChargeSettlement settlement)
    {
        var orderStatus = VisitBillingReadModel.Normalize(order.Status);
        var queueStatus = VisitBillingReadModel.Normalize(queue?.Status);
        if (IsResultFinalized(result))
            return VisitTimelineDiagnosticSubStates.ResultReady;

        if (TerminalOrderStatuses.Contains(orderStatus) ||
            queueStatus is "COMPLETED" or "DONE")
        {
            return VisitTimelineDiagnosticSubStates.TechnicalCompleted;
        }

        if (InProgressOrderStatuses.Contains(orderStatus) ||
            queueStatus is "IN_PROGRESS" or "SERVING")
        {
            return VisitTimelineDiagnosticSubStates.InProgress;
        }

        if (queue is not null || order.ConfirmedAt.HasValue)
            return VisitTimelineDiagnosticSubStates.Received;

        if (settlement.Status is VisitJourneyDiagnosticPaymentStatuses.Paid or VisitJourneyDiagnosticPaymentStatuses.Waived)
            return VisitTimelineDiagnosticSubStates.Paid;

        return VisitTimelineDiagnosticSubStates.PaymentPending;
    }

    private static bool IsResultFinalized(DiagnosticResult? result)
    {
        if (result is null)
            return false;

        var status = VisitBillingReadModel.Normalize(result.Status);
        return result.FinalizedAt.HasValue || status is "FINAL" or "FINALIZED" or "COMPLETED" or "VERIFIED";
    }

    private static string BuildPendingResultsNote(
        IReadOnlyList<VisitJourneyPendingResultDto> pendingResults,
        int finalizedCount,
        int orderCount)
    {
        var progress = $"{finalizedCount}/{orderCount} kết quả đã hoàn tất.";
        if (pendingResults.Count == 0)
            return progress;

        var names = string.Join(
            ", ",
            pendingResults
                .Select(p => p.ServiceName)
                .Where(n => !string.IsNullOrWhiteSpace(n))
                .Distinct(StringComparer.OrdinalIgnoreCase));
        return string.IsNullOrWhiteSpace(names)
            ? $"{progress} Còn chờ {pendingResults.Count} kết quả bắt buộc."
            : $"{progress} Còn chờ: {names}.";
    }

    private static string DiagnosticSubStateLabel(string subState) => subState switch
    {
        VisitTimelineDiagnosticSubStates.Paid => "Đã thanh toán",
        VisitTimelineDiagnosticSubStates.Received => "Đã tiếp nhận",
        VisitTimelineDiagnosticSubStates.InProgress => "Đang làm",
        VisitTimelineDiagnosticSubStates.TechnicalCompleted => "Đã xong kỹ thuật",
        VisitTimelineDiagnosticSubStates.ResultReady => "Có kết quả",
        _ => "Chưa thanh toán"
    };

    private static string ResolveExaminationPaymentNote(
        VisitCharge? examCharge,
        VisitBillingReadModel.ChargeSettlement settlement)
    {
        if (examCharge is null)
            return "Không phát sinh phí khám.";

        return settlement.Status switch
        {
            VisitJourneyDiagnosticPaymentStatuses.Paid => "Đã thanh toán phí khám.",
            VisitJourneyDiagnosticPaymentStatuses.Waived => "Miễn phí khám.",
            VisitJourneyDiagnosticPaymentStatuses.Cancelled => "Phí khám đã hủy.",
            VisitJourneyDiagnosticPaymentStatuses.PaymentPending => "Đã tạo mã QR, chờ thanh toán phí khám.",
            _ => "Chưa thanh toán phí khám."
        };
    }

    private static DateTime? ResolveSettlementTime(
        VisitCharge? charge,
        VisitBillingReadModel.ChargeSettlement settlement,
        IReadOnlyList<EffectiveChargeAllocation> effectiveAllocations)
    {
        if (charge is null)
            return null;

        if (settlement.Status is VisitJourneyDiagnosticPaymentStatuses.Paid or
            VisitJourneyDiagnosticPaymentStatuses.PaymentPending)
        {
            var paidAt = effectiveAllocations
                .Where(a => a.VisitChargeId == charge.Id &&
                            VisitBillingReadModel.Normalize(a.Status) == PaymentAllocationStatuses.Paid)
                .Select(a => a.Payment?.PaidAt ?? a.Payment?.CreatedAt)
                .Where(t => t.HasValue)
                .Select(t => t!.Value)
                .DefaultIfEmpty(default)
                .Max();
            if (paidAt != default)
                return paidAt;
        }

        return settlement.Status == VisitJourneyDiagnosticPaymentStatuses.Waived
            ? charge.CreatedAt
            : null;
    }

    private static int? ResolveCurrentPhaseIndex(
        string currentStep,
        IReadOnlyList<TimelinePhaseDraft> phases)
    {
        var code = currentStep switch
        {
            VisitJourneySteps.ExamPaymentPending => VisitTimelinePhases.CheckIn,
            VisitJourneySteps.WaitingConsultation => VisitTimelinePhases.WaitingConsultation,
            VisitJourneySteps.InConsultation => VisitTimelinePhases.FirstConsultation,
            VisitJourneySteps.ClsPaymentPending => VisitTimelinePhases.ClsPayment,
            VisitJourneySteps.ClsInProgress => VisitTimelinePhases.ClsExecution,
            VisitJourneySteps.AwaitingResults => VisitTimelinePhases.ClsResults,
            VisitJourneySteps.ReturnConsultation => VisitTimelinePhases.ReturnConsultation,
            VisitJourneySteps.PrescriptionPaymentPending => VisitTimelinePhases.MedicinePayment,
            VisitJourneySteps.Pharmacy => VisitTimelinePhases.Pharmacy,
            // Đợt 2: vé đóng/qua ngày vẫn thuộc giai đoạn khám/CLS tương ứng.
            VisitJourneySteps.NeedRequeueExam => VisitTimelinePhases.WaitingConsultation,
            VisitJourneySteps.NeedRequeueCls => VisitTimelinePhases.ClsExecution,
            VisitJourneySteps.NeedDoctorReview => VisitTimelinePhases.ClsExecution,
            _ => null
        };
        if (code is null)
            return null;

        var startIndex = -1;
        for (var index = 0; index < phases.Count; index++)
        {
            if (phases[index].Code == code)
            {
                startIndex = index;
                break;
            }
        }

        if (startIndex < 0)
            return null;

        // Current phải là stage applicable đầu tiên CHƯA hoàn tất; stage đã xong không bao giờ CURRENT.
        for (var index = startIndex; index < phases.Count; index++)
        {
            if (!phases[index].IsApplicable || phases[index].CompletedAt.HasValue)
                continue;

            return index;
        }

        return null;
    }

    private static string? FormatRoomLocation(HospitalRoom? room)
        => room is null
            ? null
            : string.IsNullOrWhiteSpace(room.Location)
                ? room.Name
                : $"{room.Name} - {room.Location}";

    private static string? FormatDestination((string? Name, string? RoomCode, string? Location) destination)
        => string.IsNullOrWhiteSpace(destination.Name)
            ? destination.RoomCode
            : string.IsNullOrWhiteSpace(destination.Location)
                ? destination.Name
                : $"{destination.Name} - {destination.Location}";

    private static DateTime? Max(DateTime? first, DateTime? second)
        => first is null
            ? second
            : second is null
                ? first
                : first.Value >= second.Value ? first : second;

    private static DateTime? MaxDateTime(IEnumerable<DateTime?> values)
    {
        var latest = default(DateTime);
        var hasValue = false;
        foreach (var value in values)
        {
            if (!value.HasValue)
                continue;

            if (!hasValue || value.Value > latest)
            {
                latest = value.Value;
                hasValue = true;
            }
        }

        return hasValue ? latest : null;
    }

    private static DateTime? MinDateTime(IEnumerable<DateTime?> values)
    {
        var earliest = default(DateTime);
        var hasValue = false;
        foreach (var value in values)
        {
            if (!value.HasValue)
                continue;

            if (!hasValue || value.Value < earliest)
            {
                earliest = value.Value;
                hasValue = true;
            }
        }

        return hasValue ? earliest : null;
    }

    private sealed record TimelinePhaseDraft(
        string Code,
        string Label,
        bool IsApplicable,
        DateTime? StartedAt,
        DateTime? CompletedAt,
        string? Location,
        string? Note,
        IReadOnlyList<VisitTimelineDiagnosticDto> Diagnostics);
}
