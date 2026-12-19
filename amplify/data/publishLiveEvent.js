// NONE data source: just echo the arguments so AppSync fans them out to subscribers.
export function request(ctx) {
  return { payload: { ...ctx.args } };
}

export function response(ctx) {
  return ctx.result;
}
