/**
 * Puts each new user into the Cognito group for the role they picked at sign-up.
 * DEMO MODE: anyone may pick any role so judges can try every view. In
 * production, COORDINATOR / SHELTER_STAFF would require approval by an existing
 * coordinator (see docs/roadmap.md).
 */
import type { PostConfirmationTriggerHandler } from 'aws-lambda';
import { AdminAddUserToGroupCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';

const cognito = new CognitoIdentityProviderClient({});
const ROLES = new Set(['COORDINATOR', 'VOLUNTEER', 'SHELTER_STAFF']);

export const handler: PostConfirmationTriggerHandler = async (event) => {
  const requested = event.request.userAttributes['custom:role'];
  const group = requested && ROLES.has(requested) ? requested : 'VOLUNTEER';
  await cognito.send(
    new AdminAddUserToGroupCommand({ GroupName: group, Username: event.userName, UserPoolId: event.userPoolId }),
  );
  return event;
};
