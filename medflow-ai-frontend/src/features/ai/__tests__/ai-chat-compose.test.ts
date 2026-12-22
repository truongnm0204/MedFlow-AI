import { describe, expect, it } from 'vitest';

import {
  AI_CHAT_CONTEXT_BUDGET,
  composeAiChatMessage,
  composeAiChatMessageWithContext,
  isAiChatShortFollowUp,
} from '../api/ai-chat.api';
import { AI_CHAT_MESSAGE_MAX_LENGTH } from '../schemas/ai-chat.schemas';

describe('isAiChatShortFollowUp — quyết định ghép ngữ cảnh', () => {
  it('case 1: "có liên quan đến ăn uống" sau "đau bụng" → GHÉP (bổ sung ngắn)', () => {
    expect(isAiChatShortFollowUp('có liên quan đến ăn uống')).toBe(true);
  });

  it('case 2: "còn sốt nữa" sau "ho và đau họng" → GHÉP', () => {
    expect(isAiChatShortFollowUp('còn sốt nữa')).toBe(true);
  });

  it('case 3: "ở bên trái" sau "đau bụng" → GHÉP', () => {
    expect(isAiChatShortFollowUp('ở bên trái')).toBe(true);
  });

  it('case 4: "thôi hỏi chuyện khác: giá khám bao nhiêu" → KHÔNG ghép (chuyển chủ đề)', () => {
    expect(isAiChatShortFollowUp('thôi hỏi chuyện khác: giá khám bao nhiêu')).toBe(false);
  });

  it('câu dài mô tả triệu chứng mới đầy đủ → KHÔNG ghép', () => {
    expect(isAiChatShortFollowUp('tôi bị đau đầu chóng mặt buồn nôn từ sáng nay sau khi ngã')).toBe(
      false,
    );
  });

  it('câu hỏi chủ đề mới dài → KHÔNG ghép', () => {
    expect(isAiChatShortFollowUp('giá khám bệnh tại bệnh viện là bao nhiêu tiền một lần')).toBe(
      false,
    );
  });

  it('cụm chuyển chủ đề khác: "chuyện khác", "chủ đề khác" → KHÔNG ghép', () => {
    expect(isAiChatShortFollowUp('chuyện khác: giá khám')).toBe(false);
    expect(isAiChatShortFollowUp('chủ đề khác nhé')).toBe(false);
  });

  it('câu trống/whitespace → KHÔNG ghép', () => {
    expect(isAiChatShortFollowUp('')).toBe(false);
    expect(isAiChatShortFollowUp('   ')).toBe(false);
  });

  it('câu bổ sung y khoa bắt đầu "khỏi"/"bỏ qua" vẫn GHÉP (không phải chuyển chủ đề)', () => {
    expect(isAiChatShortFollowUp('khỏi rồi')).toBe(true);
    expect(isAiChatShortFollowUp('bỏ qua bữa sáng')).toBe(true);
  });

  it('ranh giới: 7 từ GHÉP, 8 từ trở lên KHÔNG ghép', () => {
    expect(isAiChatShortFollowUp('một hai ba bốn năm sáu bảy')).toBe(true);
    expect(isAiChatShortFollowUp('một hai ba bốn năm sáu bảy tám')).toBe(false);
  });
});

describe('composeAiChatMessage — hành vi cũ (needsMoreInfo) giữ nguyên', () => {
  it('ghép `<câu trước>\\n<câu mới>`, câu mới nằm cuối', () => {
    expect(composeAiChatMessage('đau bụng', 'có liên quan đến ăn uống')).toBe(
      'đau bụng\ncó liên quan đến ăn uống',
    );
  });

  it('câu mới sát giới hạn 1000 → trả nguyên câu mới, không ghép', () => {
    const longNew = 'a'.repeat(AI_CHAT_MESSAGE_MAX_LENGTH);
    expect(composeAiChatMessage('đau bụng', longNew)).toBe(longNew);
  });

  it('tổng không vượt 1000 ký tự UTF-16: phần câu trước bị cắt, câu mới nguyên vẹn ở cuối', () => {
    const newMessage = 'b'.repeat(200);
    const previous = 'x'.repeat(AI_CHAT_MESSAGE_MAX_LENGTH);
    const composed = composeAiChatMessage(previous, newMessage);
    expect(composed.length).toBeLessThanOrEqual(AI_CHAT_MESSAGE_MAX_LENGTH);
    expect(composed.endsWith(newMessage)).toBe(true);
  });
});

