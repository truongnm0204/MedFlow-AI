import { Suspense, createElement, lazy, type ComponentProps, type ExoticComponent } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';

import { LoginPage } from '@/features/auth/pages/login-page';
import { RegisterPage } from '@/features/auth/pages/register-page';
import { VerifyOtpPage } from '@/features/auth/pages/verify-otp-page';
import { HomePage } from '@/features/home/pages/home-page';
import {
  PharmacyPrescriptionStepRedirect,
  PharmacyWorkbenchRedirect,
} from '@/features/pharmacy/pages/pharmacy-legacy-redirect';
import { NotFoundPage } from '@/shared/components/layout/not-found-page';
import { RouteLoadingFallback } from '@/shared/components/layout/route-loading-fallback';

import {
  GuestOnly,
  RequireAdmin,
  RequireAuth,
  RequireDiagnostic,
  RequireDoctor,
  RequireHospitalAdmin,
  RequireIdentityClaimVerify,
  RequirePatientPortal,
  RequirePharmacy,
  RequireReception,
  RequireRole,
  RequireSystemAdmin,
} from './guards';

function withRouteSuspense<P extends object>(LazyComponent: ExoticComponent<P>) {
  function LazyRouteWrapper(props: P) {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>{createElement(LazyComponent, props)}</Suspense>
    );
  }
  return LazyRouteWrapper;
}

