using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Visits.Journey;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.UnitTests.Appointments;

namespace MedFlow.UnitTests.Visits;

public sealed class VisitJourneyServiceTests : IDisposable
{
    private readonly AppointmentReadTestDb.Context _db;

    public VisitJourneyServiceTests()
    {
        _db = AppointmentReadTestDb.CreateSeeded();
    }

    public void Dispose() => _db.Dispose();

    private VisitJourneyService CreateSut()
        => new(
            _db,
            new AppointmentReadTestDb.FixedTimeProvider(AppointmentReadTestDb.DefaultUtcNow));

    [Fact]
    public async Task GetJourneyAsync_AllDiagnosticsCompleted_AwaitingResultsStepComesFromOrdersAndVisitStatus()
    {
        // Data path: visits.status=AWAITING_RESULTS + diagnostic_orders.status=COMPLETED.
        // Không dùng appointment.status (lịch hẹn vẫn có thể CHECKED_IN).
        var visit = AddVisit(901, "VIS-JNY-901", "AWAITING_RESULTS");
        var order = AddOrder(visit.Id, 5, "ORDERED");
        order.Status = "COMPLETED";
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 180_000m, order.Id);
        AddPaidPayment(visit.Id, charge.Id, 180_000m);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal("VIS-JNY-901", journey!.VisitCode);
        Assert.Equal("AWAITING_RESULTS", journey.VisitStatus);
        Assert.Equal(VisitJourneySteps.AwaitingResults, journey.CurrentStep);
        Assert.Empty(journey.PendingDiagnostics);
        Assert.Contains("quay lại", journey.NextAction!.Instruction, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task GetJourneyAsync_UnpaidDiagnosticOrder_ClsPaymentPendingWithRealChargeAmountAndCashierAction()
    {
        // Data path: diagnostic_orders.status=ORDERED + visit_charges(ACTIVE, REQUIRED) chưa có
        // payment_allocations/payments PAID.
        var visit = AddVisit(902, "VIS-JNY-902", "AWAITING_DIAGNOSTIC");
        var point = AddDiagnosticPoint(902);
        var order = AddOrder(visit.Id, 5, "ORDERED", point.Id);
        AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.ClsPaymentPending, journey!.CurrentStep);
        var item = Assert.Single(journey.PendingDiagnostics);
        Assert.Equal("Công thức máu", item.ServiceName);
        Assert.Equal(240_000m, item.Amount);
        Assert.Equal(VisitJourneyDiagnosticPaymentStatuses.Unpaid, item.PaymentStatus);
        Assert.False(item.HasQr);
        Assert.Equal("CLS-205", item.RoomCode);
        Assert.Equal("Tầng 2, Khu A", item.RoomLocation);
        Assert.Equal(VisitJourneyDestinationTypes.Cashier, journey.NextAction!.DestinationType);
    }

