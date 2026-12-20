import { describe, expect, it } from 'vitest';
import { buildNotifications } from '../amplify/shared/notifications';

const ctx = (type: string, payload: Record<string, unknown>) => ({
  type, payload, actorName: 'Asha', appUrl: 'https://app', shelterName: (id?: string | null) => ({ s1: 'Sarai Kale Khan', s2: 'AIIMS Subway' })[id ?? ''] ?? 'the shelter',
});

describe('buildNotifications', () => {
  it('emails the volunteer about a reroute with the new destination', () => {
    const [n] = buildNotifications(ctx('RerouteSuggested', { volunteerId: 'v', suggestion: { kind: 'MOVE', qty: 13, fromShelterId: 's1', toShelterId: 's2', reason: 'Nearest shelter that still needs it.' } }));
    expect(n.audience).toBe('volunteer');
    expect(n.subject).toContain('Sarai Kale Khan');
    expect(n.body).toContain('Please take 13 to AIIMS Subway instead');
  });
  it('tells both the volunteer and coordinators when a claim expires', () => {
    const r = buildNotifications(ctx('ClaimExpired', { lines: [{ qty: 4, itemType: 'Blanket', size: 'Single' }] }));
    expect(r.map((n) => n.audience)).toEqual(['volunteer', 'coordinators']);
    expect(r[1].subject).toBe('Claim expired: 4 items released');
  });
  it('alerts coordinators only for urgent new requests', () => {
    expect(buildNotifications(ctx('NeedCreated', { priority: 0, shelterId: 's1', qtyRequested: 5, itemType: 'Cap', size: 'Free size' }))).toEqual([]);
    const [n] = buildNotifications(ctx('NeedCreated', { priority: 2, shelterId: 's1', qtyRequested: 5, itemType: 'Cap', size: 'Free size' }));
    expect(n.subject).toBe('URGENT: Sarai Kale Khan needs 5 × Cap (Free size)');
  });
  it('ignores other events', () => expect(buildNotifications(ctx('ClaimPickedUp', {}))).toEqual([]));
});
