import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import type { UserDto } from '@/features/auth/types/auth.types';

import * as aiChatApi from '../api/ai-chat.api';
import { AiChatPanel } from '../components/ai-chat-panel';
import { AI_CHAT_STORAGE_KEY, useAiChatStore } from '../store/ai-chat.store';
import type { AiChatResponse } from '../types/ai-chat.types';

const patientUser: UserDto = {
  id: 10,
  email: 'an.nguyen@medflow.vn',
  fullName: 'Nguyễn Văn An',
  roles: ['PATIENT'],
  patientCode: 'PAT-0001',
};

const otherPatientUser: UserDto = {
  id: 77,
  email: 'binh.tran@medflow.vn',
  fullName: 'Trần Bình',
  roles: ['PATIENT'],
  patientCode: 'PAT-0002',
};

function makeResponse(overrides: Partial<AiChatResponse> = {}): AiChatResponse {
  return {
    answer: 'Bạn nên khám khoa Nội tổng quát.',
    answerSource: 'llm',
    isUrgent: false,
    needsMoreInfo: false,
    suggestions: [],
    ...overrides,
  };
}

function renderPanel(onClose = vi.fn()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    onClose,
    ...render(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <AiChatPanel onClose={onClose} />
        </QueryClientProvider>
      </MemoryRouter>,
    ),
  };
}

async function sendMessage(text: string) {
  const user = userEvent.setup();
  const input = screen.getByLabelText('Nhập tin nhắn cho trợ lý AI');
  await user.type(input, text);
  await user.click(screen.getByLabelText('Gửi tin nhắn'));
}