    [Fact]
    public async Task GetJourneyAsync_PaidDiagnosticAtDiagnosticQueue_ClsInProgressWithRoomDestination()
    {
        // Data path: visit_charge + payments/PAID (VisitChargeId) + queue_entries(DIAGNOSTIC, WAITING)
        // gắn service point có room.
        var visit = AddVisit(903, "VIS-JNY-903", "AWAITING_DIAGNOSTIC");
        var point = AddDiagnosticPoint(903);
        var order = AddOrder(visit.Id, 5, "IN_PROGRESS", point.Id);
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        AddPaidPayment(visit.Id, charge.Id, 240_000m);
        _db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            DiagnosticOrderId = order.Id,
            QueueDate = new DateOnly(2026, 11, 2),
            QueueNumber = 5,
            QueueType = "DIAGNOSTIC",
            Status = "WAITING",
            ServicePointId = point.Id,
            CurrentServicePointId = point.Id,
        });
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.ClsInProgress, journey!.CurrentStep);
        Assert.Equal(VisitJourneyDiagnosticPaymentStatuses.Paid, journey.PendingDiagnostics[0].PaymentStatus);
        Assert.Equal(VisitJourneyDestinationTypes.DiagnosticRoom, journey.NextAction!.DestinationType);
        Assert.Equal("CLS-205", journey.NextAction.RoomCode);
        Assert.Equal("Tầng 2, Khu A", journey.NextAction.RoomLocation);
    }

    [Fact]
    public async Task GetJourneyAsync_UnpaidDiagnosticWhileDoctorIsConsulting_ConsultationStepWins()
    {
        // Data path: visits.status=IN_CONSULTATION + queue_entries(EXAMINATION, IN_CONSULTATION)
        // + chỉ định vừa tạo chưa thanh toán. Bệnh nhân vẫn đang trong phòng khám.
        var visit = AddVisit(904, "VIS-JNY-904", "IN_CONSULTATION");
        _db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            QueueDate = new DateOnly(2026, 11, 2),
            QueueNumber = 1,
            QueueType = "EXAMINATION",
            Status = "IN_CONSULTATION",
        });
        var order = AddOrder(visit.Id, 5, "ORDERED");
        AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.InConsultation, journey!.CurrentStep);
        Assert.Single(journey.PendingDiagnostics);
    }

    [Fact]
    public async Task GetJourneyAsync_UnpaidMedicinePrescription_PrescriptionPaymentPending()
    {
        // Data path: prescriptions(ISSUED, HOSPITAL_PHARMACY) + visit_charges(MEDICINE, ACTIVE, REQUIRED)
        // chưa có payment PAID. Tiền thuốc thu tại QUẦY NHÀ THUỐC, không phải quầy thu ngân.
        var visit = AddVisit(905, "VIS-JNY-905", "COMPLETED");
        var prescription = AddPrescription(visit.Id, "ISSUED");
        AddPharmacyPoint(950);
        AddCharge(
            visit.Id,
            VisitChargeTypes.Medicine,
            50_000m,
            diagnosticOrderId: null,
            prescriptionId: prescription.Id,
            prescriptionItemId: 9001,
            medicineId: 1);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.PrescriptionPaymentPending, journey!.CurrentStep);
        Assert.Equal(VisitJourneyDestinationTypes.Pharmacy, journey.NextAction!.DestinationType);
        Assert.Equal("Quầy nhà thuốc", journey.NextAction.DestinationName);
        Assert.Equal("Tầng 1, Khu Dược", journey.NextAction.RoomLocation);
        Assert.Contains("quầy nhà thuốc Tầng 1, Khu Dược", journey.NextAction.Instruction);
        Assert.DoesNotContain("quầy thu ngân", journey.NextAction.Instruction, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task GetJourneyAsync_UnpaidMedicinePrescription_WithoutPharmacyPoint_StillTargetsPharmacyCounter()
    {
        var visit = AddVisit(914, "VIS-JNY-914", "COMPLETED");
        var prescription = AddPrescription(visit.Id, "ISSUED");
        AddCharge(
            visit.Id,
            VisitChargeTypes.Medicine,
            50_000m,
            diagnosticOrderId: null,
            prescriptionId: prescription.Id,
            prescriptionItemId: 9003,
            medicineId: 1);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.PrescriptionPaymentPending, journey!.CurrentStep);
        Assert.Equal(VisitJourneyDestinationTypes.Pharmacy, journey.NextAction!.DestinationType);
        Assert.Equal("Quầy nhà thuốc", journey.NextAction.DestinationName);
        Assert.Null(journey.NextAction.RoomLocation);
        Assert.Equal(
            "Vui lòng đến quầy nhà thuốc để thanh toán tiền thuốc.",
            journey.NextAction.Instruction);
    }

    [Fact]
    public async Task GetJourneyAsync_PaidHospitalPharmacyPrescription_PharmacyStep()
    {
        // Data path: prescriptions(ISSUED, HOSPITAL_PHARMACY) + medicine charge PAID
        // + medication_dispenses chưa DISPENSED.
        var visit = AddVisit(906, "VIS-JNY-906", "COMPLETED");
        var prescription = AddPrescription(visit.Id, "ISSUED");
        var charge = AddCharge(
            visit.Id,
            VisitChargeTypes.Medicine,
            50_000m,
            diagnosticOrderId: null,
            prescriptionId: prescription.Id,
            prescriptionItemId: 9002,
            medicineId: 1);
        AddPaidPayment(visit.Id, charge.Id, 50_000m);
        _db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            PrescriptionId = prescription.Id,
            QueueDate = new DateOnly(2026, 11, 2),
            QueueNumber = 9,
            QueueType = "PHARMACY",
            Status = "WAITING",
            ServicePointId = 1,
        });
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.Pharmacy, journey!.CurrentStep);
        Assert.Equal(VisitJourneyDestinationTypes.Pharmacy, journey.NextAction!.DestinationType);
    }

    [Fact]
    public async Task GetJourneyAsync_CompletedVisitWithoutPrescription_Completed()
    {
        var visit = AddVisit(907, "VIS-JNY-907", "COMPLETED");
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.Completed, journey!.CurrentStep);
        Assert.Null(journey.NextAction);
        Assert.Null(journey.Prescription);
        Assert.Null(journey.Pharmacy);
        Assert.Null(journey.PharmacyCounter);
        Assert.Empty(journey.UnpricedItems!);

        var timeline = await CreateSut().GetTimelineAsync(visit);
        Assert.Equal(VisitTimelinePhases.Completed, timeline.CurrentStageCode);
        Assert.Equal(
            VisitTimelineStates.Done,
            timeline.Stages.Single(p => p.Code == VisitTimelinePhases.Completed).State);
        Assert.DoesNotContain(timeline.Stages, p => p.State == VisitTimelineStates.Current);
    }

    [Fact]
    public async Task GetJourneyAsync_CheckedInWithoutFurtherData_WaitingConsultation()
    {
        var visit = AddVisit(908, "VIS-JNY-908", "CHECKED_IN");
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.WaitingConsultation, journey!.CurrentStep);
        Assert.Equal(VisitJourneyDestinationTypes.ExaminationRoom, journey.NextAction!.DestinationType);
    }


    [Fact]
    public async Task GetJourneyAsync_CheckedInWithUnpaidExaminationFee_ShowsCheckInPaymentStepWithAmount()
    {
        var visit = AddVisit(940, "VIS-JNY-940", "CHECKED_IN");
        AddCharge(visit.Id, VisitChargeTypes.Examination, 200_000m, diagnosticOrderId: null);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.ExamPaymentPending, journey!.CurrentStep);
        Assert.Equal("CHỜ THANH TOÁN PHÍ KHÁM", journey.StatusLabel);
        Assert.Equal(VisitJourneyDestinationTypes.Reception, journey.NextAction!.DestinationType);
        Assert.Contains("Thanh toán phí khám", journey.NextAction.Instruction, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("200.000 VNĐ", journey.NextAction.Instruction, StringComparison.Ordinal);
        Assert.Null(journey.QueuePosition);
    }

    [Fact]
    public async Task GetJourneyAsync_CheckedInWithWaivedExaminationFee_WaitsForConsultation()
    {
        var visit = AddVisit(941, "VIS-JNY-941", "CHECKED_IN");
        var charge = AddCharge(visit.Id, VisitChargeTypes.Examination, 200_000m, diagnosticOrderId: null);
        charge.PaymentRequirement = "WAIVED";
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.WaitingConsultation, journey!.CurrentStep);
    }

    [Fact]
    public async Task GetJourneyAsync_CheckedInWithPaidExaminationFee_WaitsForConsultation()
    {
        var visit = AddVisit(942, "VIS-JNY-942", "CHECKED_IN");
        var charge = AddCharge(visit.Id, VisitChargeTypes.Examination, 200_000m, diagnosticOrderId: null);
        AddPaidPayment(visit.Id, charge.Id, 200_000m);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.WaitingConsultation, journey!.CurrentStep);
    }

    [Fact]
    public async Task GetJourneyAsync_ActivePendingQr_StaysClsPaymentPendingAndMarksHasQr()
    {
        // Data path: visit_charges(DIAGNOSTIC) + payments(PENDING, VIETQR) còn hạn 15 phút.
        var visit = AddVisit(909, "VIS-JNY-909", "AWAITING_DIAGNOSTIC");
        var order = AddOrder(visit.Id, 5, "ORDERED");
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        AddPendingQrPayment(visit.Id, charge.Id, 240_000m);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.ClsPaymentPending, journey!.CurrentStep);
        Assert.Equal(VisitJourneyDiagnosticPaymentStatuses.PaymentPending, journey.PendingDiagnostics[0].PaymentStatus);
        Assert.True(journey.PendingDiagnostics[0].HasQr);
        Assert.Equal(VisitJourneyDestinationTypes.Cashier, journey.NextAction!.DestinationType);
    }

    [Fact]
    public async Task GetTimelineAsync_ClsInProgress_PhaseOrderAndRealSubState()
    {
        var visit = AddVisit(910, "VIS-JNY-910", "AWAITING_DIAGNOSTIC");
        visit.CheckedInAt = new DateTime(2026, 11, 2, 7, 30, 0);
        var point = AddDiagnosticPoint(910);
        var order = AddOrder(visit.Id, 5, "IN_PROGRESS", point.Id);
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        AddPaidPayment(visit.Id, charge.Id, 240_000m);
        _db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            DiagnosticOrderId = order.Id,
            QueueDate = new DateOnly(2026, 11, 2),
            QueueNumber = 5,
            QueueType = "DIAGNOSTIC",
            Status = "WAITING",
            ServicePointId = point.Id,
            CurrentServicePointId = point.Id,
            ArrivedAt = new DateTime(2026, 11, 2, 8, 15, 0),
        });
        await _db.SaveChangesAsync();

        var timeline = await CreateSut().GetTimelineAsync(visit);

        Assert.Equal(VisitTimelinePhases.ClsExecution, timeline.CurrentStageCode);
        Assert.Equal(
            [
                VisitTimelinePhases.Booked,
                VisitTimelinePhases.CheckIn,
                VisitTimelinePhases.WaitingConsultation,
                VisitTimelinePhases.FirstConsultation,
                VisitTimelinePhases.ClsPayment,
                VisitTimelinePhases.ClsExecution,
                VisitTimelinePhases.ClsResults,
                VisitTimelinePhases.ReturnConsultation,
                VisitTimelinePhases.Conclusion,
                VisitTimelinePhases.MedicinePayment,
                VisitTimelinePhases.Pharmacy,
                VisitTimelinePhases.Completed
            ],
            timeline.Stages.Select(p => p.Code));

        var clsPayment = timeline.Stages.Single(p => p.Code == VisitTimelinePhases.ClsPayment);
        Assert.Equal(VisitTimelineStates.Done, clsPayment.State);
        Assert.Equal(new DateTime(2026, 11, 2, 8, 10, 0), clsPayment.CompletedAt);

        var execution = timeline.Stages.Single(p => p.Code == VisitTimelinePhases.ClsExecution);
        Assert.Equal(VisitTimelineStates.Current, execution.State);
        var item = Assert.Single(execution.Diagnostics);
        Assert.Equal(order.Id, item.OrderId);
        Assert.Equal(VisitTimelineDiagnosticSubStates.InProgress, item.SubState);
        Assert.Equal("Đang làm", item.SubStateLabel);
        Assert.Equal("Phòng Cận lâm sàng 205", item.RoomName);
        Assert.Equal("Tầng 2, Khu A", item.RoomLocation);
        Assert.Equal(new DateTime(2026, 11, 2, 8, 15, 0), item.StartedAt);

        Assert.Equal(
            VisitTimelineStates.Skipped,
            timeline.Stages.Single(p => p.Code == VisitTimelinePhases.MedicinePayment).State);
        Assert.Equal(
            VisitTimelineStates.Skipped,
            timeline.Stages.Single(p => p.Code == VisitTimelinePhases.Pharmacy).State);
        Assert.DoesNotContain(timeline.Stages, p => p.Code == VisitTimelinePhases.FollowUp);
    }

    [Fact]
    public async Task GetTimelineAsync_NoClsNoPrescription_ClsAndMedicinePhasesSkipped()
    {
        var visit = AddVisit(911, "VIS-JNY-911", "CHECKED_IN");
        visit.CheckedInAt = new DateTime(2026, 11, 2, 7, 30, 0);
        await _db.SaveChangesAsync();

        var timeline = await CreateSut().GetTimelineAsync(visit);

        Assert.Equal(VisitTimelinePhases.WaitingConsultation, timeline.CurrentStageCode);
        Assert.Equal(
            VisitTimelineStates.Current,
            timeline.Stages.Single(p => p.Code == VisitTimelinePhases.WaitingConsultation).State);
        Assert.Equal(
            VisitTimelineStates.Skipped,
            timeline.Stages.Single(p => p.Code == VisitTimelinePhases.Booked).State);
        Assert.All(
            timeline.Stages.Where(p => p.Code is
                VisitTimelinePhases.ClsPayment or
                VisitTimelinePhases.ClsExecution or
                VisitTimelinePhases.ClsResults or
                VisitTimelinePhases.ReturnConsultation or
                VisitTimelinePhases.MedicinePayment or
                VisitTimelinePhases.Pharmacy),
            p => Assert.Equal(VisitTimelineStates.Skipped, p.State));
    }

    [Fact]
    public async Task GetJourneyAsync_UndecidedOptionalOrder_IsStillPendingDiagnostic()
    {
        // DIA-202612-1097 thực tế có selection_status=UNDECIDED nhưng vẫn là chỉ định bệnh nhân
        // phải xử lý; filter cũ bỏ sót khỏi pendingDiagnostics.
        var visit = AddVisit(912, "VIS-JNY-912", "AWAITING_DIAGNOSTIC");
        var order = AddOrder(visit.Id, 5, "ORDERED");
        order.SelectionStatus = DiagnosticSelectionStatuses.Undecided;
        AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 80_000m, order.Id);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.ClsPaymentPending, journey!.CurrentStep);
        var pending = Assert.Single(journey.PendingDiagnostics);
        Assert.Equal(order.Id, pending.OrderId);
        Assert.Equal(VisitJourneyDiagnosticPaymentStatuses.Unpaid, pending.PaymentStatus);
    }

    [Fact]
    public async Task GetJourneyAsync_DeclinedOptionalOrder_IsNotPendingDiagnostic()
    {
        var visit = AddVisit(913, "VIS-JNY-913", "CHECKED_IN");
        var order = AddOrder(visit.Id, 5, "ORDERED");
        order.SelectionStatus = DiagnosticSelectionStatuses.Declined;
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Empty(journey!.PendingDiagnostics);
    }

    [Fact]
    public async Task GetJourneyAsync_AwaitingResults_ExposesUnfinalizedPendingResultsWithTimelineNote()
    {
        var visit = AddVisit(914, "VIS-JNY-914", "AWAITING_RESULTS");
        var order = AddOrder(visit.Id, 5, "COMPLETED");
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.AwaitingResults, journey!.CurrentStep);
        var pending = Assert.Single(journey.PendingResults);
        Assert.Equal(order.Id, pending.OrderId);
        Assert.Equal("Công thức máu", pending.ServiceName);
        Assert.Equal("NONE", pending.ResultStatus);
        Assert.False(pending.IsFinalized);
        Assert.Null(journey.ReturnQueue);
        Assert.Contains("chờ kết quả", journey.NextAction!.Instruction, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("quay lại", journey.NextAction.Instruction, StringComparison.OrdinalIgnoreCase);

        var timeline = await CreateSut().GetTimelineAsync(visit);
        var waitingResult = timeline.Stages.Single(p => p.Code == VisitTimelinePhases.ClsResults);
        Assert.Contains("Còn chờ", waitingResult.Note);
        Assert.Contains("Công thức máu", waitingResult.Note);
    }

    [Fact]
    public async Task GetJourneyAsync_AllRequiredResultsFinalizedWithoutReturnQueue_AsksReceptionToCreateReturnTicket()
    {
        var visit = AddVisit(915, "VIS-JNY-915", "AWAITING_RESULTS");
        var order = AddOrder(visit.Id, 5, "COMPLETED");
        await _db.SaveChangesAsync();
        _db.DiagnosticResults.Add(new DiagnosticResult
        {
            DiagnosticOrderId = order.Id,
            Status = "FINALIZED",
            FinalizedAt = new DateTime(2026, 11, 2, 9, 0, 0),
        });
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.ReturnConsultation, journey!.CurrentStep);
        Assert.Equal("ĐÃ CÓ KẾT QUẢ - CHỜ QUAY LẠI BÁC SĨ", journey.StatusLabel);
        Assert.Empty(journey.PendingResults);
        Assert.Null(journey.ReturnQueue);
        Assert.Equal(VisitJourneyDestinationTypes.Reception, journey.NextAction!.DestinationType);
        Assert.Contains("Đã đủ kết quả", journey.NextAction.Instruction, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("lễ tân", journey.NextAction.Instruction, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("quay lại", journey.NextAction.Instruction, StringComparison.OrdinalIgnoreCase);

        var timeline = await CreateSut().GetTimelineAsync(visit);
        Assert.Equal(VisitTimelinePhases.ReturnConsultation, timeline.CurrentStageCode);

        var waitingResult = timeline.Stages.Single(p => p.Code == VisitTimelinePhases.ClsResults);
        Assert.Equal(VisitTimelineStates.Done, waitingResult.State);
        Assert.NotNull(waitingResult.CompletedAt);

        var returnStage = timeline.Stages.Single(p => p.Code == VisitTimelinePhases.ReturnConsultation);
        Assert.Equal(VisitTimelineStates.Current, returnStage.State);

        var conclusion = timeline.Stages.Single(p => p.Code == VisitTimelinePhases.Conclusion);
        Assert.Equal(VisitTimelineStates.Upcoming, conclusion.State);
        Assert.Null(conclusion.StartedAt);
        Assert.Null(conclusion.CompletedAt);

        Assert.DoesNotContain(
            timeline.Stages,
            p => p.State == VisitTimelineStates.Current && p.CompletedAt.HasValue);
    }

    [Fact]
    public async Task GetJourneyAsync_ActiveReturnConsultationQueue_ExposesReturnQueueWithRoom()
    {
        var visit = AddVisit(916, "VIS-JNY-916", "RETURN_CONSULTATION");
        var order = AddOrder(visit.Id, 5, "COMPLETED");
        await _db.SaveChangesAsync();
        _db.DiagnosticResults.Add(new DiagnosticResult
        {
            DiagnosticOrderId = order.Id,
            Status = "VERIFIED",
            FinalizedAt = new DateTime(2026, 11, 2, 9, 0, 0),
        });
        await _db.SaveChangesAsync();
        var point = AddDiagnosticPoint(916);
        var queue = new QueueEntry
        {
            VisitId = visit.Id,
            QueueDate = new DateOnly(2026, 11, 2),
            QueueNumber = 7,
            QueueType = "RETURN_CONSULTATION",
            Status = "WAITING",
            ServicePointId = point.Id,
            CurrentServicePointId = point.Id,
            PresenceStatus = "PRESENT",
            PresenceConfirmedAt = new DateTime(2026, 11, 2, 8, 55, 0),
        };
        _db.QueueEntries.Add(queue);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.ReturnConsultation, journey!.CurrentStep);
        Assert.Equal("ĐÃ CÓ KẾT QUẢ - CHỜ QUAY LẠI BÁC SĨ", journey.StatusLabel);
        Assert.Contains("STT R007", journey.NextAction!.Instruction, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("chờ gọi", journey.NextAction.Instruction, StringComparison.OrdinalIgnoreCase);
        Assert.NotNull(journey.ReturnQueue);
        Assert.True(journey.ReturnQueue!.PresenceConfirmed);
        Assert.Equal("R007", journey.ReturnQueue.TicketNo);
        Assert.Equal("WAITING", journey.ReturnQueue.Status);
        Assert.Equal("Phòng Cận lâm sàng 205", journey.ReturnQueue.RoomName);
        Assert.Equal("Tầng 2, Khu A", journey.ReturnQueue.RoomLocation);
        Assert.Equal(queue.Id, journey.ReturnQueue.QueueEntryId);
    }

    [Fact]
    public async Task GetJourneyAsync_QueuePosition_CountsWaitingAheadAtSameServicePointAndDate()
    {
        var queueDate = new DateOnly(2026, 11, 2);
        var point = AddDiagnosticPoint(930);
        var first = AddVisit(930, "VIS-JNY-930", "WAITING");
        var middle = AddVisit(931, "VIS-JNY-931", "WAITING");
        var last = AddVisit(932, "VIS-JNY-932", "WAITING");
        _db.QueueEntries.AddRange(
            AddExaminationQueueEntry(first.Id, point.Id, queueDate, 1, new DateTime(2026, 11, 2, 8, 0, 0)),
            AddExaminationQueueEntry(middle.Id, point.Id, queueDate, 2, new DateTime(2026, 11, 2, 8, 10, 0)),
            AddExaminationQueueEntry(last.Id, point.Id, queueDate, 3, new DateTime(2026, 11, 2, 8, 20, 0)));
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(middle);

        Assert.NotNull(journey);
        Assert.NotNull(journey!.QueuePosition);
        Assert.Equal(1, journey.QueuePosition!.WaitingAhead);
        Assert.Equal("A002", journey.QueuePosition.TicketNo);
        Assert.Equal("WAITING", journey.QueuePosition.Status);
        Assert.Equal(point.Id, journey.QueuePosition.ServicePointId);
        Assert.Equal("Phòng Cận lâm sàng 205", journey.QueuePosition.RoomName);
        Assert.Equal("Tầng 2, Khu A", journey.QueuePosition.RoomLocation);

        var noQueueVisit = AddVisit(933, "VIS-JNY-933", "CHECKED_IN");
        await _db.SaveChangesAsync();
        var noQueueJourney = await CreateSut().GetJourneyAsync(noQueueVisit);
        Assert.NotNull(noQueueJourney);
        Assert.Null(noQueueJourney!.QueuePosition);
    }

    [Fact]
    public async Task GetJourneyAsync_PendingDiagnostic_ExposesFastingUnpaidTotalAndSlipUrl()
    {
        var visit = AddVisit(940, "VIS-JNY-940", "AWAITING_DIAGNOSTIC");
        _db.Services.Single(s => s.Id == 5).RequiresFasting = true;
        var point = AddDiagnosticPoint(940);
        var order = AddOrder(visit.Id, 5, "ORDERED", point.Id);
        AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 120_000m, order.Id);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        var item = Assert.Single(journey!.PendingDiagnostics);
        Assert.True(item.RequiresFasting);
        Assert.Equal(120_000m, item.TotalAmount);
        Assert.Equal(
            "/api/v1/visits/VIS-JNY-940/diagnostic-request-slip",
            item.SlipUrl);
    }

    [Fact]
    public async Task GetJourneyAsync_PendingResults_ExposeRoomAndNullExpectedAt()
    {
        var visit = AddVisit(941, "VIS-JNY-941", "AWAITING_RESULTS");
        var point = AddDiagnosticPoint(941);
        AddOrder(visit.Id, 5, "COMPLETED", point.Id);
        var notPerformedVisit = AddVisit(942, "VIS-JNY-942", "AWAITING_DIAGNOSTIC");
        AddOrder(notPerformedVisit.Id, 5, "ORDERED");
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);
        var notPerformedJourney = await CreateSut().GetJourneyAsync(notPerformedVisit);

        Assert.NotNull(journey);
        var pending = Assert.Single(journey!.PendingResults!);
        Assert.Equal("Công thức máu", pending.ServiceName);
        Assert.False(pending.IsFinalized);
        Assert.Null(pending.ExpectedAt);
        Assert.Equal("Phòng Cận lâm sàng 205", pending.RoomName);
        Assert.Equal("Tầng 2, Khu A", pending.RoomLocation);

        Assert.NotNull(notPerformedJourney);
        var notPerformedPending = Assert.Single(notPerformedJourney!.PendingResults!);
        Assert.Null(notPerformedPending.RoomName);
        Assert.Null(notPerformedPending.RoomLocation);
        Assert.Null(notPerformedPending.ExpectedAt);
    }

    [Fact]
    public async Task GetJourneyAsync_ReturnScheduleAndMedicalRecord_ExposeFollowUpAndRecordId()
    {
        var visit = AddVisit(943, "VIS-JNY-943", "COMPLETED");
        visit.AssignedDoctorId = 1;
        var scheduledReturnAt = new DateTime(2026, 11, 10, 9, 0, 0);
        _db.VisitReturnSchedules.Add(new VisitReturnSchedule
        {
            Id = 943,
            HospitalId = 1,
            VisitId = visit.Id,
            ScheduleCode = "VRS-943",
            ExpectedResultAt = scheduledReturnAt.AddDays(-1),
            ScheduledReturnAt = scheduledReturnAt,
            Status = VisitReturnScheduleStatuses.Scheduled,
            CreatedAt = new DateTime(2026, 11, 2, 9, 0, 0),
        });
        _db.MedicalRecords.Add(new MedicalRecord
        {
            Id = 943,
            VisitId = visit.Id,
            Status = "FINALIZED",
            FinalizedAt = new DateTime(2026, 11, 2, 9, 30, 0),
        });
        var noFollowUpVisit = AddVisit(944, "VIS-JNY-944", "COMPLETED");
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);
        var noFollowUpJourney = await CreateSut().GetJourneyAsync(noFollowUpVisit);

        Assert.NotNull(journey);
        Assert.NotNull(journey!.FollowUp);
        Assert.Equal("2026-11-10", journey.FollowUp!.Date);
        Assert.Equal("BS.CKI Nguyễn Minh Đức", journey.FollowUp.DoctorName);
        Assert.Equal("/booking", journey.FollowUp.BookingUrl);
        Assert.Equal(943, journey.MedicalRecordId);

        Assert.NotNull(noFollowUpJourney);
        Assert.Null(noFollowUpJourney!.FollowUp);
        Assert.Null(noFollowUpJourney.MedicalRecordId);
    }

    [Fact]
    public async Task GetJourneyAsync_PricedPrescription_ReturnsLineTotalsPaymentAndReadyPharmacy()
    {
        // Data path: prescription_items + medicine + MEDICINE charge có giá + payment PAID
        // + medication_dispenses PREPARED + queue_entries PHARMACY.
        var visit = AddVisit(920, "VIS-JNY-920", "COMPLETED");
        var prescription = AddPrescription(visit.Id, "ISSUED");
        var medicine = AddMedicine(92, "Paracetamol 500mg");
        AddPrescriptionItem(
            9201,
            prescription.Id,
            medicine.Id,
            quantity: 2m,
            singleDoseQuantity: 1m,
            singleDoseUnit: "viên",
            frequency: "2 lần/ngày",
            durationDays: 5,
            instructions: "Uống sau ăn");
        var charge = AddCharge(
            visit.Id,
            VisitChargeTypes.Medicine,
            40_000m,
            diagnosticOrderId: null,
            prescriptionId: prescription.Id,
            prescriptionItemId: 9201,
            medicineId: medicine.Id);
        AddPaidPayment(visit.Id, charge.Id, 40_000m);
        _db.MedicationDispenses.Add(new MedicationDispense
        {
            PrescriptionId = prescription.Id,
            Status = "PREPARED",
            PreparedAt = new DateTime(2026, 11, 2, 8, 40, 0),
        });
        _db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            PrescriptionId = prescription.Id,
            QueueDate = new DateOnly(2026, 11, 2),
            QueueNumber = 9,
            QueueType = "PHARMACY",
            Status = "WAITING",
            ServicePointId = 920,
        });
        AddPharmacyPointForJourneyFields(920);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        var rx = Assert.IsType<VisitJourneyPrescriptionDto>(journey!.Prescription);
        Assert.Equal(prescription.Id, rx.PrescriptionId);
        var item = Assert.Single(rx.Items);
        Assert.Equal("Paracetamol 500mg", item.MedicineName);
        Assert.Equal("1 viên, 2 lần/ngày, 5 ngày", item.Dose);
        Assert.Equal("Uống sau ăn", item.Usage);
        Assert.Equal(2m, item.Quantity);
        Assert.Equal(40_000m, item.LineTotal);
        Assert.Equal(40_000m, rx.TotalAmount);
        Assert.Equal(40_000m, rx.PaidAmount);
        Assert.Equal(0m, rx.OutstandingAmount);
        Assert.False(rx.PaymentPending);
        Assert.True(rx.CanDeclinePickup);

        var pharmacy = Assert.IsType<VisitJourneyPharmacyDto>(journey.Pharmacy);
        Assert.Equal("P009", pharmacy.TicketNo);
        Assert.Equal(VisitJourneyPharmacyStates.Ready, pharmacy.State);
        Assert.Equal("WAITING", pharmacy.QueueStatus);
        Assert.Equal("Nhà thuốc bệnh viện", pharmacy.Counter!.Name);
        Assert.Equal("Tầng 1", pharmacy.Counter.Floor);
        Assert.Equal("Khu A", pharmacy.Counter.Zone);
        Assert.Empty(journey.UnpricedItems!);
    }

    [Fact]
    public async Task GetJourneyAsync_PrescriptionItemWithoutCharge_ReportsUnpricedItemAndWaitingPayment()
    {
        var visit = AddVisit(921, "VIS-JNY-921", "COMPLETED");
        var prescription = AddPrescription(visit.Id, "ISSUED");
        var medicine = AddMedicine(93, "Thuốc chưa có giá");
        AddPrescriptionItem(9211, prescription.Id, medicine.Id, quantity: 3m);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        var rx = Assert.IsType<VisitJourneyPrescriptionDto>(journey!.Prescription);
        Assert.Null(Assert.Single(rx.Items).LineTotal);
        Assert.Equal(0m, rx.TotalAmount);
        Assert.Equal(0m, rx.OutstandingAmount);
        Assert.True(rx.PaymentPending);
        Assert.True(rx.CanDeclinePickup);

        var unpriced = Assert.Single(journey.UnpricedItems!);
        Assert.Equal("Thuốc chưa có giá", unpriced.MedicineName);
        Assert.Equal(VisitJourneyPharmacyStates.WaitingPayment, journey.Pharmacy!.State);
        Assert.Null(journey.Pharmacy.Counter);
    }

    [Fact]
    public async Task GetJourneyAsync_DispensedPrescription_PharmacyStateDispensedAndPickupClosed()
    {
        var visit = AddVisit(922, "VIS-JNY-922", "COMPLETED");
        var prescription = AddPrescription(visit.Id, "DISPENSED");
        var medicine = AddMedicine(94, "Amoxicillin 500mg");
        AddPrescriptionItem(9221, prescription.Id, medicine.Id, quantity: 1m);
        var charge = AddCharge(
            visit.Id,
            VisitChargeTypes.Medicine,
            30_000m,
            diagnosticOrderId: null,
            prescriptionId: prescription.Id,
            prescriptionItemId: 9221,
            medicineId: medicine.Id);
        AddPaidPayment(visit.Id, charge.Id, 30_000m);
        _db.MedicationDispenses.Add(new MedicationDispense
        {
            PrescriptionId = prescription.Id,
            Status = "DISPENSED",
            DispensedAt = new DateTime(2026, 11, 2, 9, 0, 0),
        });
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneyPharmacyStates.Dispensed, journey!.Pharmacy!.State);
        Assert.False(journey.Prescription!.CanDeclinePickup);
        Assert.False(journey.Prescription.PaymentPending);
    }

    [Fact]
    public async Task GetJourneyAsync_UnpaidExamination_ReturnsPaymentExamStageWithQr()
    {
        var visit = AddVisit(930, "VIS-JNY-930", "CHECKED_IN");
        AddCharge(visit.Id, VisitChargeTypes.Examination, 150_000m, diagnosticOrderId: null);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        var payment = Assert.IsType<VisitJourneyPaymentDto>(journey!.Payment);
        Assert.Equal(VisitJourneyPaymentStages.Examination, payment.Stage);
        var charge = Assert.Single(payment.Charges);
        Assert.Equal(VisitChargeTypes.Examination, charge.ChargeType);
        Assert.Equal(150_000m, charge.Amount);
        Assert.Equal(0m, charge.PaidAmount);
        Assert.Equal(150_000m, charge.OutstandingAmount);
        Assert.Equal(VisitJourneyPaymentStatuses.Unpaid, charge.Status);
        Assert.True(charge.CanPayByQr);
        Assert.Equal(150_000m, payment.TotalAmount);
        Assert.Equal(0m, payment.PaidAmount);
        Assert.Equal(150_000m, payment.OutstandingAmount);
        Assert.True(payment.QrAvailable);
        Assert.Equal($"/api/v1/visits/{journey.VisitCode}/payments/qr", payment.QrEndpoint);
        Assert.Null(payment.Reason);
    }

    [Fact]
    public async Task GetJourneyAsync_OneOfTwoClsPaid_OutstandingOnlyRemainingChargeAndQrAvailable()
    {
        var visit = AddVisit(931, "VIS-JNY-931", "AWAITING_DIAGNOSTIC");
        var paidOrder = AddOrder(visit.Id, 5, "ORDERED");
        var unpaidOrder = AddOrder(visit.Id, 5, "ORDERED");
        var paidCharge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 120_000m, paidOrder.Id);
        var unpaidCharge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 80_000m, unpaidOrder.Id);
        AddPaidPayment(visit.Id, paidCharge.Id, 120_000m);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        var payment = Assert.IsType<VisitJourneyPaymentDto>(journey!.Payment);
        Assert.Equal(VisitJourneyPaymentStages.Diagnostic, payment.Stage);
        var charge = Assert.Single(payment.Charges);
        Assert.Equal(unpaidCharge.Id, charge.ChargeId);
        Assert.Equal(80_000m, charge.OutstandingAmount);
        Assert.Equal(80_000m, payment.OutstandingAmount);
        Assert.True(payment.QrAvailable);
        Assert.True(charge.CanPayByQr);
        Assert.Null(payment.Reason);
    }

    [Fact]
    public async Task GetJourneyAsync_AllChargesPaid_PaymentIsNull()
    {
        var visit = AddVisit(932, "VIS-JNY-932", "AWAITING_RESULTS");
        var order = AddOrder(visit.Id, 5, "COMPLETED");
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 180_000m, order.Id);
        AddPaidPayment(visit.Id, charge.Id, 180_000m);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Null(journey!.Payment);
    }

    [Fact]
    public async Task GetJourneyAsync_UnpricedMedicine_QrUnavailableWithReason()
    {
        var visit = AddVisit(933, "VIS-JNY-933", "COMPLETED");
        var prescription = AddPrescription(visit.Id, "ISSUED");
        var medicine = AddMedicine(95, "Thuốc thiếu giá");
        AddPrescriptionItem(9331, prescription.Id, medicine.Id, quantity: 2m);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        var payment = Assert.IsType<VisitJourneyPaymentDto>(journey!.Payment);
        Assert.Equal(VisitJourneyPaymentStages.Medicine, payment.Stage);
        Assert.Empty(payment.Charges);
        Assert.Equal(0m, payment.OutstandingAmount);
        Assert.False(payment.QrAvailable);
        Assert.Contains("giá thuốc", payment.Reason, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task GetJourneyAsync_PricedMedicineUnpaid_CounterOnlyQrUnavailableWithReason()
    {
        var visit = AddVisit(934, "VIS-JNY-934", "COMPLETED");
        var prescription = AddPrescription(visit.Id, "ISSUED");
        var medicine = AddMedicine(96, "Paracetamol 500mg");
        AddPrescriptionItem(9341, prescription.Id, medicine.Id, quantity: 2m);
        var charge = AddCharge(
            visit.Id,
            VisitChargeTypes.Medicine,
            50_000m,
            diagnosticOrderId: null,
            prescriptionId: prescription.Id,
            prescriptionItemId: 9341,
            medicineId: medicine.Id);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        var payment = Assert.IsType<VisitJourneyPaymentDto>(journey!.Payment);
        Assert.Equal(VisitJourneyPaymentStages.Medicine, payment.Stage);
        var chargeDto = Assert.Single(payment.Charges);
        Assert.Equal(charge.Id, chargeDto.ChargeId);
        Assert.Equal(50_000m, chargeDto.OutstandingAmount);
        Assert.False(chargeDto.CanPayByQr);
        Assert.False(payment.QrAvailable);
        Assert.Contains("quầy thuốc", payment.Reason, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task GetJourneyAsync_ActivePendingQr_StatusPaymentPendingAndQrAvailable()
    {
        var visit = AddVisit(935, "VIS-JNY-935", "CHECKED_IN");
        var charge = AddCharge(visit.Id, VisitChargeTypes.Examination, 150_000m, diagnosticOrderId: null);
        AddPendingQrPayment(visit.Id, charge.Id, 150_000m);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        var payment = Assert.IsType<VisitJourneyPaymentDto>(journey!.Payment);
        var chargeDto = Assert.Single(payment.Charges);
        Assert.Equal(VisitJourneyPaymentStatuses.PaymentPending, chargeDto.Status);
        Assert.True(chargeDto.CanPayByQr);
        Assert.True(payment.QrAvailable);
        Assert.Equal(150_000m, payment.OutstandingAmount);
    }

    [Fact]
    public async Task GetJourneyAsync_TwoDiagnosticTicketsAcrossTwoDays_ReadsNewestTodayTicket()
    {
        // #1005: chỉ định có vé ngày cũ đã đóng (DEFERRED) + vé resume hôm nay — journey phải đọc vé mới.
        // "Hôm nay" của suite là 2026-11-02 (DefaultUtcNow 01:00 UTC = 08:00 Việt Nam).
        var today = new DateOnly(2026, 11, 2);
        var yesterday = today.AddDays(-1);
        var visit = AddVisit(950, "VIS-JNY-950", "AWAITING_DIAGNOSTIC");
        var point = AddDiagnosticPoint(950);
        var order = AddOrder(visit.Id, 5, "CONFIRMED", point.Id);
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        AddPaidPayment(visit.Id, charge.Id, 240_000m);

        var staleTicket = new QueueEntry
        {
            VisitId = visit.Id,
            DiagnosticOrderId = order.Id,
            QueueDate = yesterday,
            QueueNumber = 3,
            QueueType = "DIAGNOSTIC",
            Status = "DEFERRED",
            PresenceStatus = "LEFT",
            ServicePointId = point.Id,
            CurrentServicePointId = point.Id,
            CompletedAt = new DateTime(2026, 11, 1, 23, 59, 0),
        };
        _db.QueueEntries.Add(staleTicket);
        await _db.SaveChangesAsync();

        var resumeTicket = new QueueEntry
        {
            VisitId = visit.Id,
            DiagnosticOrderId = order.Id,
            QueueDate = today,
            QueueNumber = 9,
            QueueType = "DIAGNOSTIC",
            Status = "WAITING",
            PresenceStatus = "PRESENT",
            ServicePointId = point.Id,
            CurrentServicePointId = point.Id,
        };
        _db.QueueEntries.Add(resumeTicket);
        await _db.SaveChangesAsync();

        // order.QueueEntryId trỏ vé cũ — journey vẫn phải ưu tiên vé hôm nay.
        order.QueueEntryId = staleTicket.Id;
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        var item = Assert.Single(journey!.PendingDiagnostics);
        Assert.Equal(resumeTicket.Id, item.QueueEntryId);
        Assert.Equal("C009", item.TicketNo);
        Assert.Equal("WAITING", item.QueueStatus);
    }

    [Fact]
    public async Task GetJourneyAsync_OnlyStaleYesterdayTicket_PicksMostRecentByQueueDateThenId()
    {
        // #1005 nhánh dự phòng: không còn vé hiệu lực hôm nay -> chọn vé mới nhất theo (QueueDate, Id).
        var today = new DateOnly(2026, 11, 2);
        var visit = AddVisit(951, "VIS-JNY-951", "AWAITING_DIAGNOSTIC");
        var point = AddDiagnosticPoint(951);
        var order = AddOrder(visit.Id, 5, "CONFIRMED", point.Id);
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        AddPaidPayment(visit.Id, charge.Id, 240_000m);

        var older = new QueueEntry
        {
            VisitId = visit.Id,
            DiagnosticOrderId = order.Id,
            QueueDate = today.AddDays(-3),
            QueueNumber = 2,
            QueueType = "DIAGNOSTIC",
            Status = "DEFERRED",
            ServicePointId = point.Id,
            CurrentServicePointId = point.Id,
        };
        var newer = new QueueEntry
        {
            VisitId = visit.Id,
            DiagnosticOrderId = order.Id,
            QueueDate = today.AddDays(-1),
            QueueNumber = 8,
            QueueType = "DIAGNOSTIC",
            Status = "DEFERRED",
            ServicePointId = point.Id,
            CurrentServicePointId = point.Id,
        };
        // Thêm theo thứ tự ngược để kiểm chứng không phụ thuộc thứ tự đọc.
        _db.QueueEntries.Add(newer);
        _db.QueueEntries.Add(older);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        var item = Assert.Single(journey!.PendingDiagnostics);
        Assert.Equal(newer.Id, item.QueueEntryId);
        Assert.Equal("C008", item.TicketNo);
    }

    [Fact]
    public async Task GetTimelineAsync_DispenseAfterVisitCompletion_CompletedMilestoneFollowsLastDispense()
    {
        // Regression: hoàn tất hành chính 10:49 nhưng nhà thuốc phát thuốc 11:01 — mốc Hoàn tất
        // trên timeline phải dời theo lần cấp phát cuối, không để ngược thời gian.
        var visit = AddVisit(940, "VIS-JNY-940", "COMPLETED");
        visit.CheckedInAt = new DateTime(2026, 11, 2, 8, 0, 0);
        visit.CompletedAt = new DateTime(2026, 11, 2, 10, 49, 41);
        var prescription = AddPrescription(visit.Id, "DISPENSED");
        var charge = AddCharge(
            visit.Id,
            VisitChargeTypes.Medicine,
            50_000m,
            diagnosticOrderId: null,
            prescriptionId: prescription.Id,
            medicineId: 940);
        AddPaidPayment(visit.Id, charge.Id, 50_000m);
        _db.MedicationDispenses.Add(new MedicationDispense
        {
            PrescriptionId = prescription.Id,
            Status = "DISPENSED",
            DispensedAt = new DateTime(2026, 11, 2, 11, 1, 42),
        });
        await _db.SaveChangesAsync();

        var timeline = await CreateSut().GetTimelineAsync(visit);

        var completed = timeline.Stages.Single(p => p.Code == VisitTimelinePhases.Completed);
        Assert.Equal(new DateTime(2026, 11, 2, 11, 1, 42), completed.CompletedAt);
        Assert.Equal(VisitTimelineStates.Done, completed.State);

        var pharmacy = timeline.Stages.Single(p => p.Code == VisitTimelinePhases.Pharmacy);
        Assert.Equal(new DateTime(2026, 11, 2, 11, 1, 42), pharmacy.CompletedAt);
        Assert.False(
            completed.CompletedAt < pharmacy.CompletedAt,
            "Mốc hoàn tất không được trước giờ cấp phát thuốc.");
    }

    [Fact]
    public async Task GetTimelineAsync_DispenseBeforeVisitCompletion_CompletedMilestoneKeepsVisitTime()
    {
        // Luồng chuẩn: phát thuốc xong rồi mới hoàn tất ra về — mốc Hoàn tất giữ nguyên
        // giờ hoàn tất của lượt khám (lấy max, không bị kéo lùi).
        var visit = AddVisit(941, "VIS-JNY-941", "COMPLETED");
        visit.CheckedInAt = new DateTime(2026, 11, 2, 8, 0, 0);
        visit.CompletedAt = new DateTime(2026, 11, 2, 11, 30, 0);
        var prescription = AddPrescription(visit.Id, "DISPENSED");
        var charge = AddCharge(
            visit.Id,
            VisitChargeTypes.Medicine,
            50_000m,
            diagnosticOrderId: null,
            prescriptionId: prescription.Id,
            medicineId: 941);
        AddPaidPayment(visit.Id, charge.Id, 50_000m);
        _db.MedicationDispenses.Add(new MedicationDispense
        {
            PrescriptionId = prescription.Id,
            Status = "DISPENSED",
            DispensedAt = new DateTime(2026, 11, 2, 11, 1, 42),
        });
        await _db.SaveChangesAsync();

        var timeline = await CreateSut().GetTimelineAsync(visit);

        var completed = timeline.Stages.Single(p => p.Code == VisitTimelinePhases.Completed);
        Assert.Equal(new DateTime(2026, 11, 2, 11, 30, 0), completed.CompletedAt);
    }

    [Fact]
    public async Task GetTimelineAsync_NoPharmacyDispense_CompletedMilestoneUnchanged()
    {
        // Không có đơn thuốc/cấp phát: mốc Hoàn tất vẫn là giờ hoàn tất của lượt khám.
        var visit = AddVisit(942, "VIS-JNY-942", "COMPLETED");
        visit.CheckedInAt = new DateTime(2026, 11, 2, 8, 0, 0);
        visit.CompletedAt = new DateTime(2026, 11, 2, 10, 49, 41);
        await _db.SaveChangesAsync();

        var timeline = await CreateSut().GetTimelineAsync(visit);

        var completed = timeline.Stages.Single(p => p.Code == VisitTimelinePhases.Completed);
        Assert.Equal(new DateTime(2026, 11, 2, 10, 49, 41), completed.CompletedAt);
    }

    [Theory]
    [InlineData("WAITING")]
    [InlineData("CALLED")]
    public async Task GetTimelineAsync_ExamTicketClosedByDayCloseNeverStarted_ConsultationNotDone(string statusBeforeClose)
    {
        var visit = AddVisit(960, "VIS-JNY-960", statusBeforeClose);
        var closedAt = new DateTime(2026, 11, 1, 23, 56, 0);
        _db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            QueueDate = new DateOnly(2026, 11, 1),
            QueueNumber = 1,
            QueueType = "EXAMINATION",
            Status = "DEFERRED",
            CalledAt = statusBeforeClose == "CALLED" ? closedAt.AddHours(-10) : null,
            CompletedAt = closedAt,
        });
        await _db.SaveChangesAsync();

        var timeline = await CreateSut().GetTimelineAsync(visit);

        var consultation = timeline.Stages.Single(p => p.Code == VisitTimelinePhases.FirstConsultation);
        Assert.NotEqual(VisitTimelineStates.Done, consultation.State);
        Assert.Null(consultation.StartedAt);
        Assert.Null(consultation.CompletedAt);
        Assert.Equal(VisitTimelinePhases.WaitingConsultation, timeline.CurrentStageCode);
    }

    [Fact]
    public async Task GetTimelineAsync_ExaminedOnSecondTicketAfterClosedOne_ConsultationDone()
    {
        var visit = AddVisit(961, "VIS-JNY-961", "AWAITING_DIAGNOSTIC");
        var examinedAt = new DateTime(2026, 11, 2, 9, 0, 0);
        _db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            QueueType = "EXAMINATION",
            Status = "DEFERRED",
            CompletedAt = examinedAt.AddHours(-9),
        });
        _db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            QueueType = "EXAMINATION",
            Status = "COMPLETED",
            StartedAt = examinedAt,
            CompletedAt = examinedAt.AddMinutes(20),
        });
        await _db.SaveChangesAsync();

        var timeline = await CreateSut().GetTimelineAsync(visit);

        var consultation = timeline.Stages.Single(p => p.Code == VisitTimelinePhases.FirstConsultation);
        Assert.Equal(VisitTimelineStates.Done, consultation.State);
        Assert.Equal(examinedAt, consultation.StartedAt);
        Assert.Equal(examinedAt.AddMinutes(20), consultation.CompletedAt);
    }

    [Fact]
    public async Task GetTimelineAsync_ClsAndReturnTicketsClosedNeverStarted_NoCompletionTime()
    {
        var visit = AddVisit(962, "VIS-JNY-962", "AWAITING_DIAGNOSTIC");
        var point = AddDiagnosticPoint(962);
        var order = AddOrder(visit.Id, 5, "CONFIRMED", point.Id);
        var closedAt = new DateTime(2026, 11, 1, 23, 56, 0);
        foreach (var type in new[] { "DIAGNOSTIC", "RETURN_CONSULTATION" })
        {
            _db.QueueEntries.Add(new QueueEntry
            {
                VisitId = visit.Id,
                DiagnosticOrderId = type == "DIAGNOSTIC" ? order.Id : null,
                QueueType = type,
                Status = "DEFERRED",
                CompletedAt = closedAt,
                ServicePointId = point.Id,
            });
        }
        await _db.SaveChangesAsync();

        var timeline = await CreateSut().GetTimelineAsync(visit);

        var execution = timeline.Stages.Single(p => p.Code == VisitTimelinePhases.ClsExecution);
        Assert.Null(Assert.Single(execution.Diagnostics).CompletedAt);
        Assert.All(
            timeline.Stages.Where(p => p.Code == VisitTimelinePhases.ReturnConsultation),
            p =>
            {
                Assert.Null(p.CompletedAt);
                Assert.NotEqual(VisitTimelineStates.Done, p.State);
            });
    }

    [Fact]
    public async Task GetJourneyAsync_CancelledAuditTrailTicketWithHigherId_DoesNotShadowActiveTicket()
    {
        // #1005 follow-up: vé CANCELLED audit-trail cũng liên kết chỉ định. Vé CANCELLED Id lớn hơn
        // (và ngày mới hơn) KHÔNG được che vé đang hoạt động — journey phải đọc vé ACTIVE.
        var today = new DateOnly(2026, 11, 2);
        var visit = AddVisit(952, "VIS-JNY-952", "AWAITING_DIAGNOSTIC");
        var point = AddDiagnosticPoint(952);
        var order = AddOrder(visit.Id, 5, "CONFIRMED", point.Id);
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        AddPaidPayment(visit.Id, charge.Id, 240_000m);

        var activeTicket = new QueueEntry
        {
            VisitId = visit.Id,
            DiagnosticOrderId = order.Id,
            QueueDate = today,
            QueueNumber = 4,
            QueueType = "DIAGNOSTIC",
            Status = "WAITING",
            PresenceStatus = "PRESENT",
            ServicePointId = point.Id,
            CurrentServicePointId = point.Id,
        };
        _db.QueueEntries.Add(activeTicket);
        await _db.SaveChangesAsync();

        // Vé audit-trail CANCELLED được tạo sau (Id lớn hơn, ngày cũng mới hơn).
        var cancelledAuditTicket = new QueueEntry
        {
            VisitId = visit.Id,
            DiagnosticOrderId = order.Id,
            QueueDate = today,
            QueueNumber = 11,
            QueueType = "DIAGNOSTIC",
            Status = "CANCELLED",
            PresenceStatus = "LEFT",
            ServicePointId = point.Id,
            CurrentServicePointId = point.Id,
            CompletedAt = new DateTime(2026, 11, 2, 9, 30, 0),
        };
        _db.QueueEntries.Add(cancelledAuditTicket);
        await _db.SaveChangesAsync();
        Assert.True(cancelledAuditTicket.Id > activeTicket.Id);

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        var item = Assert.Single(journey!.PendingDiagnostics);
        Assert.Equal(activeTicket.Id, item.QueueEntryId);
        Assert.Equal("C004", item.TicketNo);
        Assert.Equal("WAITING", item.QueueStatus);
    }

    [Fact]
    public async Task GetJourneyAsync_DeferredTicketWithHigherId_DoesNotShadowActiveTicket()
    {
        // Biến thể DEFERRED: vé đã hoãn Id lớn hơn cũng không được che vé active cùng ngày.
        var today = new DateOnly(2026, 11, 2);
        var visit = AddVisit(953, "VIS-JNY-953", "AWAITING_DIAGNOSTIC");
        var point = AddDiagnosticPoint(953);
        var order = AddOrder(visit.Id, 5, "CONFIRMED", point.Id);
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        AddPaidPayment(visit.Id, charge.Id, 240_000m);

        var activeTicket = new QueueEntry
        {
            VisitId = visit.Id,
            DiagnosticOrderId = order.Id,
            QueueDate = today,
            QueueNumber = 5,
            QueueType = "DIAGNOSTIC",
            Status = "READY",
            PresenceStatus = "PRESENT",
            ServicePointId = point.Id,
            CurrentServicePointId = point.Id,
        };
        _db.QueueEntries.Add(activeTicket);
        await _db.SaveChangesAsync();

        var deferredTicket = new QueueEntry
        {
            VisitId = visit.Id,
            DiagnosticOrderId = order.Id,
            QueueDate = today,
            QueueNumber = 12,
            QueueType = "DIAGNOSTIC",
            Status = "DEFERRED",
            PresenceStatus = "LEFT",
            ServicePointId = point.Id,
            CurrentServicePointId = point.Id,
            CompletedAt = new DateTime(2026, 11, 2, 10, 0, 0),
        };
        _db.QueueEntries.Add(deferredTicket);
        await _db.SaveChangesAsync();
        Assert.True(deferredTicket.Id > activeTicket.Id);

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        var item = Assert.Single(journey!.PendingDiagnostics);
        Assert.Equal(activeTicket.Id, item.QueueEntryId);
        Assert.Equal("READY", item.QueueStatus);
    }

    // #1000/#1002: vé khám đã đóng/qua ngày -> NEED_REQUEUE_EXAM + nextAction về lễ tân.
    [Fact]
    public async Task GetJourneyAsync_ClosedExamTicketYesterday_NeedRequeueExamWithReceptionAction()
    {
        var visit = AddVisit(910, "VIS-JNY-910", "CHECKED_IN");
        _db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            QueueDate = new DateOnly(2026, 11, 1),
            QueueNumber = 3,
            QueueType = "EXAMINATION",
            Status = "DEFERRED",
            PresenceStatus = "LEFT",
        });
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.NeedRequeueExam, journey!.CurrentStep);
        Assert.Equal("CẦN XẾP LẠI LƯỢT KHÁM", journey.StatusLabel);
        Assert.Equal(VisitJourneyDestinationTypes.Reception, journey.NextAction!.DestinationType);
        Assert.Contains("xếp lại lượt khám", journey.NextAction.Instruction, StringComparison.OrdinalIgnoreCase);
    }

    // #1000: vé CLS đã đóng hôm qua, chỉ định còn hiệu lực -> NEED_REQUEUE_CLS (không còn CLS_IN_PROGRESS).
    [Fact]
    public async Task GetJourneyAsync_ClosedDiagnosticTicketYesterday_NeedRequeueClsAndClosedFields()
    {
        var visit = AddVisit(911, "VIS-JNY-911", "AWAITING_DIAGNOSTIC");
        var order = AddOrder(visit.Id, 5, "ORDERED");
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        AddPaidPayment(visit.Id, charge.Id, 240_000m);
        _db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            DiagnosticOrderId = order.Id,
            QueueDate = new DateOnly(2026, 11, 1),
            QueueNumber = 2,
            QueueType = "DIAGNOSTIC",
            Status = "DEFERRED",
            PresenceStatus = "LEFT",
        });
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.NeedRequeueCls, journey!.CurrentStep);
        var item = Assert.Single(journey.PendingDiagnostics);
        Assert.True(item.IsClosed);
        Assert.False(item.IsToday);
        Assert.Equal(VisitJourneyQueueClosedReasons.DayClose, item.ClosedReason);
        Assert.True(item.NeedsNewTicket);
        Assert.Equal(VisitJourneyDestinationTypes.Reception, journey.NextAction!.DestinationType);
        Assert.Contains("cấp số cận lâm sàng mới", journey.NextAction.Instruction, StringComparison.OrdinalIgnoreCase);
    }

    // #1000: vé CLS còn hiệu lực hôm nay vẫn là CLS_IN_PROGRESS (ưu tiên trên).
    [Fact]
    public async Task GetJourneyAsync_ActiveDiagnosticTicketToday_StillClsInProgress()
    {
        var visit = AddVisit(912, "VIS-JNY-912", "AWAITING_DIAGNOSTIC");
        var point = AddDiagnosticPoint(912);
        var order = AddOrder(visit.Id, 5, "ORDERED", point.Id);
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        AddPaidPayment(visit.Id, charge.Id, 240_000m);
        _db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            DiagnosticOrderId = order.Id,
            QueueDate = new DateOnly(2026, 11, 2),
            QueueNumber = 4,
            QueueType = "DIAGNOSTIC",
            Status = "WAITING",
            PresenceStatus = "PRESENT",
            ServicePointId = point.Id,
            CurrentServicePointId = point.Id,
        });
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.ClsInProgress, journey!.CurrentStep);
        var item = Assert.Single(journey.PendingDiagnostics);
        Assert.False(item.IsClosed);
        Assert.True(item.IsToday);
    }

    // #1000: chỉ định quá hạn hiệu lực (chưa có vé) -> NEED_DOCTOR_REVIEW.
    [Fact]
    public async Task GetJourneyAsync_ExpiredOrderWithoutTicket_NeedDoctorReview()
    {
        var visit = AddVisit(913, "VIS-JNY-913", "AWAITING_DIAGNOSTIC");
        var order = AddOrder(visit.Id, 5, "ORDERED");
        order.OrderedAt = new DateTime(2026, 10, 1, 8, 0, 0);
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        AddPaidPayment(visit.Id, charge.Id, 240_000m);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.NeedDoctorReview, journey!.CurrentStep);
        Assert.Contains("quá hạn", journey.NextAction!.Instruction, StringComparison.OrdinalIgnoreCase);
    }

    // #1000 ca gốc: chỉ định đã trả phí nhưng CHƯA TỪNG có vé + có mặt hôm nay -> vẫn "Đang làm CLS".
    [Fact]
    public async Task GetJourneyAsync_PaidDiagnosticWithoutAnyTicket_PresentToday_ClsInProgress()
    {
        var visit = AddVisit(915, "VIS-JNY-915", "AWAITING_DIAGNOSTIC");
        visit.CheckedInAt = new DateTime(2026, 11, 2, 7, 30, 0);
        visit.PresenceState = VisitPresenceStates.Present;
        visit.LastPresentDate = new DateOnly(2026, 11, 2);
        var order = AddOrder(visit.Id, 5, "ORDERED");
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        AddPaidPayment(visit.Id, charge.Id, 240_000m);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.ClsInProgress, journey!.CurrentStep);
        var item = Assert.Single(journey.PendingDiagnostics);
        Assert.Null(item.QueueEntryId);
        Assert.Equal(VisitJourneyDiagnosticPaymentStatuses.Paid, item.PaymentStatus);
    }

    // #1000 ca gốc: đã trả phí chưa từng có vé nhưng lượt khám từ hôm trước -> NEED_REQUEUE_CLS.
    [Fact]
    public async Task GetJourneyAsync_PaidDiagnosticWithoutAnyTicket_PriorDay_NeedRequeueCls()
    {
        var visit = AddVisit(916, "VIS-JNY-916", "AWAITING_DIAGNOSTIC");
        visit.CheckedInAt = new DateTime(2026, 11, 1, 7, 30, 0);
        visit.PresenceState = VisitPresenceStates.Present;
        visit.LastPresentDate = new DateOnly(2026, 11, 1);
        var order = AddOrder(visit.Id, 5, "ORDERED");
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        AddPaidPayment(visit.Id, charge.Id, 240_000m);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.NeedRequeueCls, journey!.CurrentStep);
        Assert.Equal(VisitJourneyDestinationTypes.Reception, journey.NextAction!.DestinationType);
    }

    // #1000 ca gốc: đã trả phí chưa từng có vé nhưng bệnh nhân đã rời viện hôm nay -> NEED_REQUEUE_CLS.
    [Fact]
    public async Task GetJourneyAsync_PaidDiagnosticWithoutAnyTicket_PatientLeftToday_NeedRequeueCls()
    {
        var visit = AddVisit(917, "VIS-JNY-917", "AWAITING_DIAGNOSTIC");
        visit.CheckedInAt = new DateTime(2026, 11, 2, 7, 30, 0);
        visit.PresenceState = VisitPresenceStates.Left;
        visit.LastPresentDate = new DateOnly(2026, 11, 2);
        var order = AddOrder(visit.Id, 5, "ORDERED");
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        AddPaidPayment(visit.Id, charge.Id, 240_000m);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.NeedRequeueCls, journey!.CurrentStep);
    }

    // #998 review: DeferredUntilDate chỉ còn hiệu lực khi ở tương lai. Đến/qua ngày hẹn thì chỉ định
    // trở lại luồng thường: chưa trả phí -> CLS_PAYMENT_PENDING, đã trả phí không vé -> NEED_REQUEUE_CLS.
    [Theory]
    [InlineData(-1, false, VisitJourneySteps.ClsPaymentPending)]
    [InlineData(0, false, VisitJourneySteps.ClsPaymentPending)]
    [InlineData(1, false, VisitJourneySteps.WaitingConsultation)]
    [InlineData(-1, true, VisitJourneySteps.NeedRequeueCls)]
    [InlineData(0, true, VisitJourneySteps.NeedRequeueCls)]
    [InlineData(1, true, VisitJourneySteps.WaitingConsultation)]
    public async Task GetJourneyAsync_DeferredUntilDateBoundary_OnlyFutureDateKeepsDeferral(
        int dayOffset,
        bool paid,
        string expectedStep)
    {
        var today = new DateOnly(2026, 11, 2);
        var visit = AddVisit(930, "VIS-JNY-930", "AWAITING_DIAGNOSTIC");
        visit.CheckedInAt = new DateTime(2026, 11, 1, 7, 30, 0);
        visit.PresenceState = VisitPresenceStates.Present;
        visit.LastPresentDate = today.AddDays(-1);
        var order = AddOrder(visit.Id, 5, "ORDERED");
        order.DeferredUntilDate = today.AddDays(dayOffset);
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        if (paid)
            AddPaidPayment(visit.Id, charge.Id, 240_000m);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(expectedStep, journey!.CurrentStep);
    }

    // #998 review: vé khám COMPLETED từ hôm qua là đã khám xong, không phải "cần xếp lại khám" dù mọi
    // chỉ định CLS đang hoãn.
    [Fact]
    public async Task GetJourneyAsync_AllClsDeferred_ExamCompletedYesterday_DoesNotNeedRequeueExam()
    {
        var visit = AddVisit(931, "VIS-JNY-931", "AWAITING_DIAGNOSTIC");
        var order = AddOrder(visit.Id, 5, "ORDERED");
        order.DeferredUntilDate = new DateOnly(2026, 11, 3);
        _db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            QueueDate = new DateOnly(2026, 11, 1),
            QueueNumber = 1,
            QueueType = "EXAMINATION",
            Status = "COMPLETED",
            StartedAt = new DateTime(2026, 11, 1, 8, 0, 0),
            CompletedAt = new DateTime(2026, 11, 1, 8, 20, 0),
        });
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.NotEqual(VisitJourneySteps.NeedRequeueExam, journey!.CurrentStep);
        Assert.Equal(VisitJourneySteps.WaitingConsultation, journey.CurrentStep);
    }

    // #998 review: chỉ mất AWAITING_RESULTS khi TẤT CẢ chỉ định đã hoãn/huỷ/bỏ; còn một chỉ định đã
    // làm xong thì vẫn chờ kết quả. Orders rỗng giữ nguyên hành vi cũ.
    [Fact]
    public async Task GetJourneyAsync_AwaitingResults_MixedInactiveOrders_OnlyDropsWhenAllInactive()
    {
        var mixedVisit = AddVisit(932, "VIS-JNY-932", "AWAITING_RESULTS");
        var completedOrder = AddOrder(mixedVisit.Id, 5, "ORDERED");
        completedOrder.Status = "COMPLETED";
        var cancelledOrder = AddOrder(mixedVisit.Id, 5, "ORDERED");
        cancelledOrder.Status = "CANCELLED";
        var deferredOrder = AddOrder(mixedVisit.Id, 5, "ORDERED");
        deferredOrder.DeferredUntilDate = new DateOnly(2026, 11, 3);

        var allInactiveVisit = AddVisit(933, "VIS-JNY-933", "AWAITING_RESULTS");
        var cancelledOnly = AddOrder(allInactiveVisit.Id, 5, "ORDERED");
        cancelledOnly.Status = "CANCELLED";
        var skippedOnly = AddOrder(allInactiveVisit.Id, 5, "ORDERED");
        skippedOnly.Status = "SKIPPED_AFTER_PAID";
        var deferredOnly = AddOrder(allInactiveVisit.Id, 5, "ORDERED");
        deferredOnly.DeferredUntilDate = new DateOnly(2026, 11, 3);

        var emptyVisit = AddVisit(934, "VIS-JNY-934", "AWAITING_RESULTS");
        await _db.SaveChangesAsync();

        var sut = CreateSut();
        var mixedJourney = await sut.GetJourneyAsync(mixedVisit);
        var allInactiveJourney = await sut.GetJourneyAsync(allInactiveVisit);
        var emptyJourney = await sut.GetJourneyAsync(emptyVisit);

        Assert.NotNull(mixedJourney);
        Assert.Equal(VisitJourneySteps.AwaitingResults, mixedJourney!.CurrentStep);

        Assert.NotNull(allInactiveJourney);
        Assert.NotEqual(VisitJourneySteps.AwaitingResults, allInactiveJourney!.CurrentStep);

        Assert.NotNull(emptyJourney);
        Assert.Equal(VisitJourneySteps.AwaitingResults, emptyJourney!.CurrentStep);
    }

    // #998 regression: AWAITING_RESULTS + chỉ định đã trả phí nhưng vé CLS DEFERRED/CANCELLED chưa phục
    // vụ phải nhường cho NEED_REQUEUE_CLS (#1000), không bị AWAITING_RESULTS che mất.
    [Theory]
    [InlineData("DEFERRED")]
    [InlineData("CANCELLED")]
    public async Task GetJourneyAsync_AwaitingResults_PaidClosedClsTicket_NeedRequeueCls(string queueStatus)
    {
        var visit = AddVisit(935, "VIS-JNY-935", "AWAITING_RESULTS");
        var order = AddOrder(visit.Id, 5, "ORDERED");
        var charge = AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 240_000m, order.Id);
        AddPaidPayment(visit.Id, charge.Id, 240_000m);
        _db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            DiagnosticOrderId = order.Id,
            QueueDate = new DateOnly(2026, 11, 1),
            QueueNumber = 2,
            QueueType = "DIAGNOSTIC",
            Status = queueStatus,
            PresenceStatus = "LEFT",
            CompletedAt = new DateTime(2026, 11, 1, 23, 0, 0),
        });
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(VisitJourneySteps.NeedRequeueCls, journey!.CurrentStep);
    }

    // #1008: vé thuốc cũ đã đóng/qua ngày -> pharmacyQueue.needsNewTicket để FE báo lấy số mới.
    [Fact]
    public async Task GetJourneyAsync_ClosedPharmacyTicketYesterday_NeedsNewTicket()
    {
        var visit = AddVisit(914, "VIS-JNY-914", "COMPLETED");
        AddPharmacyPointForJourneyFields(914);
        var prescription = AddPrescription(visit.Id, "ISSUED");
        var charge = AddCharge(
            visit.Id,
            VisitChargeTypes.Medicine,
            50_000m,
            diagnosticOrderId: null,
            prescriptionId: prescription.Id,
            medicineId: 914);
        AddPaidPayment(visit.Id, charge.Id, 50_000m);
        _db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            PrescriptionId = prescription.Id,
            QueueDate = new DateOnly(2026, 11, 1),
            QueueNumber = 1,
            QueueType = "PHARMACY",
            Status = "DEFERRED",
            PresenceStatus = "LEFT",
        });
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.NotNull(journey!.PharmacyQueue);
        Assert.True(journey.PharmacyQueue!.IsClosed);
        Assert.False(journey.PharmacyQueue.IsToday);
        Assert.Equal(VisitJourneyQueueClosedReasons.DayClose, journey.PharmacyQueue.ClosedReason);
        Assert.True(journey.PharmacyQueue.NeedsNewTicket);
    }

    private Visit AddVisit(long id, string code, string status)
    {
        var visit = new Visit
        {
            Id = id,
            VisitCode = code,
            Status = status,
            PatientId = 1,
            ExaminationRoomId = 1,
        };
        _db.Visits.Add(visit);
        return visit;
    }

    private DiagnosticOrder AddOrder(
        long visitId,
        long serviceId,
        string status,
        long? servicePointId = null)
    {
        var order = new DiagnosticOrder
        {
            VisitId = visitId,
            ServiceId = serviceId,
            OrderCode = $"DO-{Guid.NewGuid():N}"[..20],
            Status = status,
            SelectionStatus = DiagnosticSelectionStatuses.Accepted,
            RequiredForConclusion = true,
            OrderedAt = new DateTime(2026, 11, 2, 8, 0, 0),
            AssignedServicePointId = servicePointId,
        };
        _db.DiagnosticOrders.Add(order);
        return order;
    }

    private QueueServicePoint AddPharmacyPoint(long id)
    {
        _db.HospitalRooms.Add(new HospitalRoom
        {
            Id = id,
            HospitalId = 1,
            DepartmentId = 2,
            RoomCode = "PHA-01",
            Name = "Quầy thuốc bệnh viện",
            RoomType = "PHARMACY",
            Location = "Tầng 1, Khu Dược",
            Status = "ACTIVE",
        });
        var point = new QueueServicePoint
        {
            Id = id,
            HospitalId = 1,
            RoomId = id,
            PointType = "PHARMACY",
            Name = "Quầy thuốc bệnh viện",
            IsActive = true,
        };
        _db.QueueServicePoints.Add(point);
        return point;
    }

    private static QueueEntry AddExaminationQueueEntry(
        long visitId,
        long servicePointId,
        DateOnly queueDate,
        int queueNumber,
        DateTime readyAt) => new()
        {
            VisitId = visitId,
            QueueDate = queueDate,
            QueueNumber = queueNumber,
            QueueType = "EXAMINATION",
            Status = "WAITING",
            PresenceStatus = "PRESENT",
            ServicePointId = servicePointId,
            CurrentServicePointId = servicePointId,
            ArrivedAt = readyAt,
            ReadyAt = readyAt,
        };

    private QueueServicePoint AddDiagnosticPoint(long id)
    {
        _db.HospitalRooms.Add(new HospitalRoom
        {
            Id = id,
            HospitalId = 1,
            DepartmentId = 2,
            RoomCode = "CLS-205",
            Name = "Phòng Cận lâm sàng 205",
            RoomType = "DIAGNOSTIC",
            Location = "Tầng 2, Khu A",
            Status = "ACTIVE",
        });
        var point = new QueueServicePoint
        {
            Id = id,
            HospitalId = 1,
            RoomId = id,
            PointType = "DIAGNOSTIC",
            Name = "Phòng Cận lâm sàng 205",
            IsActive = true,
        };
        _db.QueueServicePoints.Add(point);
        return point;
    }

    private Medicine AddMedicine(long id, string name)
    {
        var medicine = new Medicine
        {
            Id = id,
            HospitalId = 1,
            MedicineCode = $"MED-{id}",
            Name = name,
            IsActive = true,
        };
        _db.Medicines.Add(medicine);
        return medicine;
    }

    private PrescriptionItem AddPrescriptionItem(
        long id,
        long prescriptionId,
        long medicineId,
        decimal? quantity,
        decimal? singleDoseQuantity = null,
        string? singleDoseUnit = null,
        string? frequency = null,
        int? durationDays = null,
        string? instructions = null,
        string? administrationRoute = null)
    {
        var item = new PrescriptionItem
        {
            Id = id,
            PrescriptionId = prescriptionId,
            MedicineId = medicineId,
            PrescribedQuantity = quantity,
            SingleDoseQuantity = singleDoseQuantity,
            SingleDoseUnit = singleDoseUnit,
            Frequency = frequency,
            DurationDays = durationDays,
            Instructions = instructions,
            AdministrationRoute = administrationRoute,
        };
        _db.PrescriptionItems.Add(item);
        return item;
    }

    private QueueServicePoint AddPharmacyPointForJourneyFields(long id)
    {
        _db.HospitalRooms.Add(new HospitalRoom
        {
            Id = id,
            HospitalId = 1,
            DepartmentId = 2,
            RoomCode = $"PHR-{id}",
            Name = "Nhà thuốc bệnh viện",
            RoomType = "PHARMACY",
            Location = "Tầng 1, Khu A",
            Status = "ACTIVE",
        });
        var point = new QueueServicePoint
        {
            Id = id,
            HospitalId = 1,
            RoomId = id,
            PointType = "PHARMACY",
            Name = "Nhà thuốc bệnh viện",
            IsActive = true,
        };
        _db.QueueServicePoints.Add(point);
        return point;
    }

    private VisitCharge AddCharge(
        long visitId,
        string chargeType,
        decimal amount,
        long? diagnosticOrderId,
        long? prescriptionId = null,
        long? prescriptionItemId = null,
        long? medicineId = null)
    {
        var charge = new VisitCharge
        {
            VisitId = visitId,
            ServiceId = chargeType == VisitChargeTypes.Diagnostic ? 5 : null,
            DiagnosticOrderId = diagnosticOrderId,
            ChargeType = chargeType,
            UnitPrice = amount,
            PaymentRequirement = "REQUIRED",
            Status = VisitChargeStatuses.Active,
            CreatedAt = new DateTime(2026, 11, 2, 8, 0, 0),
            PrescriptionId = prescriptionId,
            PrescriptionItemId = prescriptionItemId,
            MedicineId = medicineId,
            Quantity = medicineId.HasValue ? 1m : null,
            MedicineUnitPrice = medicineId.HasValue ? amount : null,
        };
        _db.VisitCharges.Add(charge);
        return charge;
    }

    private void AddPaidPayment(long visitId, long chargeId, decimal amount)
    {
        _db.Payments.Add(new Payment
        {
            VisitId = visitId,
            VisitChargeId = chargeId,
            PaymentScope = PaymentScopes.Charge,
            Amount = amount,
            Status = PaymentStatuses.Paid,
            PaymentMethod = PaymentMethods.VietQr,
            PaidAt = new DateTime(2026, 11, 2, 8, 10, 0),
            CreatedAt = new DateTime(2026, 11, 2, 8, 5, 0),
        });
    }

    private void AddPendingQrPayment(long visitId, long chargeId, decimal amount)
    {
        _db.Payments.Add(new Payment
        {
            VisitId = visitId,
            VisitChargeId = chargeId,
            PaymentScope = PaymentScopes.Charge,
            PaymentCode = $"MF-{Guid.NewGuid():N}"[..15],
            Amount = amount,
            Status = PaymentStatuses.Pending,
            PaymentMethod = PaymentMethods.VietQr,
            CreatedAt = new DateTime(2026, 11, 2, 7, 55, 0),
        });
    }

    private Prescription AddPrescription(long visitId, string status)
    {
        var prescription = new Prescription
        {
            VisitId = visitId,
            PrescriptionCode = $"RX-{Guid.NewGuid():N}"[..18],
            FulfillmentChoice = "HOSPITAL_PHARMACY",
            Status = status,
            IssuedAt = new DateTime(2026, 11, 2, 8, 30, 0),
            CreatedAt = new DateTime(2026, 11, 2, 8, 30, 0),
        };
        _db.Prescriptions.Add(prescription);
        return prescription;
    }

    [Fact]
    public async Task GetJourneyAsync_LegacyMultiChargeVisitPaidInFull_ResolvesPaidWithNoOutstandingBalance()
    {
        var visit = AddVisit(950, "VIS-202610-0001", "COMPLETED");
        var order = AddOrder(visit.Id, 5, "COMPLETED");
        AddCharge(visit.Id, VisitChargeTypes.Examination, 200_000m, null);
        AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 90_000m, order.Id);
        _db.Payments.Add(new Payment
        {
            VisitId = visit.Id,
            VisitChargeId = null,
            PaymentScope = PaymentScopes.LegacyVisit,
            PaymentCode = "PAY-LEG-0001",
            Amount = 290_000m,
            Status = PaymentStatuses.Paid,
            PaymentMethod = PaymentMethods.VietQr,
            PaidAt = new DateTime(2026, 10, 15, 10, 30, 0),
            CreatedAt = new DateTime(2026, 10, 15, 10, 28, 0),
        });
        await _db.SaveChangesAsync();

        var sut = CreateSut();
        var journey = await sut.GetJourneyAsync(visit);
        var summaries = await sut.GetUnpaidSummariesAsync([visit.Id]);

        Assert.NotNull(journey);
        Assert.Null(journey!.Payment);
        Assert.Equal(0m, summaries[visit.Id].UnpaidAmount);
        Assert.Equal(0, summaries[visit.Id].UnpaidCount);
    }

    [Fact]
    public async Task GetJourneyAsync_LegacyExamPaidWithUnpaidNewDiagnostic_LeavesDiagnosticOutstanding()
    {
        var visit = AddVisit(951, "VIS-LEG-PART", "AWAITING_DIAGNOSTIC");
        var point = AddDiagnosticPoint(951);
        var order = AddOrder(visit.Id, 5, "ORDERED", point.Id);
        AddCharge(visit.Id, VisitChargeTypes.Examination, 200_000m, null);
        AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 90_000m, order.Id);
        _db.Payments.Add(new Payment
        {
            VisitId = visit.Id,
            VisitChargeId = null,
            PaymentScope = PaymentScopes.LegacyVisit,
            PaymentCode = "PAY-LEG-EXAM",
            Amount = 200_000m,
            Status = PaymentStatuses.Paid,
            PaymentMethod = PaymentMethods.VietQr,
            PaidAt = new DateTime(2026, 10, 15, 10, 30, 0),
            CreatedAt = new DateTime(2026, 10, 15, 10, 28, 0),
        });
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);

        Assert.NotNull(journey);
        var payment = Assert.IsType<VisitJourneyPaymentDto>(journey!.Payment);
        Assert.Equal(VisitJourneyPaymentStages.Diagnostic, payment.Stage);
        Assert.Equal(90_000m, payment.OutstandingAmount);
        var chargeLine = Assert.Single(payment.Charges);
        Assert.Equal(VisitChargeTypes.Diagnostic, chargeLine.ChargeType);
    }

    [Fact]
    public async Task ApplyPatientPortalPaymentScope_NonPhiMember_LocksQrWithReason()
    {
        var visit = AddVisit(952, "VIS-LEG-QR", "AWAITING_DIAGNOSTIC");
        var point = AddDiagnosticPoint(952);
        var order = AddOrder(visit.Id, 5, "ORDERED", point.Id);
        AddCharge(visit.Id, VisitChargeTypes.Diagnostic, 90_000m, order.Id);
        await _db.SaveChangesAsync();

        var journey = await CreateSut().GetJourneyAsync(visit);
        Assert.NotNull(journey?.Payment);
        Assert.True(journey!.Payment!.QrAvailable);

        var scoped = VisitJourneyService.ApplyPatientPortalPaymentScope(journey, canPayByQrForPatient: false);

        Assert.NotNull(scoped.Payment);
        Assert.False(scoped.Payment!.QrAvailable);
        Assert.All(scoped.Payment.Charges, c => Assert.False(c.CanPayByQr));
        Assert.Equal(VisitJourneyService.NonPhiFamilyQrDisabledReason, scoped.Payment.Reason);
    }
}
