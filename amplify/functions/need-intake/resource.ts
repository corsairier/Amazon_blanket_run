import { defineFunction } from '@aws-amplify/backend';

export const needIntake = defineFunction({
  name: 'need-intake',
  entry: './handler.ts',
  timeoutSeconds: 25,
  memoryMB: 256,
  runtime: 22,
  environment: {
    // Any Bedrock model that supports the Converse API with tool use. Cross-region inference profile.
    BEDROCK_MODEL_ID: 'apac.amazon.nova-lite-v1:0',
    POWERTOOLS_SERVICE_NAME: 'blanket-run-intake',
  },
});
