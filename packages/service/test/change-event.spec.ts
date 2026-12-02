import { describe, expect, it } from 'vitest';
import { CHANGE_IMPACT, CHANGE_KIND, CHANGE_OPERATION } from '../src/change-journal/change-event';
import {
  decodeChangeImpact,
  decodeChangeKind,
  decodeChangeOperation,
  encodeChangeKind,
  encodeChangeImpact,
  encodeChangeOperation,
  JournalProtocolError,
  decodeProjectionKind,
} from '../src/change-journal/change-event.codec';

describe('journal protocol decoding', () => {
  it('preserves all installed kind codes and nonempty impact combinations', () => {
    const kinds = [
      CHANGE_KIND.EAGLE,
      CHANGE_KIND.LAB_BANK_ITEM,
      CHANGE_KIND.FINDER_SELECTION,
      CHANGE_KIND.FILTER_OPTIONS,
    ];
    for (const [code, kind] of kinds.entries()) {
      expect(decodeChangeKind(code)).toBe(kind);
      expect(encodeChangeKind(kind)).toBe(code);
    }
    const impacts = [
      [CHANGE_IMPACT.BOARD],
      [CHANGE_IMPACT.VIEW],
      [CHANGE_IMPACT.BOARD, CHANGE_IMPACT.VIEW],
      [CHANGE_IMPACT.OPTIONS],
      [CHANGE_IMPACT.BOARD, CHANGE_IMPACT.OPTIONS],
      [CHANGE_IMPACT.VIEW, CHANGE_IMPACT.OPTIONS],
      [CHANGE_IMPACT.BOARD, CHANGE_IMPACT.VIEW, CHANGE_IMPACT.OPTIONS],
    ];
    for (const [index, combination] of impacts.entries()) {
      expect(decodeChangeImpact(index + 1)).toEqual(combination);
      expect(encodeChangeImpact(combination)).toBe(index + 1);
      expect(Object.isFrozen(decodeChangeImpact(index + 1))).toBe(true);
      expect(decodeChangeImpact(index + 1)).toBe(decodeChangeImpact(index + 1));
    }
    expect(decodeChangeOperation('U')).toBe(CHANGE_OPERATION.UPDATE);
    expect(decodeChangeOperation('D')).toBe(CHANGE_OPERATION.DELETE);
    expect(encodeChangeOperation(CHANGE_OPERATION.UPDATE)).toBe('U');
    expect(encodeChangeOperation(CHANGE_OPERATION.DELETE)).toBe('D');
  });
  it.each([undefined, null, NaN, Infinity, -1, 0, 0.5, 8, '1', {}, []])(
    'rejects invalid impact %j',
    (value) => {
      expect(() => decodeChangeImpact(value)).toThrow(JournalProtocolError);
    },
  );
  it.each([undefined, null, -1, 4, 1.5, '0', {}])('rejects invalid kind %j', (value) => {
    expect(() => decodeChangeKind(value)).toThrow(JournalProtocolError);
  });
  it('rejects unrecognized operation codes', () => {
    expect(() => decodeChangeOperation('INSERT')).toThrow(JournalProtocolError);
  });
  it('encodes duplicate semantic impacts with set semantics', () => {
    expect(encodeChangeImpact([CHANGE_IMPACT.VIEW, CHANGE_IMPACT.BOARD, CHANGE_IMPACT.VIEW])).toBe(3);
    expect(() => encodeChangeImpact([])).toThrow(JournalProtocolError);
  });
  it('accepts only projection-owning kinds for repair and rebuild work', () => {
    expect(decodeProjectionKind(0)).toBe(CHANGE_KIND.EAGLE);
    expect(decodeProjectionKind(1)).toBe(CHANGE_KIND.LAB_BANK_ITEM);
    for (const code of [2, 3, null, undefined, -1, '0', NaN])
      expect(() => decodeProjectionKind(code)).toThrow(JournalProtocolError);
  });
  it('retains validation causes and identifies the invalid field', () => {
    try {
      decodeChangeImpact(8);
      expect.fail('invalid code accepted');
    } catch (error) {
      expect(error).toBeInstanceOf(JournalProtocolError);
      expect(error).toMatchObject({
        field: 'impact',
        reason: 'invalid_journal_protocol',
        cause: expect.any(Error),
      });
    }
  });
});
