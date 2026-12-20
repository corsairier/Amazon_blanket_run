/**
 * Which domain events become notifications, and what they say. Pure: unit-tested,
 * and the notifier Lambda only does delivery (SES email / SNS topic).
 */
import { itemLabel, sumQty, type ClaimLine, type RerouteSuggestion } from './domain';

export interface NotifyContext {
  type: string;
  payload: Record<string, unknown>;
  actorName?: string | null;
  shelterName: (id?: string | null) => string;
  appUrl: string;
}

export interface Notification {
  /** 'volunteer' = email the claim's volunteer; 'coordinators' = publish to the alerts topic. */
  audience: 'volunteer' | 'coordinators';
  subject: string;
  body: string;
}

export function buildNotifications(c: NotifyContext): Notification[] {
  const p = c.payload;
  switch (c.type) {
    case 'RerouteSuggested': {
      const s = p.suggestion as RerouteSuggestion | undefined;
      if (!s) return [];
      const to = s.kind === 'MOVE' ? `Please take ${s.qty} to ${c.shelterName(s.toShelterId)} instead` : `Please return ${s.qty} to the collection point`;
      return [
        {
          audience: 'volunteer',
          subject: `Blanket Run: change to your delivery for ${c.shelterName(s.fromShelterId)}`,
          body: `${c.shelterName(s.fromShelterId)} no longer needs everything you're carrying.\n\n${to}.\n${s.reason}\n\nOpen the app to accept or decline: ${c.appUrl}`,
        },
      ];
    }
    case 'ClaimExpired': {
      const lines = (p.lines as ClaimLine[] | undefined) ?? [];
      const what = lines.map((l) => `${l.qty} × ${itemLabel(l.itemType, l.size)}`).join(', ');
      return [
        {
          audience: 'volunteer',
          subject: 'Blanket Run: your pickup reservation expired',
          body: `Your reservation (${what || 'items'}) wasn't picked up in time, so the items were released for other volunteers.\n\nYou can claim a new bundle any time: ${c.appUrl}`,
        },
        {
          audience: 'coordinators',
          subject: `Claim expired: ${sumQty(lines)} items released`,
          body: `A reservation of ${what || 'items'} expired without pickup and went back into stock.`,
        },
      ];
    }
    case 'NeedCreated': {
      if (Number(p.priority ?? 0) < 2) return [];
      return [
        {
          audience: 'coordinators',
          subject: `URGENT: ${c.shelterName(p.shelterId as string)} needs ${p.qtyRequested} × ${itemLabel(String(p.itemType), String(p.size))}`,
          body: `${c.actorName ?? 'Shelter staff'} posted an urgent request at ${c.shelterName(p.shelterId as string)}: ${p.qtyRequested} × ${itemLabel(String(p.itemType), String(p.size))}.\n\n${c.appUrl}`,
        },
      ];
    }
    default:
      return [];
  }
}

/** Event types the notifier subscribes to on the bus. */
export const NOTIFY_EVENT_TYPES = ['RerouteSuggested', 'ClaimExpired', 'NeedCreated'];
