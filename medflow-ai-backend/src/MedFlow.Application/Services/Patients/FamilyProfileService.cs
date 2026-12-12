using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Patients;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Options;
using MedFlow.Application.Services.Appointments;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace MedFlow.Application.Services.Patients;

public sealed class FamilyProfileService : IFamilyProfileService
{
    public const string PendingReviewAuditAction = "FAMILY_LINK_PENDING_REVIEW";

    private const string MaskedVerifiedText = "****** (Đã xác thực CCCD)";
    private const string UnverifiedIdentityText = "Chưa cập nhật CCCD";
    private const string PendingRedactedFullName = "Hồ sơ chờ xác minh";
    private const string PendingVerificationLabel = "Chờ xác minh";
    private const string RejectedVerificationLabel = "Yêu cầu bị từ chối";

    private readonly IApplicationDbContext _db;
    private readonly IOptions<IdentityHashOptions>? _hashOptions;
    private readonly TimeProvider _timeProvider;
    private readonly IRealtimeAccessRevoker _accessRevoker;
    private readonly IAuditLogger? _audit;

    public FamilyProfileService(
        IApplicationDbContext db,
        IOptions<IdentityHashOptions>? hashOptions = null,
        TimeProvider? timeProvider = null,
        IRealtimeAccessRevoker? accessRevoker = null,
        IAuditLogger? audit = null)
    {
        _db = db;
        _hashOptions = hashOptions;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _accessRevoker = accessRevoker ?? MedFlow.Application.Services.Realtime.NullRealtimeAccessRevoker.Instance;
        _audit = audit;
    }

