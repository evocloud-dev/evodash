/** Google Cloud: gcp-provider-modules in the modules repository. */
import { GOOGLE } from './logos';
import { Choice, KeyRefused, Provider, Resource } from './types';

const REGIONS: Choice[] = [
  { value: 'europe-west1', label: 'Belgium' },
  { value: 'europe-west2', label: 'London, United Kingdom' },
  { value: 'europe-west3', label: 'Frankfurt, Germany' },
  { value: 'europe-west4', label: 'Netherlands' },
  { value: 'europe-west9', label: 'Paris, France' },
  { value: 'us-central1', label: 'Iowa, United States' },
  { value: 'us-east1', label: 'South Carolina, United States' },
  { value: 'us-east5', label: 'Ohio, United States' },
  { value: 'us-west1', label: 'Oregon, United States' },
  { value: 'northamerica-northeast1', label: 'Montreal, Canada' },
  { value: 'southamerica-east1', label: 'Sao Paulo, Brazil' },
  { value: 'africa-south1', label: 'Johannesburg, South Africa' },
  { value: 'asia-south1', label: 'Mumbai, India' },
  { value: 'asia-southeast1', label: 'Singapore' },
  { value: 'asia-northeast1', label: 'Tokyo, Japan' },
];

const FILE = 'credentials.json';

interface KeyFile {
  type: string;
  project_id: string;
  client_email: string;
  private_key: string;
}

export function readKeyFile(text: string): KeyFile | null {
  try {
    const file = JSON.parse(text);
    return file?.type === 'service_account' &&
      file.project_id &&
      file.client_email &&
      file.private_key
      ? file
      : null;
  } catch {
    return null;
  }
}

const base64url = (data: string) =>
  btoa(data).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Proof of the key, good for one minute, to trade for a token. */
