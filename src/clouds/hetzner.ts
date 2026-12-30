/** Hetzner Cloud: hcloud-provider-modules in the modules repository. */
import { HETZNER, ROCKY, UBUNTU } from './logos';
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
import { Choice, Family, Form, KeyRefused, Provider, RefField, Resource, Rule } from './types';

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

/** Newest first: a card starts at its first version. */
const SYSTEMS: Family[] = [
  {
    name: 'Ubuntu',
    logo: UBUNTU,
    choices: [
      { value: 'ubuntu-26.04', label: 'Ubuntu 26.04' },
      { value: 'ubuntu-24.04', label: 'Ubuntu 24.04' },
    ],
  },
  {
    name: 'Rocky Linux',
    logo: ROCKY,
    choices: [
      { value: 'rocky-10', label: 'Rocky Linux 10' },
      { value: 'rocky-8', label: 'Rocky Linux 8' },
    ],
  },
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
      label: 'VPC ID',
      output: 'vpc_id',
      placeholder: '11833724',
      problem: wholeNumber,
    },
    {
      key: 'range',
      label: 'VPC CIDR Range',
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

const isViaGateway = (form: Form) => !isOpen(form) && !!form.internet;

/**
 * The module sets up a gateway, and what goes through one, with programs only Rocky
 * Linux has: iptables-services, dnf and NetworkManager.
 */
const needsRocky = (form: Form) => form.job === 'gateway' || isViaGateway(form);

const resources: Resource[] = [
  {
    id: 'ssh-key',
    kind: 'ssh-keys',
    name: 'SSH key',
    module: 'hcloud_ssh_key',
    fields: [],
    values: form => ({ ssh_key_name: form.name }),
    beforeApproving: () => [
      'EvoCloud generates your SSH key pair and stores the private key in a Kubernetes Secret on this cluster. Anyone with read access to that Secret can use the key.',
    ],
    beforeDeleting:
      'Existing servers will continue to work, but new servers will require a different SSH key pair. The private key will also be deleted from the cluster. Download it first if you still need it.',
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
    nameHint: 'A unique hostname for the virtual server.',
    fields: [
      {
        type: 'choice',
        key: 'size',
        label: 'Size',
        choices: SIZES,
        editable: true,
        hint: 'You can scale up your virtual machine later, but not scale down.',
        problem: growsOnly,
      },
      { type: 'choice', key: 'location', label: 'Location', choices: LOCATIONS },
      {
        type: 'choice',
        key: 'system',
        label: 'Operating System',
        choices: SYSTEMS.flatMap(s => s.choices),
        families: SYSTEMS,
        hint: form =>
          needsRocky(form)
            ? 'Internet gateways, and servers that use one, need Rocky Linux.'
            : null,
        problem: (value, form) =>
          needsRocky(form) && !value.startsWith('rocky-')
            ? 'Pick Rocky Linux. Internet gateways, and servers that use one, do not work on Ubuntu.'
            : null,
      },
      { ...network, hint: 'The virtual machine will be created on a subnet.' },
      {
        type: 'ref',
        key: 'sshKey',
        label: 'SSH keys',
        resource: 'ssh-key',
        hint: 'Safeguard your SSH Keys. Root password login is disabled.',
        take: [
          {
            key: 'name',
            label: 'SSH Key Name in Hetzner',
            answer: 'name',
            placeholder: 'my-key-name',
            problem: filled,
          },
        ],
      },
      {
        type: 'choice',
        key: 'job',
        label: 'Server Type',
        choices: [
          {
            value: 'server',
            label: 'Standard Server',
            detail: 'A virtual server for running applications, services, and workload.',
          },
          {
            value: 'gateway',
            label: 'Internet Gateway Server',
            detail:
              'A virtual server that routes internet traffic for resources within your private network.',
          },
        ],
      },
      {
        type: 'switch',
        key: 'open',
        label: 'Assign a public IP',
        when: form => form.job !== 'gateway',
        hint: 'Otherwise, the server will only be accessible from your private network.',
        warning:
          'Assigning a public IP address without firewall protection exposes all listening services to the internet. Order a firewall to help prevent unauthorized access.',
      },
      {
        type: 'switch',
        key: 'internet',
        label: 'Enable NAT through an Internet gateway.',
        when: form => !isOpen(form),
        hint: 'Enable NAT through an Internet gateway to allow servers with private IP addresses to access the Internet.',
      },
      {
        type: 'text',
        key: 'privateIp',
        label: 'Private IP',
        optional: true,
        placeholder: '10.0.0.5',
        hint: 'If private IP is left blank, Hetzner assigns one automatically at no additional cost.',
        problem: (value, form) => addressInside(value, form.network?.range),
      },
    ],
    values: form => {
      const gateway = form.job === 'gateway';
      const viaGateway = isViaGateway(form);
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
      'Hetzner charges for this server even when it’s powered off. Delete it when you no longer need it to avoid further charges.',
      ...(isOpen(form)
        ? [
            'This server will be exposed to the internet without firewall protection. Order a firewall to help prevent unauthorized access.',
          ]
        : []),
    ],
    beforeDeleting: 'This server and all data stored on it will be permanently deleted.',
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
    what: 'A standalone EvoK8s cluster for rapid prototyping and testing cloud-native applications.',
    fields: [
      {
        type: 'ref',
        key: 'image',
        label: 'Cluster image',
        resource: 'image',
        hint: 'Select the image used to initialize your cluster. Order a Cluster Image first if none is available.',
        take: [
          {
            key: 'id',
            label: 'Machine Image ID',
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
        editable: true,
        hint: 'Kubernetes requires approximately 2 GB of memory.',
        problem: growsOnly,
      },
      { type: 'choice', key: 'location', label: 'Location', choices: LOCATIONS },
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
      'Hetzner charges for this server even when it’s powered off. Delete it when you no longer need it to avoid further charges.',
      'This cluster will be exposed to the Internet without firewall protection. Order a firewall to help prevent unauthorized access.',
    ],
    beforeDeleting: 'This cluster and all data stored on it will be permanently deleted.',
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
        hint: 'All traffic not explicitly allowed by the firewall rules is blocked. For now, assign the firewall to your servers through the Hetzner Console.',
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
    beforeApproving: form => [
      'Hetzner provides firewalls at no additional cost.',
      ...riskyRules(form.rules),
    ],
    beforeDeleting:
      'Deleting this firewall will remove its protection from all associated servers, potentially exposing them to unrestricted access.',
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
        hint: 'You can increase the volume size later.',
        problem: (value, _form, { before }) =>
          before && Number(value) < Number(before.size)
            ? 'You can only increase the volume size, not shrink it.'
            : null,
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
    beforeApproving: () => [
      'Hetzner charges for disk storage based on its size until the disk is deleted.',
    ],
    beforeDeleting: 'This volume and all data stored on it will be permanently deleted.',
  },
  {
    id: 'route',
    kind: 'routes',
    name: 'Route',
    module: 'hcloud_network_route',
    what: 'Routes direct traffic from your private servers through your Internet gateway.',
    fields: [
      network,
      {
        type: 'text',
        key: 'gateway',
        label: 'Private IP of the gateway server',
        placeholder: '10.0.0.2',
        hint: 'Enter the private IP address of the server you chose as your Internet gateway.',
        problem: (value, form) => addressInside(value, form.network?.range),
      },
      {
        type: 'text',
        key: 'destination',
        label: 'Which traffic',
        start: EVERYONE,
        hint: 'Set the destination to 0.0.0.0/0 to route all Internet-bound traffic through the gateway.',
        problem: anyRange,
      },
    ],
    values: form => ({
      VPC_ID: Number(form.network.id),
      destination_net_cidr: form.destination.trim(),
      nat_host_ip: form.gateway.trim(),
    }),
    beforeApproving: () => ['Hetzner provides routes at no additional cost.'],
    beforeDeleting:
      'Private servers that depend on this route will lose internet access if you delete it.',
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
        hint: 'The provisioned cluster image is available in all locations.',
      },
    ],
    values: form => ({
      talos_version: TALOS,
      talos_schematic_id: TALOS_SCHEMATIC,
      zone_location: form.location,
    }),
    beforeApproving: () => [
      'Building a cluster image takes approximately 5 minutes on a small Hetzner server. The server remains powered off after the build and continues to incur charges until you delete the order.',
    ],
    beforeDeleting:
      'Deleting this cluster image order prevents you from creating new clusters from the image. Existing clusters will continue to run.',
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
        lines: ['Select the project where EvoCloud will provision resources, or create a new one.'],
      },
      {
        title: 'Generate an API Token',
        lines: [
          'Click **Security** in the menu on the left, then **API tokens** at the top.',
          'Click **Generate API token**.',
          'Type any description, such as evocloud.',
          'Choose **Read & Write**. With **Read** alone, EvoCloud cannot make anything.',
          'Confirm to create it.',
        ],
      },
      {
        title: 'Paste the generated API token into the field below.',
        lines: ['Copy and securely store your API token. Hetzner displays it only once.'],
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
            : 'A Hetzner API token contains 64 alphanumeric characters. Make sure you copied the entire token.',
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
        throw new Error(`The Hetzner API returned an error: ${read.status}.`);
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
          'This API token is read-only. Generate a new token with Read & Write permissions.',
          2
        );
      }
      return null;
    },
    runner: secret => ({ envFrom: [{ secretRef: { name: secret } }] }),
  },
  resources,
};
