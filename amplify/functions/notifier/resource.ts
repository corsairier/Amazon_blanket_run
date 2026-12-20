import { defineFunction } from '@aws-amplify/backend';

export const notifier = defineFunction({
  name: 'notifier',
  entry: './handler.ts',
  timeoutSeconds: 20,
  runtime: 22,
  // Reads model tables, so it lives with them (same reason as dispatch).
  resourceGroupName: 'data',
  environment: {
    POWERTOOLS_SERVICE_NAME: 'blanket-run-notifier',
    // Set to a verified SES identity to email volunteers. Empty = email disabled, topic still works.
    SES_FROM_EMAIL: '',
    APP_URL: 'https://main.d2k8kvy17sk40m.amplifyapp.com',
  },
});
