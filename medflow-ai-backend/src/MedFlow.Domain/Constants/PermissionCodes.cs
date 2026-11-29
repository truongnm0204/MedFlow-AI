namespace MedFlow.Domain.Constants;

/// <summary>
/// Canonical fine-grained RBAC permission codes matching the database <c>permissions</c> table.
/// </summary>
public static class PermissionCodes
{
    public const string PatientProfileRead = "PATIENT_PROFILE_READ";
    public const string AppointmentBook = "APPOINTMENT_BOOK";
    public const string PatientCheckin = "PATIENT_CHECKIN";
    public const string VisitAssign = "VISIT_ASSIGN";
    public const string QueueManage = "QUEUE_MANAGE";
    public const string MedicalRecordWrite = "MEDICAL_RECORD_WRITE";
    public const string DiagnosticOrder = "DIAGNOSTIC_ORDER";
    public const string DiagnosticResultWrite = "DIAGNOSTIC_RESULT_WRITE";
    public const string PrescriptionIssue = "PRESCRIPTION_ISSUE";
    public const string MedicineDispense = "MEDICINE_DISPENSE";
    public const string HospitalConfig = "HOSPITAL_CONFIG";
    public const string UserManage = "USER_MANAGE";
    public const string AuditRead = "AUDIT_READ";
    public const string PaymentView = "PAYMENT_VIEW";
    public const string PaymentCollect = "PAYMENT_COLLECT";
    public const string PatientIdentityVerify = "PATIENT_IDENTITY_VERIFY";
    public const string QueueEnroll = "QUEUE_ENROLL";
    public const string VisitReturnSchedule = "VISIT_RETURN_SCHEDULE";
    public const string DiagnosticReroute = "DIAGNOSTIC_REROUTE";

    // #872 / #876 — financial exception handling and administrative check-out.
    public const string PaymentExceptionResolve = "PAYMENT_EXCEPTION_RESOLVE";
    public const string VisitAdminCheckout = "VISIT_ADMIN_CHECKOUT";

    // WQ-G3 #868: chọn lô thuốc lệch ưu tiên FEFO (bắt buộc kèm lý do + audit).
    public const string PharmacyFefoOverride = "PHARMACY_FEFO_OVERRIDE";

    // Clinical Session Recovery authority (PR #859 / F01 Option B) — catalog-only, never blanket-granted.
    public const string ClinicalSessionRecoveryGrant = "CLINICAL_SESSION_RECOVERY_GRANT";
    public const string ClinicalSessionRecover = "CLINICAL_SESSION_RECOVER";
}
