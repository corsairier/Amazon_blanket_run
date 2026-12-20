/**
 * Turning a shelter's free-text message ("need 30 blankets and 10 kids jackets, urgent")
 * into structured requests. The need-intake Lambda asks Amazon Bedrock first; this
 * deterministic parser is the fallback so intake keeps working if the model is
 * unavailable, throttled or returns junk. Pure code: shared with tests.
 */

export const ITEM_TYPES = ['Blanket', 'Jacket', 'Sweater', 'Socks', 'Cap', 'Gloves', 'Thermal'] as const;
export const SIZES = ['Single', 'Double', 'Kids', 'Adult S', 'Adult M', 'Adult L', 'Adult XL', 'Free size'] as const;

export interface ParsedNeed {
  itemType: string;
  size: string;
  qty: number;
  urgent: boolean;
  note?: string;
}

const ITEM_WORDS: [RegExp, (typeof ITEM_TYPES)[number]][] = [
  [/\b(blankets?|quilts?|razai|rajai|kambal|comforters?)\b/i, 'Blanket'],
  [/\b(jackets?|coats?|hoodies?)\b/i, 'Jacket'],
  [/\b(sweaters?|jumpers?|pullovers?|cardigans?|sweatshirts?)\b/i, 'Sweater'],
  [/\b(socks?|pairs? of socks)\b/i, 'Socks'],
  [/\b(caps?|beanies?|monkey caps?|hats?|topi)\b/i, 'Cap'],
  [/\b(gloves?|mittens?)\b/i, 'Gloves'],
  [/\b(thermals?|innerwear|inners?)\b/i, 'Thermal'],
];

const DEFAULT_SIZE: Record<string, string> = {
  Blanket: 'Single', Jacket: 'Adult M', Sweater: 'Adult M', Socks: 'Free size', Cap: 'Free size', Gloves: 'Free size', Thermal: 'Adult M',
};

function sizeFor(itemType: string, text: string): string {
  if (/\b(kids?|child(ren)?|baby|babies|bachche|infants?)\b/i.test(text)) return 'Kids';
  if (itemType === 'Blanket') return /\b(double|large|queen|king)\b/i.test(text) ? 'Double' : 'Single';
  const m = text.match(/\b(?:size\s*)?(xl|extra large|l|large|m|medium|s|small)\b/i);
  if (m) {
    const s = m[1].toLowerCase();
    if (s === 'xl' || s === 'extra large') return 'Adult XL';
    if (s === 'l' || s === 'large') return 'Adult L';
    if (s === 's' || s === 'small') return 'Adult S';
    return 'Adult M';
  }
  return DEFAULT_SIZE[itemType];
}

const URGENT = /\b(urgent(ly)?|asap|tonight|immediately|emergency|cold wave|freezing|right now)\b/i;

/** Split on commas / "and" / newlines, then read "<number> <item words>" (or "<item> x <number>") in each part. */
export function parseNeedsByRules(text: string): ParsedNeed[] {
  const urgentAll = URGENT.test(text);
  const parts = text.split(/[,;\n]|\band\b|\bplus\b|&/i).map((p) => p.trim()).filter(Boolean);
  const out = new Map<string, ParsedNeed>();
  for (const part of parts) {
    const item = ITEM_WORDS.find(([re]) => re.test(part));
    if (!item) continue;
    const qtyMatch = part.match(/(\d{1,4})/);
    if (!qtyMatch) continue;
    const qty = Math.min(1000, Number(qtyMatch[1]));
    if (qty <= 0) continue;
    const itemType = item[1];
    const size = sizeFor(itemType, part);
    const key = `${itemType}|${size}`;
    const prev = out.get(key);
    out.set(key, { itemType, size, qty: (prev?.qty ?? 0) + qty, urgent: urgentAll || URGENT.test(part) });
  }
  return [...out.values()];
}

/** Validates and normalises whatever the model returned. Unknown items are dropped, sizes snapped to the vocabulary. */
export function sanitizeNeeds(raw: unknown): ParsedNeed[] {
  if (!Array.isArray(raw)) return [];
  const out: ParsedNeed[] = [];
  for (const r of raw.slice(0, 20)) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const itemType = ITEM_TYPES.find((t) => t.toLowerCase() === String(o.itemType ?? '').trim().toLowerCase());
    const qty = Math.round(Number(o.qty));
    if (!itemType || !Number.isFinite(qty) || qty <= 0) continue;
    const size = SIZES.find((s) => s.toLowerCase() === String(o.size ?? '').trim().toLowerCase()) ?? DEFAULT_SIZE[itemType];
    const note = typeof o.note === 'string' && o.note.trim() ? o.note.trim().slice(0, 140) : undefined;
    out.push({ itemType, size, qty: Math.min(1000, qty), urgent: o.urgent === true, ...(note ? { note } : {}) });
  }
  return out;
}
