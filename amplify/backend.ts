import { defineBackend } from '@aws-amplify/backend';
import { Aws, Duration, Fn, RemovalPolicy } from 'aws-cdk-lib';
import { CfnAPIKey } from 'aws-cdk-lib/aws-location';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { AwsCustomResource, AwsCustomResourcePolicy, PhysicalResourceId } from 'aws-cdk-lib/custom-resources';
import { AttributeType, BillingMode, Table } from 'aws-cdk-lib/aws-dynamodb';
import { EventBus, Rule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { Effect, Policy, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { EventSourceMapping, FilterCriteria, FilterRule, StartingPosition } from 'aws-cdk-lib/aws-lambda';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { dispatch } from './functions/dispatch/resource';
import { domainEvents } from './functions/domain-events/resource';
import { rerouteAdvisor } from './functions/reroute-advisor/resource';
import { leaseSweeper } from './functions/lease-sweeper/resource';
import { notifier } from './functions/notifier/resource';
import { needIntake } from './functions/need-intake/resource';
import { NOTIFY_EVENT_TYPES } from './shared/notifications';

const backend = defineBackend({ auth, data, dispatch, domainEvents, rerouteAdvisor, leaseSweeper, notifier, needIntake });

const tables = backend.data.resources.tables;
const dataStack = backend.data.stack;

// ---------- Idempotency store (AWS Lambda Powertools) ----------
const idempotencyTable = new Table(dataStack, 'IdempotencyTable', {
  partitionKey: { name: 'id', type: AttributeType.STRING },
  billingMode: BillingMode.PAY_PER_REQUEST,
  timeToLiveAttribute: 'expiration',
  removalPolicy: RemovalPolicy.DESTROY,
});

// ---------- Domain event bus ----------
const bus = new EventBus(dataStack, 'BlanketRunBus');

// ---------- Table access for the Lambdas that own business logic ----------
const TABLE_ENV: Record<string, string> = {
  TABLE_COLLECTION_POINT: 'CollectionPoint',
  TABLE_SHELTER: 'Shelter',
  TABLE_INVENTORY_ITEM: 'InventoryItem',
  TABLE_SHELTER_NEED: 'ShelterNeed',
  TABLE_CLAIM: 'Claim',
  TABLE_EVENT_LOG: 'EventLog',
};

const tableArns = Object.values(TABLE_ENV).flatMap((m) => [tables[m].tableArn, `${tables[m].tableArn}/index/*`]);

for (const fn of [backend.dispatch, backend.rerouteAdvisor, backend.leaseSweeper, backend.notifier]) {
  for (const [envName, model] of Object.entries(TABLE_ENV)) fn.addEnvironment(envName, tables[model].tableName);
  fn.resources.lambda.addToRolePolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: [
        'dynamodb:GetItem', 'dynamodb:BatchGetItem', 'dynamodb:Query', 'dynamodb:Scan',
        'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:BatchWriteItem',
        'dynamodb:ConditionCheckItem',
      ],
      resources: tableArns,
    }),
  );
}

// lease-sweeper reuses the dispatch release logic, which reads LEASE settings.
backend.leaseSweeper.addEnvironment('LEASE_MINUTES', '30');

backend.dispatch.addEnvironment('IDEMPOTENCY_TABLE', idempotencyTable.tableName);
idempotencyTable.grantReadWriteData(backend.dispatch.resources.lambda);

// ---------- Outbox relay: EventLog stream -> EventBridge + AppSync live events ----------
const eventTable = tables.EventLog;
const streamPolicy = new Policy(dataStack, 'DomainEventsStreamPolicy', {
  statements: [
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['dynamodb:DescribeStream', 'dynamodb:GetRecords', 'dynamodb:GetShardIterator', 'dynamodb:ListStreams'],
      resources: [eventTable.tableStreamArn!],
    }),
  ],
});
backend.domainEvents.resources.lambda.role?.attachInlinePolicy(streamPolicy);
const mapping = new EventSourceMapping(dataStack, 'DomainEventsStreamMapping', {
  target: backend.domainEvents.resources.lambda,
  eventSourceArn: eventTable.tableStreamArn,
  startingPosition: StartingPosition.LATEST,
  batchSize: 50,
  retryAttempts: 5,
  bisectBatchOnError: true,
  reportBatchItemFailures: true,
  filters: [FilterCriteria.filter({ eventName: FilterRule.isEqual('INSERT') })],
});
mapping.node.addDependency(streamPolicy);

backend.domainEvents.addEnvironment('EVENT_BUS_NAME', bus.eventBusName);
backend.domainEvents.addEnvironment('GRAPHQL_ENDPOINT', backend.data.graphqlUrl);
bus.grantPutEventsTo(backend.domainEvents.resources.lambda);
backend.domainEvents.resources.lambda.addToRolePolicy(
  new PolicyStatement({
    effect: Effect.ALLOW,
    actions: ['appsync:GraphQL'],
    resources: [`${backend.data.resources.graphqlApi.arn}/types/Mutation/fields/publishLiveEvent`],
  }),
);

