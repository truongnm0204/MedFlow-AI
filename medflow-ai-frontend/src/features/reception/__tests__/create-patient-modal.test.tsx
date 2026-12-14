import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { CreatePatientModal } from '../components/create-patient-modal';
import { CreateUnverifiedPatientModal } from '../components/create-unverified-patient-modal';
import * as ekycApi from '@/features/ekyc/api/ekyc.api';

function setup() {
  const onClose = vi.fn();
  const onSubmit = vi
    .fn()
    .mockResolvedValue({ patientCode: 'BN-2024-0001', fullName: 'Nguyễn Văn A' });
  render(<CreatePatientModal open onClose={onClose} onSubmit={onSubmit} />);
  return { onClose, onSubmit };
}

describe('CreatePatientModal', () => {
  it('render các section và field', () => {
    setup();
    expect(screen.getByText('Thông tin định danh')).toBeInTheDocument();
    expect(screen.getByText('Thông tin liên hệ')).toBeInTheDocument();
    expect(screen.getByText('Bảo hiểm y tế')).toBeInTheDocument();
    expect(screen.getByText('Người liên hệ khẩn cấp')).toBeInTheDocument();
    expect(screen.getByLabelText('Họ và tên')).toBeInTheDocument();
    expect(screen.getByLabelText('Dân tộc')).toHaveValue('Kinh');
  });

  it('không render khi đóng', () => {
    render(<CreatePatientModal open={false} onClose={vi.fn()} onSubmit={vi.fn()} />);
    expect(screen.queryByText('Thông tin định danh')).not.toBeInTheDocument();
  });

  it('báo lỗi khi bỏ trống field bắt buộc', async () => {
    const { onSubmit } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Tạo hồ sơ bệnh nhân' }));
    expect(await screen.findByText('Họ và tên tối thiểu 2 ký tự')).toBeInTheDocument();
    expect(screen.getByText('Vui lòng nhập ngày sinh')).toBeInTheDocument();
    expect(screen.getByText('Vui lòng nhập địa chỉ thường trú')).toBeInTheDocument();
    expect(screen.getByText(/Số điện thoại phải gồm 10 chữ số/)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submit thành công hiển thị mã bệnh nhân và gửi ngày sinh chuẩn ISO yyyy-MM-dd', async () => {
    const { onSubmit } = setup();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Họ và tên'), 'Nguyễn Văn A');
    await user.type(screen.getByLabelText('Ngày sinh'), '20/05/1990');
    await user.type(screen.getByLabelText('Số điện thoại'), '0912345678');
    await user.type(screen.getByLabelText('Địa chỉ thường trú'), '1 Lê Lợi, Hà Nội');
    await user.click(screen.getByRole('button', { name: 'Tạo hồ sơ bệnh nhân' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ dateOfBirth: '1990-05-20' });
    expect(await screen.findByText('BN-2024-0001')).toBeInTheDocument();
  });

  it('báo lỗi định dạng dd/MM/yyyy khi nhập ngày sinh không hợp lệ hoặc năm < 1900 (#1065)', async () => {
    const { onSubmit } = setup();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Họ và tên'), 'Nguyễn Văn A');
    await user.type(screen.getByLabelText('Số điện thoại'), '0912345678');
    await user.type(screen.getByLabelText('Địa chỉ thường trú'), '1 Lê Lợi, Hà Nội');

    const dobInput = screen.getByLabelText('Ngày sinh');
    await user.type(dobInput, '31/02/2004');
    await user.click(screen.getByRole('button', { name: 'Tạo hồ sơ bệnh nhân' }));
    expect(
      await screen.findByText('Ngày sinh phải theo định dạng dd/MM/yyyy và là ngày hợp lệ'),
    ).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    await user.clear(dobInput);
    await user.type(dobInput, '01/01/1800');
    await user.click(screen.getByRole('button', { name: 'Tạo hồ sơ bệnh nhân' }));
    expect(await screen.findByText('Năm sinh phải từ 1900 trở đi')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('chặn submit ở modal Tạo hồ sơ không xác minh nếu ngày sinh nhập sai định dạng (#1065)', async () => {
    const spy = vi.spyOn(ekycApi, 'createUnverifiedPatientProfile');
    render(<CreateUnverifiedPatientModal open onClose={vi.fn()} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Họ và tên'), 'Bé Nguyễn Văn B');
    await user.type(screen.getByLabelText('Ngày sinh'), '31/02/2004');
    await user.selectOptions(screen.getByLabelText('Lý do'), 'CHILD');
    await user.click(screen.getByRole('button', { name: 'Tạo hồ sơ không xác minh' }));
    expect(
      await screen.findByText('Ngày sinh phải theo định dạng dd/MM/yyyy và là ngày hợp lệ'),
    ).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  it('đóng modal bằng nút Hủy bỏ', async () => {
    const { onClose } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Hủy bỏ' }));
    expect(onClose).toHaveBeenCalled();
  });
});
