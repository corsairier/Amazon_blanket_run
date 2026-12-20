/**
 * AI intake for shelter staff: free text ("need 30 blankets, 10 kids jackets, urgent tonight")
 * -> structured requests the staff member reviews before posting.
 *
 * Uses the Bedrock Converse API with a forced tool call, so the model must answer
 * in our JSON schema. The output is validated and snapped to our vocabulary;
 * if Bedrock fails for any reason we fall back to a deterministic parser, so the
 * feature degrades instead of breaking. This Lambda never writes data: posting
 * still goes through upsertNeed and its invariants.
 */
import type { AppSyncResolverEvent } from 'aws-lambda';
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { Logger } from '@aws-lambda-powertools/logger';
import { Metrics } from '@aws-lambda-powertools/metrics';
import { ITEM_TYPES, SIZES, parseNeedsByRules, sanitizeNeeds, type ParsedNeed } from '../../shared/intake';

const logger = new Logger();
const metrics = new Metrics({ namespace: 'BlanketRun' });
const bedrock = new BedrockRuntimeClient({ maxAttempts: 2 });
const MODEL_ID = process.env.BEDROCK_MODEL_ID!;

const SYSTEM = `You turn a homeless-shelter worker's message into a list of winter-clothing requests.
Only use these item types: ${ITEM_TYPES.join(', ')}.
Only use these sizes: ${SIZES.join(', ')}. Blankets are Single or Double. Children's items are Kids. Socks, caps and gloves are usually Free size.
Map synonyms (razai/kambal/quilt = Blanket, coat/hoodie = Jacket, beanie/topi = Cap, jumper = Sweater, inners = Thermal).
urgent is true only if the message says it is urgent, for tonight, or mentions a cold wave/emergency.
Ignore anything that is not a clothing or bedding request. If no quantity is given for an item, skip it.
Always answer by calling the record_needs tool.`;

async function askBedrock(text: string): Promise<ParsedNeed[]> {
  const res = await bedrock.send(
    new ConverseCommand({
      modelId: MODEL_ID,
      system: [{ text: SYSTEM }],
      messages: [{ role: 'user', content: [{ text }] }],
      inferenceConfig: { maxTokens: 800, temperature: 0 },
      toolConfig: {
        toolChoice: { any: {} },
        tools: [
          {
            toolSpec: {
              name: 'record_needs',
              description: 'Record the structured list of requested items.',
              inputSchema: {
                json: {
                  type: 'object',
                  properties: {
                    needs: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          itemType: { type: 'string', enum: [...ITEM_TYPES] },
                          size: { type: 'string', enum: [...SIZES] },
                          qty: { type: 'integer', minimum: 1 },
                          urgent: { type: 'boolean' },
                          note: { type: 'string', description: 'Short extra detail, e.g. "for elderly residents"' },
                        },
                        required: ['itemType', 'size', 'qty', 'urgent'],
                      },
                    },
                  },
                  required: ['needs'],
                },
              },
            },
          },
        ],
      },
    }),
  );
  const tool = res.output?.message?.content?.find((c) => c.toolUse)?.toolUse;
  const input = tool?.input as { needs?: unknown } | undefined;
  metrics.addMetric('IntakeTokens', 'Count', (res.usage?.inputTokens ?? 0) + (res.usage?.outputTokens ?? 0));
  return sanitizeNeeds(input?.needs);
}

export const handler = async (event: AppSyncResolverEvent<{ text: string }>) => {
  const text = String(event.arguments?.text ?? '').trim().slice(0, 1500);
  if (text.length < 3) return { ok: false, code: 'VALIDATION', message: 'Describe what you need, e.g. "30 blankets and 10 kids jackets".', data: null };

  let needs: ParsedNeed[] = [];
  let source = 'bedrock';
  try {
    needs = await askBedrock(text);
    metrics.addMetric('IntakeBedrockOk', 'Count', 1);
  } catch (err) {
    logger.warn('bedrock intake failed, using rules', { err: String(err), model: MODEL_ID });
    metrics.addMetric('IntakeBedrockFailed', 'Count', 1);
    source = 'rules';
  }
  if (!needs.length) {
    const byRules = parseNeedsByRules(text);
    if (byRules.length) {
      needs = byRules;
      source = 'rules';
    }
  }
  metrics.publishStoredMetrics();
  if (!needs.length) return { ok: false, code: 'VALIDATION', message: 'I could not find any items with quantities in that message.', data: JSON.stringify({ needs: [], source }) };
  return {
    ok: true,
    code: 'OK',
    message: `Found ${needs.length} item${needs.length === 1 ? '' : 's'}. Check them, then post.`,
    data: JSON.stringify({ needs, source, model: source === 'bedrock' ? MODEL_ID : null }),
  };
};
