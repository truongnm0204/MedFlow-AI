import { z } from 'zod';

/** Ô nhập trống = không giới hạn (`null`); khi có nhập phải là số nguyên dương. */
const optionalPositiveIntegerField = (label: string) =>
  z
    .number({ message: `${label} phải là số nguyên dương hoặc để trống.` })
    .int(`${label} phải là số nguyên dương hoặc để trống.`)
    .positive(`${label} phải là số nguyên dương hoặc để trống.`)
    .nullable();

export const doctorCapacitySchema = z
  .object({
    dailyPatientLimit: optionalPositiveIntegerField('Số bệnh nhân tối đa mỗi ngày'),
    shiftPatientLimit: optionalPositiveIntegerField('Số bệnh nhân tối đa mỗi ca'),
  })
  .refine(
    (values) =>
      values.dailyPatientLimit === null ||
      values.shiftPatientLimit === null ||
      values.shiftPatientLimit <= values.dailyPatientLimit,
    {
      message: 'Số bệnh nhân tối đa mỗi ca không được vượt quá giới hạn mỗi ngày.',
      path: ['shiftPatientLimit'],
    },
  );

export type DoctorCapacityFormValues = z.infer<typeof doctorCapacitySchema>;