describe('composeAiChatMessageWithContext — ghép nhiều lượt người dùng', () => {
  it('ghép các lượt theo thứ tự thời gian, câu mới cuối cùng', () => {
    expect(composeAiChatMessageWithContext(['đau bụng', 'từ tối qua'], 'còn sốt nữa')).toBe(
      'đau bụng\ntừ tối qua\ncòn sốt nữa',
    );
  });

  it('case demo: "đau bụng" + "có liên quan đến ăn uống"', () => {
    const outgoing = composeAiChatMessageWithContext(['đau bụng'], 'có liên quan đến ăn uống');
    expect(outgoing).toBe('đau bụng\ncó liên quan đến ăn uống');
  });

  it('không có ngữ cảnh → trả nguyên câu mới', () => {
    expect(composeAiChatMessageWithContext([], 'còn sốt nữa')).toBe('còn sốt nữa');
  });

  it('phần ngữ cảnh không vượt ngân sách: câu cũ hơn bị đánh rơi trước', () => {
    const old = 'o'.repeat(AI_CHAT_CONTEXT_BUDGET - 50);
    const recent = 'r'.repeat(100);
    const newMessage = 'còn sốt nữa';
    const composed = composeAiChatMessageWithContext([old, recent], newMessage);
    const contextPart = composed.slice(0, composed.length - newMessage.length - 1);
    expect(contextPart.length).toBeLessThanOrEqual(AI_CHAT_CONTEXT_BUDGET);
    // Câu gần nhất (recent) được ưu tiên giữ; câu cũ bị đánh rơi hoặc cắt.
    expect(composed.includes(recent)).toBe(true);
    expect(composed.endsWith(newMessage)).toBe(true);
  });

  it('một câu ngữ cảnh duy nhất vượt ngân sách → cắt đầu câu, giữ phần cuối', () => {
    const huge = 'h'.repeat(AI_CHAT_CONTEXT_BUDGET + 200);
    const newMessage = 'còn sốt nữa';
    const composed = composeAiChatMessageWithContext([huge], newMessage);
    const contextPart = composed.slice(0, composed.length - newMessage.length - 1);
    expect(contextPart.length).toBeLessThanOrEqual(AI_CHAT_CONTEXT_BUDGET);
    expect(composed.endsWith(`\n${newMessage}`)).toBe(true);
  });

  it('không bao giờ vượt AI_CHAT_MESSAGE_MAX_LENGTH dù input cực dài', () => {
    const hugePrevious = 'x'.repeat(2000);
    const newMessage = 'n'.repeat(900);
    const composed = composeAiChatMessageWithContext([hugePrevious, hugePrevious], newMessage);
    expect(composed.length).toBeLessThanOrEqual(AI_CHAT_MESSAGE_MAX_LENGTH);
    expect(composed.endsWith(newMessage)).toBe(true);
  });

  it('câu mới chiếm gần hết giới hạn → không ghép ngữ cảnh', () => {
    const newMessage = 'n'.repeat(AI_CHAT_MESSAGE_MAX_LENGTH - 1);
    expect(composeAiChatMessageWithContext(['đau bụng'], newMessage)).toBe(newMessage);
  });

  it('lọc câu ngữ cảnh rỗng', () => {
    expect(composeAiChatMessageWithContext(['', 'đau bụng'], 'còn sốt nữa')).toBe(
      'đau bụng\ncòn sốt nữa',
    );
  });
});
