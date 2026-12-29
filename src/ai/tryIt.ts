/** Asking a model something from the browser, by way of the cluster's own API. */
import { request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { mayDo } from '../k8s/orders';
import { MODEL_PORT } from './models';

export interface Said {
  role: 'user' | 'assistant';
  content: string;
}

/** Without a graphics card an answer takes a while. */
const PATIENCE = 5 * 60 * 1000;

export async function ask(namespace: string, name: string, said: Said[]): Promise<string> {
  const answer = await request(
    `/api/v1/namespaces/${namespace}/services/${name}:${MODEL_PORT}/proxy/v1/chat/completions`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      timeout: PATIENCE,
      body: JSON.stringify({
        model: name,
        messages: said,
        max_tokens: 600,
        // Those that can think first are quicker without it.
        chat_template_kwargs: { enable_thinking: false },
      }),
    },
    // Whatever the model answers says nothing about who is signed in here.
    false
  );
  const { message, finish_reason: why } = answer?.choices?.[0] ?? {};
  const text = String(message?.content ?? '').trim();
  if (!text) {
    return why === 'length'
      ? '(It used up its room thinking, and gave no answer. Ask something shorter.)'
      : '(It gave no answer.)';
  }
  return why === 'length' ? `${text} …` : text;
}

/** Sending something through the cluster's API needs a right of its own. */
export const mayAsk = (namespace: string) =>
  mayDo('create', '', 'services/proxy', namespace).catch(() => false);
