/**
 * AI models that run in this cluster.
 *
 * An order is a StatefulSet with one copy of llama.cpp, which fetches the model
 * from Hugging Face onto a disk of its own and answers the way OpenAI does. It
 * needs no program installed first and works without a graphics card.
 *
 * To offer another model: add it to MODELS.
 */
import { Form } from '../clouds/types';
import { bytesOf } from '../k8s/databases';
import { findNamespaces } from '../k8s/room';
import { SERVICE_LABEL, waitingFor } from '../k8s/serviceOrders';
import { listed, namespaceField } from '../middleware/shared';
import { Middleware, MiddlewareOrder } from '../middleware/types';
import { locked, meta, podLabels } from './shared';

const ID = 'ai-models';
export const MODEL_PORT = 8080;

const IMAGE = 'ghcr.io/ggml-org/llama.cpp:server-v1.2.0';
const GPU_IMAGE = 'ghcr.io/ggml-org/llama.cpp:server-cuda-v1.2.0';
const GPU = 'nvidia.com/gpu';

export interface Model {
  id: string;
  name: string;
  what: string;
  /** Where it is on Hugging Face. */
  repo: string;
  file: string;
  /** Size of the file, in GB. */
  download: number;
  /** What it needs to run, in GB. */
  memory: number;
  /** How much it can keep in mind at once, in tokens. */
  context: number;
  /** Turns text into numbers for searching, and does not chat. */
  isForSearch?: boolean;
}

export const MODELS: Model[] = [
  {
    id: 'qwen3.5-0.8b',
    name: 'Qwen 3.5, smallest',
    what: 'To try things out. Quick, but often wrong.',
    repo: 'unsloth/Qwen3.5-0.8B-GGUF',
    file: 'Qwen3.5-0.8B-Q4_K_M.gguf',
    download: 0.53,
    memory: 2,
    context: 8192,
  },
  {
    id: 'qwen3.5-4b',
    name: 'Qwen 3.5, small',
    what: 'Summaries, sorting and simple questions.',
    repo: 'ggml-org/Qwen3.5-4B-GGUF',
    file: 'Qwen3.5-4B-Q4_K_M.gguf',
    download: 3.03,
    memory: 6,
    context: 16384,
  },
  {
    id: 'gemma-4-e4b',
    name: 'Gemma 4',
    what: 'Google’s small one. Good with many languages.',
    repo: 'unsloth/gemma-4-E4B-it-GGUF',
    file: 'gemma-4-E4B-it-Q4_K_M.gguf',
    download: 4.98,
    memory: 8,
    context: 16384,
  },
  {
    id: 'qwen3.5-9b',
    name: 'Qwen 3.5, medium',
    what: 'Better answers, and slower without a graphics card.',
    repo: 'unsloth/Qwen3.5-9B-GGUF',
    file: 'Qwen3.5-9B-Q4_K_M.gguf',
    download: 5.68,
    memory: 10,
    context: 16384,
  },
  {
    id: 'gpt-oss-20b',
    name: 'gpt-oss 20B',
    what: 'OpenAI’s open one. Thinks before it answers.',
    repo: 'ggml-org/gpt-oss-20b-GGUF',
    file: 'gpt-oss-20b-MXFP4.gguf',
    download: 12.11,
    memory: 17,
    context: 16384,
  },
  {
    id: 'qwen3-coder-30b',
    name: 'Qwen 3 Coder',
    what: 'Writes and explains code.',
    repo: 'unsloth/Qwen3-Coder-30B-A3B-Instruct-GGUF',
    file: 'Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf',
    download: 18.56,
    memory: 24,
    context: 16384,
  },
  {
    id: 'qwen3-embedding',
    name: 'Qwen 3 Embedding',
    what: 'For searching by meaning. It does not chat.',
    repo: 'Qwen/Qwen3-Embedding-0.6B-GGUF',
    file: 'Qwen3-Embedding-0.6B-Q8_0.gguf',
    download: 0.64,
    memory: 2,
    context: 8192,
    isForSearch: true,
  },
];

