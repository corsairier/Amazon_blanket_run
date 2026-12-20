/**
 * Notifier: an EventBridge consumer that turns domain events into
 *   - emails to the affected volunteer (Amazon SES), e.g. "your delivery changed"
 *   - alerts to the coordinator topic (Amazon SNS: email / SMS subscribers)
 *
 * EventBridge delivers at-least-once, so each event is processed idempotently
 * (Powertools, keyed by the outbox eventId): a retry never sends a second email.
 * Delivery problems that retrying cannot fix (SES sandbox, unknown user) are
 * logged and counted, not thrown, so they don't loop into the DLQ.
 */
import type { EventBridgeEvent } from 'aws-lambda';
import { makeIdempotent, IdempotencyConfig } from '@aws-lambda-powertools/idempotency';
import { DynamoDBPersistenceLayer } from '@aws-lambda-powertools/idempotency/dynamodb';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { CognitoIdentityProviderClient, ListUsersCommand } from '@aws-sdk/client-cognito-identity-provider';
import type { Claim, Shelter } from '../../shared/domain';
import { T, getItem, logger, metrics } from '../../shared/ddb';
import { buildNotifications, type Notification } from '../../shared/notifications';

const ses = new SESv2Client({});
const sns = new SNSClient({});
const cognito = new CognitoIdentityProviderClient({});
const FROM = process.env.SES_FROM_EMAIL ?? '';
const TOPIC = process.env.ALERTS_TOPIC_ARN!;
const POOL = process.env.USER_POOL_ID!;

type Detail = { eventId: string; aggregateId: string; actorName?: string; payload: Record<string, unknown> };

async function volunteerEmail(volunteerId: string): Promise<string | undefined> {
  const r = await cognito.send(new ListUsersCommand({ UserPoolId: POOL, Filter: `sub = "${volunteerId.replace(/"/g, '')}"`, Limit: 1 }));
  return r.Users?.[0]?.Attributes?.find((a) => a.Name === 'email')?.Value;
}

async function deliver(n: Notification, volunteerId?: string) {
  if (n.audience === 'coordinators') {
    await sns.send(new PublishCommand({ TopicArn: TOPIC, Subject: n.subject.slice(0, 99), Message: n.body }));
    metrics.addMetric('AlertsPublished', 'Count', 1);
    return 'sns';
  }
  if (!FROM) return 'skipped:no-sender';
  if (!volunteerId) return 'skipped:no-volunteer';
  const to = await volunteerEmail(volunteerId);
  if (!to) return 'skipped:no-email';
  try {
    await ses.send(
      new SendEmailCommand({
        FromEmailAddress: FROM,
        Destination: { ToAddresses: [to] },
        Content: { Simple: { Subject: { Data: n.subject }, Body: { Text: { Data: n.body } } } },
      }),
    );
    metrics.addMetric('EmailsSent', 'Count', 1);
    return 'ses';
  } catch (err) {
    const name = (err as Error).name;
    // Permanent for this message (e.g. SES sandbox, unverified recipient): don't retry.
    if (name === 'MessageRejected' || name === 'MailFromDomainNotVerifiedException' || name === 'NotFoundException') {
      metrics.addMetric('EmailsRejected', 'Count', 1);
      logger.warn('email rejected', { name });
      return `rejected:${name}`;
    }
    throw err;
  }
}

const processEvent = makeIdempotent(
  async (event: EventBridgeEvent<string, Detail>) => {
    const d = event.detail;
    const shelters = new Map<string, Shelter | undefined>();
    const shelterIds = new Set<string>();
    const s = d.payload.suggestion as { fromShelterId?: string; toShelterId?: string } | undefined;
    [d.payload.shelterId as string | undefined, s?.fromShelterId, s?.toShelterId].forEach((id) => id && shelterIds.add(id));
    await Promise.all([...shelterIds].map(async (id) => shelters.set(id, await getItem<Shelter>(T.shelter, id, false))));

    const notes = buildNotifications({
      type: event['detail-type'],
      payload: d.payload,
      actorName: d.actorName,
      shelterName: (id) => (id && shelters.get(id)?.name) || 'the shelter',
      appUrl: process.env.APP_URL ?? '',
    });
    if (!notes.length) return { sent: [] };

    let volunteerId = d.payload.volunteerId as string | undefined;
    if (!volunteerId && notes.some((n) => n.audience === 'volunteer')) {
      volunteerId = (await getItem<Claim>(T.claim, d.aggregateId, false))?.volunteerId;
    }
    const sent = [];
    for (const n of notes) sent.push(await deliver(n, volunteerId));
    logger.info('notified', { type: event['detail-type'], eventId: d.eventId, sent });
    return { sent };
  },
  {
    persistenceStore: new DynamoDBPersistenceLayer({ tableName: process.env.IDEMPOTENCY_TABLE! }),
    // Powertools already scopes keys by function name, so the outbox event id alone is enough.
    config: new IdempotencyConfig({ eventKeyJmesPath: 'detail.eventId', expiresAfterSeconds: 24 * 60 * 60 }),
  },
);

export const handler = async (event: EventBridgeEvent<string, Detail>) => {
  try {
    return await processEvent(event);
  } finally {
    metrics.publishStoredMetrics();
  }
};
