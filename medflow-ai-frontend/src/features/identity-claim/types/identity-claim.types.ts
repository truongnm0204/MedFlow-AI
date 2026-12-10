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

export interface StaffPendingFamilyLink {
  linkId: string;
  ownerPatientId: number;
  ownerPatientCode: string;
  ownerFullName: string;
  memberPatientId: number;
  memberPatientCode: string;
  memberFullName: string;
  memberDateOfBirth: string | null;
  memberGender: string | null;
  relationship: string;
  verificationStatus: string;
  memberCreatedByOwner: boolean;
  existingPatientMatched: boolean | null;
  fullNameMatched: boolean | null;
  birthDateMatched: boolean | null;
  demographicsMatched: boolean | null;
  requestedFullName: string | null;
  requestedAt: string | null;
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
  rejectedByStaffId: number | null;
  rejectedAt: string;
  reason: string;
}
