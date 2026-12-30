/** The cards of the Infrastructure page, in order. Which cloud has which is in the clouds. */
export interface Kind {
  id: string;
  name: string;
  what: string;
  icon: string;
  /** Not made on its own: it is one of the questions in this other kind's form. */
  partOf?: string;
  /** Shown only for a cloud that has it, rather than as something still to come. */
  extra?: boolean;
}

export const KINDS: Kind[] = [
  {
    id: 'ssh-keys',
    name: 'SSH Keys',
    what: 'Use SSH keys to securely sign in to your servers without a password.',
    icon: 'M8 11a4 4 0 100 8 4 4 0 000-8zM11 12.5L20 3.5M16.5 7l2.5 2.5M14 9.5l2 2',
  },
  {
    id: 'networks',
    name: 'Private Networks (VPC)',
    what: 'A VPC provides an isolated network for deploying and managing your cloud resources.',
    icon: 'M9.5 3h5v5h-5zM3 16h5v5H3zM16 16h5v5h-5zM12 8v4M5.5 16v-4h13v4',
  },
  {
    id: 'subnets',
    name: 'Subnets',
    what: 'A subnet divides your network into smaller segments to help organize and isolate your cloud resources.',
    icon: 'M3 5h18v14H3zM12 5v14M12 12h9M6 9h3M15 8.5h3M15 15.5h3',
  },
  {
    id: 'private-ips',
    name: 'Private IPs',
    what: 'A private IP address enables your servers to communicate within your private network.',
    icon: 'M12 21s-7-6.2-7-11.5a7 7 0 0114 0C19 14.8 12 21 12 21zM9.5 9.5h5v4h-5zM10.5 9.5V8a1.5 1.5 0 013 0v1.5',
    partOf: 'vm',
  },
  {
    id: 'public-ips',
    name: 'Public IPs',
    what: 'A public IP address allows your servers to be reached over the internet.',
    icon: 'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z',
    partOf: 'vm',
  },
  {
    id: 'vm',
    name: 'VM Instances',
    what: 'A virtual server that you can configure with your preferred resources, location, and operating system.',
    icon: 'M4 4h16v7H4zM4 13h16v7H4zM7.5 7.5h.01M7.5 16.5h.01M11 7.5h6M11 16.5h6',
  },
  {
    id: 'kubernetes',
    name: 'Managed Kubernetes',
    what: 'EvoK8s is EvoCloud’s managed Kubernetes engine for orchestrating and managing containerized workloads.',
    icon: 'M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5zM12 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM12 2.5v6M12 15.5v6M3.8 7.25L9 10.2M15 13.8l5.2 2.95M20.2 7.25L15 10.2M9 13.8l-5.2 2.95',
  },
  {
    id: 'storage',
    name: 'Object Storage',
    what: 'S3 Object Storage provides scalable and durable storage for files, backups, and application data. Compatible with S3 tools.',
    icon: 'M4 6h16l-2 14H6zM4 6c0-1.4 3.6-2.5 8-2.5S20 4.6 20 6M9 12h6',
  },
  {
    id: 'firewalls',
    name: 'Firewalls',
    what: 'Rules designed to protect your network from unauthorized access by controlling incoming and outgoing traffic.',
    icon: 'M12 3l7 3v5c0 4.6-3 8-7 10-4-2-7-5.4-7-10V6zM5 11h14M12 3v18',
    extra: true,
  },
  {
    id: 'disks',
    name: 'Disks',
    what: 'A disk provides additional storage for your virtual machines and can persist even after the server is deleted.',
    icon: 'M4 5h16v14H4zM12 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM12 12h.01M17 16.5h.01',
    extra: true,
  },
  {
    id: 'gateways',
    name: 'Internet Gateways',
    what: 'An Internet Gateway connects your VPC to the internet, enabling public internet access to your private cloud resources.',
    icon: 'M4 12h12M12 8l4 4-4 4M20 4v16M4 7V4h8M4 17v3h8',
    extra: true,
  },
  {
    id: 'routes',
    name: 'Routes',
    what: 'Routes define how network traffic is directed between subnets, networks, and the internet.',
    icon: 'M6 5a2 2 0 100 4 2 2 0 000-4zM18 15a2 2 0 100 4 2 2 0 000-4zM8 7h6a3 3 0 010 6h-4a3 3 0 000 6h6',
    extra: true,
  },
  {
    id: 'images',
    name: 'Cluster Images',
    what: 'A cluster image are Kubernetes specific machine image.',
    icon: 'M4 7l8-4 8 4-8 4zM4 12l8 4 8-4M4 17l8 4 8-4',
    extra: true,
  },
];
