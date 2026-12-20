import { describe, expect, it } from 'vitest';
import { parseNeedsByRules, sanitizeNeeds } from '../amplify/shared/intake';

describe('parseNeedsByRules', () => {
  it('reads quantities, items and sizes from free text', () => {
    const r = parseNeedsByRules('We need 30 blankets, 10 kids jackets and 20 pairs of socks');
    expect(r).toEqual([
      { itemType: 'Blanket', size: 'Single', qty: 30, urgent: false },
      { itemType: 'Jacket', size: 'Kids', qty: 10, urgent: false },
      { itemType: 'Socks', size: 'Free size', qty: 20, urgent: false },
    ]);
  });

  it('flags urgency and understands Hindi words and double blankets', () => {
    const r = parseNeedsByRules('Cold wave tonight! 15 double razai\n5 large coats');
    expect(r).toEqual([
      { itemType: 'Blanket', size: 'Double', qty: 15, urgent: true },
      { itemType: 'Jacket', size: 'Adult L', qty: 5, urgent: true },
    ]);
  });

  it('merges repeats and ignores parts without a number', () => {
    expect(parseNeedsByRules('10 blankets, more blankets, 5 blankets')).toEqual([{ itemType: 'Blanket', size: 'Single', qty: 15, urgent: false }]);
  });
});

describe('sanitizeNeeds', () => {
  it('drops unknown items, snaps sizes and clamps quantities', () => {
    expect(
      sanitizeNeeds([
        { itemType: 'blanket', size: 'double', qty: 12.4, urgent: true },
        { itemType: 'Tent', size: 'L', qty: 3 },
        { itemType: 'Jacket', size: 'huge', qty: 5000 },
        { itemType: 'Socks', qty: -1 },
      ]),
    ).toEqual([
      { itemType: 'Blanket', size: 'Double', qty: 12, urgent: true },
      { itemType: 'Jacket', size: 'Adult M', qty: 1000, urgent: false },
    ]);
  });
  it('returns [] for non-arrays', () => expect(sanitizeNeeds({ x: 1 })).toEqual([]));
});
