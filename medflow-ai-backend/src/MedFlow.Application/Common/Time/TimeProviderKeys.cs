namespace MedFlow.Application.Common.Time;

/// <summary>
/// DI keys for <see cref="TimeProvider"/> registrations. The unkeyed provider is the business clock
/// (optionally <see cref="DemoTimeProvider"/>); the <see cref="System"/> key always resolves real
/// wall-clock time for auth, security and technical audit.
/// </summary>
public static class TimeProviderKeys
{
    public const string System = "medflow-system-clock";
}