const OTHER = 'other';

/** What a form asks for, whether it is one of ours or not. */
export function modelOf(form: Form): Omit<Model, 'id' | 'what'> {
  return (
    MODELS.find(m => m.id === form.model) ?? {
      name: String(form.file ?? '').trim(),
      repo: String(form.repo ?? '').trim(),
      file: String(form.file ?? '').trim(),
      download: Number(form.download),
      memory: Number(form.memory),
      context: 8192,
    }
  );
}

/** The model, and room to fetch it again beside the old one is not needed: it never changes. */
const diskOf = (form: Form) => Math.ceil(modelOf(form).download * 1.1) + 1;

/** Each value on its own, since llama.cpp does not know `--name=value`. */
const argumentsFor = (form: Form): string[] => {
  const { repo, file, context, isForSearch } = modelOf(form);
  return [
    '--hf-repo',
    repo,
    '--hf-file',
    file,
    '--no-mmproj',
    // What apps call it. It stays the same whatever is behind it.
    '--alias',
    form.name,
    '--host',
    '0.0.0.0',
    '--port',
    `${MODEL_PORT}`,
    '--ctx-size',
    `${context}`,
    // Left alone it counts the processors of the whole server, and keeps up to
    // 8 GB of earlier questions in memory.
    '--threads',
    `${Number(form.cores)}`,
    '--cache-ram',
    '0',
    '--no-ui',
    ...(isForSearch ? ['--embedding', '--pooling', 'last', '--ubatch-size', '2048'] : []),
  ];
};

const resourcesFor = (form: Form) => {
  const memory = `${modelOf(form).memory}Gi`;
  return {
    requests: { cpu: `${Number(form.cores) * 250}m`, memory },
    limits: { cpu: `${Number(form.cores)}`, memory, ...(form.gpu && { [GPU]: '1' }) },
  };
};

const containerOf = (object: any) => object.spec.template.spec.containers[0];

const argOf = (object: any, name: string): string => {
  const args: string[] = containerOf(object).args ?? [];
  const at = args.indexOf(`--${name}`);
  return at < 0 ? '' : args[at + 1] ?? '';
};

/** What it was ordered as. */
export function modelIn(object: any): { id: string; name: string; isForSearch: boolean } {
  const repo = argOf(object, 'hf-repo');
  const file = argOf(object, 'hf-file');
  const known = MODELS.find(m => m.repo === repo && m.file === file);
  return {
    id: known?.id ?? OTHER,
    name: known?.name ?? file,
    isForSearch: !!containerOf(object).args?.includes('--embedding'),
  };
}

export const pageOf = (object: any) => `https://huggingface.co/${argOf(object, 'hf-repo')}`;

export const modelHost = (name: string, namespace: string) =>
  `${name}.${namespace}.svc:${MODEL_PORT}`;

const inGb = (quantity: unknown) => (bytesOf(quantity) ?? 0) / 2 ** 30;

/** Why its container stopped last time, in plain words. */
export function whyStopped(pods: any[]): string | null {
  for (const { status = {} } of pods) {
    const last = status.containerStatuses?.[0]?.lastState?.terminated;
    if (last?.reason === 'OOMKilled') {
      return 'It ran out of memory. Order it again with more, or pick a smaller model.';
    }
    const said = String(last?.message ?? '')
      .trim()
      .split('\n')
      .pop();
    if (last && last.exitCode !== 0 && said) {
      return `It stopped and is started again. The last it said: ${said.slice(-300)}`;
    }
  }
  return null;
}

/** Its pods, or none where the user may not look. */
export const podsIn = async ({ namespace, object }: MiddlewareOrder): Promise<any[]> =>
  (await listed(
    `/api/v1/namespaces/${namespace}/pods?labelSelector=${encodeURIComponent(
      `app.kubernetes.io/instance=${object.metadata.name},${SERVICE_LABEL}=${object.metadata.labels[SERVICE_LABEL]}`
    )}`
  )) ?? [];