async function assertion(file: KeyFile, audience: string): Promise<string> {
  const pem = file.private_key.replace(/-----[^-]+-----|\s/g, '');
  const key = await crypto.subtle.importKey(
    'pkcs8',
    Uint8Array.from(atob(pem), c => c.charCodeAt(0)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const now = Math.floor(Date.now() / 1000);
  const text = [
    { alg: 'RS256', typ: 'JWT' },
    {
      iss: file.client_email,
      scope: 'https://www.googleapis.com/auth/compute.readonly',
      aud: audience,
      iat: now,
      exp: now + 60,
    },
  ]
    .map(part => base64url(JSON.stringify(part)))
    .join('.');
  const signature = await crypto.subtle.sign(key.algorithm, key, new TextEncoder().encode(text));
  return `${text}.${base64url(String.fromCharCode(...new Uint8Array(signature)))}`;
}

const resources: Resource[] = [
  {
    id: 'network',
    kind: 'networks',
    name: 'Private network',
    module: 'google_compute_network',
    nameProblem: name => (/^[a-z]/.test(name) ? null : 'Google wants it to start with a letter.'),
    fields: [
      {
        type: 'choice',
        key: 'routing',
        label: 'Reach',
        editable: true,
        choices: [
          {
            value: 'REGIONAL',
            label: 'One region',
            detail: 'Enough when everything is in one place.',
          },
          {
            value: 'GLOBAL',
            label: 'Every region',
            detail: 'For servers in several parts of the world that share a VPN.',
          },
        ],
        cards: true,
      },
    ],
    values: form => ({ vpc_name: form.name, vpc_routing_mode: form.routing }),
    beforeApproving: () => [
      'Google does not charge for the network itself.',
      'It starts without subnets and without a way to the internet. EvoCloud has no modules for those on Google Cloud yet.',
    ],
    beforeDeleting: 'Google refuses this while anything is still in the network.',
    results: [{ label: 'ID', output: 'vpc_id' }],
  },
];

export const google: Provider = {
  id: 'google',
  name: 'Google Cloud',
  logo: GOOGLE,
  folder: 'gcp-provider-modules',
  prices: 'https://cloud.google.com/pricing/list',
  key: {
    called: 'service account key',
    secret: 'gcp-credentials',
    steps: [
      {
        title: 'Turn on the Compute Engine API',
        link: {
          label: 'Open the Compute Engine API in Google Cloud',
          url: 'https://console.cloud.google.com/apis/library/compute.googleapis.com',
        },
        lines: [
          'Pick the project EvoCloud should make things in, at the top of the page.',
          'Click **Enable**. If it says **Manage** instead, it is on already.',
        ],
      },
      {
        title: 'Make a service account for EvoCloud',
        link: {
          label: 'Open “Create service account” in Google Cloud',
          url: 'https://console.cloud.google.com/iam-admin/serviceaccounts/create',
        },
        lines: [
          'Type any name, such as evocloud, and click **Create and continue**.',
          'Open the list of roles, search for this one and pick it:',
          'Click **Continue**, then **Done**.',
        ],
        copy: ['Compute Network Admin'],
      },
      {
        title: 'Download its key',
        lines: [
          'Click the new account in the list, then the tab **Keys**.',
          'Click **Add key**, then **Create new key**.',
          'Choose **JSON** and click **Create**. A file is downloaded.',
          'If Google refuses, your company blocks these keys. Ask whoever runs its Google Cloud.',
        ],
      },
      {
        title: 'Pick that file in the form below',
        lines: ['Google cannot give you the same file again.'],
      },
    ],
    fields: [
      {
        key: FILE,
        label: 'Key file',
        secret: true,
        file: true,
        hint: 'Pick the JSON file Google gave you, or paste what is in it.',
        problem: value =>
          readKeyFile(value)
            ? null
            : 'This is not a service account key. It is a JSON file with "type": "service_account" in it.',
      },
      {
        key: 'GOOGLE_REGION',
        label: 'Region',
        hint: 'Where things are made, unless they are everywhere, like networks.',
        choices: REGIONS,
        problem: value => (value ? null : 'Pick one.'),
      },
    ],
    derive: values => ({ GOOGLE_PROJECT: readKeyFile(values[FILE])?.project_id ?? '' }),
    check: async values => {
      const file = readKeyFile(values[FILE])!;
      const url = 'https://oauth2.googleapis.com/token';
      let proof: string;
      try {
        proof = await assertion(file, url);
      } catch (err) {
        if (!crypto.subtle) {
          throw err;
        }
        throw new KeyRefused('The private key in this file is damaged. Download a new one.', 3);
      }
      const signIn = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: proof,
        }),
      });
      const token = await signIn.json().catch(() => null);
      if (!signIn.ok || !token?.access_token) {
        if (token?.error === 'invalid_grant') {
          throw new KeyRefused(
            'Google does not accept this key. It may be deleted or switched off, or the clock on your computer is wrong.',
            3
          );
        }
        throw new Error(token?.error_description ?? `Google answered with error ${signIn.status}.`);
      }
      const networks = await fetch(
        `https://compute.googleapis.com/compute/v1/projects/${encodeURIComponent(
          file.project_id
        )}/global/networks?maxResults=1`,
        { headers: { Authorization: `Bearer ${token.access_token}` } }
      );
      if (networks.status === 403) {
        // Google answers 403 to both, and says which in the text.
        if (/SERVICE_DISABLED|accessNotConfigured/.test(await networks.text())) {
          throw new KeyRefused(
            'The key works, but the Compute Engine API is off in this project. If you just turned it on, wait a few minutes.',
            1
          );
        }
        throw new KeyRefused(
          'The key works, but may not manage networks. Give the account the role Compute Network Admin.',
          2
        );
      }
      if (!networks.ok) {
        throw new Error(`Google answered with error ${networks.status}.`);
      }
      return `project ${file.project_id}`;
    },
    runner: secret => ({
      env: [
        { name: 'GOOGLE_APPLICATION_CREDENTIALS', value: `/credentials/${FILE}` },
        ...['GOOGLE_PROJECT', 'GOOGLE_REGION'].map(key => ({
          name: key,
          valueFrom: { secretKeyRef: { name: secret, key } },
        })),
      ],
      volumeMounts: [{ name: 'credentials', mountPath: '/credentials', readOnly: true }],
      volumes: [
        {
          name: 'credentials',
          secret: { secretName: secret, items: [{ key: FILE, path: FILE }] },
        },
      ],
    }),
  },
  resources,
};
