/** Hetzner Cloud: hcloud-provider-modules in the modules repository. */
import { HETZNER } from './logos';
import { parseRange, privateRangeProblem, writeRange } from './ranges';
import {
  addressInside,
  anyRange,
  EVERYONE,
  filled,
  riskyRules,
  rulesField,
  SUBNET_SIZES,
  subnetNumber,
  wholeNumber,
} from './shared';
import { Choice, Form, KeyRefused, Provider, RefField, Resource, Rule } from './types';

const API = 'https://api.hetzner.cloud/v1';

const LOCATIONS: Choice[] = [
  { value: 'hel1', label: 'Helsinki, Finland' },
  { value: 'fsn1', label: 'Falkenstein, Germany' },
  { value: 'nbg1', label: 'Nuremberg, Germany' },
];

/** The CX line, sold in the three locations above. Smallest first: `growsOnly` counts on it. */
const SIZES: Choice[] = [
  { value: 'cx23', label: 'Small', detail: '2 CPUs, 4 GB memory, 40 GB disk' },
  { value: 'cx33', label: 'Medium', detail: '4 CPUs, 8 GB memory, 80 GB disk' },
  { value: 'cx43', label: 'Large', detail: '8 CPUs, 16 GB memory, 160 GB disk' },
  { value: 'cx53', label: 'Extra large', detail: '16 CPUs, 32 GB memory, 320 GB disk' },
];

const SYSTEMS: Choice[] = [
  { value: 'ubuntu-26.04', label: 'Ubuntu 26.04' },
  { value: 'ubuntu-24.04', label: 'Ubuntu 24.04' },
  { value: 'rocky-10', label: 'Rocky Linux 10' },
  { value: 'rocky-8', label: 'Rocky Linux 8' },
];

/** What the module's own guide builds, so image and cluster are of one version. */
const TALOS = '1.12.1';
const TALOS_SCHEMATIC = '86a5d7c9beb23b4aea2777e44ca06c8c2ceea8a874ccd2b9a6743c4f734329e0';

/** The disk grows with the server and cannot shrink back. */
const growsOnly = (value: string, _form: Form, { before }: { before: Form | null }) => {
  const at = (size: string) => SIZES.findIndex(s => s.value === size);
  return before && at(value) < at(before.size)
    ? 'A server can only be made bigger, because its disk cannot shrink.'
    : null;
};

const network: RefField = {
  type: 'ref',
  key: 'network',
  label: 'Private network',
  resource: 'network',
  take: [
    {
      key: 'id',
      label: 'Its number',
      output: 'vpc_id',
      placeholder: '11833724',
      problem: wholeNumber,
    },
    {
      key: 'range',
      label: 'Its addresses',
      output: 'vpc_ip_range',
      placeholder: '10.0.0.0/16',
      problem: anyRange,
    },
  ],
};

/** Hetzner keeps the first address of a network for its own router. */
const routerOf = (form: Form) => {
  const range = parseRange(form.network?.range ?? '');
  return range
    ? writeRange({ first: range.first + 1, last: range.first + 1, bits: 32 }).split('/')[0]
    : '';
};

const isOpen = (form: Form) => form.job === 'gateway' || !!form.open;

