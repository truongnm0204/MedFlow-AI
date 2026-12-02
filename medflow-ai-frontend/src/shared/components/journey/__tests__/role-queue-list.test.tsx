import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RoleQueueList } from '../role-queue-list';

describe('RoleQueueList', () => {
  it('hiện số đếm trên tab và đổi tab', () => {
    const onTabChange = vi.fn();
    render(
      <RoleQueueList
        tabs={[
          { id: 'waiting', label: 'Chờ khám', count: 3 },
          { id: 'done', label: 'Đã xong', count: 0 },
        ]}
        activeTab="waiting"
        onTabChange={onTabChange}
      >
        <p>Danh sách lượt chờ</p>
      </RoleQueueList>,
    );

    expect(screen.getByTestId('queue-tab-waiting')).toHaveTextContent('3');
    expect(screen.getByTestId('queue-tab-done')).toHaveTextContent('0');
    expect(screen.getByTestId('queue-tab-waiting')).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByTestId('queue-tab-done'));
    expect(onTabChange).toHaveBeenCalledWith('done');
    expect(screen.getByText('Danh sách lượt chờ')).toBeInTheDocument();
  });

  it('hiện trạng thái rỗng khi không có dữ liệu', () => {
    render(
      <RoleQueueList
        tabs={[{ id: 'waiting', label: 'Chờ khám' }]}
        activeTab="waiting"
        onTabChange={vi.fn()}
        emptyText="Không có bệnh nhân chờ."
      />,
    );

    expect(screen.getByTestId('role-queue-empty')).toHaveTextContent('Không có bệnh nhân chờ.');
  });

  it('hiện lỗi thật và cho thử lại', () => {
    const onRetry = vi.fn();
    render(
      <RoleQueueList
        tabs={[{ id: 'waiting', label: 'Chờ khám' }]}
        activeTab="waiting"
        onTabChange={vi.fn()}
        errorText="Không tải được hàng đợi."
        onRetry={onRetry}
      />,
    );

    expect(screen.getByText('Không tải được hàng đợi.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
