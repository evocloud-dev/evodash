/** What to do with each thing once it is there, for the panel of an order. */
import yaml from 'js-yaml';
import React from 'react';
import { GATEWAY_PORT, loginOf, modelsIn } from '../../ai/gateway';
import { isPrivate } from '../../ai/mcpServers';
import { MODEL_PORT, modelHost, modelIn, pageOf } from '../../ai/models';
import { MiddlewareOrder } from '../../middleware/types';
import { EvoCloudPalette } from '../../palette';
import { Code, KeyValue } from '../../ui/chrome';
import { CommandBox } from '../compliance/shared';
import { paragraph } from '../middleware/usage';
import { CodeBox } from '../selfCheckout/parts';
import { TryIt } from './TryIt';

interface UsageProps {
  C: EvoCloudPalette;
  order: MiddlewareOrder;
}

export const Usage = (props: UsageProps) => (
  <div style={{ display: 'grid', gap: '10px' }}>
    {
      {
        'ai-gateway': <UseGateway {...props} />,
        'ai-models': <UseModel {...props} />,
        'mcp-servers': <UseTool {...props} />,
      }[props.order.kind.id]
    }
  </div>
);

const link = (C: EvoCloudPalette): React.CSSProperties => ({ fontWeight: 600, color: C.link });

/** What there is to say about it, by its card. */
export function aboutIt({ kind, object, detail }: MiddlewareOrder): KeyValue[] {
  switch (kind.id) {
    case 'ai-models': {
      const { limits = {} } = object.spec.template.spec.containers[0].resources ?? {};
      return [
        { k: 'Model', v: detail },
        { k: 'Memory', v: String(limits.memory ?? '').replace(/Gi$/, ' GB') },
        { k: 'Processors', v: `Up to ${limits.cpu}` },
      ];
    }
    case 'ai-gateway':
      return [{ k: 'Leads to', v: detail }];
    default:
      return [
        { k: 'Gives', v: detail },
        ...(object.spec.image !== detail ? [{ k: 'Image', v: object.spec.image }] : []),
      ];
  }
}

/* ------------------------------------------------------------------ models */

/** What most libraries for AI read their address and key from. */
const envOf = (url: string, key: object) =>
  yaml.dump({
    env: [
      { name: 'OPENAI_BASE_URL', value: url },
      { name: 'OPENAI_API_KEY', ...key },
    ],
  });

const chatExample = (model: string) =>
  JSON.stringify({ model, messages: [{ role: 'user', content: 'Hello' }] }, null, 2);

function UseModel({ C, order }: UsageProps) {
  const { name, namespace, object, state } = order;
  const text = paragraph(C);
  const { isForSearch } = modelIn(object);
  return (
    <>
      {state.state === 'ready' && !isForSearch && <TryIt C={C} name={name} namespace={namespace} />}
      <p style={text}>
        It answers the way OpenAI does, so most apps and libraries for AI work with it. Give your
        app these settings, in its Deployment. There is no key, but many libraries want something
        there:
      </p>
      <CodeBox
        C={C}
        code={envOf(`http://${modelHost(name, namespace)}/v1`, { value: 'none' })}
        label={name}
        what="settings"
      />
      <p style={text}>
        Ask for the model <Code>{name}</Code>.{' '}
        {isForSearch
          ? 'Your app sends a text and gets back numbers. Texts that mean about the same get about the same numbers.'
          : 'This is what your app then sends:'}
      </p>
      <CodeBox
        C={C}
        code={
          isForSearch
            ? `POST /v1/embeddings\n${JSON.stringify(
                { model: name, input: 'a red shoe' },
                null,
                2
              )}`
            : `POST /v1/chat/completions\n${chatExample(name)}`
        }
        label={name}
        what="example"
      />
      <p style={text}>
        To use it from your own computer, run this and leave it running. It is then at{' '}
        <Code>{`http://localhost:${MODEL_PORT}/v1`}</Code>.
      </p>
      <CommandBox
        C={C}
        command={`kubectl port-forward -n ${namespace} service/${name} ${MODEL_PORT}`}
        label={`way to ${name}`}
      />
      <p style={text}>
        <a href={pageOf(object)} target="_blank" rel="noreferrer noopener" style={link(C)}>
          Read about this model ↗
        </a>
      </p>
    </>
  );
}

/* ----------------------------------------------------------------- gateway */

function UseGateway({ C, order }: UsageProps) {
  const { name, namespace, object } = order;
  const { own, outside } = modelsIn(object);
  const text = paragraph(C);
  return (
    <>
      <p style={text}>
        It answers the way OpenAI does. Give your app these settings, in its Deployment in the
        namespace {namespace}. The key comes out of a Secret, so nobody has to copy it:
      </p>
      <CodeBox
        C={C}
        code={envOf(`http://${name}.${namespace}.svc:${GATEWAY_PORT}/v1`, {
          valueFrom: { secretKeyRef: { name: loginOf(name), key: 'key' } },
        })}
        label={name}
        what="settings"
      />
      <p style={text}>Your app picks a model by the name it asks for:</p>
      <ul style={{ ...text, paddingLeft: '18px' }}>
        {own.map(model => (
          <li key={model}>
            <Code>{model}</Code>
          </li>
        ))}
        {outside.map(({ id, name: provider }) => (
          <li key={id}>
            <Code>{`${id}/`}</Code> and then the name of a model at {provider}
          </li>
        ))}
      </ul>
      <p style={text}>
        To use it from your own computer, run this and leave it running. It is then at{' '}
        <Code>{`http://localhost:${GATEWAY_PORT}/v1`}</Code>, with the key from the Secret{' '}
        <Code>{loginOf(name)}</Code>.
      </p>
      <CommandBox
        C={C}
        command={`kubectl port-forward -n ${namespace} service/${name} ${GATEWAY_PORT}`}
        label={`way to ${name}`}
      />
    </>
  );
}

/* ------------------------------------------------------------------- tools */

const LOCAL = 8090;

const assistantAt = (name: string, url: string) =>
  JSON.stringify({ mcpServers: { [name]: { type: 'http', url } } }, null, 2);

function UseTool({ C, order }: UsageProps) {
  const { name, namespace, object } = order;
  const url: string | undefined = object.status?.url;
  const text = paragraph(C);
  if (!url) {
    return <p style={text}>Its address is shown here once it runs.</p>;
  }
  const { port, pathname } = new URL(url);
  return (
    <>
      <p style={text}>Give an assistant in this cluster this address, as a remote MCP server:</p>
      <CodeBox C={C} code={url} label={name} what="address" />
      {isPrivate(object) && (
        <p style={text}>The assistant has to run in the namespace {namespace}.</p>
      )}
      <p style={text}>
        For an assistant on your own computer, such as Claude Code or Cursor, run this and leave it
        running:
      </p>
      <CommandBox
        C={C}
        command={`kubectl port-forward -n ${namespace} service/${
          new URL(url).hostname.split('.')[0]
        } ${LOCAL}:${port || 80}`}
        label={`way to ${name}`}
      />
      <p style={text}>
        Then add this to its MCP settings, <Code>.mcp.json</Code> in Claude Code:
      </p>
      <CodeBox
        C={C}
        code={assistantAt(name, `http://localhost:${LOCAL}${pathname}`)}
        label={name}
        what="MCP settings"
      />
    </>
  );
}
