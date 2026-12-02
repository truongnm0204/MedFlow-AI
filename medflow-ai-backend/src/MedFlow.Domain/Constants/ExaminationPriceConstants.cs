namespace MedFlow.Domain.Constants;

public static class ExaminationPriceSources
{
    /// <summary>Price taken from the service's default price list.</summary>
    public const string ServiceDefault = "SERVICE_DEFAULT";

    /// <summary>Price taken from a doctor-specific price configured by Hospital Admin.</summary>
    public const string DoctorService = "DOCTOR_SERVICE";
}

public static class ExaminationPriceModes
{
    /// <summary>Booking by service only; the confirmed price is the service default.</summary>
    public const string Service = "SERVICE";

    /// <summary>Booking by a specific doctor; the confirmed price follows the doctor+service pair.</summary>
    public const string Doctor = "DOCTOR";
}

public static class DoctorPriceChangeSources
{
    /// <summary>Hospital actively coordinates/reassigns the doctor.</summary>
    public const string Hospital = "HOSPITAL";

    /// <summary>Patient proactively asks to switch to a specific doctor.</summary>
    public const string Patient = "PATIENT";
}