describe('AiChatPanel — giữ tin nhắn trong phiên (sessionStorage)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    useAiChatStore.setState({ messages: [], ownerUserId: null });
    useAuthStore.setState({
      user: patientUser,
      accessToken: 'a',
      refreshToken: 'r',
      isAuthenticated: true,
      sessionEpoch: 1,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('gửi tin: hiển thị tin bệnh nhân rồi thay tin chờ bằng câu trả lời', async () => {
    vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(makeResponse());
    renderPanel();

    await sendMessage('tôi bị đau đầu');

    expect(screen.getByText('tôi bị đau đầu')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Bạn nên khám khoa Nội tổng quát.')).toBeInTheDocument();
    });

    const messages = useAiChatStore.getState().messages;
    expect(messages).toHaveLength(2);
    expect(messages[1]?.isPending).toBe(false);
  });

  it('lỗi API: tin chờ được thay bằng bong bóng lỗi thân thiện', async () => {
    vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockRejectedValue(new Error('boom'));
    renderPanel();

    await sendMessage('tôi bị sốt');

    await waitFor(() => {
      const errorMessage = useAiChatStore.getState().messages.at(-1);
      expect(errorMessage?.isError).toBe(true);
      expect(errorMessage?.isPending).toBe(false);
    });
  });

  it('đóng rồi mở lại khung chat vẫn còn tin (store tách khỏi vòng đời panel)', async () => {
    vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(makeResponse());

    const first = renderPanel();
    await sendMessage('đau bụng quanh rốn');
    await waitFor(() => {
      expect(screen.getByText('Bạn nên khám khoa Nội tổng quát.')).toBeInTheDocument();
    });

    // Đóng panel = unmount.
    first.unmount();

    // Mở lại panel mới — tin nhắn vẫn hiển thị từ store.
    renderPanel();
    expect(screen.getByText('đau bụng quanh rốn')).toBeInTheDocument();
    expect(screen.getByText('Bạn nên khám khoa Nội tổng quát.')).toBeInTheDocument();
  });

  it('reload trang (tái hydrate từ sessionStorage) giữ tin đã xong nhưng bỏ tin đang chờ', async () => {
    // Giả lập trạng thái đúng như persist layer đã ghi: tin xong + không có tin chờ
    // (partialize đã lọc isPending trước khi ghi).
    sessionStorage.setItem(
      AI_CHAT_STORAGE_KEY,
      JSON.stringify({
        state: {
          messages: [
            { id: 'p1', role: 'patient', text: 'câu hỏi trước reload' },
            { id: 'a1', role: 'assistant', text: 'trả lời trước reload', isPending: false },
          ],
          ownerUserId: '10',
        },
        version: 0,
      }),
    );

    await act(async () => {
      await useAiChatStore.persist.rehydrate();
    });

    expect(useAiChatStore.getState().messages.map((m) => m.id)).toEqual(['p1', 'a1']);

    renderPanel();
    expect(screen.getByText('câu hỏi trước reload')).toBeInTheDocument();
    expect(screen.getByText('trả lời trước reload')).toBeInTheDocument();
  });

  it('hydrate lọc tin isPending nếu sessionStorage lỡ còn (dữ liệu cũ/sửa tay)', async () => {
    sessionStorage.setItem(
      AI_CHAT_STORAGE_KEY,
      JSON.stringify({
        state: {
          messages: [
            { id: 'ok', role: 'assistant', text: 'đã xong' },
            { id: 'treo', role: 'assistant', text: '', isPending: true },
          ],
          ownerUserId: '10',
        },
        version: 0,
      }),
    );

    await act(async () => {
      await useAiChatStore.persist.rehydrate();
    });

    const ids = useAiChatStore.getState().messages.map((m) => m.id);
    expect(ids).toEqual(['ok']);
  });

  it('đổi user trên cùng tab → xoá sạch lịch sử của user trước', async () => {
    vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(makeResponse());

    renderPanel();
    await sendMessage('tin nhắn của user 10');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.length).toBeGreaterThan(0);
    });
    expect(useAiChatStore.getState().ownerUserId).toBe('10');

    // Đăng nhập lại bằng tài khoản khác (cùng tab, panel vẫn mở).
    act(() => {
      useAuthStore.getState().setAuth({
        user: otherPatientUser,
        accessToken: 'a2',
        refreshToken: 'r2',
      });
    });

    await waitFor(() => {
      expect(useAiChatStore.getState().messages).toHaveLength(0);
    });
    expect(useAiChatStore.getState().ownerUserId).toBe('77');
    expect(screen.queryByText('tin nhắn của user 10')).not.toBeInTheDocument();
  });

  it('đăng xuất (clearAuth, sessionEpoch đổi) → mất tin nhắn chat', async () => {
    vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(makeResponse());

    renderPanel();
    await sendMessage('triệu chứng nhạy cảm');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.length).toBeGreaterThan(0);
    });

    act(() => {
      useAuthStore.getState().clearAuth();
    });

    expect(useAiChatStore.getState().messages).toHaveLength(0);
    expect(useAiChatStore.getState().ownerUserId).toBeNull();
    // sessionStorage cũng không còn giữ tin.
    const raw = sessionStorage.getItem(AI_CHAT_STORAGE_KEY);
    const persisted = raw ? (JSON.parse(raw) as { state?: { messages?: unknown[] } }) : null;
    expect(persisted?.state?.messages ?? []).toHaveLength(0);
  });

  it('logout đồng bộ từ tab khác (storage event) → mất tin nhắn chat', async () => {
    vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(makeResponse());

    renderPanel();
    await sendMessage('tin trong phiên');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.length).toBeGreaterThan(0);
    });

    // Giả lập tab khác xoá phiên: xoá token + ép snapshot auth rỗng (đúng như
    // clearAuth thật ghi xuống localStorage).
    act(() => {
      localStorage.removeItem('medflow.access_token');
      localStorage.removeItem('medflow.refresh_token');
      localStorage.setItem(
        'medflow.auth',
        JSON.stringify({
          state: { user: null, accessToken: null, refreshToken: null, sessionEpoch: 9 },
          version: 0,
        }),
      );
      window.dispatchEvent(new StorageEvent('storage', { key: 'medflow.access_token' }));
    });

    await waitFor(() => {
      expect(useAiChatStore.getState().messages).toHaveLength(0);
    });
  });

  it('nút "Cuộc trò chuyện mới" xoá toàn bộ tin và trả về màn hình chào', async () => {
    vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(makeResponse());

    renderPanel();
    await sendMessage('câu hỏi cần xoá');
    await waitFor(() => {
      expect(screen.getByText('câu hỏi cần xoá')).toBeInTheDocument();
    });

    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Cuộc trò chuyện mới'));

    expect(useAiChatStore.getState().messages).toHaveLength(0);
    expect(screen.queryByText('câu hỏi cần xoá')).not.toBeInTheDocument();
    // Màn hình chào + gợi ý quay lại.
    expect(screen.getByText(/Xin chào! Tôi là trợ lý AI của MedFlow/)).toBeInTheDocument();
  });

  it('không hiện nút "Cuộc trò chuyện mới" khi chưa có tin nào', () => {
    renderPanel();
    expect(screen.queryByLabelText('Cuộc trò chuyện mới')).not.toBeInTheDocument();
  });

  it('case 1: "đau bụng" rồi "có liên quan đến ăn uống" → payload GHÉP ngữ cảnh, câu mới ở cuối', async () => {
    const spy = vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(
      makeResponse({
        needsMoreInfo: false,
        suggestions: [
          {
            departmentCode: 'TIET',
            departmentName: 'Tiêu Hóa',
            serviceId: 'svc-01',
            serviceName: 'Khám Tiêu Hóa',
            shifts: [],
          },
        ],
      }),
    );
    renderPanel();

    await sendMessage('đau bụng');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
    });

    await sendMessage('có liên quan đến ăn uống');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
    });

    expect(spy.mock.calls[0]?.[0]).toBe('đau bụng');
    expect(spy.mock.calls[1]?.[0]).toBe('đau bụng\ncó liên quan đến ăn uống');
  });

  it('case 2: "ho và đau họng" rồi "còn sốt nữa" → payload GHÉP', async () => {
    const spy = vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(makeResponse());
    renderPanel();

    await sendMessage('ho và đau họng');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
    });
    await sendMessage('còn sốt nữa');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
    });

    expect(spy.mock.calls[1]?.[0]).toBe('ho và đau họng\ncòn sốt nữa');
  });

  it('case 3: "đau bụng" rồi "ở bên trái" → payload GHÉP', async () => {
    const spy = vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(makeResponse());
    renderPanel();

    await sendMessage('đau bụng');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
    });
    await sendMessage('ở bên trái');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
    });

    expect(spy.mock.calls[1]?.[0]).toBe('đau bụng\nở bên trái');
  });

  it('case 4: "đau đầu" rồi "thôi hỏi chuyện khác: giá khám bao nhiêu" → KHÔNG ghép', async () => {
    const spy = vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(makeResponse());
    renderPanel();

    await sendMessage('đau đầu');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
    });
    await sendMessage('thôi hỏi chuyện khác: giá khám bao nhiêu');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
    });

    expect(spy.mock.calls[1]?.[0]).toBe('thôi hỏi chuyện khác: giá khám bao nhiêu');
  });

  it('câu dài mô tả triệu chứng mới đầy đủ → KHÔNG ghép ngữ cảnh cũ', async () => {
    const spy = vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(makeResponse());
    renderPanel();

    await sendMessage('đau đầu');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
    });
    await sendMessage('tôi bị đau bụng quặn thắt vùng hạ sườn phải từ tối qua');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
    });

    expect(spy.mock.calls[1]?.[0]).toBe('tôi bị đau bụng quặn thắt vùng hạ sườn phải từ tối qua');
  });

  it('câu đầu phiên (chưa có lượt assistant nào) → không ghép dù ngắn', async () => {
    const spy = vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(makeResponse());
    renderPanel();

    await sendMessage('đau bụng');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
    });

    expect(spy.mock.calls[0]?.[0]).toBe('đau bụng');
  });

  it('chuỗi bổ sung liên tiếp: ghép tối đa 3 lượt người dùng gần nhất, mới nhất kề câu mới', async () => {
    const spy = vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(makeResponse());
    renderPanel();

    for (const text of ['đau bụng', 'từ tối qua', 'còn sốt nữa', 'ở bên trái']) {
      await sendMessage(text);
      await waitFor(() => {
        expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
      });
    }

    // Lượt 4: context = 3 lượt user gần nhất (đau bụng / từ tối qua / còn sốt nữa).
    expect(spy.mock.calls[3]?.[0]).toBe('đau bụng\ntừ tối qua\ncòn sốt nữa\nở bên trái');
  });

  it('lượt assistant needsMoreInfo: vẫn ghép theo logic cũ (1 câu trước), không nhân đôi', async () => {
    const spy = vi
      .spyOn(aiChatApi, 'postAiChatMessageApi')
      .mockResolvedValue(makeResponse({ needsMoreInfo: true, answer: 'Bạn đau ở vị trí nào?' }));
    renderPanel();

    await sendMessage('đau bụng');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
    });
    await sendMessage('ở bên trái');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
    });

    expect(spy.mock.calls[1]?.[0]).toBe('đau bụng\nở bên trái');
  });

  it('payload ghép không vượt AI_CHAT_MESSAGE_MAX_LENGTH', async () => {
    const spy = vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(makeResponse());
    renderPanel();

    const longSymptom = 'đau bụng '.repeat(50).trim(); // ~450 ký tự
    await sendMessage(longSymptom);
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
    });
    await sendMessage('còn sốt nữa');
    await waitFor(() => {
      expect(useAiChatStore.getState().messages.at(-1)?.isPending).toBe(false);
    });

    const secondPayload = spy.mock.calls[1]?.[0] ?? '';
    expect(secondPayload.length).toBeLessThanOrEqual(1000);
    expect(secondPayload.endsWith('còn sốt nữa')).toBe(true);
  });

  it('response có doctors: render thẻ bác sĩ với nút đặt khám trỏ đúng trang booking', async () => {
    vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(
      makeResponse({
        doctors: [
          {
            doctorId: 'doc-01',
            doctorCode: 'BS-001',
            fullName: 'Trần Quốc Tuấn',
            title: 'BS.CKII',
            departmentName: 'Tiêu Hóa',
            roomName: 'P.203',
            serviceId: 'svc-01',
            examinationPrice: 250000,
            nextShifts: [
              { date: '2026-12-22', shiftId: 'shift-1700', label: '17:00–21:00', remaining: 5 },
            ],
          },
        ],
      }),
    );
    renderPanel();

    await sendMessage('tôi muốn khám tiêu hóa');

    expect(await screen.findByText('BS.CKII Trần Quốc Tuấn')).toBeInTheDocument();
    expect(screen.getByText('250.000 VNĐ')).toBeInTheDocument();

    const bookingLink = screen
      .getAllByRole('link', { name: /Đặt khám/ })
      .find((link) => link.getAttribute('href')?.includes('slotId=shift-1700'));
    expect(bookingLink?.getAttribute('href')).toBe(
      '/doctors/doc-01/booking?serviceId=svc-01&date=2026-12-22&slotId=shift-1700',
    );

    // doctors đi cùng message trong store → persist cùng phiên.
    const assistantMessage = useAiChatStore.getState().messages.at(-1);
    expect(assistantMessage?.doctors).toHaveLength(1);
    expect(assistantMessage?.doctors?.[0]?.doctorId).toBe('doc-01');

    const raw = sessionStorage.getItem(AI_CHAT_STORAGE_KEY);
    const persisted = raw
      ? (JSON.parse(raw) as { state?: { messages?: Array<{ doctors?: unknown[] }> } })
      : null;
    const persistedAssistant = persisted?.state?.messages?.at(-1);
    expect(persistedAssistant?.doctors).toHaveLength(1);
  });

  it('response không có trường doctors (BE cũ): không render thẻ nào, không crash', async () => {
    vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(makeResponse());
    renderPanel();

    await sendMessage('câu hỏi bình thường');

    await waitFor(() => {
      expect(screen.getByText('Bạn nên khám khoa Nội tổng quát.')).toBeInTheDocument();
    });
    expect(screen.queryByText(/Đặt khám với/)).not.toBeInTheDocument();
  });

  it('response isUrgent: không render thẻ bác sĩ dù BE trả kèm doctors', async () => {
    vi.spyOn(aiChatApi, 'postAiChatMessageApi').mockResolvedValue(
      makeResponse({
        isUrgent: true,
        answer: 'Triệu chứng khẩn cấp.',
        doctors: [
          {
            doctorId: 'doc-01',
            doctorCode: 'BS-001',
            fullName: 'Trần Quốc Tuấn',
            title: null,
            departmentName: 'Tiêu Hóa',
            roomName: null,
            serviceId: 'svc-01',
            examinationPrice: null,
            nextShifts: [],
          },
        ],
      }),
    );
    renderPanel();

    await sendMessage('đau ngực dữ dội');

    await waitFor(() => {
      expect(screen.getByText('Triệu chứng khẩn cấp.')).toBeInTheDocument();
    });
    expect(screen.queryByText('Trần Quốc Tuấn')).not.toBeInTheDocument();
  });
});
