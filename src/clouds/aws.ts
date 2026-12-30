/** Amazon Web Services: aws-provider-modules in the modules repository. */
import { signedHeaders } from './awsSign';
import { AWS } from './logos';
import { privateRangeProblem } from './ranges';
import { anyRange, portsOf, riskyRules, rulesField, SUBNET_SIZES, subnetNumber } from './shared';
import { Choice, KeyRefused, Provider, RefField, Resource, Rule } from './types';

/** Those with three zones or more, which the subnet module needs. */
const REGIONS: Choice[] = [
  { value: 'us-east-1', label: 'US East (N. Virginia)' },
  { value: 'us-east-2', label: 'US East (Ohio)' },
  { value: 'us-west-2', label: 'US West (Oregon)' },
  { value: 'ca-central-1', label: 'Canada (Central)' },
  { value: 'sa-east-1', label: 'South America (Sao Paulo)' },
  { value: 'eu-west-1', label: 'Europe (Ireland)' },
  { value: 'eu-west-2', label: 'Europe (London)' },
  { value: 'eu-west-3', label: 'Europe (Paris)' },
  { value: 'eu-central-1', label: 'Europe (Frankfurt)' },
  { value: 'eu-north-1', label: 'Europe (Stockholm)' },
  { value: 'ap-south-1', label: 'Asia Pacific (Mumbai)' },
  { value: 'ap-southeast-1', label: 'Asia Pacific (Singapore)' },
  { value: 'ap-southeast-2', label: 'Asia Pacific (Sydney)' },
  { value: 'ap-northeast-1', label: 'Asia Pacific (Tokyo)' },
  { value: 'ap-northeast-2', label: 'Asia Pacific (Seoul)' },
];

/** The subnet module makes one per zone, and uses the first three. */
const ZONES = 3;

const vpcId = {
  key: 'id',
  label: 'Its ID',
  output: 'vpc_id',
  placeholder: 'vpc-0a1b2c3d4e5f67890',
  problem: (value: string) =>
    /^vpc-[0-9a-f]{8,17}$/.test(value.trim()) ? null : 'An ID looks like vpc-0a1b2c3d4e5f67890.',
};

const network: RefField = {
  type: 'ref',
  key: 'network',
  label: 'Private network',
  resource: 'network',
  take: [vpcId],
};

const networkWithRange: RefField = {
  ...network,
  take: [
    vpcId,
    {
      key: 'range',
      label: 'Its addresses',
      output: 'vpc_cidr_block',
      placeholder: '10.0.0.0/16',
      problem: anyRange,
    },
  ],
};

const mapOf = (json: string): Record<string, string> => {
  try {
    return JSON.parse(json) ?? {};
  } catch {
    return {};
  }
};

