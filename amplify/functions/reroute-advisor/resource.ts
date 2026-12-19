import { defineFunction } from '@aws-amplify/backend';

export const rerouteAdvisor = defineFunction({
  name: 'reroute-advisor',
  entry: './handler.ts',
  timeoutSeconds: 30,
  runtime: 22,
  resourceGroupName: 'data',
  environment: { POWERTOOLS_SERVICE_NAME: 'blanket-run-reroute' },
});
