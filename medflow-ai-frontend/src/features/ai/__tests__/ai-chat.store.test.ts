import { beforeEach, describe, expect, it } from 'vitest';

import {
  AI_CHAT_MESSAGE_LIMIT,
  AI_CHAT_STORAGE_KEY,
  ensureAiChatOwner,
  resetAiChatSession,
  useAiChatStore,
} from '../store/ai-chat.store';
import type { AiChatMessage } from '../types/ai-chat.types';

function makeMessage(id: string, overrides: Partial<AiChatMessage> = {}): AiChatMessage {
  return {
    id,
    role: 'patient',
    text: `tin ${id}`,
    ...overrides,
  };
}

function readPersistedEnvelope(): {
  state?: { messages?: AiChatMessage[]; ownerUserId?: string | null };
} | null {
  const raw = sessionStorage.getItem(AI_CHAT_STORAGE_KEY);
  if (!raw) return null;
  return JSON.parse(raw) as {
    state?: { messages?: AiChatMessage[]; ownerUserId?: string | null };
  };
}

describe('ai-chat.store (persist sessionStorage)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    useAiChatStore.setState({ messages: [], ownerUserId: null });
  });

  it('addMessage thêm tin và persist xuống sessionStorage', () => {
    useAiChatStore.getState().addMessage(makeMessage('m1'));

    expect(useAiChatStore.getState().messages).toHaveLength(1);
    const persisted = readPersistedEnvelope();
    expect(persisted?.state?.messages).toHaveLength(1);
    expect(persisted?.state?.messages?.[0]?.id).toBe('m1');
  });

  it('replaceMessage thay đúng tin theo id, giữ nguyên tin khác', () => {
    const { addMessage, replaceMessage } = useAiChatStore.getState();
    addMessage(makeMessage('m1'));
    addMessage(makeMessage('pending', { role: 'assistant', text: '', isPending: true }));

    replaceMessage('pending', {
      id: 'pending',
      role: 'assistant',
      text: 'câu trả lời',
      isPending: false,
    });

    const messages = useAiChatStore.getState().messages;
    expect(messages).toHaveLength(2);
    expect(messages[0]?.text).toBe('tin m1');
    expect(messages[1]?.text).toBe('câu trả lời');
    expect(messages[1]?.isPending).toBe(false);
  });

  it('replaceMessage không đổi gì khi id không tồn tại', () => {
    useAiChatStore.getState().addMessage(makeMessage('m1'));
    useAiChatStore
      .getState()
      .replaceMessage('khong-co', { id: 'khong-co', role: 'assistant', text: 'x' });

    const messages = useAiChatStore.getState().messages;
    expect(messages).toHaveLength(1);
    expect(messages[0]?.id).toBe('m1');
  });

  it('reset xoá sạch messages và ownerUserId', () => {
    useAiChatStore.setState({
      messages: [makeMessage('m1'), makeMessage('m2')],
      ownerUserId: '42',
    });

    useAiChatStore.getState().reset();

    expect(useAiChatStore.getState().messages).toHaveLength(0);
    expect(useAiChatStore.getState().ownerUserId).toBeNull();
    expect(readPersistedEnvelope()?.state?.messages).toHaveLength(0);
  });

  it('giới hạn 50 tin gần nhất khi add liên tiếp', () => {
    const { addMessage } = useAiChatStore.getState();
    for (let i = 1; i <= AI_CHAT_MESSAGE_LIMIT + 10; i += 1) {
      addMessage(makeMessage(`m${i}`));
    }

    const messages = useAiChatStore.getState().messages;
    expect(messages).toHaveLength(AI_CHAT_MESSAGE_LIMIT);
    // Tin cũ nhất (m1..m10) bị cắt, giữ 50 tin mới nhất.
    expect(messages[0]?.id).toBe('m11');
    expect(messages.at(-1)?.id).toBe(`m${AI_CHAT_MESSAGE_LIMIT + 10}`);
  });

  it('partialize bỏ tin isPending khỏi phần persist', () => {
    const { addMessage } = useAiChatStore.getState();
    addMessage(makeMessage('done', { role: 'assistant', text: 'xong' }));
    addMessage(makeMessage('dang-cho', { role: 'assistant', text: '', isPending: true }));

    const persisted = readPersistedEnvelope();
    const ids = persisted?.state?.messages?.map((m) => m.id) ?? [];
    expect(ids).toContain('done');
    expect(ids).not.toContain('dang-cho');
  });

  it('persist cũng cắt tối đa 50 tin', () => {
    useAiChatStore.setState({
      messages: Array.from({ length: AI_CHAT_MESSAGE_LIMIT + 5 }, (_, i) =>
        makeMessage(`seed-${i}`),
      ),
      ownerUserId: null,
    });
    // Kích hoạt một lần persist bằng addMessage thường.
    useAiChatStore.getState().addMessage(makeMessage('trigger'));

    const persisted = readPersistedEnvelope();
    expect(persisted?.state?.messages?.length).toBeLessThanOrEqual(AI_CHAT_MESSAGE_LIMIT);
  });

  it('ensureAiChatOwner: khác user → xoá tin + gán owner mới', () => {
    useAiChatStore.setState({
      messages: [makeMessage('cua-user-cu')],
      ownerUserId: '7',
    });

    const didReset = ensureAiChatOwner(8);

    expect(didReset).toBe(true);
    expect(useAiChatStore.getState().messages).toHaveLength(0);
    expect(useAiChatStore.getState().ownerUserId).toBe('8');
  });

  it('ensureAiChatOwner: store cũ không có owner (trước khi nâng cấp) cũng bị xoá', () => {
    useAiChatStore.setState({
      messages: [makeMessage('vo-chu')],
      ownerUserId: null,
    });

    expect(ensureAiChatOwner(9)).toBe(true);
    expect(useAiChatStore.getState().messages).toHaveLength(0);
  });

  it('ensureAiChatOwner: cùng user → giữ nguyên tin', () => {
    useAiChatStore.setState({
      messages: [makeMessage('giu-lai')],
      ownerUserId: '9',
    });

    expect(ensureAiChatOwner(9)).toBe(false);
    expect(useAiChatStore.getState().messages).toHaveLength(1);
  });

  it('ensureAiChatOwner(null) không làm gì (khách chưa đăng nhập)', () => {
    useAiChatStore.setState({
      messages: [makeMessage('van-con')],
      ownerUserId: '9',
    });

    expect(ensureAiChatOwner(null)).toBe(false);
    expect(useAiChatStore.getState().messages).toHaveLength(1);
  });

  it('resetAiChatSession dọn sạch store (dùng trong luồng logout)', () => {
    useAiChatStore.setState({
      messages: [makeMessage('phi')],
      ownerUserId: '3',
    });

    resetAiChatSession();

    expect(useAiChatStore.getState().messages).toHaveLength(0);
    expect(useAiChatStore.getState().ownerUserId).toBeNull();
  });
});