const DepartmentCreatePage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-departments/pages/department-create-page').then((m) => ({
      default: m.DepartmentCreatePage,
    })),
  ),
);
const DepartmentEditPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-departments/pages/department-edit-page').then((m) => ({
      default: m.DepartmentEditPage,
    })),
  ),
);
const DepartmentListPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-departments/pages/department-list-page').then((m) => ({
      default: m.DepartmentListPage,
    })),
  ),
);
const DoctorCreatePage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-doctors/pages/doctor-create-page').then((m) => ({
      default: m.DoctorCreatePage,
    })),
  ),
);
const DoctorEditModal = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-doctors/pages/doctor-edit-modal').then((m) => ({
      default: m.DoctorEditModal,
    })),
  ),
);
const DoctorListPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-doctors/pages/doctor-list-page').then((m) => ({
      default: m.DoctorListPage,
    })),
  ),
);
const DoctorCapacityPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-doctor-capacity/pages/doctor-capacity-page').then((m) => ({
      default: m.DoctorCapacityPage,
    })),
  ),
);
const DoctorServicePricesPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-doctors/pages/doctor-service-prices-page').then((m) => ({
      default: m.DoctorServicePricesPage,
    })),
  ),
);
const RoomCreatePage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-rooms/pages/room-create-page').then((m) => ({
      default: m.RoomCreatePage,
    })),
  ),
);
const RoomEditPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-rooms/pages/room-edit-page').then((m) => ({
      default: m.RoomEditPage,
    })),
  ),
);
const StaffAccountListPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-staff/pages/staff-account-list-page').then((m) => ({
      default: m.StaffAccountListPage,
    })),
  ),
);
const LazyRoleListPage = lazy(() =>
  import('@/features/admin-roles/pages/role-list-page').then((m) => ({
    default: m.RoleListPage,
  })),
);
function RoleListPage(props: ComponentProps<typeof LazyRoleListPage>) {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyRoleListPage {...props} />
    </Suspense>
  );
}
const OperationalReportsPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-reports/pages/operational-reports-page').then((m) => ({
      default: m.OperationalReportsPage,
    })),
  ),
);
const AppointmentPolicyPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-policies/pages/appointment-policy-page').then((m) => ({
      default: m.AppointmentPolicyPage,
    })),
  ),
);
const QueuePolicyPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-policies/pages/queue-policy-page').then((m) => ({
      default: m.QueuePolicyPage,
    })),
  ),
);
const ServicePricingPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-services/pages/service-pricing-page').then((m) => ({
      default: m.ServicePricingPage,
    })),
  ),
);
const MedicinePricePage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-medicine-prices/pages/medicine-price-page').then((m) => ({
      default: m.MedicinePricePage,
    })),
  ),
);
const RoomListPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-rooms/pages/room-list-page').then((m) => ({
      default: m.RoomListPage,
    })),
  ),
);
const DiagnosticStaffAssignmentPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-diagnostic-staff-assignments/pages/diagnostic-staff-assignment-page').then(
      (m) => ({
        default: m.DiagnosticStaffAssignmentPage,
      }),
    ),
  ),
);
const StaffAccountEditPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-staff/pages/staff-account-edit-page').then((m) => ({
      default: m.StaffAccountEditPage,
    })),
  ),
);
const ExaminationServiceCreatePage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-services/pages/examination-service-create-page').then((m) => ({
      default: m.ExaminationServiceCreatePage,
    })),
  ),
);
const ExaminationServiceListPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-services/pages/examination-service-list-page').then((m) => ({
      default: m.ExaminationServiceListPage,
    })),
  ),
);
const DiagnosticServiceListPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-services/pages/diagnostic-service-list-page').then((m) => ({
      default: m.DiagnosticServiceListPage,
    })),
  ),
);
const ServiceEditModal = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-services/pages/service-edit-modal').then((m) => ({
      default: m.ServiceEditModal,
    })),
  ),
);
const StaffAccountCreatePage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-staff/pages/staff-account-create-page').then((m) => ({
      default: m.StaffAccountCreatePage,
    })),
  ),
);
const ExaminationSlotCreatePage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-slots/pages/examination-slot-create-page').then((m) => ({
      default: m.ExaminationSlotCreatePage,
    })),
  ),
);
const ExaminationSlotListPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-slots/pages/examination-slot-list-page').then((m) => ({
      default: m.ExaminationSlotListPage,
    })),
  ),
);
const SlotEditModal = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-slots/pages/slot-edit-modal').then((m) => ({
      default: m.SlotEditModal,
    })),
  ),
);
const AppointmentDetailPage = withRouteSuspense(
  lazy(() =>
    import('@/features/appointment/pages/appointment-detail-page').then((m) => ({
      default: m.AppointmentDetailPage,
    })),
  ),
);
const AppointmentConfirmationPage = withRouteSuspense(
  lazy(() =>
    import('@/features/appointment/pages/appointment-confirmation-page').then((m) => ({
      default: m.AppointmentConfirmationPage,
    })),
  ),
);
const AppointmentListPage = withRouteSuspense(
  lazy(() =>
    import('@/features/appointment/pages/appointment-list-page').then((m) => ({
      default: m.AppointmentListPage,
    })),
  ),
);
const AppointmentPrintPreviewPage = withRouteSuspense(
  lazy(() =>
    import('@/features/appointment/pages/appointment-print-preview-page').then((m) => ({
      default: m.AppointmentPrintPreviewPage,
    })),
  ),
);
const AppointmentQueueTrackingPage = withRouteSuspense(
  lazy(() =>
    import('@/features/appointment/pages/appointment-queue-tracking-page').then((m) => ({
      default: m.AppointmentQueueTrackingPage,
    })),
  ),
);
const AppointmentReviewPage = withRouteSuspense(
  lazy(() =>
    import('@/features/appointment/pages/appointment-review-page').then((m) => ({
      default: m.AppointmentReviewPage,
    })),
  ),
);
const AppointmentSlotBookingPage = withRouteSuspense(
  lazy(() =>
    import('@/features/appointment/pages/appointment-slot-booking-page').then((m) => ({
      default: m.AppointmentSlotBookingPage,
    })),
  ),
);
const BookingEntryPage = withRouteSuspense(
  lazy(() =>
    import('@/features/appointment/pages/booking-entry-page').then((m) => ({
      default: m.BookingEntryPage,
    })),
  ),
);
const DoctorSearchPage = withRouteSuspense(
  lazy(() =>
    import('@/features/appointment/pages/doctor-search-page').then((m) => ({
      default: m.DoctorSearchPage,
    })),
  ),
);
const ExaminationServiceCatalogPage = withRouteSuspense(
  lazy(() =>
    import('@/features/appointment/pages/examination-service-catalog-page').then((m) => ({
      default: m.ExaminationServiceCatalogPage,
    })),
  ),
);
const ServiceSlotBookingPage = withRouteSuspense(
  lazy(() =>
    import('@/features/appointment/pages/service-slot-booking-page').then((m) => ({
      default: m.ServiceSlotBookingPage,
    })),
  ),
);
const DiagnosticDashboardPage = withRouteSuspense(
  lazy(() =>
    import('@/features/diagnostic/pages/diagnostic-dashboard-page').then((m) => ({
      default: m.DiagnosticDashboardPage,
    })),
  ),
);
const DiagnosticOrderReviewPage = withRouteSuspense(
  lazy(() =>
    import('@/features/diagnostic/pages/diagnostic-order-review-page').then((m) => ({
      default: m.DiagnosticOrderReviewPage,
    })),
  ),
);
const DiagnosticExecutionPage = withRouteSuspense(
  lazy(() =>
    import('@/features/diagnostic/pages/diagnostic-execution-page').then((m) => ({
      default: m.DiagnosticExecutionPage,
    })),
  ),
);
const DiagnosticPatientReceivePage = withRouteSuspense(
  lazy(() =>
    import('@/features/diagnostic/pages/diagnostic-patient-receive-page').then((m) => ({
      default: m.DiagnosticPatientReceivePage,
    })),
  ),
);
const DiagnosticQueueManagePage = withRouteSuspense(
  lazy(() =>
    import('@/features/diagnostic/pages/diagnostic-queue-manage-page').then((m) => ({
      default: m.DiagnosticQueueManagePage,
    })),
  ),
);
const DiagnosticResultEntryPage = withRouteSuspense(
  lazy(() =>
    import('@/features/diagnostic/pages/diagnostic-result-entry-page').then((m) => ({
      default: m.DiagnosticResultEntryPage,
    })),
  ),
);
const DiagnosticResultViewPage = withRouteSuspense(
  lazy(() =>
    import('@/features/diagnostic/pages/diagnostic-result-view-page').then((m) => ({
      default: m.DiagnosticResultViewPage,
    })),
  ),
);
const DiagnosticWorklistPage = withRouteSuspense(
  lazy(() =>
    import('@/features/diagnostic/pages/diagnostic-worklist-page').then((m) => ({
      default: m.DiagnosticWorklistPage,
    })),
  ),
);
const DiagnosticMyRoomQueuePage = withRouteSuspense(
  lazy(() =>
    import('@/features/diagnostic/pages/diagnostic-my-room-queue-page').then((m) => ({
      default: m.DiagnosticMyRoomQueuePage,
    })),
  ),
);
const ReturnScheduleWorklistPage = withRouteSuspense(
  lazy(() =>
    import('@/features/return-schedule/pages/return-schedule-worklist-page').then((m) => ({
      default: m.ReturnScheduleWorklistPage,
    })),
  ),
);

