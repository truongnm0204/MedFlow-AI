import type { RoomType } from './room-create.types';

export type { RoomType };
export type RoomStatus = 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE';
export type RoomCapacity = 1 | 2 | 3 | 4;

export interface UpdateRoomInput {
  name: string;
  type: RoomType;
  department: string;
  location: string;
  capacity: RoomCapacity;
  status: RoomStatus;
}

export interface RoomRecord extends UpdateRoomInput {
  id: string;
  code: string;
}
