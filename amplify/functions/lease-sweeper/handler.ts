/**
 * Lease sweeper (runs every 2 minutes). A claim reserves stock for
 * LEASE_MINUTES; if the volunteer never shows up, the reservation is released
 * so the blankets go back to the pool. We use a GSI on (status, leaseExpiresAt)
 * rather than DynamoDB TTL, because TTL deletion can lag by up to 48 hours.
 */
import type { Claim } from '../../shared/domain';
import { T, INDEX, logger, metrics, queryAll, nowIso } from '../../shared/ddb';
import { SYSTEM_ACTOR } from '../../shared/events';
import { DomainError } from '../../shared/errors';
import { releaseClaim } from '../dispatch/ops/claims';

export const handler = async () => {
  const expired = await queryAll<Claim>({
    TableName: T.claim,
    IndexName: INDEX.claimByStatusLease,
    KeyConditionExpression: '#st = :s AND leaseExpiresAt < :now',
    ExpressionAttributeNames: { '#st': 'status' },
    ExpressionAttributeValues: { ':s': 'CLAIMED', ':now': nowIso() },
  });

  let released = 0;
  for (const stale of expired) {
    try {
      // GSI reads are eventually consistent; releaseClaim's transaction re-checks status+version.
      await releaseClaim(stale, 'EXPIRED', SYSTEM_ACTOR, 'Pickup window passed');
      released++;
    } catch (e) {
      if (e instanceof DomainError) {
        logger.info('skip claim (changed concurrently)', { claimId: stale.id, code: e.code });
        continue;
      }
      throw e;
    }
  }
  logger.info('sweep done', { candidates: expired.length, released });
  metrics.publishStoredMetrics();
  return { released };
};
