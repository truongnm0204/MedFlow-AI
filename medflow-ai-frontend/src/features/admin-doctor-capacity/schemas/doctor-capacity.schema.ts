import { z } from 'zod';

const positiveIntegerField = (label: string) =>
  z
    .number({ message: `${label} là bắt buộc.` })
    .int(`${label} phải là số nguyên.`)
    .positive(`${label} phải là số nguyên dương.`);

export const doctorCapacitySchema = z
  .object({
    dailyPatientLimit: positiveIntegerField('Số bệnh nhân tối đa mỗi ngày'),
    shiftPatientLimit: positiveIntegerField('Số bệnh nhân tối đa mỗi ca'),
  })
  .refine((values) => values.shiftPatientLimit <= values.dailyPatientLimit, {
    message: 'Số bệnh nhân tối đa mỗi ca không được vượt quá giới hạn mỗi ngày.',
    path: ['shiftPatientLimit'],
  });

export type DoctorCapacityFormValues = z.infer<typeof doctorCapacitySchema>;
