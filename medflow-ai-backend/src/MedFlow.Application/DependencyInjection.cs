using MedFlow.Application.Common.Time;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Auth;
using MedFlow.Application.Services.Capacity;
using MedFlow.Application.Services.Departments;
using MedFlow.Application.Services.Consultation;
using MedFlow.Application.Services.Diagnostic;
using MedFlow.Application.Services.Doctors;
using MedFlow.Application.Services.ExaminationRooms;
using MedFlow.Application.Services.ExaminationSlots;
using MedFlow.Application.Services.HospitalAdmin;
using MedFlow.Application.Services.Hospitals;
using MedFlow.Application.Services.IdentityClaims;
using MedFlow.Application.Services.Kpi;
using MedFlow.Application.Services.Notifications;
using MedFlow.Application.Services.Patients;
using MedFlow.Application.Services.Pharmacy;
using MedFlow.Application.Services.Policies;
using MedFlow.Application.Services.Realtime;
using MedFlow.Application.Services.Reception;
using MedFlow.Application.Services.Reports;
using MedFlow.Application.Services.Scan;
using MedFlow.Application.Services.Services;
using MedFlow.Application.Services.SystemAdmin;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Visits;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace MedFlow.Application;

public static class DependencyInjection
{
    public static IServiceCollection AddApplication(this IServiceCollection services)
    {
        services.AddScoped<IAuditLogger, AuditLogger>();
        services.AddScoped<AuthOtpService>();
        services.AddScoped<IAuthService, AuthService>();
        services.AddScoped<IExaminationServiceCatalogService, ExaminationServiceCatalogService>();
        services.AddScoped<IExaminationServiceAdminService, ExaminationServiceAdminService>();
        services.AddScoped<IDiagnosticServiceAdminService, DiagnosticServiceAdminService>();
        services.AddScoped<IServicePriceAdminService, ServicePriceAdminService>();
        services.AddScoped<IExaminationPricingAdminService, ExaminationPricingAdminService>();
        services.AddScoped<IMedicinePriceAdminService, MedicinePriceAdminService>();
        services.AddScoped<IMedicinePriceResolver, MedicinePriceResolver>();
        services.AddScoped<IFefoBatchSelectionService, FefoBatchSelectionService>();
        services.AddScoped<IStockReservationService, StockReservationService>();
        services.AddScoped<IDoctorAdminService, DoctorAdminService>();
        // Business clock (unkeyed): replaced by DemoTimeProvider in Development when DemoClock is enabled.
        services.AddSingleton(TimeProvider.System);
        // Security-sensitive services (JWT, sessions, OTP, technical audit) always take real time.
        services.AddKeyedSingleton<TimeProvider>(
            TimeProviderKeys.System,
            static (_, _) => TimeProvider.System);
        services.AddScoped<IDoctorCatalogService, DoctorCatalogService>();
        services.AddScoped<IHospitalCatalogService, HospitalCatalogService>();
        services.AddScoped<IAdminHospitalService, AdminHospitalService>();
        services.AddScoped<IPatientProfileService, PatientProfileService>();
        services.AddScoped<IFamilyProfileService, FamilyProfileService>();
        services.AddScoped<IPatientDiagnosticResultService, PatientDiagnosticResultService>();
        services.AddScoped<IPatientPrescriptionService, PatientPrescriptionService>();
        services.AddScoped<IPatientIdentityClaimService, PatientIdentityClaimService>();
        services.AddScoped<IPatientVisitListService, PatientVisitListService>();
        services.AddScoped<IPatientMedicalRecordService, PatientMedicalRecordService>();
        services.AddScoped<IPatientHomeService, PatientHomeService>();
        services.AddScoped<IDoctorCapacityGuard, DoctorCapacityGuard>();
        services.AddScoped<IDoctorCapacityAdminService, DoctorCapacityAdminService>();
        services.AddScoped<IAppointmentPolicyService, AppointmentPolicyService>();
        services.AddScoped<IQueuePolicyService, QueuePolicyService>();
        services.AddScoped<IDepartmentService, DepartmentService>();
        services.AddScoped<IExaminationRoomService, ExaminationRoomService>();
        services.AddScoped<IExaminationSlotAdminService, ExaminationSlotAdminService>();
        services.AddScoped<IAppointmentSlotService, AppointmentSlotService>();
        services.AddScoped<IAppointmentBookingService, AppointmentBookingService>();
        services.AddScoped<IAppointmentListService, AppointmentListService>();
        services.AddScoped<IAppointmentDetailService, AppointmentDetailService>();
        services.AddScoped<IAppointmentCancelService, AppointmentCancelService>();
        services.AddScoped<IAppointmentRescheduleService, AppointmentRescheduleService>();
        services.AddScoped<IAppointmentStatusTrackingService, AppointmentStatusTrackingService>();
        services.AddScoped<IAppointmentQueueTrackingService, AppointmentQueueTrackingService>();
        services.AddScoped<IAppointmentQuickSlotService, AppointmentQuickSlotService>();
        // Trợ lý AI patient-facing: typed HttpClient, BaseUrl/timeout từ section AiService
        // (mặc định http://127.0.0.1:8000, 35s). Không retry — câu trả lời LLM không idempotent rẻ.
        services.AddHttpClient<Services.Ai.IAiChatService, Services.Ai.AiChatService>((sp, client) =>
        {
            var options = sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<Options.AiServiceOptions>>().Value;
            client.BaseAddress = new Uri(
                string.IsNullOrWhiteSpace(options.BaseUrl) ? Options.AiServiceOptions.DefaultBaseUrl : options.BaseUrl,
                UriKind.Absolute);
            client.Timeout = TimeSpan.FromSeconds(Math.Max(1, options.TimeoutSeconds));
        });
        services.AddScoped<INotificationService, NotificationService>();
        services.AddScoped<ISystemAdminDashboardService, SystemAdminDashboardService>();
        services.AddScoped<IStaffAccountListService, StaffAccountListService>();
        services.AddScoped<IAuditLogQueryService, AuditLogQueryService>();
        services.AddScoped<IIntegrationConfigService, IntegrationConfigService>();
        services.AddScoped<IHospitalAdminDashboardService, HospitalAdminDashboardService>();
        services.AddScoped<IOperationalReportService, OperationalReportService>();
        services.AddScoped<IDoctorDashboardService, DoctorDashboardService>();
        services.AddScoped<IDoctorMedicineCatalogService, DoctorMedicineCatalogService>();
        services.AddScoped<IDoctorScheduleService, DoctorScheduleService>();
        services.AddScoped<IDoctorDutyRoomService, DoctorDutyRoomService>();
        services.AddScoped<IKpiDashboardService, KpiDashboardService>();
        services.AddScoped<IDiagnosticDashboardService, DiagnosticDashboardService>();
        services.AddScoped<IDiagnosticWorklistService, DiagnosticWorklistService>();
        services.AddScoped<IDiagnosticOrderReviewService, DiagnosticOrderReviewService>();
        services.AddScoped<IDiagnosticStaffAssignmentService, DiagnosticStaffAssignmentService>();
        services.AddScoped<IDiagnosticOrderRoutingService, DiagnosticOrderRoutingService>();
        services.AddScoped<IDiagnosticRequestSlipService, DiagnosticRequestSlipService>();
        services.AddScoped<IDiagnosticPatientReceiveService, DiagnosticPatientReceiveService>();
        services.AddScoped<IDiagnosticQueueService, DiagnosticQueueService>();
        services.AddScoped<IDiagnosticServiceExecutionService, DiagnosticServiceExecutionService>();
        services.AddScoped<IDiagnosticResultEntryService, DiagnosticResultEntryService>();
        services.AddScoped<IDiagnosticResultFileService, DiagnosticResultFileService>();
        services.AddScoped<IRoleCatalogService, RoleCatalogService>();
        services.AddScoped<IStaffAccountAdminService, StaffAccountAdminService>();
        services.AddScoped<IStaffAccountUpdateService, StaffAccountUpdateService>();
        services.AddScoped<IStaffAccountService, StaffAccountService>();
        services.AddScoped<IPharmacyDashboardService, PharmacyDashboardService>();
        services.AddScoped<IPharmacyAccessGuard, PharmacyAccessGuard>();
        services.AddScoped<IPrescriptionPaymentSummaryReader, PrescriptionPaymentSummaryReader>();
        services.AddScoped<IPharmacyDispenseQueueService, PharmacyDispenseQueueService>();
        services.AddScoped<IPharmacyInventoryService, PharmacyInventoryService>();
        services.AddScoped<IPharmacyDispenseContextService, PharmacyDispenseContextService>();
        services.AddScoped<IPrescriptionSearchService, PrescriptionSearchService>();
        services.AddScoped<IDispensingResultService, DispensingResultService>();
        services.AddScoped<IPrepareMedicinesService, PrepareMedicinesService>();
        services.AddScoped<IConfirmMedicineDispensingService, ConfirmMedicineDispensingService>();
        services.AddScoped<IPharmacyAutoEnrollmentService, PharmacyAutoEnrollmentService>();
        services.AddScoped<IDiagnosticQueueAutoEnrollmentService, DiagnosticQueueAutoEnrollmentService>();
        services.AddScoped<IReturnAutoEnrollmentService, ReturnAutoEnrollmentService>();
        services.AddScoped<IExaminationQueueAutoEnroller, MedFlow.Application.Services.Visits.Queueing.ExaminationQueueAutoEnroller>();
        services.AddScoped<IPrescriptionNotCollectedService, PrescriptionNotCollectedService>();
        services.AddScoped<IVisitRoomTransferService, VisitRoomTransferService>();
        services.AddScoped<IVisitTicketService, VisitTicketService>();
        services.AddScoped<IJourneySlipService, JourneySlipService>();
        services.AddScoped<IVisitJourneyService, MedFlow.Application.Services.Visits.Journey.VisitJourneyService>();
        services.AddScoped<IVisitTimelineService, MedFlow.Application.Services.Visits.Journey.VisitTimelineService>();
        services.AddScoped<IVisitRoomAssignmentService, VisitRoomAssignmentService>();
        services.AddScoped<IVisitDoctorAssignmentService, VisitDoctorAssignmentService>();
        services.AddScoped<IExaminationQueueService, ExaminationQueueService>();
        services.AddScoped<IQueueStatusService, QueueStatusService>();
        services.AddScoped<IReceptionPatientSearchService, ReceptionPatientSearchService>();
        services.AddScoped<IReceptionPatientDetailService, ReceptionPatientDetailService>();
        services.AddScoped<IReceptionAppointmentDetailService, ReceptionAppointmentDetailService>();
        services.AddScoped<IReceptionAppointmentReassignService, ReceptionAppointmentReassignService>();
        services.AddScoped<IReceptionDoctorDispatchService, ReceptionDoctorDispatchService>();
        services.AddScoped<ICreatePatientAtReceptionService, CreatePatientAtReceptionService>();
        services.AddScoped<IUpdatePatientAtReceptionService, UpdatePatientAtReceptionService>();
        services.AddScoped<ICheckInScheduledPatientService, CheckInScheduledPatientService>();
        services.AddScoped<ICreateWalkInVisitService, CreateWalkInVisitService>();
        services.AddScoped<IVisitCrossDayLifecycleService, VisitCrossDayLifecycleService>();
        services.AddScoped<IAdministrativeCheckoutService, AdministrativeCheckoutService>();
        services.AddScoped<IClinicalSessionRecoveryService, ClinicalSessionRecoveryService>();
        services.AddScoped<IReturnCoordinationService, ReturnCoordinationService>();
        services.AddScoped<IVisitReturnScheduleService, VisitReturnScheduleService>();
        services.AddScoped<IVisitReviewService, VisitReviewService>();
        services.AddSingleton<IScanCodeValueGenerator, ScanCodeValueGenerator>();
        services.AddScoped<IScanResolveService, ScanResolveService>();
        services.AddScoped<IPatientScanResolveService, PatientScanResolveService>();
        services.AddScoped<IQueueDayCloseService, QueueDayCloseService>();
        services.AddScoped<IVisitQueueEnrollmentService, VisitQueueEnrollmentService>();
        services.AddScoped<IPaymentEnrollmentIntentProcessor, PaymentEnrollmentIntentProcessor>();
        services.AddScoped<IVisitChargeSettlementReader, VisitChargeSettlementReader>();
        services.AddScoped<IVisitChargesService, VisitChargesService>();
        services.AddScoped<IGenerateQrPaymentService, GenerateQrPaymentService>();
        services.AddScoped<ICollectCashPaymentService, CollectCashPaymentService>();
        services.AddScoped<IDiagnosticOrderSelectionService, DiagnosticOrderSelectionService>();
        services.AddScoped<ISePayWebhookService, SePayWebhookService>();
        services.AddScoped<IPaymentExceptionService, PaymentExceptionService>();
        services.AddScoped<IPaymentReceiptService, PaymentReceiptService>();
        services.AddScoped<IConsultationWorkspaceService, ConsultationWorkspaceService>();
        services.AddScoped<IMedicalHistoryService, MedicalHistoryService>();
        services.AddScoped<IEkycSessionService, MedFlow.Application.Services.Ekyc.EkycSessionService>();
        services.AddScoped<IEkycProxyService, MedFlow.Application.Services.Ekyc.EkycProxyService>();
        services.AddScoped<IEkycVerificationService, MedFlow.Application.Services.Ekyc.EkycVerificationService>();
        services.AddScoped<IReceptionPatientProfileService, MedFlow.Application.Services.Ekyc.ReceptionPatientProfileService>();
        services.AddScoped<IClinicalRealtimeAccessService, ClinicalRealtimeAccessService>();
        services.TryAddScoped<IRealtimeNotificationPublisher, NullRealtimeNotificationPublisher>();
        services.TryAddScoped<IRealtimeAccessRevoker, NullRealtimeAccessRevoker>();
        return services;
    }
}
