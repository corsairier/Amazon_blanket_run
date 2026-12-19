import { defineFunction } from '@aws-amplify/backend';

export const domainEvents = defineFunction({
  name: 'domain-events',
  entry: './handler.ts',
  timeoutSeconds: 30,
  runtime: 22,
  resourceGroupName: 'data',
  environment: { POWERTOOLS_SERVICE_NAME: 'blanket-run-events' },
});