export const AI_MODELS: Middleware = {
  id: ID,
  name: 'AI Model',
  api: { group: 'apps', base: '/apis/apps/v1', plural: 'statefulsets' },
  // Room for what is put behind it in the names of its pods and disk.
  longest: 40,
  nameHint: 'Your apps ask for the model by this name.',

  ask: async (_around, order) => {
    const [namespaces, servers] = await Promise.all([findNamespaces(), listed('/api/v1/nodes')]);
    const largest =
      servers && Math.max(0, ...servers.map(n => inGb(n.status?.allocatable?.memory)));
    const hasGpu = !!servers?.some(n => Number(n.status?.allocatable?.[GPU] ?? 0) > 0);
    const tooBig = (memory: number) =>
      largest !== null && memory > largest
        ? `It needs ${memory} GB of memory, and the largest server here has ${
            Math.floor(largest * 10) / 10
          } GB.`
        : null;
    const isOther = (form: Form) => form.model === OTHER;
    return {
      fields: [
        ...(order ? [] : [namespaceField(namespaces, 'Apps in every namespace can reach it.')]),
        {
          type: 'choice',
          key: 'model',
          label: 'Model',
          cards: true,
          choices: [
            ...MODELS.map(({ id, name, what, memory }) => ({
              value: id,
              label: name,
              detail: `${what} ${memory} GB of memory.`,
            })),
            {
              value: OTHER,
              label: 'Another one',
              detail: 'Any model on Hugging Face with a file that ends in .gguf.',
            },
          ],
          problem: (_value, form) => (isOther(form) ? null : tooBig(modelOf(form).memory)),
        },
        {
          type: 'text',
          key: 'repo',
          label: 'Its place on Hugging Face',
          placeholder: 'unsloth/Qwen3.5-2B-GGUF',
          hint: 'The two words behind huggingface.co/ in its address. It has to be one anybody may download.',
          when: isOther,
          problem: value =>
            /^[\w.-]+\/[\w.-]+$/.test(value.trim())
              ? null
              : 'It should look like unsloth/Qwen3.5-2B-GGUF.',
        },
        {
          type: 'text',
          key: 'file',
          label: 'File',
          placeholder: 'Qwen3.5-2B-Q4_K_M.gguf',
          hint: 'Under “Files” on its page. One that has Q4_K_M in its name is a good middle.',
          when: isOther,
          problem: value =>
            /^[\w./-]+\.gguf$/.test(value.trim()) ? null : 'It should end in .gguf.',
        },
        {
          type: 'number',
          key: 'download',
          label: 'Size of that file',
          start: 2,
          min: 1,
          max: 200,
          unit: 'GB',
          hint: 'Rounded up.',
          when: isOther,
        },
        {
          type: 'number',
          key: 'memory',
          label: 'Memory',
          start: 4,
          min: 1,
          max: 512,
          unit: 'GB',
          hint: 'About the size of the file and 2 GB more.',
          when: isOther,
          editable: true,
          problem: value => tooBig(Number(value)),
        },
        {
          type: 'number',
          key: 'cores',
          label: 'Processors',
          start: 2,
          min: 1,
          max: 64,
          hint: 'The most it may use while it answers. More makes it answer faster.',
          editable: true,
        },
        ...(hasGpu || (order && AI_MODELS.read(order.object).gpu)
          ? [
              {
                type: 'switch' as const,
                key: 'gpu',
                label: 'Use a graphics card',
                hint: 'Much faster. It takes one NVIDIA card for itself.',
              },
            ]
          : []),
      ],
      notes: form =>
        order
          ? ['It restarts, and does not answer for a minute or so.']
          : [
              `It takes ${modelOf(form).memory || 0} GB of memory and ${
                diskOf(form) || 0
              } GB of disk.`,
              'It is downloaded from huggingface.co first, so the cluster has to reach the internet.',
              'Every app in the cluster can use it without a key. To hand out keys, order an AI Gateway and put it in there.',
              'It can be wrong. Do not let it decide anything important by itself.',
            ],
    };
  },

  object: form => ({
    apiVersion: 'apps/v1',
    kind: 'StatefulSet',
    metadata: { labels: podLabels(form.name, ID) },
    spec: {
      replicas: 1,
      serviceName: form.name,
      selector: { matchLabels: podLabels(form.name, ID) },
      // Its disk holds nothing but the download.
      persistentVolumeClaimRetentionPolicy: { whenDeleted: 'Delete', whenScaled: 'Delete' },
      template: {
        metadata: { labels: podLabels(form.name, ID) },
        spec: {
          automountServiceAccountToken: false,
          securityContext: { ...locked.pod, fsGroup: 1000, fsGroupChangePolicy: 'OnRootMismatch' },
          containers: [
            {
              name: 'model',
              image: form.gpu ? GPU_IMAGE : IMAGE,
              args: argumentsFor(form),
              env: ['HOME', 'LLAMA_CACHE', 'HF_HOME'].map(name => ({ name, value: '/models' })),
              ports: [{ name: 'http', containerPort: MODEL_PORT }],
              resources: resourcesFor(form),
              // Says yes once the model is loaded. Nothing restarts it before that,
              // since a large one takes long to arrive.
              readinessProbe: { httpGet: { path: '/health', port: 'http' }, timeoutSeconds: 5 },
              securityContext: locked.container,
              terminationMessagePolicy: 'FallbackToLogsOnError',
              volumeMounts: [
                { name: 'models', mountPath: '/models' },
                { name: 'tmp', mountPath: '/tmp' },
              ],
            },
          ],
          volumes: [{ name: 'tmp', emptyDir: {} }],
        },
      },
      volumeClaimTemplates: [
        {
          metadata: { name: 'models' },
          spec: {
            accessModes: ['ReadWriteOnce'],
            resources: { requests: { storage: `${diskOf(form)}Gi` } },
          },
        },
      ],
    },
  }),
  along: (form, before) =>
    before
      ? []
      : [
          {
            apiVersion: 'v1',
            kind: 'Service',
            metadata: meta(form),
            spec: {
              selector: podLabels(form.name, ID),
              ports: [{ name: 'http', port: MODEL_PORT, targetPort: 'http' }],
            },
          },
        ],
  change: (object, form, before) => {
    if (form.cores === before.cores && form.memory === before.memory) {
      return;
    }
    const container = containerOf(object);
    container.resources = resourcesFor({
      ...form,
      // Set elsewhere, it stays what it is.
      ...(form.model !== OTHER || form.memory !== before.memory
        ? {}
        : { memory: inGb(container.resources?.limits?.memory) }),
    });
    const at = container.args.indexOf('--threads');
    if (at >= 0) {
      container.args[at + 1] = `${Number(form.cores)}`;
    }
  },
  read: object => {
    const { limits = {} } = containerOf(object).resources ?? {};
    const { id } = modelIn(object);
    return {
      model: id,
      cores: Number(argOf(object, 'threads')) || 1,
      gpu: !!limits[GPU],
      ...(id === OTHER && {
        repo: argOf(object, 'hf-repo'),
        file: argOf(object, 'hf-file'),
        memory: Math.round(inGb(limits.memory)),
        download: Math.max(
          1,
          Math.round(
            inGb(object.spec.volumeClaimTemplates?.[0]?.spec.resources.requests.storage) - 1
          )
        ),
      }),
    };
  },
  describe: object => {
    const { replicas } = object.spec;
    const { readyReplicas = 0 } = object.status ?? {};
    return {
      detail: modelIn(object).name,
      state:
        replicas === 0
          ? { state: 'suspended', label: 'Switched off' }
          : readyReplicas > 0
          ? { state: 'ready', label: 'Ready' }
          : {
              state: 'reconciling',
              label: 'Starting',
              message:
                'The first time, it downloads the model and loads it. A small one takes minutes, a large one can take an hour.',
            },
    };
  },
  whyNotYet: async order => {
    const pods = await podsIn(order);
    return whyStopped(pods) ?? waitingFor(pods);
  },
  deleting: () =>
    'Apps that use it get no more answers, also through an AI Gateway. Its disk goes too, which holds only the download.',
};
