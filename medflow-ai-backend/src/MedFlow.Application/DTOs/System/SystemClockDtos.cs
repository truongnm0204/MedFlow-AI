namespace MedFlow.Application.DTOs.System;

/// <summary>
/// Business clock snapshot. <see cref="NowUtc"/> is ISO-8601 with a trailing <c>Z</c>;
/// <see cref="OffsetSeconds"/> is the demo shift (positive = future) and is always 0 outside demo mode.
/// </summary>
public sealed record SystemClockResponse(string NowUtc, long OffsetSeconds, bool IsDemo);

/// <summary>
/// Demo clock change request. <c>At</c> is a Vietnam wall-clock time formatted
/// <c>yyyy-MM-ddTHH:mm</c>; <c>Reset</c> restores real time and wins over <c>At</c>.
/// </summary>
public sealed record DemoClockChangeRequest(string? At = null, bool? Reset = null);