const DoctorDashboardPage = withRouteSuspense(
  lazy(() =>
    import('@/features/doctor/pages/doctor-dashboard-page').then((m) => ({
      default: m.DoctorDashboardPage,
    })),
  ),
);
const DoctorKpiDashboardPage = withRouteSuspense(
  lazy(() =>
    import('@/features/kpi-dashboard/pages/doctor-kpi-dashboard-page').then((m) => ({
      default: m.DoctorKpiDashboardPage,
    })),
  ),
);
const DoctorSchedulePage = withRouteSuspense(
  lazy(() =>
    import('@/features/doctor/pages/doctor-schedule-page').then((m) => ({
      default: m.DoctorSchedulePage,
    })),
  ),
);
const DoctorProfilePage = withRouteSuspense(
  lazy(() =>
    import('@/features/doctor/pages/doctor-profile-page').then((m) => ({
      default: m.DoctorProfilePage,
    })),
  ),
);
const DoctorAssignedQueuePage = withRouteSuspense(
  lazy(() =>
    import('@/features/doctor/pages/doctor-assigned-queue-page').then((m) => ({
      default: m.DoctorAssignedQueuePage,
    })),
  ),
);
const DoctorConsultationWorkspacePage = withRouteSuspense(
  lazy(() =>
    import('@/features/doctor/pages/doctor-consultation-workspace-page').then((m) => ({
      default: m.DoctorConsultationWorkspacePage,
    })),
  ),
);
const DoctorMedicalHistoryPage = withRouteSuspense(
  lazy(() =>
    import('@/features/doctor/pages/doctor-medical-history-page').then((m) => ({
      default: m.DoctorMedicalHistoryPage,
    })),
  ),
);
const DoctorDiagnosisPage = withRouteSuspense(
  lazy(() =>
    import('@/features/doctor/pages/doctor-diagnosis-page').then((m) => ({
      default: m.DoctorDiagnosisPage,
    })),
  ),
);
const FamilyProfileDetailPage = withRouteSuspense(
  lazy(() =>
    import('@/features/family/pages/family-profile-detail-page').then((m) => ({
      default: m.FamilyProfileDetailPage,
    })),
  ),
);
const FamilyProfileListPage = withRouteSuspense(
  lazy(() =>
    import('@/features/family/pages/family-profile-list-page').then((m) => ({
      default: m.FamilyProfileListPage,
    })),
  ),
);
const HospitalAdminDashboardPage = withRouteSuspense(
  lazy(() =>
    import('@/features/hospital-admin/pages/hospital-admin-dashboard-page').then((m) => ({
      default: m.HospitalAdminDashboardPage,
    })),
  ),
);
const PatientDiagnosticResultPage = withRouteSuspense(
  lazy(() =>
    import('@/features/patient/pages/patient-diagnostic-result-page').then((m) => ({
      default: m.PatientDiagnosticResultPage,
    })),
  ),
);
const PatientProfilePage = withRouteSuspense(
  lazy(() =>
    import('@/features/patient/pages/patient-profile-page').then((m) => ({
      default: m.PatientProfilePage,
    })),
  ),
);
const AccountSettingsPage = withRouteSuspense(
  lazy(() =>
    import('@/features/patient-records/pages/account-settings-page').then((m) => ({
      default: m.AccountSettingsPage,
    })),
  ),
);
const ForgotPasswordPage = withRouteSuspense(
  lazy(() =>
    import('@/features/auth/pages/forgot-password-page').then((m) => ({
      default: m.ForgotPasswordPage,
    })),
  ),
);
const EkycVerificationPage = withRouteSuspense(
  lazy(() =>
    import('@/features/ekyc/pages/ekyc-verification-page').then((m) => ({
      default: m.EkycVerificationPage,
    })),
  ),
);
const MedicalRecordDetailPage = withRouteSuspense(
  lazy(() =>
    import('@/features/patient-records/pages/medical-record-detail-page').then((m) => ({
      default: m.MedicalRecordDetailPage,
    })),
  ),
);
const MedicalRecordListPage = withRouteSuspense(
  lazy(() =>
    import('@/features/patient-records/pages/medical-record-list-page').then((m) => ({
      default: m.MedicalRecordListPage,
    })),
  ),
);
const PatientPrescriptionDetailPage = withRouteSuspense(
  lazy(() =>
    import('@/features/patient-records/pages/patient-prescription-detail-page').then((m) => ({
      default: m.PatientPrescriptionDetailPage,
    })),
  ),
);
const PatientPrescriptionListPage = withRouteSuspense(
  lazy(() =>
    import('@/features/patient-records/pages/patient-prescription-list-page').then((m) => ({
      default: m.PatientPrescriptionListPage,
    })),
  ),
);
const VisitPaymentPage = withRouteSuspense(
  lazy(() =>
    import('@/features/payment/pages/visit-payment-page').then((m) => ({
      default: m.VisitPaymentPage,
    })),
  ),
);
const MyVisitsPage = withRouteSuspense(
  lazy(() =>
    import('@/features/payment/pages/my-visits-page').then((m) => ({
      default: m.MyVisitsPage,
    })),
  ),
);
const VisitJourneyDetailPage = withRouteSuspense(
  lazy(() =>
    import('@/features/appointment/pages/visit-journey-detail-page').then((m) => ({
      default: m.VisitJourneyDetailPage,
    })),
  ),
);
const PatientPaymentDetailPage = withRouteSuspense(
  lazy(() =>
    import('@/features/payment/pages/patient-payment-detail-page').then((m) => ({
      default: m.PatientPaymentDetailPage,
    })),
  ),
);
const PatientPaymentListPage = withRouteSuspense(
  lazy(() =>
    import('@/features/payment/pages/patient-payment-list-page').then((m) => ({
      default: m.PatientPaymentListPage,
    })),
  ),
);
const PharmacyDashboardPage = withRouteSuspense(
  lazy(() =>
    import('@/features/pharmacy/pages/pharmacy-dashboard-page').then((m) => ({
      default: m.PharmacyDashboardPage,
    })),
  ),
);
const PrescriptionSearchPage = withRouteSuspense(
  lazy(() =>
    import('@/features/pharmacy/pages/prescription-search-page').then((m) => ({
      default: m.PrescriptionSearchPage,
    })),
  ),
);
const ReceptionWorkbenchPage = withRouteSuspense(
  lazy(() =>
    import('@/features/reception/pages/reception-workbench-page').then((m) => ({
      default: m.ReceptionWorkbenchPage,
    })),
  ),
);
const VisitRoutingPage = withRouteSuspense(
  lazy(() =>
    import('@/features/reception/pages/visit-routing-page').then((m) => ({
      default: m.VisitRoutingPage,
    })),
  ),
);
const ReceptionKpiDashboardPage = withRouteSuspense(
  lazy(() =>
    import('@/features/kpi-dashboard/pages/reception-kpi-dashboard-page').then((m) => ({
      default: m.ReceptionKpiDashboardPage,
    })),
  ),
);
const AdminKpiDashboardPage = withRouteSuspense(
  lazy(() =>
    import('@/features/kpi-dashboard/pages/admin-kpi-dashboard-page').then((m) => ({
      default: m.AdminKpiDashboardPage,
    })),
  ),
);
const ScanEntryPage = withRouteSuspense(
  lazy(() =>
    import('@/features/scan/pages/scan-entry-page').then((m) => ({
      default: m.ScanEntryPage,
    })),
  ),
);
const PatientIdentityClaimPage = withRouteSuspense(
  lazy(() =>
    import('@/features/identity-claim/pages/patient-identity-claim-page').then((m) => ({
      default: m.PatientIdentityClaimPage,
    })),
  ),
);
const ReceptionIdentityClaimPage = withRouteSuspense(
  lazy(() =>
    import('@/features/identity-claim/pages/reception-identity-claim-page').then((m) => ({
      default: m.ReceptionIdentityClaimPage,
    })),
  ),
);
const WalkInVisitPage = withRouteSuspense(
  lazy(() =>
    import('@/features/reception/pages/walk-in-visit-page').then((m) => ({
      default: m.WalkInVisitPage,
    })),
  ),
);
const AuditLogListPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-audit/pages/audit-log-list-page').then((m) => ({
      default: m.AuditLogListPage,
    })),
  ),
);
const PaymentExceptionListPage = withRouteSuspense(
  lazy(() =>
    import('@/features/payment-exceptions/pages/payment-exception-list-page').then((m) => ({
      default: m.PaymentExceptionListPage,
    })),
  ),
);
const IntegrationConfigPage = withRouteSuspense(
  lazy(() =>
    import('@/features/admin-integrations/pages/integration-config-page').then((m) => ({
      default: m.IntegrationConfigPage,
    })),
  ),
);
const SystemAdminDashboardPage = withRouteSuspense(
  lazy(() =>
    import('@/features/system-admin/pages/system-admin-dashboard-page').then((m) => ({
      default: m.SystemAdminDashboardPage,
    })),
  ),
);
const DoctorReviewDiagnosticsPage = withRouteSuspense(
  lazy(() =>
    import('@/features/doctor/pages/doctor-review-diagnostics-page').then((m) => ({
      default: m.DoctorReviewDiagnosticsPage,
    })),
  ),
);
const DoctorDiagnosticResultsTrackingPage = withRouteSuspense(
  lazy(() =>
    import('@/features/doctor/pages/doctor-diagnostic-results-tracking-page').then((m) => ({
      default: m.DoctorDiagnosticResultsTrackingPage,
    })),
  ),
);
const DispenseWorkbenchPage = withRouteSuspense(
  lazy(() =>
    import('@/features/pharmacy/pages/dispense-workbench-page').then((m) => ({
      default: m.DispenseWorkbenchPage,
    })),
  ),
);
const FefoBatchSelectionPage = withRouteSuspense(
  lazy(() =>
    import('@/features/pharmacy/pages/fefo-batch-selection-page').then((m) => ({
      default: m.FefoBatchSelectionPage,
    })),
  ),
);
const PharmacyInventoryPage = withRouteSuspense(
  lazy(() =>
    import('@/features/pharmacy/pages/pharmacy-inventory-page').then((m) => ({
      default: m.PharmacyInventoryPage,
    })),
  ),
);
const DispensingResultPage = withRouteSuspense(
  lazy(() =>
    import('@/features/pharmacy/pages/dispensing-result-page').then((m) => ({
      default: m.DispensingResultPage,
    })),
  ),
);
const DoctorCreatePrescriptionPage = withRouteSuspense(
  lazy(() =>
    import('@/features/doctor/pages/doctor-create-prescription-page').then((m) => ({
      default: m.DoctorCreatePrescriptionPage,
    })),
  ),
);

