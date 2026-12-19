import { util, extensions } from '@aws-appsync/utils';

// Server-side subscription filter: clients only receive events for their channel.
export function request() {
  return { payload: null };
}

export function response(ctx) {
  if (ctx.args.channel) {
    extensions.setSubscriptionFilter(util.transform.toSubscriptionFilter({ channel: { eq: ctx.args.channel } }));
  }
  return null;
}
