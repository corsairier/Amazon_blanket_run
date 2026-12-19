import { randomUUID } from 'node:crypto';
import type { DomainEvent } from './domain';
import { T, modelMeta, type TxItem } from './ddb';

export interface Actor {
  id: string;
  name: string;
  groups: string[];
}

export const SYSTEM_ACTOR: Actor = { id: 'system', name: 'Blanket Run', groups: ['SYSTEM'] };

/**
 * Transactional outbox: the EventLog row is written in the SAME transaction as
 * the state change, so an event exists if and only if the change committed.
 * The EventLog table's DynamoDB Stream then fans events out (EventBridge + live UI).
 */
export function eventPut(
  aggregateType: DomainEvent['aggregateType'],
  aggregateId: string,
  type: string,
  actor: Actor,
  payload: Record<string, unknown> = {},
): TxItem {
  const at = new Date().toISOString();
  const evt: DomainEvent & Record<string, unknown> = {
    id: `${at}#${randomUUID()}`,
    aggregateType,
    aggregateId,
    type,
    actorId: actor.id,
    actorName: actor.name,
    payload,
    at,
    ...modelMeta('EventLog', at),
  };
  return { Put: { TableName: T.event, Item: evt, ConditionExpression: 'attribute_not_exists(id)' } };
}
