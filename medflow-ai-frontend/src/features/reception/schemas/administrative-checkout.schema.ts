import { z } from 'zod';

export const administrativeCheckoutSchema = z.object({
  note: z
    .string()
    .trim()
    .max(500, 'Ghi chú check-out không được vượt quá 500 ký tự.')
    .optional()
    .default(''),
});

export type AdministrativeCheckoutFormValues = z.infer<typeof administrativeCheckoutSchema>;
