export const ROOM_TYPE_VALUES = ['EXAMINATION', 'DIAGNOSTIC', 'PHARMACY'] as const;
export type RoomType = (typeof ROOM_TYPE_VALUES)[number];
export type RoomStatus = 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE';

export const ROOM_TYPE_LABELS: Record<RoomType, string> = {
  EXAMINATION: 'Buồng khám bệnh',
  DIAGNOSTIC: 'Phòng cận lâm sàng / kỹ thuật',
  PHARMACY: 'Quầy cấp phát thuốc',
};

export interface CreateRoomInput {
  code: string;
  name: string;
  type: RoomType;
  department: string;
  location: string;
  capacity: number;
  status: RoomStatus;
}