    public async Task<IReadOnlyList<FamilyMemberResponse>> GetFamilyMembersAsync(
        long userId,
        bool includeSelf = true,
        CancellationToken ct = default)
    {
        var self = await LoadActiveSelfAsync(userId, ct);
        var nowLocal = HospitalClock.GetNow(_timeProvider);

        var links = await _db.PatientFamilyLinks
            .AsNoTracking()
            .Include(l => l.MemberPatient)
            .Where(l =>
                l.OwnerPatientId == self.Id &&
                (l.RevokedAt == null || l.VerificationStatus == "REJECTED") &&
                (l.ValidUntil == null || l.ValidUntil > nowLocal))
            .OrderBy(l => l.MemberPatientId)
            .ToListAsync(ct);

        var phiMemberIds = (await _db.PatientFamilyLinks
                .AsNoTracking()
                .Include(l => l.MemberPatient)
                .WherePhiMemberOf(self.Id, nowLocal)
                .Select(l => l.MemberPatientId)
                .ToListAsync(ct))
            .ToHashSet();

        var result = new List<FamilyMemberResponse>();

        if (includeSelf)
        {
            result.Add(BuildSelfResponse(self));
        }

        foreach (var link in links)
        {
            var member = link.MemberPatient;
            if (member is null || !string.Equals(member.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
                continue;

            var canViewPhi = phiMemberIds.Contains(member.Id);
            result.Add(BuildMemberResponse(self, member, link, nowLocal, canViewPhi, 0, false, null));
        }

        return result;
    }

    public async Task<FamilyMemberResponse> GetFamilyMemberDetailAsync(
        long userId,
        string identifier,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(identifier))
            throw new ValidationException("Mã hồ sơ người thân không hợp lệ.");

        var self = await LoadActiveSelfAsync(userId, ct);
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var (parsedId, parsedCode, isSelf) = ParseMemberIdentifier(identifier);

        if (isSelf ||
            (parsedId.HasValue && parsedId.Value == self.Id) ||
            (!string.IsNullOrEmpty(parsedCode) && (string.Equals(parsedCode, self.PatientCode, StringComparison.OrdinalIgnoreCase) || string.Equals(identifier.Trim(), self.PatientCode, StringComparison.OrdinalIgnoreCase))))
        {
            return BuildSelfResponse(self);
        }

        var linksQuery = _db.PatientFamilyLinks
            .AsNoTracking()
            .Include(l => l.MemberPatient)
            .Where(l =>
                l.OwnerPatientId == self.Id &&
                (l.RevokedAt == null || l.VerificationStatus == "REJECTED") &&
                (l.ValidUntil == null || l.ValidUntil > nowLocal));

        PatientFamilyLink? link;
        if (parsedId.HasValue)
        {
            link = await linksQuery.FirstOrDefaultAsync(l => l.MemberPatientId == parsedId.Value, ct);
        }
        else
        {
            var trimmed = identifier.Trim();
            link = await linksQuery.FirstOrDefaultAsync(l =>
                l.MemberPatient != null &&
                (l.VerificationStatus == null || l.VerificationStatus.ToUpper() != "PENDING" || l.MemberCreatedByOwner) &&
                (l.MemberPatient.PatientCode == parsedCode || l.MemberPatient.PatientCode == trimmed), ct);
        }

        if (link is null || link.MemberPatient is null)
            throw new NotFoundException("FamilyMember", identifier);

        var member = link.MemberPatient;
        if (!string.Equals(member.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
            throw new NotFoundException("FamilyMember", identifier);

        var canViewPhi = await _db.PatientFamilyLinks
            .AsNoTracking()
            .Include(l => l.MemberPatient)
            .WherePhiMemberOf(self.Id, nowLocal)
            .AnyAsync(l => l.MemberPatientId == member.Id, ct);

        var visitsCount = 0;
        var hasActiveAppointment = false;
        string? activeAppointmentDetails = null;

        if (canViewPhi)
        {
            visitsCount = await _db.Visits
                .AsNoTracking()
                .CountAsync(v => v.PatientId == member.Id, ct);

            var activeAppointment = await _db.Appointments
                .AsNoTracking()
                .Include(a => a.Slot)
                .ThenInclude(s => s!.Service)
                .Where(a => a.PatientId == member.Id &&
                            a.Status != "CANCELLED" && a.Status != "COMPLETED" && a.Status != "NO_SHOW")
                .OrderByDescending(a => a.Id)
                .FirstOrDefaultAsync(ct);

            hasActiveAppointment = activeAppointment != null;
            activeAppointmentDetails = activeAppointment?.Slot?.Service?.Name;
        }

        return BuildMemberResponse(
            self,
            member,
            link,
            nowLocal,
            canViewPhi,
            visitsCount,
            hasActiveAppointment,
            activeAppointmentDetails);
    }

    public async Task<FamilyMemberResponse> CreateFamilyMemberAsync(
        long userId,
        CreateFamilyMemberRequest request,
        CancellationToken ct = default)
    {
        if (request is null)
            throw new ValidationException("Dữ liệu tạo hồ sơ người thân không hợp lệ.");

        if (string.IsNullOrWhiteSpace(request.FullName) || request.FullName.Trim().Length < 2)
            throw new ValidationException("Họ và tên người thân tối thiểu 2 ký tự.");

        if (request.FullName.Trim().Length > 100)
            throw new ValidationException("Họ và tên người thân không được vượt quá 100 ký tự.");

        if (!Regex.IsMatch(request.FullName.Trim(), @"^[\p{L}\s.'-]+$"))
            throw new ValidationException("Họ và tên người thân chỉ được chứa chữ cái và khoảng trắng.");

        var normalizedFullName = Regex.Replace(request.FullName.Trim(), @"\s+", " ");

        if (string.IsNullOrWhiteSpace(request.Relationship))
            throw new ValidationException("Vui lòng chọn mối quan hệ.");

        var trimmedRel = request.Relationship.Trim();
        if (trimmedRel.Equals("Bản thân", StringComparison.OrdinalIgnoreCase) ||
            trimmedRel.Equals("SELF", StringComparison.OrdinalIgnoreCase))
        {
            throw new ValidationException("Không thể tạo hồ sơ người thân với mối quan hệ là Bản thân.");
        }

        if (string.IsNullOrWhiteSpace(request.Gender))
            throw new ValidationException("Vui lòng chọn giới tính.");

        var canonicalGender = NormalizeGender(request.Gender);
        var dob = ParseBirthDate(request.BirthDate, request.DateOfBirth);
        var age = CalculateAge(dob) ?? 0;

        if (age >= 18 &&
            (trimmedRel.Equals("GUARDIAN", StringComparison.OrdinalIgnoreCase) ||
             trimmedRel.Contains("GIÁM HỘ", StringComparison.OrdinalIgnoreCase)))
        {
            throw new ValidationException("Không thể tự khai báo quyền giám hộ đối với người trưởng thành.");
        }

        if (string.IsNullOrWhiteSpace(request.Address) || request.Address.Trim().Length < 5)
            throw new ValidationException("Địa chỉ thường trú tối thiểu 5 ký tự.");

        string? cleanedPhone = null;
        if (!string.IsNullOrWhiteSpace(request.Phone))
        {
            cleanedPhone = Regex.Replace(request.Phone.Trim(), @"\s+", "");
            if (!Regex.IsMatch(cleanedPhone, @"^0[35789]\d{8}$|^0\d{9}$"))
                throw new ValidationException("Số điện thoại liên hệ không hợp lệ (cần 10 chữ số bắt đầu bằng 0).");
        }

        string? cleanedEmail = null;
        if (!string.IsNullOrWhiteSpace(request.Email))
        {
            cleanedEmail = request.Email.Trim().ToLowerInvariant();
            if (!Regex.IsMatch(cleanedEmail, @"^[^\s@]+@[^\s@]+\.[^\s@]+$"))
                throw new ValidationException("Email nhận kết quả không hợp lệ.");
        }

        string? cleanedEmergencyName = null;
        if (!string.IsNullOrWhiteSpace(request.EmergencyContactName))
        {
            cleanedEmergencyName = request.EmergencyContactName.Trim();
            if (cleanedEmergencyName.Length is < 2 or > 200)
                throw new ValidationException("Họ tên người liên hệ khẩn cấp phải từ 2 đến 200 ký tự.");
            if (!Regex.IsMatch(cleanedEmergencyName, @"^[\p{L}\s.'-]+$"))
                throw new ValidationException("Họ tên người liên hệ khẩn cấp chỉ được chứa chữ cái và khoảng trắng.");
        }

        string? cleanedEmergencyRelation = null;
        if (!string.IsNullOrWhiteSpace(request.EmergencyContactRelation))
        {
            cleanedEmergencyRelation = request.EmergencyContactRelation.Trim();
            if (cleanedEmergencyRelation.Length > 60)
                throw new ValidationException("Mối quan hệ người liên hệ khẩn cấp tối đa 60 ký tự.");
        }

        string? cleanedEmergencyPhone = null;
        if (!string.IsNullOrWhiteSpace(request.EmergencyPhone))
        {
            cleanedEmergencyPhone = Regex.Replace(request.EmergencyPhone.Trim(), @"\s+", "");
            if (!Regex.IsMatch(cleanedEmergencyPhone, @"^0[35789]\d{8}$|^0\d{9}$"))
                throw new ValidationException("Số điện thoại khẩn cấp không hợp lệ.");
        }

        var allowShaFallback = IdentificationNumber.AllowShaFallback(_hashOptions);
        string? legacyHash = null;
        string? hmacHash = null;
        string? identificationLast4 = null;
        if (!string.IsNullOrWhiteSpace(request.IdentificationNo))
        {
            var normalizedId = IdentificationNumber.Normalize(request.IdentificationNo);
            identificationLast4 = IdentificationNumber.Last4(normalizedId);
            var key = IdentificationNumber.RequireKey(_hashOptions);
            hmacHash = IdentificationNumber.ComputeHmac(normalizedId, key);
            if (allowShaFallback)
            {
                legacyHash = IdentificationNumber.ComputeSha256(normalizedId);
            }
        }

        string? normalizedBloodType = null;
        if (!string.IsNullOrWhiteSpace(request.BloodType))
        {
            normalizedBloodType = request.BloodType.Trim().ToUpperInvariant();
            if (normalizedBloodType is not ("A+" or "A-" or "B+" or "B-" or "AB+" or "AB-" or "O+" or "O-"))
                throw new ValidationException("Nhóm máu không hợp lệ (chấp nhận A+, A-, B+, B-, AB+, AB-, O+, O-).");
        }

        var self = await LoadActiveSelfAsync(userId, ct);
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var canonicalRel = ToCanonicalRelationship(trimmedRel, request.Gender);

        // Check if an existing patient matches the identity hash (HMAC first; SHA fallback only in dual mode).
        if (hmacHash != null)
        {
            var existingPatient = await _db.Patients
                .FirstOrDefaultAsync(p => p.IdentificationHashHmac == hmacHash, ct);

            if (existingPatient is null && allowShaFallback && legacyHash != null)
            {
                existingPatient = await _db.Patients
                    .FirstOrDefaultAsync(p => p.IdentificationHash == legacyHash, ct);
            }

            if (existingPatient != null)
            {
                // Same hash proves the same number; keep the 4-digit tail once captured.
                existingPatient.IdentificationLast4 ??= identificationLast4;

                if (existingPatient.Id == self.Id)
                    throw new ValidationException("Không thể thêm chính bản thân vào danh sách hồ sơ người thân.");

                var fullNameMatched = string.Equals(
                    Regex.Replace(existingPatient.FullName.Trim(), @"\s+", " "),
                    normalizedFullName,
                    StringComparison.OrdinalIgnoreCase);
                var birthDateMatched = existingPatient.DateOfBirth == dob;
                var demographicsMatched = fullNameMatched && birthDateMatched;

                var existingLink = await _db.PatientFamilyLinks
                    .FirstOrDefaultAsync(l => l.OwnerPatientId == self.Id && l.MemberPatientId == existingPatient.Id, ct);

                if (existingLink != null)
                {
                    var isRejectedLink =
                        string.Equals(existingLink.VerificationStatus, "REJECTED", StringComparison.OrdinalIgnoreCase);
                    var isCurrentlyLinkedOrPending =
                        !isRejectedLink &&
                        existingLink.RevokedAt == null &&
                        (!existingLink.ValidUntil.HasValue || existingLink.ValidUntil.Value > nowLocal) &&
                        !string.Equals(existingLink.VerificationStatus, "REVOKED", StringComparison.OrdinalIgnoreCase);

                    if (isCurrentlyLinkedOrPending)
                        throw new ConflictException("Hồ sơ người thân với số định danh này đã tồn tại trong danh sách của bạn.");

                    existingLink.RevokedAt = null;
                    existingLink.ValidUntil = null;
                    existingLink.Relationship = canonicalRel;
                    existingLink.MemberCreatedByOwner = false;
                    existingLink.VerificationStatus = "PENDING";
                    existingLink.VerificationMethod = null;
                    existingLink.VerifiedByStaffId = null;
                    existingLink.VerifiedAt = null;
                    existingLink.LegacyAccessUntil = null;
                    existingLink.RejectionReason = null;

                    TryAddPendingReviewAudit(
                        userId,
                        self.Id,
                        existingPatient.Id,
                        existingPatientMatched: true,
                        fullNameMatched,
                        birthDateMatched,
                        demographicsMatched,
                        normalizedFullName);
                    await _db.SaveChangesAsync(ct);

                    return BuildRedactedPendingCreateResponse(
                        existingPatient.Id,
                        normalizedFullName,
                        canonicalRel,
                        canonicalGender,
                        dob);
                }

                var newLink = new PatientFamilyLink
                {
                    OwnerPatientId = self.Id,
                    MemberPatientId = existingPatient.Id,
                    Relationship = canonicalRel,
                    MemberCreatedByOwner = false,
                    VerificationStatus = "PENDING",
                    VerificationMethod = null,
                    VerifiedByStaffId = null,
                    VerifiedAt = null,
                    LegacyAccessUntil = null,
                    ValidUntil = null,
                    RevokedAt = null,
                };

                _db.PatientFamilyLinks.Add(newLink);
                TryAddPendingReviewAudit(
                    userId,
                    self.Id,
                    existingPatient.Id,
                    existingPatientMatched: true,
                    fullNameMatched,
                    birthDateMatched,
                    demographicsMatched,
                    normalizedFullName);
                await _db.SaveChangesAsync(ct);

                return BuildRedactedPendingCreateResponse(
                    existingPatient.Id,
                    normalizedFullName,
                    canonicalRel,
                    canonicalGender,
                    dob);
            }
        }

        // Create a brand-new unlinked Patient entity
        var newPatientCode = await GenerateUniquePatientCodeAsync(ct);
        var newPatient = new Patient
        {
            PatientCode = newPatientCode,
            FullName = normalizedFullName,
            DateOfBirth = dob,
            Gender = canonicalGender,
            Phone = cleanedPhone,
            Email = cleanedEmail,
            Address = request.Address.Trim(),
            IdentificationHash = allowShaFallback ? legacyHash : null,
            IdentificationLast4 = identificationLast4,
            IdentificationHashHmac = hmacHash,
            HashVersion = hmacHash is null ? null : IdentificationNumber.CurrentHashVersion,
            BloodType = normalizedBloodType,
            EmergencyContactName = cleanedEmergencyName,
            EmergencyContactRelationship = cleanedEmergencyRelation,
            EmergencyContactPhone = cleanedEmergencyPhone,
            Status = "ACTIVE",
            UserId = null,
        };

        _db.Patients.Add(newPatient);
        await _db.SaveChangesAsync(ct);

        if (hmacHash != null)
        {
            var pendingLink = new PatientFamilyLink
            {
                OwnerPatientId = self.Id,
                MemberPatientId = newPatient.Id,
                Relationship = canonicalRel,
                MemberCreatedByOwner = true,
                VerificationStatus = "PENDING",
                VerificationMethod = null,
                VerifiedAt = null,
                RevokedAt = null,
            };

            _db.PatientFamilyLinks.Add(pendingLink);
            TryAddPendingReviewAudit(
                userId,
                self.Id,
                newPatient.Id,
                existingPatientMatched: false,
                fullNameMatched: true,
                birthDateMatched: true,
                demographicsMatched: true,
                normalizedFullName);
            await _db.SaveChangesAsync(ct);

            // Create response must stay byte-for-byte equivalent to the existing-patient path:
            // echo the supplied input, hide the patient code, so the POST cannot reveal whether
            // the CCCD already existed. The owner-created flag on the link unlocks full identity
            // only on subsequent GET list/detail.
            return BuildRedactedPendingCreateResponse(
                newPatient.Id,
                normalizedFullName,
                canonicalRel,
                canonicalGender,
                dob);
        }

        // Brand-new unlinked dependent without CCCD (minor < 18 or declared dependent without an account)
        var guardianLink = new PatientFamilyLink
        {
            OwnerPatientId = self.Id,
            MemberPatientId = newPatient.Id,
            Relationship = canonicalRel,
            MemberCreatedByOwner = true,
            VerificationStatus = "VERIFIED",
            VerificationMethod = "GUARDIAN_CREATED",
            VerifiedAt = nowLocal,
            RevokedAt = null,
        };

        _db.PatientFamilyLinks.Add(guardianLink);
        await _db.SaveChangesAsync(ct);

        return BuildMemberResponse(self, newPatient, guardianLink, nowLocal, canViewPhi: false, 0, false, null);
    }

    public async Task<FamilyMemberResponse> UpdateFamilyMemberAsync(
        long userId,
        string identifier,
        UpdateFamilyMemberRequest request,
        CancellationToken ct = default)
    {
        if (request is null)
            throw new ValidationException("Dữ liệu cập nhật hồ sơ người thân không hợp lệ.");

        if (string.IsNullOrWhiteSpace(identifier))
            throw new ValidationException("Mã hồ sơ người thân không hợp lệ.");

        var self = await LoadActiveSelfAsync(userId, ct);
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var (parsedId, parsedCode, isSelf) = ParseMemberIdentifier(identifier);

        if (isSelf ||
            (parsedId.HasValue && parsedId.Value == self.Id) ||
            (!string.IsNullOrEmpty(parsedCode) && (string.Equals(parsedCode, self.PatientCode, StringComparison.OrdinalIgnoreCase) || string.Equals(identifier.Trim(), self.PatientCode, StringComparison.OrdinalIgnoreCase))))
        {
            throw new ValidationException("Vui lòng sử dụng tính năng cập nhật hồ sơ cá nhân để chỉnh sửa thông tin của chính mình.");
        }

        var linksQuery = _db.PatientFamilyLinks
            .Include(l => l.MemberPatient)
            .Where(l =>
                l.OwnerPatientId == self.Id &&
                (l.RevokedAt == null || l.VerificationStatus == "REJECTED") &&
                (l.ValidUntil == null || l.ValidUntil > nowLocal));

        PatientFamilyLink? link;
        if (parsedId.HasValue)
        {
            link = await linksQuery.FirstOrDefaultAsync(l => l.MemberPatientId == parsedId.Value, ct);
        }
        else
        {
            var trimmed = identifier.Trim();
            link = await linksQuery.FirstOrDefaultAsync(l =>
                l.MemberPatient != null &&
                (l.VerificationStatus == null || l.VerificationStatus.ToUpper() != "PENDING" || l.MemberCreatedByOwner) &&
                (l.MemberPatient.PatientCode == parsedCode || l.MemberPatient.PatientCode == trimmed), ct);
        }

        if (link is null || link.MemberPatient is null)
            throw new NotFoundException("FamilyMember", identifier);

        var member = link.MemberPatient;
        if (!string.Equals(member.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
            throw new NotFoundException("FamilyMember", identifier);

        var linkStatus = link.VerificationStatus?.Trim().ToUpperInvariant();
        var linkMethod = link.VerificationMethod?.Trim().ToUpperInvariant();
        var isOwnerCreatedPending =
            linkStatus is "PENDING" or "NEEDS_REVIEW" &&
            link.MemberCreatedByOwner &&
            member.UserId is null;
        var canEditIdentity =
            linkStatus == "VERIFIED" &&
            (linkMethod is "STAFF" or "OTP" ||
             (linkMethod == "GUARDIAN_CREATED" && member.UserId is null));
        var contactFieldsRequested =
            request.Address is not null ||
            request.Phone is not null ||
            request.Email is not null ||
            request.EmergencyContactName is not null ||
            request.EmergencyContactRelation is not null ||
            request.EmergencyPhone is not null;
        var coreIdentityFieldsRequested =
            request.FullName is not null ||
            request.Gender is not null ||
            request.BirthDate is not null ||
            request.DateOfBirth.HasValue ||
            request.BloodType is not null;

        var forbidIdentityFields = coreIdentityFieldsRequested && (member.UserId is not null || !canEditIdentity);
        var forbidContactFields = contactFieldsRequested &&
            (member.UserId is not null || (!canEditIdentity && !isOwnerCreatedPending));

        if (forbidIdentityFields || forbidContactFields)
        {
            throw new ForbiddenException(
                "Không thể sửa thông tin định danh của hồ sơ người thân này. Vui lòng liên hệ quầy tiếp nhận.");
        }

        if (request.FullName is not null)
        {
            var nameTrimmed = request.FullName.Trim();
            if (nameTrimmed.Length < 2)
                throw new ValidationException("Họ và tên người thân tối thiểu 2 ký tự.");
            if (nameTrimmed.Length > 100)
                throw new ValidationException("Họ và tên người thân không được vượt quá 100 ký tự.");
            if (!Regex.IsMatch(nameTrimmed, @"^[\p{L}\s.'-]+$"))
                throw new ValidationException("Họ và tên người thân chỉ được chứa chữ cái và khoảng trắng.");

            member.FullName = nameTrimmed;
        }

        // 2. Validate & update Relationship if provided
        if (request.Relationship is not null)
        {
            var trimmedRel = request.Relationship.Trim();
            if (string.IsNullOrWhiteSpace(trimmedRel))
                throw new ValidationException("Mối quan hệ không được để trống.");

            if (trimmedRel.Equals("Bản thân", StringComparison.OrdinalIgnoreCase) ||
                trimmedRel.Equals("SELF", StringComparison.OrdinalIgnoreCase))
            {
                throw new ValidationException("Không thể cập nhật mối quan hệ người thân thành Bản thân.");
            }

            link.Relationship = ToCanonicalRelationship(trimmedRel, member.Gender);
        }

        // 3. Validate & update Gender if provided
        if (request.Gender is not null)
        {
            if (string.IsNullOrWhiteSpace(request.Gender))
                throw new ValidationException("Giới tính không được để trống.");

            member.Gender = NormalizeGender(request.Gender);
        }

        // 4. Validate & update BirthDate if provided
        if (request.BirthDate is not null || request.DateOfBirth.HasValue)
        {
            var dob = ParseBirthDate(request.BirthDate, request.DateOfBirth);
            member.DateOfBirth = dob;
        }

        // 5. Validate & update Address if provided
        if (request.Address is not null)
        {
            var addrTrimmed = request.Address.Trim();
            if (addrTrimmed.Length < 5)
                throw new ValidationException("Địa chỉ thường trú tối thiểu 5 ký tự.");
            if (addrTrimmed.Length > 255)
                throw new ValidationException("Địa chỉ thường trú không được vượt quá 255 ký tự.");

            member.Address = addrTrimmed;
        }

        // 6. Validate & update Phone if provided
        if (request.Phone is not null)
        {
            var trimmedPhone = request.Phone.Trim();
            if (!string.IsNullOrWhiteSpace(trimmedPhone))
            {
                var cleanedPhone = Regex.Replace(trimmedPhone, @"\s+", "");
                if (!Regex.IsMatch(cleanedPhone, @"^0[35789]\d{8}$|^0\d{9}$"))
                    throw new ValidationException("Số điện thoại liên hệ không hợp lệ (cần 10 chữ số bắt đầu bằng 0).");

                member.Phone = cleanedPhone;
            }
            else
            {
                member.Phone = null;
            }
        }

        // 7. Validate & update Email if provided
        if (request.Email is not null)
        {
            var trimmedEmail = request.Email.Trim();
            if (!string.IsNullOrWhiteSpace(trimmedEmail))
            {
                if (!Regex.IsMatch(trimmedEmail, @"^[^\s@]+@[^\s@]+\.[^\s@]+$"))
                    throw new ValidationException("Email nhận kết quả không hợp lệ.");

                member.Email = trimmedEmail.ToLowerInvariant();
            }
            else
            {
                member.Email = null;
            }
        }

        // 8. Validate & persist Emergency Contact fields if provided
        if (request.EmergencyPhone is not null)
        {
            var trimmedEmergencyPhone = request.EmergencyPhone.Trim();
            if (!string.IsNullOrWhiteSpace(trimmedEmergencyPhone))
            {
                var cleanedEmergencyPhone = Regex.Replace(trimmedEmergencyPhone, @"\s+", "");
                if (!Regex.IsMatch(cleanedEmergencyPhone, @"^0[35789]\d{8}$|^0\d{9}$"))
                    throw new ValidationException("Số điện thoại khẩn cấp không hợp lệ.");

                member.EmergencyContactPhone = cleanedEmergencyPhone;
            }
            else
            {
                member.EmergencyContactPhone = null;
            }
        }

        if (request.EmergencyContactName is not null)
        {
            var trimmedName = request.EmergencyContactName.Trim();
            if (!string.IsNullOrWhiteSpace(trimmedName))
            {
                if (trimmedName.Length is < 2 or > 200)
                    throw new ValidationException("Họ tên người liên hệ khẩn cấp tối thiểu 2 ký tự.");
                if (!Regex.IsMatch(trimmedName, @"^[\p{L}\s.'-]+$"))
                    throw new ValidationException("Họ tên người liên hệ khẩn cấp chỉ được chứa chữ cái và khoảng trắng.");

                member.EmergencyContactName = trimmedName;
            }
            else
            {
                member.EmergencyContactName = null;
            }
        }

        if (request.EmergencyContactRelation is not null)
        {
            var trimmedEcRel = request.EmergencyContactRelation.Trim();
            if (!string.IsNullOrWhiteSpace(trimmedEcRel))
            {
                if (trimmedEcRel.Length > 60)
                    throw new ValidationException("Mối quan hệ người liên hệ khẩn cấp tối đa 60 ký tự.");

                member.EmergencyContactRelationship = trimmedEcRel;
            }
            else
            {
                member.EmergencyContactRelationship = null;
            }
        }

        // 9. Validate & update BloodType if provided
        if (request.BloodType is not null)
        {
            var trimmedBt = request.BloodType.Trim().ToUpperInvariant();
            if (!string.IsNullOrWhiteSpace(trimmedBt))
            {
                if (trimmedBt is not ("A+" or "A-" or "B+" or "B-" or "AB+" or "AB-" or "O+" or "O-"))
                    throw new ValidationException("Nhóm máu không hợp lệ (chấp nhận A+, A-, B+, B-, AB+, AB-, O+, O-).");

                member.BloodType = trimmedBt;
            }
            else
            {
                member.BloodType = null;
            }
        }

        await _db.SaveChangesAsync(ct);

        var canViewPhi = await _db.PatientFamilyLinks
            .AsNoTracking()
            .Include(l => l.MemberPatient)
            .WherePhiMemberOf(self.Id, nowLocal)
            .AnyAsync(l => l.MemberPatientId == member.Id, ct);

        var visitsCount = 0;
        var hasActiveAppointment = false;
        string? activeAppointmentDetails = null;
        if (canViewPhi)
        {
            visitsCount = await _db.Visits
                .AsNoTracking()
                .CountAsync(v => v.PatientId == member.Id, ct);

            var activeAppointment = await _db.Appointments
                .AsNoTracking()
                .Include(a => a.Slot)
                .ThenInclude(s => s!.Service)
                .Where(a => a.PatientId == member.Id &&
                            a.Status != "CANCELLED" && a.Status != "COMPLETED" && a.Status != "NO_SHOW")
                .OrderByDescending(a => a.Id)
                .FirstOrDefaultAsync(ct);

            hasActiveAppointment = activeAppointment != null;
            activeAppointmentDetails = activeAppointment?.Slot?.Service?.Name;
        }

        return BuildMemberResponse(
            self,
            member,
            link,
            nowLocal,
            canViewPhi,
            visitsCount,
            hasActiveAppointment,
            activeAppointmentDetails);
    }

    public async Task RemoveFamilyMemberAsync(
        long userId,
        string identifier,
        string? reason = null,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(identifier))
            throw new ValidationException("Mã hồ sơ người thân không hợp lệ.");

        var self = await LoadActiveSelfAsync(userId, ct);
        var (parsedId, parsedCode, isSelf) = ParseMemberIdentifier(identifier);

        if (isSelf ||
            (parsedId.HasValue && parsedId.Value == self.Id) ||
            (!string.IsNullOrEmpty(parsedCode) && (string.Equals(parsedCode, self.PatientCode, StringComparison.OrdinalIgnoreCase) || string.Equals(identifier.Trim(), self.PatientCode, StringComparison.OrdinalIgnoreCase))))
        {
            throw new ValidationException("Không thể gỡ liên kết hồ sơ của chính bản thân.");
        }

        // REJECTED links vẫn hiển thị trên trang gia đình (RevokedAt == null), nên lookup
        // phải tìm được chúng để chủ hồ sơ gỡ khỏi danh sách.
        var linksQuery = _db.PatientFamilyLinks
            .Include(l => l.MemberPatient)
            .Where(l => l.OwnerPatientId == self.Id &&
                        (l.RevokedAt == null || l.VerificationStatus == "REJECTED"));

        PatientFamilyLink? link;
        if (parsedId.HasValue)
        {
            link = await linksQuery.FirstOrDefaultAsync(l => l.MemberPatientId == parsedId.Value, ct);
        }
        else
        {
            var trimmed = identifier.Trim();
            link = await linksQuery.FirstOrDefaultAsync(l =>
                l.MemberPatient != null &&
                (l.VerificationStatus == null || l.VerificationStatus.ToUpper() != "PENDING" || l.MemberCreatedByOwner) &&
                (l.MemberPatient.PatientCode == parsedCode || l.MemberPatient.PatientCode == trimmed), ct);
        }

        if (link is null || link.MemberPatient is null)
            throw new NotFoundException("FamilyMember", identifier);

        var member = link.MemberPatient;
        if (!string.Equals(member.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
            throw new NotFoundException("FamilyMember", identifier);

        // Chỉ miễn kiểm tra lịch hẹn cho link chưa được xác minh (PENDING) hoặc đã bị từ chối
        // (REJECTED — không còn hiệu lực liên kết). NEEDS_REVIEW vẫn chặn khi còn lịch hẹn,
        // kèm thông báo rõ lý do để người dùng biết phải xử lý lịch hẹn trước.
        if (!string.Equals(link.VerificationStatus, "PENDING", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(link.VerificationStatus, "REJECTED", StringComparison.OrdinalIgnoreCase))
        {
            var hasActiveAppointment = await _db.Appointments
                .AsNoTracking()
                .AnyAsync(a => a.PatientId == member.Id &&
                               a.Status != "CANCELLED" && a.Status != "COMPLETED" && a.Status != "NO_SHOW", ct);

            if (hasActiveAppointment)
            {
                var statusVi = string.Equals(link.VerificationStatus, "NEEDS_REVIEW", StringComparison.OrdinalIgnoreCase)
                    ? "đang chờ bổ sung thông tin xác minh"
                    : "đang liên kết";
                throw new ValidationException(
                    $"Không thể gỡ liên kết: hồ sơ người thân {statusVi} và đang có lịch hẹn khám chưa hoàn tất. " +
                    "Vui lòng hoàn tất hoặc hủy toàn bộ lịch hẹn của người thân trước, sau đó quay lại gỡ hồ sơ.");
            }
        }
        link.RevokedAt = HospitalClock.GetNow(_timeProvider);
        link.RejectionReason = null;

        await _db.SaveChangesAsync(ct);

        await MedFlow.Application.Services.Realtime.RealtimeRevokeSafeExtensions.TryRevokeFamilyMemberAccessSafeAsync(
            _accessRevoker,
            userId,
            member.Id,
            ct);
    }

    private async Task<Patient> LoadActiveSelfAsync(long userId, CancellationToken ct)
    {
        if (userId <= 0)
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");

        return await PatientSelfResolver.LoadActiveAsync(_db, userId, ct, _timeProvider);
    }

    internal static (long? Id, string? Code, bool IsSelf) ParseMemberIdentifier(string identifier)
    {
        var trimmed = identifier.Trim();

        if (trimmed.Equals("me", StringComparison.OrdinalIgnoreCase) ||
            trimmed.Equals("self", StringComparison.OrdinalIgnoreCase))
        {
            return (null, null, true);
        }

        if (long.TryParse(trimmed, out var numericId) && numericId > 0)
        {
            return (numericId, null, false);
        }

        if (trimmed.StartsWith("FAM-", StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("FAM", StringComparison.OrdinalIgnoreCase))
        {
            var numPart = trimmed.StartsWith("FAM-", StringComparison.OrdinalIgnoreCase)
                ? trimmed[4..]
                : trimmed[3..];

            if (long.TryParse(numPart, out var famId) && famId > 0)
            {
                return (famId, null, false);
            }
        }

        var code = trimmed.TrimStart('#');
        return (null, code, false);
    }

    private FamilyMemberResponse BuildSelfResponse(Patient self)
    {
        var isSelfVerified = IdentificationNumber.HasVerifiedIdentity(self, _hashOptions);
        return new FamilyMemberResponse(
            Id: $"FAM-{self.Id:D3}",
            MemberPatientId: self.Id,
            FullName: self.FullName,
            Relationship: "Bản thân",
            RelationshipBadgeColor: "slate",
            PatientCode: self.PatientCode,
            SubStatus: "Ủy quyền toàn phần",
            IsPrimaryAccount: true,
            AvatarUrl: null,
            BirthDate: FormatDate(self.DateOfBirth),
            Age: CalculateAge(self.DateOfBirth),
            Gender: MapGender(self.Gender),
            Nationality: "Việt Nam",
            IdentificationNo: isSelfVerified ? MaskedVerifiedText : UnverifiedIdentityText,
            IdentityIssueDate: null,
            IdentityIssuePlace: null,
            IsIdentityVerified: isSelfVerified,
            Phone: self.Phone,
            Email: self.Email ?? self.User?.Email,
            Address: self.Address,
            Guardian: null,
            EmergencyContactName: self.EmergencyContactName,
            EmergencyContactRelation: self.EmergencyContactRelationship,
            EmergencyPhone: self.EmergencyContactPhone,
            LatestVisit: null,
            FollowUpSchedule: null,
            ServicePackage: null,
            ClinicalNotes: null,
            HasActiveAppointment: false,
            ActiveAppointmentDetails: null,
            OutpatientVisitsCount: 0,
            ActivePrescriptionsCount: 0,
            Vitals: new FamilyMemberVitalsDto(self.BloodType, null, null),
            Permissions: new FamilyMemberPermissionsDto(
                CanManage: true,
                CanBookAppointments: true,
                CanViewMedicalRecords: true,
                RelationshipStatus: "ACTIVE",
                ConsentVerifiedAt: null
            )
        );
    }

    private FamilyMemberResponse BuildRedactedPendingCreateResponse(
        long memberPatientId,
        string requesterSuppliedFullName,
        string canonicalRel,
        string canonicalGender,
        DateOnly requesterSuppliedDob)
    {
        var relationship = MapRelationship(canonicalRel, canonicalGender);
        var badgeColor = GetBadgeColor(relationship);

        return new FamilyMemberResponse(
            Id: $"FAM-{memberPatientId:D3}",
            MemberPatientId: memberPatientId,
            FullName: requesterSuppliedFullName,
            Relationship: relationship,
            RelationshipBadgeColor: badgeColor,
            PatientCode: null,
            SubStatus: "Chỉ đọc",
            IsPrimaryAccount: false,
            AvatarUrl: null,
            BirthDate: FormatDate(requesterSuppliedDob),
            Age: CalculateAge(requesterSuppliedDob),
            Gender: MapGender(canonicalGender),
            Nationality: "Việt Nam",
            IdentificationNo: UnverifiedIdentityText,
            IdentityIssueDate: null,
            IdentityIssuePlace: null,
            IsIdentityVerified: false,
            Phone: null,
            Email: null,
            Address: null,
            Guardian: null,
            EmergencyContactName: null,
            EmergencyContactRelation: null,
            EmergencyPhone: null,
            LatestVisit: null,
            FollowUpSchedule: null,
            ServicePackage: null,
            ClinicalNotes: null,
            HasActiveAppointment: false,
            ActiveAppointmentDetails: null,
            OutpatientVisitsCount: 0,
            ActivePrescriptionsCount: 0,
            Vitals: new FamilyMemberVitalsDto(null, null, null),
            Permissions: new FamilyMemberPermissionsDto(
                CanManage: false,
                CanBookAppointments: false,
                CanViewMedicalRecords: false,
                RelationshipStatus: "PENDING",
                ConsentVerifiedAt: null
            )
        );
    }

    private FamilyMemberResponse BuildMemberResponse(
        Patient self,
        Patient member,
        PatientFamilyLink link,
        DateTime nowLocal,
        bool canViewPhi,
        int visitsCount,
        bool hasActiveAppointment,
        string? activeAppointmentDetails)
    {
        var status = !string.IsNullOrWhiteSpace(link.VerificationStatus)
            ? link.VerificationStatus.Trim().ToUpperInvariant()
            : "ACTIVE";

        var isPendingOrUnverified = status is "PENDING" or "NEEDS_REVIEW";
        var relationship = MapRelationship(link.Relationship, isPendingOrUnverified ? null : member.Gender);
        var badgeColor = GetBadgeColor(relationship);

        var age = CalculateAge(member.DateOfBirth);
        var canBook = PatientAccessScope.CanBookForMember(link, member, nowLocal);
        var effectivePhi = canViewPhi && PatientAccessScope.CanViewPhiForMember(link, member, nowLocal);
        var isVerified = !isPendingOrUnverified && canBook && IdentificationNumber.HasVerifiedIdentity(member, _hashOptions);
        var canManage = canBook;
        var subStatus = canManage ? GetSubStatus(relationship, age) : "Chỉ đọc";

        if (status == "REJECTED" && link.MemberCreatedByOwner)
        {
            // Hồ sơ do chính chủ tạo bị từ chối: chủ hồ sơ vẫn thấy thông tin mình đã nhập
            // kèm trạng thái REJECTED + lý do, nhưng không có thêm quyền nào (không đặt lịch,
            // không xem PHI). Chỉ gỡ được hoặc gửi lại yêu cầu mới.
            var rejectedRelationship = MapRelationship(link.Relationship, member.Gender);
            var isRejectedMinorChild =
                rejectedRelationship.StartsWith("Con", StringComparison.OrdinalIgnoreCase) &&
                age is < 18;
            return new FamilyMemberResponse(
                Id: $"FAM-{member.Id:D3}",
                MemberPatientId: member.Id,
                FullName: member.FullName,
                Relationship: rejectedRelationship,
                RelationshipBadgeColor: GetBadgeColor(rejectedRelationship),
                PatientCode: member.PatientCode,
                SubStatus: RejectedVerificationLabel,
                IsPrimaryAccount: false,
                AvatarUrl: null,
                BirthDate: FormatDate(member.DateOfBirth),
                Age: age,
                Gender: MapGender(member.Gender),
                Nationality: "Việt Nam",
                IdentificationNo: UnverifiedIdentityText,
                IdentityIssueDate: null,
                IdentityIssuePlace: null,
                IsIdentityVerified: false,
                Phone: member.Phone,
                Email: member.Email,
                Address: member.Address,
                Guardian: isRejectedMinorChild ? self.FullName : null,
                EmergencyContactName: member.EmergencyContactName,
                EmergencyContactRelation: member.EmergencyContactRelationship,
                EmergencyPhone: member.EmergencyContactPhone,
                LatestVisit: null,
                FollowUpSchedule: null,
                ServicePackage: null,
                ClinicalNotes: null,
                HasActiveAppointment: false,
                ActiveAppointmentDetails: null,
                OutpatientVisitsCount: 0,
                ActivePrescriptionsCount: 0,
                Vitals: new FamilyMemberVitalsDto(null, null, null),
                Permissions: new FamilyMemberPermissionsDto(
                    CanManage: false,
                    CanBookAppointments: false,
                    CanViewMedicalRecords: false,
                    RelationshipStatus: "REJECTED",
                    ConsentVerifiedAt: null,
                    RejectionReason: link.RejectionReason
                )
            );
        }

        if (status == "REJECTED")
        {
            // Liên kết tới hồ sơ có sẵn trong viện bị từ chối: giữ anti-enumeration,
            // không lộ bất kỳ thông tin định danh/liên hệ nào của member.
            return new FamilyMemberResponse(
                Id: $"FAM-{member.Id:D3}",
                MemberPatientId: member.Id,
                FullName: PendingRedactedFullName,
                Relationship: relationship,
                RelationshipBadgeColor: badgeColor,
                PatientCode: null,
                SubStatus: RejectedVerificationLabel,
                IsPrimaryAccount: false,
                AvatarUrl: null,
                BirthDate: null,
                Age: null,
                Gender: null,
                Nationality: "Việt Nam",
                IdentificationNo: UnverifiedIdentityText,
                IdentityIssueDate: null,
                IdentityIssuePlace: null,
                IsIdentityVerified: false,
                Phone: null,
                Email: null,
                Address: null,
                Guardian: null,
                EmergencyContactName: null,
                EmergencyContactRelation: null,
                EmergencyPhone: null,
                LatestVisit: null,
                FollowUpSchedule: null,
                ServicePackage: null,
                ClinicalNotes: null,
                HasActiveAppointment: false,
                ActiveAppointmentDetails: null,
                OutpatientVisitsCount: 0,
                ActivePrescriptionsCount: 0,
                Vitals: new FamilyMemberVitalsDto(null, null, null),
                Permissions: new FamilyMemberPermissionsDto(
                    CanManage: false,
                    CanBookAppointments: false,
                    CanViewMedicalRecords: false,
                    RelationshipStatus: "REJECTED",
                    ConsentVerifiedAt: null,
                    RejectionReason: link.RejectionReason
                )
            );
        }

        if (status == "PENDING" && link.MemberCreatedByOwner)
        {
            // Case (a): hồ sơ member do chính chủ tạo → hiển thị lại thông tin chủ đã nhập.
            // Identification vẫn che, mọi quyền vẫn khoá cho tới khi staff xác minh.
            var ownerCreatedRelationship = MapRelationship(link.Relationship, member.Gender);
            var isOwnerCreatedMinorChild =
                ownerCreatedRelationship.StartsWith("Con", StringComparison.OrdinalIgnoreCase) &&
                age is < 18;
            return new FamilyMemberResponse(
                Id: $"FAM-{member.Id:D3}",
                MemberPatientId: member.Id,
                FullName: member.FullName,
                Relationship: ownerCreatedRelationship,
                RelationshipBadgeColor: GetBadgeColor(ownerCreatedRelationship),
                PatientCode: member.PatientCode,
                SubStatus: PendingVerificationLabel,
                IsPrimaryAccount: false,
                AvatarUrl: null,
                BirthDate: FormatDate(member.DateOfBirth),
                Age: age,
                Gender: MapGender(member.Gender),
                Nationality: "Việt Nam",
                IdentificationNo: UnverifiedIdentityText,
                IdentityIssueDate: null,
                IdentityIssuePlace: null,
                IsIdentityVerified: false,
                Phone: member.Phone,
                Email: member.Email,
                Address: member.Address,
                Guardian: isOwnerCreatedMinorChild ? self.FullName : null,
                EmergencyContactName: member.EmergencyContactName,
                EmergencyContactRelation: member.EmergencyContactRelationship,
                EmergencyPhone: member.EmergencyContactPhone,
                LatestVisit: null,
                FollowUpSchedule: null,
                ServicePackage: null,
                ClinicalNotes: null,
                HasActiveAppointment: false,
                ActiveAppointmentDetails: null,
                OutpatientVisitsCount: 0,
                ActivePrescriptionsCount: 0,
                Vitals: new FamilyMemberVitalsDto(null, null, null),
                Permissions: new FamilyMemberPermissionsDto(
                    CanManage: false,
                    CanBookAppointments: false,
                    CanViewMedicalRecords: false,
                    RelationshipStatus: "PENDING",
                    ConsentVerifiedAt: null
                )
            );
        }

        if (status == "PENDING")
        {
            return new FamilyMemberResponse(
                Id: $"FAM-{member.Id:D3}",
                MemberPatientId: member.Id,
                FullName: PendingRedactedFullName,
                Relationship: relationship,
                RelationshipBadgeColor: badgeColor,
                PatientCode: null,
                SubStatus: "Chỉ đọc",
                IsPrimaryAccount: false,
                AvatarUrl: null,
                BirthDate: null,
                Age: null,
                Gender: null,
                Nationality: "Việt Nam",
                IdentificationNo: UnverifiedIdentityText,
                IdentityIssueDate: null,
                IdentityIssuePlace: null,
                IsIdentityVerified: false,
                Phone: null,
                Email: null,
                Address: null,
                Guardian: null,
                EmergencyContactName: null,
                EmergencyContactRelation: null,
                EmergencyPhone: null,
                LatestVisit: null,
                FollowUpSchedule: null,
                ServicePackage: null,
                ClinicalNotes: null,
                HasActiveAppointment: false,
                ActiveAppointmentDetails: null,
                OutpatientVisitsCount: 0,
                ActivePrescriptionsCount: 0,
                Vitals: new FamilyMemberVitalsDto(null, null, null),
                Permissions: new FamilyMemberPermissionsDto(
                    CanManage: false,
                    CanBookAppointments: false,
                    CanViewMedicalRecords: false,
                    RelationshipStatus: "PENDING",
                    ConsentVerifiedAt: null
                )
            );
        }

        var isChild = relationship.StartsWith("Con", StringComparison.OrdinalIgnoreCase);
        var isMinorChild = isChild && age is < 18;
        var isParent = relationship.Contains("Bố") || relationship.Contains("Mẹ");

        var clinicalNotes = isMinorChild
            ? "Khám Nhi tự nguyện: Cần có phụ huynh đi cùng khi thăm khám"
            : isParent
                ? "Ủy quyền nhận kết quả xét nghiệm và quản lý lịch khám định kỳ"
                : null;

        return new FamilyMemberResponse(
            Id: $"FAM-{member.Id:D3}",
            MemberPatientId: member.Id,
            FullName: member.FullName,
            Relationship: relationship,
            RelationshipBadgeColor: badgeColor,
            PatientCode: isPendingOrUnverified ? null : member.PatientCode,
            SubStatus: subStatus,
            IsPrimaryAccount: false,
            AvatarUrl: null,
            BirthDate: isPendingOrUnverified ? null : FormatDate(member.DateOfBirth),
            Age: isPendingOrUnverified ? null : age,
            Gender: isPendingOrUnverified ? null : MapGender(member.Gender),
            Nationality: "Việt Nam",
            IdentificationNo: isVerified ? MaskedVerifiedText : UnverifiedIdentityText,
            IdentityIssueDate: null,
            IdentityIssuePlace: null,
            IsIdentityVerified: isVerified,
            Phone: isPendingOrUnverified ? null : member.Phone,
            Email: isPendingOrUnverified ? null : member.Email,
            Address: isPendingOrUnverified ? null : (member.Address ?? self.Address),
            Guardian: isMinorChild ? self.FullName : null,
            EmergencyContactName: isPendingOrUnverified ? null : member.EmergencyContactName,
            EmergencyContactRelation: isPendingOrUnverified ? null : member.EmergencyContactRelationship,
            EmergencyPhone: isPendingOrUnverified ? null : member.EmergencyContactPhone,
            LatestVisit: null,
            FollowUpSchedule: null,
            ServicePackage: null,
            ClinicalNotes: clinicalNotes,
            HasActiveAppointment: effectivePhi && hasActiveAppointment,
            ActiveAppointmentDetails: effectivePhi ? activeAppointmentDetails : null,
            OutpatientVisitsCount: effectivePhi ? visitsCount : 0,
            ActivePrescriptionsCount: 0,
            Vitals: new FamilyMemberVitalsDto(effectivePhi ? member.BloodType : null, null, null),
            Permissions: new FamilyMemberPermissionsDto(
                CanManage: canManage,
                CanBookAppointments: canBook,
                CanViewMedicalRecords: effectivePhi,
                RelationshipStatus: status,
                ConsentVerifiedAt: effectivePhi ? link.VerifiedAt?.ToString("dd/MM/yyyy") : null
            )
        );
    }

    private void TryAddPendingReviewAudit(
        long actorUserId,
        long ownerPatientId,
        long targetPatientId,
        bool existingPatientMatched,
        bool fullNameMatched,
        bool birthDateMatched,
        bool demographicsMatched,
        string requestedFullName)
    {
        var metadata = new
        {
            ownerPatientId,
            targetPatientId,
            existingPatientMatched,
            fullNameMatched,
            birthDateMatched,
            demographicsMatched,
            requestedFullName,
        };

        if (_audit is not null)
        {
            _audit.Add(
                actorUserId,
                PendingReviewAuditAction,
                "PATIENT_FAMILY_LINK",
                $"{ownerPatientId}:{targetPatientId}",
                metadata,
                null);
            return;
        }

        try
        {
            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                Action = PendingReviewAuditAction,
                EntityType = "PATIENT_FAMILY_LINK",
                EntityId = $"{ownerPatientId}:{targetPatientId}",
                ChangeData = JsonSerializer.Serialize(metadata),
                OccurredAt = HospitalClock.GetUtcNow(_timeProvider),
            });
        }
        catch (NotSupportedException)
        {
            // Lightweight unit-test DbContext without AuditLogs DbSet.
        }
    }

    private static string? FormatDate(DateOnly? date)
        => date?.ToString("dd/MM/yyyy");

    private int? CalculateAge(DateOnly? dateOfBirth)
    {
        if (!dateOfBirth.HasValue)
            return null;

        var today = HospitalClock.GetToday(_timeProvider);
        var dob = dateOfBirth.Value;
        var age = today.Year - dob.Year;

        if (dob > today.AddYears(-age))
            age--;

        return Math.Max(0, age);
    }

    private static string? MapGender(string? gender)
    {
        if (string.IsNullOrWhiteSpace(gender))
            return null;

        var normalized = gender.Trim().ToUpperInvariant();
        return normalized switch
        {
            "MALE" or "NAM" => "Nam",
            "FEMALE" or "NỮ" or "NU" => "Nữ",
            "OTHER" or "KHÁC" or "KHAC" => "Khác",
            _ => gender
        };
    }

    private static string MapRelationship(string? relationship, string? gender)
    {
        if (string.IsNullOrWhiteSpace(relationship))
            return "Khác";

        var trimmed = relationship.Trim();
        var normalizedGender = gender?.Trim().ToUpperInvariant();
        var isFemale = normalizedGender is "FEMALE" or "NỮ" or "NU";

        return trimmed.ToUpperInvariant() switch
        {
            "SELF" => "Bản thân",
            "CHILD" => isFemale ? "Con gái" : "Con trai",
            "SON" => "Con trai",
            "DAUGHTER" => "Con gái",
            "SPOUSE" => isFemale ? "Vợ" : "Chồng",
            "WIFE" => "Vợ",
            "HUSBAND" => "Chồng",
            "PARENT" => isFemale ? "Mẹ ruột" : "Bố ruột",
            "FATHER" => "Bố ruột",
            "MOTHER" => "Mẹ ruột",
            "OTHER" => "Khác",
            _ => trimmed
        };
    }

    private static string GetBadgeColor(string relationship)
    {
        return relationship switch
        {
            "Bản thân" => "slate",
            "Con trai" or "Con gái" => "blue",
            "Vợ" or "Chồng" => "rose",
            "Mẹ ruột" or "Bố ruột" => "amber",
            _ => "slate"
        };
    }

    private static string GetSubStatus(string relationship, int? age = null)
    {
        return relationship switch
        {
            "Con trai" or "Con gái" => age is >= 18
                ? "Hồ sơ thành viên gia đình"
                : "Hồ sơ nhi khoa ngoại trú",
            "Vợ" or "Chồng" => "Hồ sơ liên kết gia đình",
            "Mẹ ruột" or "Bố ruột" => "Hồ sơ liên kết gia đình",
            _ => "Hồ sơ thành viên liên kết"
        };
    }

    private static string NormalizeGender(string input)
    {
        var trimmed = input.Trim().ToUpperInvariant();
        return trimmed switch
        {
            "NAM" or "MALE" => "MALE",
            "NỮ" or "NU" or "FEMALE" => "FEMALE",
            "KHÁC" or "KHAC" or "OTHER" => "OTHER",
            _ => throw new ValidationException("Giới tính không hợp lệ (chấp nhận: Nam, Nữ, Khác).")
        };
    }

    private static string ToCanonicalRelationship(string input, string? gender)
    {
        var trimmed = input.Trim().ToUpperInvariant();
        var isFemale = gender?.Trim().ToUpperInvariant() is "FEMALE" or "NỮ" or "NU";

        return trimmed switch
        {
            "CON TRAI" or "CON GÁI" or "CON" or "CHILD" or "SON" or "DAUGHTER" => "CHILD",
            "VỢ" or "CHỒNG" or "SPOUSE" or "WIFE" or "HUSBAND" => "SPOUSE",
            "BỐ RUỘT" or "MẸ RUỘT" or "BỐ" or "MẸ" or "CHA" or "PARENT" or "FATHER" or "MOTHER" => "PARENT",
            "OTHER" or "KHÁC" or "KHAC" => "OTHER",
            _ => trimmed
        };
    }

    private DateOnly ParseBirthDate(string? birthDateStr, DateOnly? dateOfBirth)
    {
        if (dateOfBirth.HasValue)
        {
            ValidateBirthDate(dateOfBirth.Value);
            return dateOfBirth.Value;
        }

        if (string.IsNullOrWhiteSpace(birthDateStr))
            throw new ValidationException("Vui lòng nhập ngày sinh.");

        var trimmed = birthDateStr.Trim();

        // Kiểm tra chặt chẽ năm sinh phải có đúng 4 chữ số: DD/MM/YYYY hoặc YYYY-MM-DD
        var matchDmy = Regex.Match(trimmed, @"^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$");
        var matchYmd = Regex.Match(trimmed, @"^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$");

        if (!matchDmy.Success && !matchYmd.Success)
            throw new ValidationException("Định dạng ngày sinh phải là DD/MM/YYYY hoặc YYYY-MM-DD, năm sinh gồm 4 chữ số (ví dụ: 15/08/2018).");

        string[] formats = ["yyyy-MM-dd", "dd/MM/yyyy", "d/M/yyyy", "yyyy/MM/dd", "dd-MM-yyyy"];

        if (DateOnly.TryParseExact(trimmed, formats, CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedExact))
        {
            ValidateBirthDate(parsedExact);
            return parsedExact;
        }

        throw new ValidationException("Ngày sinh không hợp lệ (vui lòng kiểm tra lại ngày và tháng sinh trên lịch).");
    }

    private void ValidateBirthDate(DateOnly dob)
    {
        var today = HospitalClock.GetToday(_timeProvider);
        if (dob > today)
            throw new ValidationException("Ngày sinh không được lớn hơn ngày hiện tại.");

        if (dob.Year < 1900)
            throw new ValidationException("Năm sinh không hợp lệ (năm sinh từ năm 1900 đến nay).");
    }

    private async Task<string> GenerateUniquePatientCodeAsync(CancellationToken ct)
    {
        for (var i = 0; i < 10; i++)
        {
            var candidate = $"PAT-{HospitalClock.GetNow(_timeProvider):yyyyMMdd}-{Random.Shared.Next(1000, 9999)}";
            if (!await _db.Patients.AnyAsync(p => p.PatientCode == candidate, ct))
                return candidate;
        }

        return $"PAT-{HospitalClock.GetNow(_timeProvider):yyyyMMdd}-{Guid.NewGuid():N}"[..20].ToUpperInvariant();
    }
}