const resources: Resource[] = [
  {
    id: 'network',
    kind: 'networks',
    name: 'Private network',
    module: 'aws_vpc_resource',
    fields: [
      {
        type: 'text',
        key: 'range',
        label: 'Addresses',
        start: '10.0.0.0/16',
        hint: 'How many servers fit in it. 10.0.0.0/16 has room for about 65,000 and suits nearly everyone.',
        problem: value => privateRangeProblem(value, 16, 28),
      },
    ],
    values: form => ({
      cidr_block: form.range.trim(),
      enable_dns_support: true,
      enable_dns_hostnames: true,
      tags: { Name: form.name },
    }),
    beforeApproving: () => ['AWS does not charge for the network itself.'],
    beforeDeleting: 'AWS refuses this while anything is still in the network.',
    results: [
      { label: 'ID', output: 'vpc_id' },
      { label: 'Addresses', output: 'vpc_cidr_block' },
    ],
  },
  {
    id: 'subnet',
    kind: 'subnets',
    name: 'Subnet',
    module: 'aws_subnet_resource',
    what: 'Parts of a private network. AWS gets three at once, one in each of its zones, so one zone failing does not stop you.',
    fields: [
      networkWithRange,
      {
        type: 'choice',
        key: 'tier',
        label: 'What goes in it?',
        choices: [
          {
            value: 'private',
            label: 'Private things',
            detail: 'Databases and anything people should not reach.',
          },
          { value: 'public', label: 'Public things', detail: 'Websites and load balancers.' },
        ],
        cards: true,
        hint: 'This only marks it. Order Routes to connect it to the internet.',
      },
      {
        type: 'choice',
        key: 'size',
        label: 'Size of each',
        choices: SUBNET_SIZES,
        start: '24',
        cards: true,
      },
      subnetNumber(ZONES),
    ],
    values: form => ({
      VPC_ID: form.network.id.trim(),
      VPC_CIDR_BLOCK: form.network.range.trim(),
      subnets_configs: [
        {
          subnet_name: form.name,
          network_tier: form.tier,
          subnet_number: Number(form.number),
          subnet_newbits: Number(form.size) - Number(form.network.range.split('/')[1]),
        },
      ],
    }),
    beforeApproving: () => ['AWS does not charge for subnets.'],
    beforeDeleting: 'AWS refuses this while anything is still in the subnets.',
    results: [{ label: 'Addresses', output: 'subnet_cidrs' }],
  },
  {
    id: 'bucket',
    kind: 'storage',
    name: 'Storage bucket',
    module: 'aws_bucket_resource',
    nameHint: 'No other AWS customer may use the same name, so add your company to it.',
    nameProblem: name => (name.length < 3 ? 'AWS wants at least 3 characters.' : null),
    fields: [],
    values: form => ({ bucket_name: form.name }),
    beforeApproving: () => [
      'An empty bucket is free. AWS charges for what you put in it.',
      'It is private: only people with access to your AWS account can open it.',
    ],
    beforeDeleting: 'AWS refuses this until the bucket is empty.',
    results: [{ label: 'Bucket', output: 'bucket_id' }],
  },
  {
    id: 'firewall',
    kind: 'firewalls',
    name: 'Firewall',
    module: 'aws_security_group',
    what: 'Rules for who may reach your servers. AWS calls it a security group.',
    nameProblem: name =>
      name.startsWith('sg-') ? 'AWS keeps names starting with sg- for itself.' : null,
    fields: [network, rulesField],
    values: form => ({
      VPC_ID: form.network.id.trim(),
      enable_default_egress: true,
      security_groups: {
        [form.name]: {
          name: form.name,
          description: 'Made with EvoCloud Self-Checkout',
          ingress_rules: (form.rules as Rule[]).map(rule => {
            const [from_port, to_port] = portsOf(rule.port) ?? [0, 0];
            return { from_port, to_port, protocol: rule.protocol, cidr_blocks: [rule.from.trim()] };
          }),
        },
      },
    }),
    beforeApproving: form => [
      'AWS does not charge for security groups.',
      ...riskyRules(form.rules),
    ],
    beforeDeleting: 'AWS refuses this while a server still uses it.',
    results: [{ label: 'ID', output: 'security_group_ids' }],
  },
  {
    id: 'gateway',
    kind: 'gateways',
    name: 'Internet gateway',
    module: 'aws_gateway_resource',
    fields: [
      {
        ...network,
        hint: 'A network can have one. Order Routes after it to say which subnets use it.',
        problem: (value, _form, { others }) => {
          const taken = value?.id && others.find(other => other.network?.id === value.id);
          return taken ? `This network has one already: "${taken.name}".` : null;
        },
      },
    ],
    values: form => ({ VPC_ID: form.network.id.trim() }),
    beforeApproving: () => [
      'This includes a NAT gateway, which AWS charges for by the hour in every zone it works in, used or not, and for the traffic through it.',
    ],
    beforeDeleting: 'Everything in the network loses its connection to the internet.',
  },
  {
    id: 'route',
    kind: 'routes',
    name: 'Routes',
    module: 'aws_route_table_association',
    what: 'Connects your subnets to the internet gateway.',
    fields: [
      {
        type: 'ref',
        key: 'gateway',
        label: 'Internet gateway',
        resource: 'gateway',
        byHand: false,
        take: [
          { key: 'public', label: 'Public route table', output: 'public_rt_id' },
          { key: 'private', label: 'Private route table', output: 'private_rt_id' },
        ],
      },
      {
        type: 'ref',
        key: 'subnet',
        label: 'Subnet',
        resource: 'subnet',
        byHand: false,
        hint: 'Has to be in the same network as the gateway.',
        take: [
          { key: 'public', label: 'Public subnets', output: 'public_subnet_ids' },
          { key: 'private', label: 'Private subnets', output: 'private_subnet_ids' },
        ],
      },
    ],
    values: form => {
      const open = mapOf(form.subnet.public);
      const closed = mapOf(form.subnet.private);
      return {
        ...(Object.keys(open).length && {
          PUBLIC_ROUTE_TABLE_ID: form.gateway.public,
          PUBLIC_SUBNET_IDS: open,
        }),
        ...(Object.keys(closed).length && {
          PRIVATE_ROUTE_TABLE_ID: form.gateway.private,
          PRIVATE_SUBNET_IDS: closed,
        }),
      };
    },
    beforeApproving: form => [
      'AWS does not charge for routes.',
      ...(Object.keys(mapOf(form.subnet?.public)).length
        ? ['Servers with a public IP in this subnet can be reached from the internet.']
        : []),
    ],
    beforeDeleting: 'The subnet loses its connection to the internet.',
  },
];

