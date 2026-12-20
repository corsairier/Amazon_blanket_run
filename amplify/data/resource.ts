import { type ClientSchema, a, defineData } from '@aws-amplify/backend';
import { dispatch } from '../functions/dispatch/resource';
import { needIntake } from '../functions/need-intake/resource';

/**
 * Read paths go straight through AppSync model resolvers.
 * EVERY write to stock, needs and claims goes through the `dispatch` Lambda,
 * which enforces invariants with DynamoDB transactions + condition expressions.
 */
const readOnly = (allow: any) => [allow.authenticated().to(['read'])];

const opResult = a.ref('OpResult');
const anyRole = (allow: any) => [allow.groups(['COORDINATOR', 'VOLUNTEER', 'SHELTER_STAFF'])];

const schema = a
  .schema({
    // ---------- value types ----------
    ClaimLine: a.customType({
      inventoryItemId: a.id().required(),
      needId: a.id().required(),
      shelterId: a.id().required(),
      itemType: a.string().required(),
      size: a.string().required(),
      qty: a.integer().required(),
    }),
    RerouteSuggestion: a.customType({
      id: a.id().required(),
      kind: a.string().required(), // MOVE | RETURN
      fromNeedId: a.id().required(),
      fromShelterId: a.id().required(),
      toNeedId: a.id(),
      toShelterId: a.id(),
      inventoryItemId: a.id().required(),
      qty: a.integer().required(),
      distanceKm: a.float(),
      reason: a.string().required(),
      createdAt: a.datetime().required(),
    }),
    OpResult: a.customType({
      ok: a.boolean().required(),
      code: a.string().required(),
      message: a.string(),
      data: a.json(),
    }),
    LiveEvent: a.customType({
      channel: a.string().required(),
      type: a.string().required(),
      aggregateId: a.string(),
      payload: a.json(),
      at: a.string(),
    }),

    // ---------- models (one DynamoDB table each) ----------
    CollectionPoint: a
      .model({
        name: a.string().required(),
        address: a.string(),
        lat: a.float().required(),
        lng: a.float().required(),
        openHours: a.string(),
      })
      .authorization((allow) => [allow.authenticated().to(['read']), allow.group('COORDINATOR')]),

    Shelter: a
      .model({
        name: a.string().required(),
        address: a.string(),
        lat: a.float().required(),
        lng: a.float().required(),
        contactName: a.string(),
        contactPhone: a.string(),
        capacity: a.integer(),
      })
      .authorization((allow) => [allow.authenticated().to(['read']), allow.group('COORDINATOR')]),

    InventoryItem: a
      .model({
        pointId: a.id().required(),
        itemType: a.string().required(),
        size: a.string().required(),
        qtyOnHand: a.integer().required(),
        qtyReserved: a.integer().required(),
        qtyAvailable: a.integer().required(),
        editVersion: a.integer().required(),
      })
      .secondaryIndexes((index) => [index('pointId').name('byPoint').queryField('inventoryByPoint')])
      .authorization(readOnly),

    ShelterNeed: a
      .model({
        shelterId: a.id().required(),
        itemType: a.string().required(),
        size: a.string().required(),
        qtyRequested: a.integer().required(),
        qtyPledged: a.integer().required(),
        qtyFulfilled: a.integer().required(),
        qtyOpen: a.integer().required(),
        priority: a.integer(),
        status: a.string(), // OPEN | CLOSED
        note: a.string(),
        editVersion: a.integer().required(),
      })
      .secondaryIndexes((index) => [index('shelterId').name('byShelter').queryField('needsByShelter')])
      .authorization(readOnly),

    Claim: a
      .model({
        volunteerId: a.string().required(),
        volunteerName: a.string(),
        pointId: a.id().required(),
        status: a.string().required(), // CLAIMED | PICKED_UP | DELIVERED | CANCELLED | EXPIRED
        lines: a.ref('ClaimLine').required().array().required(),
        leaseExpiresAt: a.datetime(),
        pickedUpAt: a.datetime(),
        deliveredAt: a.datetime(),
        rerouteSuggestion: a.ref('RerouteSuggestion'),
        version: a.integer().required(),
      })
      .secondaryIndexes((index) => [
        index('volunteerId').name('byVolunteer').queryField('claimsByVolunteer'),
        index('status').sortKeys(['leaseExpiresAt']).name('byStatusLease').queryField('claimsByStatus'),
      ])
      .authorization(readOnly),

    EventLog: a
      .model({
        aggregateType: a.string().required(),
        aggregateId: a.string().required(),
        type: a.string().required(),
        actorId: a.string(),
        actorName: a.string(),
        payload: a.json(),
        at: a.datetime().required(),
      })
      .secondaryIndexes((index) => [index('aggregateId').sortKeys(['at']).name('byAggregate').queryField('eventsByAggregate')])
      .authorization(readOnly),

    // ---------- commands (all handled by the dispatch Lambda) ----------
    claimItems: a
      .mutation()
      .arguments({ pointId: a.id().required(), lines: a.json().required(), idempotencyKey: a.string().required() })
      .returns(opResult)
      .handler(a.handler.function(dispatch))
      .authorization((allow) => [allow.groups(['VOLUNTEER', 'COORDINATOR'])]),

    pickupClaim: a
      .mutation()
      .arguments({ claimId: a.id().required(), idempotencyKey: a.string().required() })
      .returns(opResult)
      .handler(a.handler.function(dispatch))
      .authorization((allow) => [allow.groups(['VOLUNTEER', 'COORDINATOR'])]),

    deliverClaim: a
      .mutation()
      .arguments({ claimId: a.id().required(), idempotencyKey: a.string().required() })
      .returns(opResult)
      .handler(a.handler.function(dispatch))
      .authorization((allow) => [allow.groups(['VOLUNTEER', 'COORDINATOR'])]),

    cancelClaim: a
      .mutation()
      .arguments({ claimId: a.id().required(), reason: a.string(), idempotencyKey: a.string().required() })
      .returns(opResult)
      .handler(a.handler.function(dispatch))
      .authorization((allow) => [allow.groups(['VOLUNTEER', 'COORDINATOR'])]),

    respondReroute: a
      .mutation()
      .arguments({
        claimId: a.id().required(),
        suggestionId: a.id().required(),
        accept: a.boolean().required(),
        idempotencyKey: a.string().required(),
      })
      .returns(opResult)
      .handler(a.handler.function(dispatch))
      .authorization((allow) => [allow.groups(['VOLUNTEER', 'COORDINATOR'])]),

    upsertNeed: a
      .mutation()
      .arguments({
        needId: a.id(),
        shelterId: a.id().required(),
        itemType: a.string().required(),
        size: a.string().required(),
        qtyRequested: a.integer().required(),
        priority: a.integer(),
        note: a.string(),
        close: a.boolean(),
        expectedEditVersion: a.integer(),
      })
      .returns(opResult)
      .handler(a.handler.function(dispatch))
      .authorization((allow) => [allow.groups(['SHELTER_STAFF', 'COORDINATOR'])]),

    adjustStock: a
      .mutation()
      .arguments({
        pointId: a.id().required(),
        inventoryItemId: a.id(),
        itemType: a.string(),
        size: a.string(),
        qtyOnHand: a.integer().required(),
        expectedEditVersion: a.integer(),
      })
      .returns(opResult)
      .handler(a.handler.function(dispatch))
      .authorization((allow) => [allow.groups(['COORDINATOR'])]),

    resetDemo: a
      .mutation()
      .returns(opResult)
      .handler(a.handler.function(dispatch))
      .authorization((allow) => [allow.groups(['COORDINATOR'])]),

    // AI intake (Amazon Bedrock): free text -> structured requests for staff to review. Read-only.
    parseNeedRequest: a
      .query()
      .arguments({ text: a.string().required() })
      .returns(opResult)
      .handler(a.handler.function(needIntake))
      .authorization((allow) => [allow.groups(['SHELTER_STAFF', 'COORDINATOR'])]),

    // ---------- real-time fan-out ----------
    // Called (IAM) by the domain-events Lambda for every committed event.
    publishLiveEvent: a
      .mutation()
      .arguments({
        channel: a.string().required(),
        type: a.string().required(),
        aggregateId: a.string(),
        payload: a.json(),
        at: a.string(),
      })
      .returns(a.ref('LiveEvent'))
      .handler(a.handler.custom({ entry: './publishLiveEvent.js' }))
      .authorization((allow) => [allow.groups(['COORDINATOR'])]),

    onLiveEvent: a
      .subscription()
      .for(a.ref('publishLiveEvent'))
      .arguments({ channel: a.string() })
      .handler(a.handler.custom({ entry: './receiveLiveEvent.js' }))
      .authorization(anyRole),
  });
// The domain-events Lambda calls publishLiveEvent with IAM. Gen 2 enables IAM authorization mode, so it only
// needs an appsync:GraphQL policy (granted in backend.ts). We deliberately avoid schema-level allow.resource(),
// which made every model stack depend on the Lambda and created a circular dependency.

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: { defaultAuthorizationMode: 'userPool' },
});