// ---------- Consumers ----------
// A shelter lowered a request -> maybe some volunteers on the road need a new destination.
// Failed async deliveries (after EventBridge retries) land here instead of vanishing.
const consumerDlq = new Queue(dataStack, 'ConsumerDLQ', { retentionPeriod: Duration.days(14) });

new Rule(dataStack, 'NeedReducedRule', {
  eventBus: bus,
  description: 'Shelter reduced a request: compute reroute suggestions for in-flight claims',
  eventPattern: {
    source: ['blanketrun'],
    detailType: ['NeedUpdated'],
    detail: { payload: { delta: [{ numeric: ['<', 0] }] } },
  },
  targets: [new LambdaFunction(backend.rerouteAdvisor.resources.lambda, { retryAttempts: 3, deadLetterQueue: consumerDlq })],
});

// ---------- Notifications: SES email to volunteers, SNS topic for coordinators ----------
const alertsTopic = new Topic(dataStack, 'CoordinatorAlerts', { displayName: 'Blanket Run alerts' });
alertsTopic.grantPublish(backend.notifier.resources.lambda);
backend.notifier.addEnvironment('ALERTS_TOPIC_ARN', alertsTopic.topicArn);
backend.notifier.addEnvironment('USER_POOL_ID', backend.auth.resources.userPool.userPoolId);
backend.notifier.addEnvironment('IDEMPOTENCY_TABLE', idempotencyTable.tableName);
idempotencyTable.grantReadWriteData(backend.notifier.resources.lambda);
backend.notifier.resources.lambda.addToRolePolicy(
  new PolicyStatement({ actions: ['cognito-idp:ListUsers'], resources: [backend.auth.resources.userPool.userPoolArn] }),
);
backend.notifier.resources.lambda.addToRolePolicy(new PolicyStatement({ actions: ['ses:SendEmail'], resources: ['*'] }));
new Rule(dataStack, 'NotifyRule', {
  eventBus: bus,
  description: 'Reroutes, expired claims and urgent requests become emails / alerts',
  eventPattern: { source: ['blanketrun'], detailType: NOTIFY_EVENT_TYPES },
  targets: [new LambdaFunction(backend.notifier.resources.lambda, { retryAttempts: 3, deadLetterQueue: consumerDlq })],
});

// ---------- AI intake: Amazon Bedrock (Converse API) ----------
backend.needIntake.resources.lambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['bedrock:InvokeModel', 'bedrock:Converse'],
    // Cross-region inference profile + the foundation models it routes to.
    resources: ['arn:aws:bedrock:*::foundation-model/*', `arn:aws:bedrock:*:${dataStack.account}:inference-profile/*`],
  }),
);

// ---------- Maps & routing: Amazon Location Service (v2 APIs, browser API key) ----------
const geoStack = backend.createStack('geo');
// Unique per deployment (sandbox vs. branch): derived from the stack's GUID.
const mapKeyName = `blanket-run-maps-${Fn.select(2, Fn.split('/', Aws.STACK_ID))}`;
const mapKey = new CfnAPIKey(geoStack, 'MapsApiKey', {
  keyName: mapKeyName,
  noExpiry: true,
  restrictions: {
    allowActions: ['geo-maps:GetTile', 'geo-maps:GetStaticMap', 'geo-routes:CalculateRoutes'],
    allowResources: [
      `arn:aws:geo-maps:${geoStack.region}::provider/default`,
      `arn:aws:geo-routes:${geoStack.region}::provider/default`,
    ],
    // Browser key: only usable from our own origins.
    allowReferers: ['https://*.amplifyapp.com/*', 'http://localhost:*/*'],
  },
});
const mapKeyValue = new AwsCustomResource(geoStack, 'MapsApiKeyValue', {
  onUpdate: {
    service: 'Location',
    action: 'DescribeKey',
    parameters: { KeyName: mapKeyName },
    physicalResourceId: PhysicalResourceId.of(mapKeyName),
  },
  policy: AwsCustomResourcePolicy.fromStatements([new PolicyStatement({ actions: ['geo:DescribeKey'], resources: [mapKey.attrArn] })]),
  installLatestAwsSdk: false,
});
mapKeyValue.node.addDependency(mapKey);

backend.addOutput({
  custom: {
    eventBusName: bus.eventBusName,
    region: dataStack.region,
    alertsTopicArn: alertsTopic.topicArn,
    mapApiKey: mapKeyValue.getResponseField('Key'),
    mapRegion: geoStack.region,
  },
});