export const aws: Provider = {
  id: 'aws',
  name: 'Amazon Web Services',
  logo: AWS,
  folder: 'aws-provider-modules',
  prices: 'https://aws.amazon.com/pricing/',
  key: {
    called: 'access key',
    secret: 'aws-credentials',
    steps: [
      {
        title: 'Make a user for EvoCloud',
        link: {
          label: 'Open “Create user” in AWS',
          url: 'https://console.aws.amazon.com/iam/home#/users/create',
        },
        lines: [
          'Type any **User name**, such as evocloud.',
          'Leave **Provide user access to the AWS Management Console** unticked.',
          'Click **Next**.',
        ],
      },
      {
        title: 'Say what it may do',
        lines: [
          'Choose **Attach policies directly**.',
          'Search for each of these and tick the box beside it:',
          'Click **Next**, then **Create user**.',
        ],
        copy: ['AmazonVPCFullAccess', 'AmazonS3FullAccess'],
      },
      {
        title: 'Make its access key',
        lines: [
          'Click the new user in the list, then the tab **Security credentials**.',
          'Go down to **Access keys** and click **Create access key**.',
          'Choose **Other**, then click **Next**.',
          'Click **Create access key**. The description can stay empty.',
        ],
      },
      {
        title: 'Copy both parts into the form below',
        lines: [
          'Copy the **Access key**.',
          'Click **Show** and copy the **Secret access key**. AWS shows it only this once.',
        ],
      },
    ],
    fields: [
      {
        key: 'AWS_ACCESS_KEY_ID',
        label: 'Access key ID',
        placeholder: 'AKIA…',
        problem: value => {
          if (/^ASIA[A-Z0-9]{16}$/.test(value.trim())) {
            return 'This is a temporary key, which stops working within hours. Use one starting with AKIA.';
          }
          return /^AKIA[A-Z0-9]{16}$/.test(value.trim())
            ? null
            : 'It is 20 capital letters and numbers, starting with AKIA.';
        },
      },
      {
        key: 'AWS_SECRET_ACCESS_KEY',
        label: 'Secret access key',
        secret: true,
        problem: value =>
          /^[A-Za-z0-9/+=]{40}$/.test(value.trim())
            ? null
            : 'It is 40 characters long. Check that you copied all of it.',
      },
      {
        key: 'AWS_REGION',
        label: 'Region',
        hint: 'Where everything you order on AWS is made. Changing it later loses track of what is there.',
        choices: REGIONS,
        problem: value => (value ? null : 'Pick one.'),
      },
    ],
    check: async values => {
      const host = `sts.${values.AWS_REGION}.amazonaws.com`;
      // The one question every AWS key may ask: who am I?
      const body = 'Action=GetCallerIdentity&Version=2011-06-15';
      const answer = await fetch(`https://${host}/`, {
        method: 'POST',
        headers: await signedHeaders({
          host,
          body,
          region: values.AWS_REGION,
          service: 'sts',
          id: values.AWS_ACCESS_KEY_ID,
          secret: values.AWS_SECRET_ACCESS_KEY,
        }),
        body,
      });
      const text = await answer.text();
      const inTag = (tag: string) => text.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1];
      if (answer.ok) {
        const account = inTag('Account');
        return account ? `account ${account}` : null;
      }
      switch (inTag('Code')) {
        case 'InvalidClientTokenId':
          throw new KeyRefused('AWS does not know this access key ID. It may be deleted.', 3);
        case 'SignatureDoesNotMatch':
          // Also what AWS says when this computer's clock is wrong.
          throw new KeyRefused(
            'The secret access key does not belong to this access key ID. If you are sure it does, check the clock on your computer.',
            3
          );
        default:
          throw new Error(inTag('Message') ?? `AWS answered with error ${answer.status}.`);
      }
    },
    runner: secret => ({ envFrom: [{ secretRef: { name: secret } }] }),
  },
  resources,
};