const resources: Resource[] = [
  {
    id: 'ssh-key',
    kind: 'ssh-keys',
    name: 'SSH key',
    module: 'hcloud_ssh_key',
    fields: [],
    values: form => ({ ssh_key_name: form.name }),
    beforeApproving: () => [
      'EvoCloud makes the key for you and keeps the private half on this cluster. Anyone who may read Secrets here could use it.',
    ],
    beforeDeleting:
      'Servers made with this key keep working, but new ones cannot use it. The private half on this cluster is deleted too, so download it first if you still need it.',
    outlived: true,
    results: [{ label: 'Private key', output: 'ssh_private_key', file: 'key' }],
  },
  {
    id: 'network',
    kind: 'networks',
    name: 'Private network',
    module: 'hcloud_network_vpc',
    fields: [
      {
        type: 'text',
        key: 'range',
        label: 'Addresses',
        start: '10.0.0.0/16',
        hint: 'How many servers fit in it. 10.0.0.0/16 has room for about 65,000 and suits nearly everyone.',
        problem: value => privateRangeProblem(value, 8, 24),
      },
    ],
    values: form => ({ vpc_name: form.name, cidr_block: form.range.trim() }),
    beforeApproving: () => ['Hetzner does not charge for private networks.'],
    beforeDeleting: 'Servers in this network can no longer reach each other through it.',
    results: [
      { label: 'Number', output: 'vpc_id' },
      { label: 'Addresses', output: 'vpc_ip_range' },
    ],
  },
  {
    id: 'subnet',
    kind: 'subnets',
    name: 'Subnet',
    module: 'hcloud_network_subnet',
    fields: [
      network,
      {
        type: 'choice',
        key: 'size',
        label: 'Size',
        choices: SUBNET_SIZES,
        start: '24',
        cards: true,
      },
      subnetNumber(1),
      {
        type: 'choice',
        key: 'zone',
        label: 'Part of the world',
        choices: [
          { value: 'eu-central', label: 'Europe', detail: 'Helsinki, Falkenstein, Nuremberg' },
          { value: 'us-east', label: 'United States, east', detail: 'Ashburn' },
          { value: 'us-west', label: 'United States, west', detail: 'Hillsboro' },
          { value: 'ap-southeast', label: 'Asia', detail: 'Singapore' },
        ],
        cards: true,
        hint: 'Only servers there can join it. The servers you can order here are in Europe.',
      },
    ],
    values: form => ({
      VPC_ID: Number(form.network.id),
      VPC_CIDR_BLOCK: form.network.range.trim(),
      subnets_configs: [
        {
          subnet_name: form.name,
          network_tier: 'cloud',
          network_zone: form.zone,
          subnet_number: Number(form.number),
          subnet_newbits: Number(form.size) - (parseRange(form.network.range)?.bits ?? 0),
        },
      ],
    }),
    beforeApproving: () => ['Hetzner does not charge for subnets.'],
    beforeDeleting: 'Hetzner refuses this while servers are still in the subnet.',
    results: [{ label: 'Addresses', output: 'subnet_cidrs' }],
  },
  {
    id: 'server',
    kind: 'vm',
    name: 'VM Instance',
    module: 'hcloud_server_resource',
    nameHint: 'Also the server’s own host name.',
    fields: [
      {
        type: 'choice',
        key: 'size',
        label: 'Size',
        choices: SIZES,
        cards: true,
        editable: true,
        hint: 'You can make it bigger later, not smaller.',
        problem: growsOnly,
      },
      { type: 'choice', key: 'location', label: 'Location', choices: LOCATIONS, cards: true },
      { type: 'choice', key: 'system', label: 'System', choices: SYSTEMS, cards: true },
      { ...network, hint: 'It needs at least one subnet in Europe before a server can join it.' },
      {
        type: 'ref',
        key: 'sshKey',
        label: 'SSH key',
        resource: 'ssh-key',
        hint: 'Whoever has this key can sign in to the server.',
        take: [
          {
            key: 'name',
            label: 'Its name in Hetzner',
            answer: 'name',
            placeholder: 'my-key',
            problem: filled,
          },
        ],
      },
      {
        type: 'choice',
        key: 'job',
        label: 'What is it for?',
        choices: [
          { value: 'server', label: 'A normal server', detail: 'Runs whatever you put on it.' },
          {
            value: 'gateway',
            label: 'An internet gateway',
            detail: 'Lets your private servers reach the internet through it.',
          },
        ],
        cards: true,
      },
      {
        type: 'switch',
        key: 'open',
        label: 'Give it a public IP',
        when: form => form.job !== 'gateway',
        hint: 'Otherwise only your private network can reach it.',
        warning:
          'It gets no firewall, so anyone on the internet can try to reach every program on it. Set up a firewall on the server before you use it.',
      },
      {
        type: 'switch',
        key: 'internet',
        label: 'Let it download from the internet',
        when: form => !isOpen(form),
        hint: 'For updates and installs. It goes through your internet gateway, so you need that server and a route to it first.',
      },
      {
        type: 'text',
        key: 'privateIp',
        label: 'Private IP',
        optional: true,
        placeholder: '10.0.0.5',
        hint: 'Leave empty and Hetzner picks a free one.',
        problem: (value, form) => addressInside(value, form.network?.range),
      },
    ],
    values: form => {
      const gateway = form.job === 'gateway';
      const viaGateway = !isOpen(form) && !!form.internet;
      return {
        hcloud_servers: {
          [form.name]: {
            name: form.name,
            compute_flavor: form.size,
            machine_image: form.system,
            zone_location: form.location,
            VPC_ID: Number(form.network.id),
            HOST_SSH_KEY: form.sshKey.name.trim(),
            enable_public_ip: isOpen(form),
            server_role: gateway
              ? 'cloudinit-gateway'
              : viaGateway
              ? 'cloudinit-nat'
              : 'no-cloudinit',
            ...(gateway && { VPC_CIDR: form.network.range.trim() }),
            ...(viaGateway && { vpc_gateway_ip: routerOf(form) }),
            ...(form.privateIp?.trim() && { private_ip: form.privateIp.trim() }),
          },
        },
      };
    },
    beforeApproving: form => [
      'This is a real server at Hetzner. It costs money until it is deleted, even while switched off.',
      ...(isOpen(form)
        ? ['It will be open to the internet, with no firewall in front of it.']
        : []),
    ],
    beforeDeleting: 'The server and everything on it is deleted.',
    results: [
      { label: 'Public IP', output: 'server_public_ips' },
      { label: 'Private IP', output: 'server_private_ips' },
    ],
  },
  {
    id: 'cluster',
    kind: 'kubernetes',
    name: 'Kubernetes cluster',
    module: 'hcloud_evok8s_aio',
    what: 'An EvoK8s cluster on one server, for trying things out and small applications.',
    fields: [
      {
        type: 'ref',
        key: 'image',
        label: 'Cluster image',
        resource: 'image',
        hint: 'What the cluster starts from. Order a Cluster Image first if you have none.',
        take: [
          {
            key: 'id',
            label: 'Its number',
            output: 'talos_ami_id',
            placeholder: '351013422',
            problem: wholeNumber,
          },
        ],
      },
      {
        type: 'choice',
        key: 'size',
        label: 'Size',
        choices: SIZES,
        start: 'cx33',
        cards: true,
        editable: true,
        hint: 'Kubernetes itself uses about 2 GB of the memory.',
        problem: growsOnly,
      },
      { type: 'choice', key: 'location', label: 'Location', choices: LOCATIONS, cards: true },
      {
        type: 'text',
        key: 'version',
        label: 'Kubernetes version',
        start: '1.34.1',
        hint: `From 1.30 to 1.35, which is what Talos ${TALOS} runs.`,
        problem: value =>
          /^1\.3[0-5]\.\d{1,2}$/.test(value.trim())
            ? null
            : 'Use a version from 1.30 to 1.35, with its last number, like 1.34.1.',
      },
    ],
    values: form => ({
      evok8s_aio: {
        [form.name]: {
          cluster_name: form.name,
          vm_name: form.name,
          talos_version: TALOS,
          k8s_version: form.version.trim(),
          compute_flavor: form.size,
          MACHINE_IMAGE: String(form.image.id).trim(),
          zone_location: form.location,
        },
      },
    }),
    beforeApproving: () => [
      'This is a real server at Hetzner. It costs money until it is deleted, even while switched off.',
      'The cluster gets a public IP and no firewall. Signing in needs the file this order hands you.',
    ],
    beforeDeleting: 'The cluster, every application on it and their data are deleted.',
    results: [{ label: 'Sign-in file (kubeconfig)', output: 'kubeconfigs', file: 'yaml' }],
  },
  {
    id: 'firewall',
    kind: 'firewalls',
    name: 'Firewall',
    module: 'hcloud_firewall_resource',
    fields: [
      {
        ...rulesField,
        hint: 'Everything not listed here is blocked. For now, put it on your servers in Hetzner’s own console: the server form cannot do that yet.',
      },
    ],
    values: form => ({
      security_groups: {
        [form.name]: {
          name: form.name,
          ingress_rules: (form.rules as Rule[]).map(rule => ({
            protocol: rule.protocol,
            port: rule.port.trim(),
            source_cidr_blocks: [rule.from.trim()],
          })),
        },
      },
    }),
    beforeApproving: form => ['Hetzner does not charge for firewalls.', ...riskyRules(form.rules)],
    beforeDeleting: 'Servers using this firewall are open to everyone from then on.',
    results: [{ label: 'Number', output: 'security_group_ids' }],
  },
  {
    id: 'disk',
    kind: 'disks',
    name: 'Disk',
    module: 'hcloud_volume_resource',
    fields: [
      {
        type: 'ref',
        key: 'server',
        label: 'Server',
        resource: 'server',
        hint: 'The disk is put in this server. It has to be running.',
        take: [
          {
            key: 'name',
            label: 'Its name in Hetzner',
            answer: 'name',
            placeholder: 'web-01',
            problem: filled,
          },
          // Not asked for: a disk has to be where its server is.
          {
            key: 'location',
            label: 'Its location (hel1, fsn1 or nbg1)',
            answer: 'location',
            placeholder: 'hel1',
            problem: value =>
              LOCATIONS.some(l => l.value === value.trim()) ? null : 'Use hel1, fsn1 or nbg1.',
          },
        ],
      },
      {
        type: 'number',
        key: 'size',
        label: 'Size',
        unit: 'GB',
        start: 20,
        min: 10,
        max: 10240,
        editable: true,
        hint: 'You can make it bigger later, not smaller.',
        problem: (value, _form, { before }) =>
          before && Number(value) < Number(before.size) ? 'A disk can only be made bigger.' : null,
      },
    ],
    values: form => ({
      extra_volumes: {
        [form.name]: {
          volume_name: form.name,
          volume_size: Number(form.size),
          attach_to: form.server.name.trim(),
          zone_location: form.server.location.trim(),
        },
      },
    }),
    beforeApproving: () => ['Hetzner charges for a disk by its size, until it is deleted.'],
    beforeDeleting: 'The disk and everything on it is deleted.',
  },
  {
    id: 'route',
    kind: 'routes',
    name: 'Route',
    module: 'hcloud_network_route',
    what: 'Sends traffic from your private servers through your internet gateway.',
    fields: [
      network,
      {
        type: 'text',
        key: 'gateway',
        label: 'Private IP of the gateway',
        placeholder: '10.0.0.2',
        hint: 'Of the server you ordered as an internet gateway. It is shown on that order.',
        problem: (value, form) => addressInside(value, form.network?.range),
      },
      {
        type: 'text',
        key: 'destination',
        label: 'Which traffic',
        start: EVERYONE,
        hint: 'Leave it at 0.0.0.0/0 for everything that goes to the internet.',
        problem: anyRange,
      },
    ],
    values: form => ({
      VPC_ID: Number(form.network.id),
      destination_net_cidr: form.destination.trim(),
      nat_host_ip: form.gateway.trim(),
    }),
    beforeApproving: () => ['Hetzner does not charge for routes.'],
    beforeDeleting: 'Private servers that use this route can no longer reach the internet.',
  },
  {
    id: 'image',
    kind: 'images',
    name: 'Cluster image',
    module: 'hcloud_talos_ami',
    what: `Talos Linux ${TALOS}, the system EvoK8s runs on. One is enough for all your clusters.`,
    fields: [
      {
        type: 'choice',
        key: 'location',
        label: 'Where to build it',
        choices: LOCATIONS,
        cards: true,
        hint: 'The finished image works in every location.',
      },
    ],
    values: form => ({
      talos_version: TALOS,
      talos_schematic_id: TALOS_SCHEMATIC,
      zone_location: form.location,
    }),
    beforeApproving: () => [
      'Building it takes about 10 minutes, on a small server at Hetzner. That server stays, switched off, and costs money until this order is deleted.',
    ],
    beforeDeleting: 'You cannot make new clusters from it. Clusters you have keep running.',
    outlived: true,
    results: [{ label: 'Number', output: 'talos_ami_id' }],
  },
];

