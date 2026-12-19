import { defineFunction } from '@aws-amplify/backend';

export const leaseSweeper = defineFunction({
  name: 'lease-sweeper',
  entry: './handler.ts',
  timeoutSeconds: 60,
  runtime: 22,
  resourceGroupName: 'data',
  // EventBridge Scheduler: release reservations whose pickup lease ran out.
  schedule: 'every 2m',
  environment: { POWERTOOLS_SERVICE_NAME: 'blanket-run-sweeper' },
});
