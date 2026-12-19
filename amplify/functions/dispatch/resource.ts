import { defineFunction } from '@aws-amplify/backend';

export const dispatch = defineFunction({
  name: 'dispatch',
  entry: './handler.ts',
  timeoutSeconds: 20,
  memoryMB: 512,
  runtime: 22,
  // Lives in the data stack: it is a resolver AND reads the model tables directly (avoids a circular stack dependency).
  resourceGroupName: 'data',
  environment: {
    LEASE_MINUTES: '30',
    IN_TRANSIT_HOURS: '6',
    MAX_ACTIVE_CLAIMS: '3',
    POWERTOOLS_SERVICE_NAME: 'blanket-run-dispatch',
  },
});
