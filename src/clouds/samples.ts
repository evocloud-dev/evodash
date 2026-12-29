/** A good form for everything that can be ordered. For the tests only. */
import { blankForm } from './form';
import { PROVIDERS } from './index';
import { Form } from './types';

const PORTS = [
  { port: '443', protocol: 'tcp', from: '0.0.0.0/0' },
  { port: '8000-8100', protocol: 'udp', from: '10.0.0.0/8' },
];
const hetznerNetwork = { from: 'hetzner-network-main', id: '11833724', range: '10.0.0.0/16' };
const awsNetwork = { from: 'aws-network-main', id: 'vpc-0a1b2c3d4e5f67890', range: '10.0.0.0/16' };

/** By cloud and thing, only the answers that differ from a blank form. */
const ANSWERS: Record<string, Record<string, Form>> = {
  hetzner: {
    'ssh-key': {},
    network: {},
    subnet: { network: hetznerNetwork, number: 2 },
    server: { network: hetznerNetwork, sshKey: { from: 'hetzner-ssh-key-k', name: 'k' } },
    cluster: { image: { from: 'hetzner-image-talos', id: '351013422' } },
    firewall: { rules: PORTS },
    disk: { server: { from: 'hetzner-server-web', name: 'web', location: 'hel1' } },
    route: { network: hetznerNetwork, gateway: '10.0.0.2' },
    image: {},
  },
  aws: {
    network: {},
    subnet: { network: awsNetwork, number: 3 },
    bucket: {},
    firewall: { network: awsNetwork, rules: PORTS },
    gateway: { network: awsNetwork },
    route: {
      gateway: { from: 'aws-gateway-g', public: 'rtb-1', private: 'rtb-2' },
      subnet: { from: 'aws-subnet-s', public: '{"a":"subnet-1","b":"subnet-2"}', private: '{}' },
    },
  },
  google: { network: {} },
};

export const SAMPLES = PROVIDERS.flatMap(provider =>
  provider.resources.map(resource => {
    const answers = ANSWERS[provider.id]?.[resource.id];
    return {
      id: `${provider.id}/${resource.id}`,
      provider,
      resource,
      form: (answers
        ? { ...blankForm(resource), name: 'demo-01', ...answers }
        : null) as Form | null,
    };
  })
);
