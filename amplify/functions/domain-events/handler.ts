/**
 * Outbox relay. Consumes the EventLog table's DynamoDB Stream and fans every
 * committed domain event out to:
 *   1. the "blanket-run" EventBridge bus  -> async consumers (reroute advisor, notifier, analytics…)
 *   2. AppSync publishLiveEvent           -> every open dashboard refreshes instantly
 * Uses partial batch responses so one bad record doesn't block the shard.
 */
import type { DynamoDBBatchResponse, DynamoDBStreamEvent } from 'aws-lambda';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import type { DomainEvent } from '../../shared/domain';
import { appsync, PUBLISH_LIVE_EVENT } from '../../shared/appsync';
import { logger, metrics } from '../../shared/ddb';

const eb = new EventBridgeClient({});
const BUS = process.env.EVENT_BUS_NAME!;
export const EVENT_SOURCE = 'blanketrun';

export const handler = async (event: DynamoDBStreamEvent): Promise<DynamoDBBatchResponse> => {
  const failures: string[] = [];
  const records = event.Records.filter((r) => r.eventName === 'INSERT' && r.dynamodb?.NewImage);

  for (let i = 0; i < records.length; i += 10) {
    const chunk = records.slice(i, i + 10);
    const evts = chunk.map((r) => unmarshall(r.dynamodb!.NewImage as never) as DomainEvent);
    try {
      const res = await eb.send(
        new PutEventsCommand({
          Entries: evts.map((e) => ({
            EventBusName: BUS,
            Source: EVENT_SOURCE,
            DetailType: e.type,
            Time: new Date(e.at),
            Detail: JSON.stringify({
              eventId: e.id,
              aggregateType: e.aggregateType,
              aggregateId: e.aggregateId,
              actorId: e.actorId,
              actorName: e.actorName,
              at: e.at,
              payload: e.payload ?? {},
            }),
          })),
        }),
      );
      res.Entries?.forEach((entry, j) => {
        if (entry.ErrorCode) failures.push(chunk[j].dynamodb!.SequenceNumber!);
      });
    } catch (err) {
      logger.error('PutEvents failed', err as Error);
      failures.push(...chunk.map((r) => r.dynamodb!.SequenceNumber!));
      continue;
    }

    // Live UI fan-out is best-effort: dashboards also refetch on reconnect.
    await Promise.all(
      evts.map((e) =>
        appsync(PUBLISH_LIVE_EVENT, {
          channel: 'global',
          type: e.type,
          aggregateId: e.aggregateId,
          payload: JSON.stringify({ ...(e.payload ?? {}), actorId: e.actorId, actorName: e.actorName }),
          at: e.at,
        }).catch((err) => logger.warn('live publish failed', { err: String(err), type: e.type })),
      ),
    );
  }

  metrics.addMetric('EventsRelayed', 'Count', records.length - failures.length);
  metrics.publishStoredMetrics();
  // Report the earliest failed record; Lambda retries from there.
  return { batchItemFailures: failures.slice(0, 1).map((itemIdentifier) => ({ itemIdentifier })) };
};
