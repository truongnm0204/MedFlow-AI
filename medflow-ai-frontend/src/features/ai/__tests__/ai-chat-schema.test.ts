import { describe, expect, it } from 'vitest';

import { parseAiChatResponse } from '../schemas/ai-chat.schemas';

function makeRawResponse(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    answer: 'Bạn nên khám khoa Tiêu Hóa.',
    answerSource: 'llm',
    isUrgent: false,
    needsMoreInfo: false,
    suggestions: [],
    ...overrides,
  };
}

function makeRawDoctor(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    doctorId: 'doc-01',
    doctorCode: 'BS-001',
    fullName: 'Trần Quốc Tuấn',
    title: 'BS.CKII',
    departmentName: 'Tiêu Hóa',
    roomName: 'P.203',
    serviceId: 'svc-01',
    examinationPrice: 250000,
    nextShifts: [{ date: '2026-12-22', shiftId: 'shift-1700', label: '17:00–21:00', remaining: 5 }],
    ...overrides,
  };
}

describe('parseAiChatResponse — trường tùy chọn doctors', () => {
  it('response không có trường doctors (BE cũ): parse vẫn thành công, doctors rỗng', () => {
    const parsed = parseAiChatResponse(makeRawResponse());
    expect(parsed.doctors).toEqual([]);
    expect(parsed.answer).toBe('Bạn nên khám khoa Tiêu Hóa.');
  });

  it('doctors null/undefined: không crash, doctors rỗng', () => {
    expect(parseAiChatResponse(makeRawResponse({ doctors: null })).doctors).toEqual([]);
    expect(parseAiChatResponse(makeRawResponse({ doctors: undefined })).doctors).toEqual([]);
  });

  it('doctors đầy đủ: giữ nguyên string id, không convert', () => {
    const parsed = parseAiChatResponse(makeRawResponse({ doctors: [makeRawDoctor()] }));
    expect(parsed.doctors).toHaveLength(1);
    const card = parsed.doctors?.[0];
    expect(card?.doctorId).toBe('doc-01');
    expect(card?.serviceId).toBe('svc-01');
    expect(card?.title).toBe('BS.CKII');
    expect(card?.roomName).toBe('P.203');
    expect(card?.examinationPrice).toBe(250000);
    expect(card?.nextShifts).toHaveLength(1);
    expect(card?.nextShifts[0]?.shiftId).toBe('shift-1700');
    expect(card?.nextShifts[0]?.date).toBe('2026-12-22');
  });

  it('cắt tối đa 3 ca trên một thẻ', () => {
    const parsed = parseAiChatResponse(
      makeRawResponse({
        doctors: [
          makeRawDoctor({
            nextShifts: [
              { date: '2026-12-22', shiftId: 's1', label: 'a', remaining: 1 },
              { date: '2026-12-22', shiftId: 's2', label: 'b', remaining: 1 },
              { date: '2026-12-23', shiftId: 's3', label: 'c', remaining: 1 },
              { date: '2026-12-24', shiftId: 's4', label: 'd', remaining: 1 },
            ],
          }),
        ],
      }),
    );
    expect(parsed.doctors?.[0]?.nextShifts).toHaveLength(3);
    expect(parsed.doctors?.[0]?.nextShifts.map((s) => s.shiftId)).toEqual(['s1', 's2', 's3']);
  });

  it('lọc thẻ thiếu doctorId/serviceId, lọc ca sai shape — không crash phần còn lại', () => {
    const parsed = parseAiChatResponse(
      makeRawResponse({
        doctors: [
          makeRawDoctor({ doctorId: '' }),
          makeRawDoctor({ serviceId: '' }),
          makeRawDoctor({
            nextShifts: [
              { date: '2026-12-22', shiftId: 'good', label: 'ok', remaining: 2 },
              'khong-phai-object',
            ],
          }),
        ],
      }),
    );
    expect(parsed.doctors).toHaveLength(1);
    expect(parsed.doctors?.[0]?.nextShifts).toHaveLength(1);
    expect(parsed.doctors?.[0]?.nextShifts[0]?.shiftId).toBe('good');
  });

  it('isUrgent: ép doctors rỗng dù BE trả kèm', () => {
    const parsed = parseAiChatResponse(
      makeRawResponse({ isUrgent: true, doctors: [makeRawDoctor()] }),
    );
    expect(parsed.doctors).toEqual([]);
  });

  it('title/roomName/examinationPrice null giữ nguyên null (nullable đúng hợp đồng)', () => {
    const parsed = parseAiChatResponse(
      makeRawResponse({
        doctors: [makeRawDoctor({ title: null, roomName: null, examinationPrice: null })],
      }),
    );
    const card = parsed.doctors?.[0];
    expect(card?.title).toBeNull();
    expect(card?.roomName).toBeNull();
    expect(card?.examinationPrice).toBeNull();
  });
});
