import type { AppointmentActionContext } from '../types/reassign-slot.types';
import type { WorkbenchAppointment } from '../types/workbench.types';

export function toAppointmentContext(row: WorkbenchAppointment): AppointmentActionContext {
  return {
    idOrCode: String(row.appointment.appointmentId),
    appointmentCode: row.appointment.appointmentCode,
    patientName: row.appointment.patientName,
    patientCode: row.appointment.patientCode,
    doctorName: row.appointment.doctorName,
    timeRange: row.timeLabel,
    appointmentDate: row.appointmentDate,
    serviceId: null,
    serviceName: null,
  };
}
