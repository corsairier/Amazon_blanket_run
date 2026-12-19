import { DynamoDBClient, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  BatchGetCommand,
  GetCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { Logger } from '@aws-lambda-powertools/logger';
import { Metrics } from '@aws-lambda-powertools/metrics';

export const logger = new Logger({ serviceName: 'blanket-run' });
export const metrics = new Metrics({ namespace: 'BlanketRun', serviceName: 'blanket-run' });

export const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`Missing env ${k}`);
  return v;
};

/** Table names are injected by amplify/backend.ts. */
export const T = {
  get point() { return env('TABLE_COLLECTION_POINT'); },
  get shelter() { return env('TABLE_SHELTER'); },
  get inventory() { return env('TABLE_INVENTORY_ITEM'); },
  get need() { return env('TABLE_SHELTER_NEED'); },
  get claim() { return env('TABLE_CLAIM'); },
  get event() { return env('TABLE_EVENT_LOG'); },
};

export const INDEX = {
  claimByStatusLease: 'byStatusLease',
  claimByVolunteer: 'byVolunteer',
  inventoryByPoint: 'byPoint',
  needByShelter: 'byShelter',
};

export const nowIso = () => new Date().toISOString();

/** Fields AppSync expects on every model item (we write items directly, bypassing resolvers). */
export function modelMeta(typename: string, at = nowIso()) {
  return { __typename: typename, createdAt: at, updatedAt: at };
}

export async function getItem<T>(table: string, id: string, consistent = true): Promise<T | undefined> {
  const r = await ddb.send(new GetCommand({ TableName: table, Key: { id }, ConsistentRead: consistent }));
  return r.Item as T | undefined;
}

export async function batchGet<T>(table: string, ids: string[]): Promise<T[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const out: T[] = [];
  for (let i = 0; i < unique.length; i += 100) {
    let keys: Record<string, unknown>[] | undefined = unique.slice(i, i + 100).map((id) => ({ id }));
    let attempts = 0;
    while (keys?.length && attempts++ < 5) {
      const r = await ddb.send(
        new BatchGetCommand({ RequestItems: { [table]: { Keys: keys, ConsistentRead: true } } }),
      );
      out.push(...((r.Responses?.[table] ?? []) as T[]));
      keys = r.UnprocessedKeys?.[table]?.Keys as Record<string, unknown>[] | undefined;
    }
  }
  return out;
}

export async function scanAll<T>(table: string): Promise<T[]> {
  const out: T[] = [];
  let ExclusiveStartKey: Record<string, unknown> | undefined;
  do {
    const r = await ddb.send(new ScanCommand({ TableName: table, ExclusiveStartKey }));
    out.push(...((r.Items ?? []) as T[]));
    ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return out;
}

export async function queryAll<T>(input: ConstructorParameters<typeof QueryCommand>[0]): Promise<T[]> {
  const out: T[] = [];
  let ExclusiveStartKey: Record<string, unknown> | undefined;
  do {
    const r = await ddb.send(new QueryCommand({ ...input, ExclusiveStartKey }));
    out.push(...((r.Items ?? []) as T[]));
    ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return out;
}

export type TxItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

export interface TxCancellation {
  index: number;
  code: string;
  item?: Record<string, unknown>;
}

export class TxFailed extends Error {
  constructor(public readonly reasons: TxCancellation[]) {
    super('Transaction cancelled');
  }
  /** Reasons that were business-rule (condition) failures, as opposed to contention. */
  get conditionFailures() {
    return this.reasons.filter((r) => r.code === 'ConditionalCheckFailed');
  }
}

/**
 * Runs a TransactWriteItems. Retries with jittered backoff ONLY on
 * TransactionConflict (another transaction touching the same item at the same
 * instant); a ConditionalCheckFailed is a real business conflict and is surfaced.
 */
export async function transact(items: TxItem[], clientRequestToken?: string, maxAttempts = 4): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: items, ClientRequestToken: clientRequestToken }));
      return;
    } catch (e) {
      if (!(e instanceof TransactionCanceledException)) throw e;
      const reasons: TxCancellation[] = (e.CancellationReasons ?? []).map((r, index) => ({
        index,
        code: r.Code ?? 'None',
        item: r.Item ? unmarshallLoose(r.Item) : undefined,
      }));
      const contention = reasons.some((r) => r.code === 'TransactionConflict');
      const business = reasons.some((r) => r.code === 'ConditionalCheckFailed');
      if (contention && !business && attempt < maxAttempts) {
        metrics.addMetric('TransactionRetries', 'Count', 1);
        await new Promise((res) => setTimeout(res, 40 * 2 ** attempt + Math.random() * 60));
        continue;
      }
      throw new TxFailed(reasons);
    }
  }
}

// CancellationReasons.Item comes back in raw AttributeValue form.
function unmarshallLoose(item: Record<string, unknown>) {
  try {
    return unmarshall(item as never);
  } catch {
    return item;
  }
}
