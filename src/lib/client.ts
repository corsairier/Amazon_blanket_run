import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../amplify/data/resource';

export const client = generateClient<Schema>();

/** AWSJSON fields can arrive as a JSON string (sometimes double-encoded). Normalise to a value. */
export function parseJson<T = unknown>(v: unknown): T | null {
  let cur: unknown = v;
  for (let i = 0; i < 3 && typeof cur === 'string'; i++) {
    try {
      cur = JSON.parse(cur);
    } catch {
      break;
    }
  }
  return (cur ?? null) as T | null;
}

/** Drain a paginated model list. */
export async function listAll<T>(
  fetchPage: (nextToken?: string | null) => Promise<{ data: unknown[]; nextToken?: string | null; errors?: unknown }>,
): Promise<T[]> {
  const out: T[] = [];
  let nextToken: string | null | undefined;
  do {
    const page = await fetchPage(nextToken);
    if (page.errors) console.warn('list errors', page.errors);
    out.push(...((page.data ?? []).filter(Boolean) as T[]));
    nextToken = page.nextToken;
  } while (nextToken);
  return out;
}