export function AppRouter() {
  return <AppRoutes />;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/booking" element={<BookingEntryPage />} />
      <Route path="/appointment/book" element={<BookingEntryPage />} />
      <Route path="/services" element={<ExaminationServiceCatalogPage />} />
      <Route path="/services/:serviceId" element={<ExaminationServiceCatalogPage />} />
      <Route path="/services/:serviceId/booking" element={<ServiceSlotBookingPage />} />
      <Route path="/appointment/services" element={<ExaminationServiceCatalogPage />} />
      <Route path="/appointment/services/:serviceId" element={<ExaminationServiceCatalogPage />} />
      <Route path="/appointment/services/:serviceId/booking" element={<ServiceSlotBookingPage />} />
      <Route path="/doctors" element={<DoctorSearchPage />} />
      <Route path="/doctors/:doctorId" element={<DoctorSearchPage />} />
      <Route path="/doctors/:doctorId/booking" element={<AppointmentSlotBookingPage />} />
      <Route path="/appointment/doctors" element={<DoctorSearchPage />} />
      <Route path="/appointment/doctors/:doctorId" element={<DoctorSearchPage />} />
      <Route
        path="/appointment/doctors/:doctorId/booking"
        element={<AppointmentSlotBookingPage />}
      />
      <Route path="/appointment/review" element={<AppointmentReviewPage />} />
      <Route
        path="/appointment/confirmation/:appointmentId"
        element={<AppointmentConfirmationPage />}
      />
      <Route path="/appointments/review" element={<AppointmentReviewPage />} />
      <Route
        path="/appointments"
        element={
          <RequirePatientPortal>
            <AppointmentListPage />
          </RequirePatientPortal>
        }
      />
      <Route
        path="/appointments/:appointmentId/print"
        element={
          <RequirePatientPortal>
            <AppointmentPrintPreviewPage />
          </RequirePatientPortal>
        }
      />
      <Route
        path="/appointments/:appointmentId/queue"
        element={
          <RequirePatientPortal>
            <AppointmentQueueTrackingPage />
          </RequirePatientPortal>
        }
      />
      <Route
        path="/appointments/:appointmentId"
        element={
          <RequirePatientPortal>
            <AppointmentDetailPage />
          </RequirePatientPortal>
        }
      />
      <Route
        path="/patient/visits"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <MyVisitsPage />
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/patient/visits/:visitIdOrCode/timeline"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <VisitJourneyDetailPage audience="patient" />
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/payments"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <RequireRole allowedRoles={['PATIENT']}>
                <PatientPaymentListPage />
              </RequireRole>
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/payments/visits/:visitIdOrCode"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <VisitPaymentPage />
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/patient/payments/visits/:visitIdOrCode"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <VisitPaymentPage />
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/payments/:visitCode"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <RequireRole allowedRoles={['PATIENT']}>
                <PatientPaymentDetailPage />
              </RequireRole>
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/patient"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <HomePage />
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/patient/home"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <HomePage />
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/login"
        element={
          <GuestOnly>
            <LoginPage />
          </GuestOnly>
        }
      />
      <Route
        path="/forgot-password"
        element={
          <GuestOnly>
            <ForgotPasswordPage />
          </GuestOnly>
        }
      />
      <Route
        path="/register"
        element={
          <GuestOnly>
            <RegisterPage />
          </GuestOnly>
        }
      />
      {/* Tài khoản đăng ký đang PENDING chỉ có registration-scope token, chưa có phiên đầy đủ
          → route này KHÔNG đặt sau RequireAuth/GuestOnly. API vẫn được bảo vệ phía server. */}
      <Route path="/register/verify-identity" element={<EkycVerificationPage />} />
      {/* QR-1: mã in trên phiếu (https://<domain>/s/<CODE>). Chưa login → /login?returnUrl=/s/<CODE>. */}
      <Route
        path="/s/:code"
        element={
          <RequireAuth>
            <ScanEntryPage />
          </RequireAuth>
        }
      />
      <Route
        path="/reception"
        element={
          <RequireAuth>
            <RequireReception>
              <ReceptionWorkbenchPage />
            </RequireReception>
          </RequireAuth>
        }
      />
      <Route
        path="/reception/workbench"
        element={
          <RequireAuth>
            <RequireReception>
              <Navigate to="/reception" replace />
            </RequireReception>
          </RequireAuth>
        }
      />
      <Route
        path="/reception/dashboard"
        element={
          <RequireAuth>
            <RequireReception>
              <Navigate to="/reception?tab=checkin" replace />
            </RequireReception>
          </RequireAuth>
        }
      />
      <Route
        path="/reception/kpi"
        element={
          <RequireAuth>
            <RequireRole allowedRoles={['RECEPTION', 'HOSPITAL_ADMIN']}>
              <ReceptionKpiDashboardPage />
            </RequireRole>
          </RequireAuth>
        }
      />
      <Route
        path="/reception/routing/:visitIdOrCode?"
        element={
          <RequireAuth>
            <RequireRole allowedRoles={['RECEPTION', 'HOSPITAL_ADMIN']}>
              <VisitRoutingPage />
            </RequireRole>
          </RequireAuth>
        }
      />
      <Route
        path="/reception/patients"
        element={
          <RequireAuth>
            <RequireReception>
              <Navigate to="/reception?tab=checkin&search=1" replace />
            </RequireReception>
          </RequireAuth>
        }
      />
      <Route
        path="/reception/walk-in"
        element={
          <RequireAuth>
            <RequireReception>
              <WalkInVisitPage />
            </RequireReception>
          </RequireAuth>
        }
      />
      <Route
        path="/reception/queue"
        element={
          <RequireAuth>
            <RequireReception>
              <Navigate to="/reception?tab=queue" replace />
            </RequireReception>
          </RequireAuth>
        }
      />
      <Route
        path="/reception/assign-room"
        element={
          <RequireAuth>
            <RequireReception>
              <Navigate to="/reception?tab=queue" replace />
            </RequireReception>
          </RequireAuth>
        }
      />
      <Route
        path="/reception/visits/:visitIdOrCode/timeline"
        element={
          <RequireAuth>
            <RequireReception>
              <VisitJourneyDetailPage audience="reception" />
            </RequireReception>
          </RequireAuth>
        }
      />
      <Route
        path="/reception/identity-claims"
        element={
          <RequireAuth>
            <RequireIdentityClaimVerify>
              <ReceptionIdentityClaimPage />
            </RequireIdentityClaimVerify>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorDashboardPage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/kpi"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorKpiDashboardPage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/schedule"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorSchedulePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/profile"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorProfilePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/assigned-queue"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorAssignedQueuePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/visits/:visitIdOrCode/timeline"
        element={
          <RequireAuth>
            <RequireDoctor>
              <VisitJourneyDetailPage audience="doctor" />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      {/* Dải lộ trình của KTV CLS/dược dùng alias staff; chỉ 2 vai này được mở route. */}
      <Route
        path="/visits/:visitIdOrCode/timeline"
        element={
          <RequireAuth>
            <RequireRole allowedRoles={['DIAGNOSTIC_STAFF', 'PHARMACY_STAFF']}>
              <VisitJourneyDetailPage audience="staff" />
            </RequireRole>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/consultation"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorConsultationWorkspacePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/consultation/:visitIdOrCode"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorConsultationWorkspacePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/consultation/:visitIdOrCode/clinical-examination"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorConsultationWorkspacePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/diagnosis"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorDiagnosisPage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/consultation/:visitIdOrCode/diagnosis"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorDiagnosisPage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/visits/:visitIdOrCode/clinical-examination"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorConsultationWorkspacePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/consultation/:visitIdOrCode/diagnostic-orders"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorConsultationWorkspacePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/visits/:visitIdOrCode/diagnostic-orders"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorConsultationWorkspacePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/consultation/:visitIdOrCode/additional-diagnostic-orders"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorConsultationWorkspacePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/consultation/:visitIdOrCode/additional-diagnostic-order"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorConsultationWorkspacePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/visits/:visitIdOrCode/additional-diagnostic-orders"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorConsultationWorkspacePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/visits/:visitIdOrCode/additional-diagnostic-order"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorConsultationWorkspacePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/consultation/:visitIdOrCode/complete"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorConsultationWorkspacePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/consultation/:visitIdOrCode/complete-visit"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorConsultationWorkspacePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/visits/:visitIdOrCode/complete"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorConsultationWorkspacePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/visits/:visitIdOrCode/complete-visit"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorConsultationWorkspacePage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/medical-history"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorMedicalHistoryPage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/patients/:patientIdOrCode/medical-history"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorMedicalHistoryPage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/visits/:visitIdOrCode/medical-history"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorMedicalHistoryPage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/consultation/:visitIdOrCode/medical-history"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorMedicalHistoryPage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticDashboardPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/my-room-queue"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticMyRoomQueuePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/worklist"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticWorklistPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/worklist/:orderIdOrCode"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticWorklistPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/orders/worklist"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticWorklistPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/execution"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticExecutionPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/execution/:orderIdOrCode"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticExecutionPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/orders/execution"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticExecutionPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/orders/:orderIdOrCode/execution"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticExecutionPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/workbench/execution"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticExecutionPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/orders"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticOrderReviewPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/orders/review"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticOrderReviewPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/orders/:orderIdOrCode"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticOrderReviewPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/orders/:orderIdOrCode/review"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticOrderReviewPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/workbench/orders"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticOrderReviewPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/workbench/orders/:orderIdOrCode"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticOrderReviewPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/queue"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticQueueManagePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/queue/:entryIdOrCode"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticQueueManagePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/queues"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticQueueManagePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/workbench/queue"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticQueueManagePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/workbench/queue/:entryIdOrCode"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticQueueManagePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/queue-entries"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticQueueManagePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/queue-entries/:entryIdOrCode"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticQueueManagePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/orders/receive"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticPatientReceivePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/orders/receive-patient"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticPatientReceivePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/orders/:orderIdOrCode/receive"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticPatientReceivePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/orders/:orderIdOrCode/receive-patient"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticPatientReceivePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/receive-patient"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticPatientReceivePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/patients/receive"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticPatientReceivePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/patients/:orderIdOrCode/receive"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticPatientReceivePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/workbench/receive"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticPatientReceivePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/workbench/orders/:orderIdOrCode/receive"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticPatientReceivePage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/results"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticResultEntryPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/results/view"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticResultViewPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/results/:orderIdOrCode/view"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticResultViewPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/orders/:orderIdOrCode/result/view"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticResultViewPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/results/:orderIdOrCode"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <DiagnosticResultEntryPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/return-schedules"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <ReturnScheduleWorklistPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/diagnostic/return-schedules/:scheduleIdOrCode"
        element={
          <RequireAuth>
            <RequireDiagnostic>
              <ReturnScheduleWorklistPage />
            </RequireDiagnostic>
          </RequireAuth>
        }
      />
      <Route
        path="/pharmacy"
        element={
          <RequireAuth>
            <RequirePharmacy>
              <PharmacyWorkbenchRedirect />
            </RequirePharmacy>
          </RequireAuth>
        }
      />
      <Route
        path="/pharmacy/overview"
        element={
          <RequireAuth>
            <RequirePharmacy>
              <PharmacyDashboardPage />
            </RequirePharmacy>
          </RequireAuth>
        }
      />
      <Route
        path="/pharmacy/dispense-workbench"
        element={
          <RequireAuth>
            <RequirePharmacy>
              <DispenseWorkbenchPage />
            </RequirePharmacy>
          </RequireAuth>
        }
      />
      <Route
        path="/pharmacy/inventory"
        element={
          <RequireAuth>
            <RequirePharmacy>
              <PharmacyInventoryPage />
            </RequirePharmacy>
          </RequireAuth>
        }
      />
      <Route
        path="/pharmacy/history"
        element={
          <RequireAuth>
            <RequirePharmacy>
              <Navigate to="/pharmacy/dispense-workbench?tab=dispensed" replace />
            </RequirePharmacy>
          </RequireAuth>
        }
      />
      <Route
        path="/pharmacy/prescriptions"
        element={
          <RequireAuth>
            <RequirePharmacy>
              <PrescriptionSearchPage />
            </RequirePharmacy>
          </RequireAuth>
        }
      />
      <Route
        path="/admin"
        element={
          <RequireAuth>
            <RequireAdmin>
              <Navigate to="/admin/services" replace />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/identity-claims"
        element={
          <RequireAuth>
            <RequireIdentityClaimVerify adminOnly>
              <ReceptionIdentityClaimPage />
            </RequireIdentityClaimVerify>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/payment-exceptions"
        element={
          <RequireAuth>
            <RequireAdmin>
              <PaymentExceptionListPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/staff"
        element={
          <RequireAuth>
            <RequireAdmin>
              <StaffAccountListPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/diagnostic-staff-assignments"
        element={
          <RequireAuth>
            <RequireAdmin>
              <DiagnosticStaffAssignmentPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/roles"
        element={
          <RequireAuth>
            <RequireAdmin>
              <RoleListPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/roles/new"
        element={
          <RequireAuth>
            <RequireSystemAdmin>
              <RoleListPage initialCreateOpen />
            </RequireSystemAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/roles/permissions"
        element={
          <RequireAuth>
            <RequireAdmin>
              <RoleListPage initialView="matrix" />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/roles/access-check"
        element={
          <RequireAuth>
            <RequireAdmin>
              <RoleListPage initialView="access-check" />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/doctors/capacity"
        element={
          <RequireAuth>
            <RequireAdmin>
              <DoctorCapacityPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/doctors"
        element={
          <RequireAuth>
            <RequireAdmin>
              <DoctorListPage />
            </RequireAdmin>
          </RequireAuth>
        }
      >
        <Route path=":doctorId/edit" element={<DoctorEditModal />} />
      </Route>
      <Route
        path="/admin/doctors/new"
        element={
          <RequireAuth>
            <RequireAdmin>
              <DoctorCreatePage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/doctors/prices"
        element={
          <RequireAuth>
            <RequireAdmin>
              <DoctorServicePricesPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/staff/new"
        element={
          <RequireAuth>
            <RequireSystemAdmin>
              <StaffAccountCreatePage />
            </RequireSystemAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/staff/:id/edit"
        element={
          <RequireAuth>
            <RequireSystemAdmin>
              <StaffAccountEditPage />
            </RequireSystemAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/departments"
        element={
          <RequireAuth>
            <RequireAdmin>
              <DepartmentListPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/services"
        element={
          <RequireAuth>
            <RequireAdmin>
              <ExaminationServiceListPage />
            </RequireAdmin>
          </RequireAuth>
        }
      >
        <Route path=":serviceId/edit" element={<ServiceEditModal />} />
      </Route>
      <Route
        path="/admin/diagnostic-services"
        element={
          <RequireAuth>
            <RequireHospitalAdmin>
              <DiagnosticServiceListPage />
            </RequireHospitalAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/departments/new"
        element={
          <RequireAuth>
            <RequireAdmin>
              <DepartmentCreatePage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/departments/:id/edit"
        element={
          <RequireAuth>
            <RequireAdmin>
              <DepartmentEditPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/services/new"
        element={
          <RequireAuth>
            <RequireAdmin>
              <ExaminationServiceCreatePage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/examination-services"
        element={
          <RequireAuth>
            <RequireAdmin>
              <ExaminationServiceListPage />
            </RequireAdmin>
          </RequireAuth>
        }
      >
        <Route path=":serviceId/edit" element={<ServiceEditModal />} />
      </Route>
      <Route
        path="/admin/examination-services/new"
        element={
          <RequireAuth>
            <RequireAdmin>
              <ExaminationServiceCreatePage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/rooms"
        element={
          <RequireAuth>
            <RequireAdmin>
              <RoomListPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/slots"
        element={
          <RequireAuth>
            <RequireAdmin>
              <ExaminationSlotListPage />
            </RequireAdmin>
          </RequireAuth>
        }
      >
        <Route path=":slotId/edit" element={<SlotEditModal />} />
      </Route>
      <Route
        path="/admin/slots/new"
        element={
          <RequireAuth>
            <RequireAdmin>
              <ExaminationSlotCreatePage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/examination-slots"
        element={
          <RequireAuth>
            <RequireAdmin>
              <ExaminationSlotListPage />
            </RequireAdmin>
          </RequireAuth>
        }
      >
        <Route path=":slotId/edit" element={<SlotEditModal />} />
      </Route>
      <Route
        path="/admin/examination-slots/new"
        element={
          <RequireAuth>
            <RequireAdmin>
              <ExaminationSlotCreatePage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/rooms/new"
        element={
          <RequireAuth>
            <RequireAdmin>
              <RoomCreatePage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/rooms/:id/edit"
        element={
          <RequireAuth>
            <RequireAdmin>
              <RoomEditPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/reports"
        element={
          <RequireAuth>
            <RequireAdmin>
              <OperationalReportsPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/kpi"
        element={
          <RequireAuth>
            <RequireHospitalAdmin>
              <AdminKpiDashboardPage />
            </RequireHospitalAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/pricing"
        element={
          <RequireAuth>
            <RequireAdmin>
              <ServicePricingPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/service-pricing"
        element={
          <RequireAuth>
            <RequireAdmin>
              <ServicePricingPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/medicine-prices"
        element={
          <RequireAuth>
            <RequireAdmin>
              <MedicinePricePage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/medicine-pricing"
        element={
          <RequireAuth>
            <RequireAdmin>
              <MedicinePricePage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/policies"
        element={
          <RequireAuth>
            <RequireAdmin>
              <AppointmentPolicyPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/appointment-policy"
        element={
          <RequireAuth>
            <RequireAdmin>
              <AppointmentPolicyPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/queue-policy"
        element={
          <RequireAuth>
            <RequireAdmin>
              <QueuePolicyPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/hospital-admin"
        element={
          <RequireAuth>
            <RequireAdmin>
              <HospitalAdminDashboardPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/system-admin"
        element={
          <RequireAuth>
            <RequireSystemAdmin>
              <SystemAdminDashboardPage />
            </RequireSystemAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/audit-logs"
        element={
          <RequireAuth>
            <RequireAdmin>
              <AuditLogListPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/system-admin/audit-logs"
        element={
          <RequireAuth>
            <RequireSystemAdmin>
              <AuditLogListPage />
            </RequireSystemAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/admin/integrations"
        element={
          <RequireAuth>
            <RequireAdmin>
              <IntegrationConfigPage />
            </RequireAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/system-admin/integrations"
        element={
          <RequireAuth>
            <RequireSystemAdmin>
              <IntegrationConfigPage />
            </RequireSystemAdmin>
          </RequireAuth>
        }
      />
      <Route
        path="/verify-otp"
        element={
          <GuestOnly>
            <VerifyOtpPage />
          </GuestOnly>
        }
      />
      <Route path="/profile" element={<PatientProfilePage />} />
      <Route
        path="/patient/profile"
        element={
          <RequirePatientPortal>
            <PatientProfilePage />
          </RequirePatientPortal>
        }
      />
      <Route
        path="/patient/identity-claims"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <RequireRole allowedRoles={['PATIENT']}>
                <PatientIdentityClaimPage />
              </RequireRole>
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/patient/diagnostic-results"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <RequireRole allowedRoles={['PATIENT']}>
                <PatientDiagnosticResultPage />
              </RequireRole>
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/patient/diagnostic-results/:orderCode"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <RequireRole allowedRoles={['PATIENT']}>
                <PatientDiagnosticResultPage />
              </RequireRole>
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/patient/emr/diagnostic-result"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <RequireRole allowedRoles={['PATIENT']}>
                <PatientDiagnosticResultPage />
              </RequireRole>
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/emr/diagnostic-result/:orderCode"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <RequireRole allowedRoles={['PATIENT']}>
                <PatientDiagnosticResultPage />
              </RequireRole>
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/emr"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <RequireRole allowedRoles={['PATIENT']}>
                <MedicalRecordListPage />
              </RequireRole>
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/patient/emr"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <RequireRole allowedRoles={['PATIENT']}>
                <MedicalRecordListPage />
              </RequireRole>
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/patient/prescriptions"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <RequireRole allowedRoles={['PATIENT']}>
                <PatientPrescriptionListPage />
              </RequireRole>
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/emr/prescriptions"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <RequireRole allowedRoles={['PATIENT']}>
                <PatientPrescriptionListPage />
              </RequireRole>
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/emr/prescriptions/:prescriptionCode"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <RequireRole allowedRoles={['PATIENT']}>
                <PatientPrescriptionDetailPage />
              </RequireRole>
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/patient/prescriptions/:prescriptionCode"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <RequireRole allowedRoles={['PATIENT']}>
                <PatientPrescriptionDetailPage />
              </RequireRole>
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/emr/:recordId"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <RequireRole allowedRoles={['PATIENT']}>
                <MedicalRecordDetailPage />
              </RequireRole>
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/patient/emr/:recordId"
        element={
          <RequireAuth>
            <RequirePatientPortal>
              <RequireRole allowedRoles={['PATIENT']}>
                <MedicalRecordDetailPage />
              </RequireRole>
            </RequirePatientPortal>
          </RequireAuth>
        }
      />
      <Route
        path="/settings"
        element={
          <RequireAuth>
            <AccountSettingsPage />
          </RequireAuth>
        }
      />
      <Route
        path="/patient/settings"
        element={
          <RequireAuth>
            <AccountSettingsPage />
          </RequireAuth>
        }
      />
      <Route
        path="/family"
        element={
          <RequirePatientPortal>
            <FamilyProfileListPage />
          </RequirePatientPortal>
        }
      />
      <Route
        path="/patient/family"
        element={
          <RequirePatientPortal>
            <FamilyProfileListPage />
          </RequirePatientPortal>
        }
      />
      <Route
        path="/family/:memberId"
        element={
          <RequirePatientPortal>
            <FamilyProfileDetailPage />
          </RequirePatientPortal>
        }
      />
      <Route
        path="/patient/family/:memberId"
        element={
          <RequirePatientPortal>
            <FamilyProfileDetailPage />
          </RequirePatientPortal>
        }
      />
      <Route
        path="/doctor/diagnostic-results/tracking"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorDiagnosticResultsTrackingPage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/diagnostic-results"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorReviewDiagnosticsPage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/consultation/:visitIdOrCode/diagnostic-results"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorReviewDiagnosticsPage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/pharmacy/prepare"
        element={
          <RequireAuth>
            <RequirePharmacy>
              <PharmacyWorkbenchRedirect />
            </RequirePharmacy>
          </RequireAuth>
        }
      />
      <Route
        path="/pharmacy/prescriptions/:prescriptionCode/prepare"
        element={
          <RequireAuth>
            <RequirePharmacy>
              <PharmacyPrescriptionStepRedirect />
            </RequirePharmacy>
          </RequireAuth>
        }
      />
      <Route
        path="/pharmacy/fefo-batches"
        element={
          <RequireAuth>
            <RequirePharmacy>
              <FefoBatchSelectionPage />
            </RequirePharmacy>
          </RequireAuth>
        }
      />
      <Route
        path="/pharmacy/prescriptions/:prescriptionCode/fefo-batches"
        element={
          <RequireAuth>
            <RequirePharmacy>
              <FefoBatchSelectionPage />
            </RequirePharmacy>
          </RequireAuth>
        }
      />
      <Route
        path="/pharmacy/dispense"
        element={
          <RequireAuth>
            <RequirePharmacy>
              <PharmacyWorkbenchRedirect />
            </RequirePharmacy>
          </RequireAuth>
        }
      />
      <Route
        path="/pharmacy/prescriptions/:prescriptionCode/dispense"
        element={
          <RequireAuth>
            <RequirePharmacy>
              <PharmacyPrescriptionStepRedirect />
            </RequirePharmacy>
          </RequireAuth>
        }
      />
      <Route
        path="/pharmacy/dispensing-result"
        element={
          <RequireAuth>
            <RequirePharmacy>
              <DispensingResultPage />
            </RequirePharmacy>
          </RequireAuth>
        }
      />
      <Route
        path="/pharmacy/dispensing/:dispenseCode"
        element={
          <RequireAuth>
            <RequirePharmacy>
              <DispensingResultPage />
            </RequirePharmacy>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/prescriptions/new"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorCreatePrescriptionPage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route
        path="/doctor/consultation/:visitIdOrCode/prescription"
        element={
          <RequireAuth>
            <RequireDoctor>
              <DoctorCreatePrescriptionPage />
            </RequireDoctor>
          </RequireAuth>
        }
      />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
