/**
 * Claim engine: one Lambda resolver for every state-changing mutation.
 * Routing on info.fieldName keeps cold starts and deploys cheap; each op lives
 * in ./ops and is pure business logic over DynamoDB transactions.
 */
import type { AppSyncIdentityCognito, AppSyncResolverEvent, Context } from 'aws-lambda';
import { makeIdempotent, IdempotencyConfig } from '@aws-lambda-powertools/idempotency';
import { DynamoDBPersistenceLayer } from '@aws-lambda-powertools/idempotency/dynamodb';
import { IdempotencyAlreadyInProgressError } from '@aws-lambda-powertools/idempotency';
import { logger, metrics } from '../../shared/ddb';
import { DomainError, fail } from '../../shared/errors';
import type { Actor } from '../../shared/events';
import type { OpResult } from '../../shared/domain';
import { claimItems, pickupClaim, deliverClaim, cancelClaim } from './ops/claims';
import { respondReroute } from './ops/reroute';
import { upsertNeed, adjustStock } from './ops/admin';
import { resetDemo } from './ops/seed';

type Args = Record<string, any>;
type Op = (args: Args, actor: Actor) => Promise<OpResult>;

const persistenceStore = new DynamoDBPersistenceLayer({ tableName: process.env.IDEMPOTENCY_TABLE! });
const idempotencyConfig = new IdempotencyConfig({
  // Scope keys per operation and per user so one volunteer can never replay another's result.
  eventKeyJmesPath: '[op, actorId, idempotencyKey]',
  // 24h so an offline volunteer's queued action can be replayed safely the next morning.
  expiresAfterSeconds: 24 * 60 * 60,
});

/**
 * Wraps an op so retries / double-taps with the same idempotencyKey return the
 * first result instead of executing twice. Domain errors are returned (not
 * thrown) so a replayed conflict yields the same answer.
 */
function idempotent(name: string, op: Op): Op {
  const wrapped = makeIdempotent(
    async (input: { op: string; actorId: string; idempotencyKey: string; args: Args; actor: Actor }) => {
      try {
        return await op(input.args, input.actor);
      } catch (e) {
        if (e instanceof DomainError) return fail(e);
        throw e;
      }
    },
    { persistenceStore, config: idempotencyConfig },
  );
  return (args, actor) =>
    wrapped({ op: name, actorId: actor.id, idempotencyKey: String(args.idempotencyKey), args, actor });
}

const OPS: Record<string, Op> = {
  claimItems: idempotent('claimItems', (a, actor) => claimItems(a as never, actor)),
  pickupClaim: idempotent('pickupClaim', (a, actor) => pickupClaim(a as never, actor)),
  deliverClaim: idempotent('deliverClaim', (a, actor) => deliverClaim(a as never, actor)),
  cancelClaim: idempotent('cancelClaim', (a, actor) => cancelClaim(a as never, actor)),
  respondReroute: idempotent('respondReroute', (a, actor) => respondReroute(a as never, actor)),
  upsertNeed: (a, actor) => upsertNeed(a as never, actor),
  adjustStock: (a, actor) => adjustStock(a as never, actor),
  resetDemo: (_a, actor) => resetDemo(actor),
};

function actorFrom(identity: AppSyncResolverEvent<Args>['identity']): Actor {
  const id = identity as AppSyncIdentityCognito | null;
  if (!id?.sub) throw new DomainError('FORBIDDEN', 'Sign in required');
  const claims = (id.claims ?? {}) as Record<string, string>;
  const name = claims.given_name || claims.name || (claims.email ?? id.username ?? 'volunteer').split('@')[0];
  return { id: id.sub, name, groups: id.groups ?? [] };
}

export const handler = async (event: AppSyncResolverEvent<Args>, context: Context): Promise<OpResult> => {
  idempotencyConfig.registerLambdaContext(context);
  // Amplify Gen 2 sends fieldName at the top level; raw AppSync direct resolvers nest it under info.
  const currentField = (event as unknown as { fieldName?: string }).fieldName ?? event.info?.fieldName;
  logger.appendKeys({ op: currentField });
  const op = OPS[currentField];
  try {
    if (!op) throw new DomainError('VALIDATION', `Unknown operation ${currentField}`);
    const actor = actorFrom(event.identity);
    logger.appendKeys({ actorId: actor.id });
    const res = await op(event.arguments, actor);
    if (!res.ok) logger.info('op rejected', { code: res.code, reason: res.message });
    return { ...res, data: res.data == null ? null : (JSON.stringify(res.data) as never) };
  } catch (e) {
    if (e instanceof DomainError) {
      logger.info('op rejected', { code: e.code, reason: e.message });
      const r = fail(e);
      return { ...r, data: r.data == null ? null : (JSON.stringify(r.data) as never) };
    }
    if (e instanceof IdempotencyAlreadyInProgressError) {
      return { ok: false, code: 'IN_PROGRESS', message: 'Still processing your previous tap. One moment…', data: null };
    }
    logger.error('op failed', e as Error);
    metrics.addMetric('OpErrors', 'Count', 1);
    throw e;
  } finally {
    metrics.publishStoredMetrics();
  }
};