export const hetzner: Provider = {
  id: 'hetzner',
  name: 'Hetzner Cloud',
  logo: HETZNER,
  folder: 'hcloud-provider-modules',
  prices: 'https://www.hetzner.com/cloud#pricing',
  key: {
    called: 'API token',
    secret: 'hcloud-credentials',
    steps: [
      {
        title: 'Open your project',
        link: { label: 'Open Hetzner', url: 'https://console.hetzner.cloud/projects' },
        lines: ['Click the project EvoCloud should make things in, or make a new one for it.'],
      },
      {
        title: 'Make the token',
        lines: [
          'Click **Security** in the menu on the left, then **API tokens** at the top.',
          'Click **Generate API token**.',
          'Type any description, such as evocloud.',
          'Choose **Read & Write**. With **Read** alone, EvoCloud cannot make anything.',
          'Confirm to create it.',
        ],
      },
      {
        title: 'Copy it into the form below',
        lines: ['Copy the token right away. Hetzner shows it only this once.'],
      },
    ],
    fields: [
      {
        key: 'HCLOUD_TOKEN',
        label: 'API token',
        secret: true,
        hint: '64 letters and numbers.',
        problem: value =>
          /^[A-Za-z0-9]{64}$/.test(value.trim())
            ? null
            : 'A Hetzner token is 64 letters and numbers. Check that you copied all of it.',
      },
    ],
    check: async values => {
      const headers = { Authorization: `Bearer ${values.HCLOUD_TOKEN}` };
      const read = await fetch(`${API}/locations`, { headers });
      if (read.status === 401) {
        throw new KeyRefused(
          'Hetzner does not know this token. It may be deleted, or cut short.',
          2
        );
      }
      if (!read.ok) {
        throw new Error(`Hetzner answered with error ${read.status}.`);
      }
      // A token made as read-only passes the above. Asking for a key with
      // nothing in it tells them apart, and makes nothing: Hetzner turns it down
      // either for the token or for the empty request.
      const write = await fetch(`${API}/ssh_keys`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: '{}',
      });
      const code = (await write.json().catch(() => null))?.error?.code;
      if (code === 'token_readonly') {
        throw new KeyRefused(
          'This token can only read. Make a new one and choose Read & Write.',
          2
        );
      }
      return null;
    },
    runner: secret => ({ envFrom: [{ secretRef: { name: secret } }] }),
  },
  resources,
};
