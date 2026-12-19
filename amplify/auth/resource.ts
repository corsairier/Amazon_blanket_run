import { defineAuth } from '@aws-amplify/backend';
import { postConfirmation } from './post-confirmation/resource';

export const auth = defineAuth({
  loginWith: { email: true },
  userAttributes: {
    givenName: { required: false, mutable: true },
    'custom:role': { dataType: 'String', mutable: true },
  },
  groups: ['COORDINATOR', 'VOLUNTEER', 'SHELTER_STAFF'],
  triggers: { postConfirmation },
  access: (allow) => [allow.resource(postConfirmation).to(['addUserToGroup'])],
});
