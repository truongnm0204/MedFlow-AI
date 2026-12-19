export interface DiagnosticOrderAssignmentItemDto {
  orderId: number;
  orderCode: string;
  sequenceNo: number;
  serviceId: number;
  serviceCode: string;
  serviceName: string;
  diagnosticGroup: string;
  diagnosticGroupLabel: string;
  requiresFasting: boolean;
  requiredForConclusion: boolean;
  status: string;
  statusLabel: string;
  selectionStatus: string;
  assignedServicePointId?: number | null;
  assignedServicePointName?: string | null;
  assignedServicePointActive?: boolean;
  roomId?: number | null;
  roomCode?: string | null;
  roomName?: string | null;
  roomLocation?: string | null;
  queueEntryId?: number | null;
  ticketNo?: string | null;
  queueNumber?: number | null;
  queueStatus?: string | null;
  /** ISO nullable — giờ dự kiến được gọi (null khi chưa vào hàng); BE giữ chỗ. */
  estimatedCallAt?: string | null;
  /** ISO nullable — hết hạn giữ chỗ; đang giữ chỗ khi còn hạn. */
  holdExpiresAt?: string | null;
  isExecuted: boolean;
  isDeclined: boolean;
  declineReason?: string | null;
  declinedAt?: string | null;
}

export interface DiagnosticOrderAssignmentSlipDto {
  visitId: number;
  visitCode: string;
  patientId: number;
  patientCode: string;
  patientName: string;
  assignedDoctorDisplay: string;
  generatedAtUtc: string;
  orders: DiagnosticOrderAssignmentItemDto[];
  /** QR thật (mã VS- của lượt khám); null với dữ liệu cũ. */
  scanCode?: string | null;
  scanUrl?: string | null;
}
