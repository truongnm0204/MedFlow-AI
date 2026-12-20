/** DTO danh mục thuốc bác sĩ tra cứu khi kê đơn (`GET /api/v1/doctor/medicines`). */
export interface DoctorMedicineItemDto {
  medicineId: number;
  medicineCode: string;
  medicineName: string;
  activeIngredient: string;
  dosageForm: string;
  dispensingUnit: string;
  strength: string;
}

export interface DoctorMedicinePageDto {
  items: DoctorMedicineItemDto[];
  page: number;
  pageSize: number;
  totalCount: number;
}

export interface SearchDoctorMedicinesParams {
  q?: string;
  page?: number;
  pageSize?: number;
}
