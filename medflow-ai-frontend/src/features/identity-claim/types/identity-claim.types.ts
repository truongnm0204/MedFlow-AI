export type IdentityClaimStatus =
  'PENDING' | 'APPROVED' | 'NEEDS_RECONCILIATION' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';

export interface IdentityClaim {
  claimId: number;
  status: IdentityClaimStatus;
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
}

export interface StaffIdentityClaim {
  claimId: number;
  requesterUserId: number;
  requestedPatientCode: string;
  targetPatientId: number | null;
  currentPatientId: number | null;
  hospitalId: number;
  status: IdentityClaimStatus;
  createdAt: string;
  expiresAt: string;
}

export interface IdentityHospital {
  id: number;
  name: string;
  isActive: boolean;
}

export interface CreateIdentityClaimPayload {
  patientCode: string;
  hospitalId: number;
  otp: string;
}

export interface PendingFamilyLinkReview {
  linkId: string;
  ownerPatientId: number;
  ownerPatientCode: string;
  ownerFullName: string;
  memberPatientId: number;
  memberPatientCode: string;
  memberFullName: string;
  memberBirthDate: string | null;
  memberGender: string | null;
  relationship: string;
  memberCreatedByOwner: boolean;
  hasVerifiedIdentity: boolean;
  existingPatientMatched: boolean;
  fullNameMatched: boolean;
  birthDateMatched: boolean;
  demographicsMatched: boolean;
  requestedFullName: string | null;
  submittedAt: string | null;
}

export interface VerifyFamilyLinkResponse {
  ownerPatientId: number;
  memberPatientId: number;
  verificationStatus: string;
  verificationMethod: string;
  verifiedByStaffId: number | null;
  verifiedAt: string;
}

export interface RejectFamilyLinkResponse {
  ownerPatientId: number;
  memberPatientId: number;
  verificationStatus: string;
  reason: string;
  rejectedByStaffId: number | null;
  rejectedAt: string;
}
