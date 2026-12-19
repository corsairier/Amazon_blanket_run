import { SignatureV4 } from '@smithy/signature-v4';
import { Sha256 } from '@aws-crypto/sha256-js';
import { defaultProvider } from '@aws-sdk/credential-provider-node';

const signer = () =>
  new SignatureV4({
    credentials: defaultProvider(),
    region: process.env.AWS_REGION!,
    service: 'appsync',
    sha256: Sha256,
  });

/** IAM-signed GraphQL call from a Lambda to our AppSync API. */
export async function appsync<T = unknown>(query: string, variables: Record<string, unknown>): Promise<T> {
  const endpoint = new URL(process.env.GRAPHQL_ENDPOINT!);
  const body = JSON.stringify({ query, variables });
  const signed = await signer().sign({
    method: 'POST',
    protocol: 'https:',
    hostname: endpoint.hostname,
    path: endpoint.pathname,
    headers: { 'content-type': 'application/json', host: endpoint.hostname },
    body,
  });
  const res = await fetch(endpoint, { method: 'POST', headers: signed.headers, body });
  const json = (await res.json()) as { data?: T; errors?: unknown[] };
  if (json.errors?.length) throw new Error(`AppSync error: ${JSON.stringify(json.errors)}`);
  return json.data as T;
}

export const PUBLISH_LIVE_EVENT = /* GraphQL */ `
  mutation PublishLiveEvent($channel: String!, $type: String!, $aggregateId: String, $payload: AWSJSON, $at: String) {
    publishLiveEvent(channel: $channel, type: $type, aggregateId: $aggregateId, payload: $payload, at: $at) {
      channel
      type
      aggregateId
      payload
      at
    }
  }
`;
