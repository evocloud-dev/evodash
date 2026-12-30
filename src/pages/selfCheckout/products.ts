/**
 * What the Self-Checkout pages offer, apart from Infrastructure, which works
 * from src/clouds.
 *
 * What each can be ordered as is in src/services for PaaS Services, src/middleware
 * for Middleware and src/ai for AI Plugins. A card without that says it is coming.
 *
 * What is on each page, and its order, was agreed for EvoCloud, apart from AI
 * Plugins, which is our own suggestion. Being listed does not mean the platform
 * can already make it. At the time of writing it had nothing for MariaDB, and
 * neither for the AI Gateway and AI Models, which therefore need no program.
 *
 * MongoDB and Valkey were asked for. EvoCloud installs DocumentDB for the first,
 * and Redis and Dragonfly for the second, so those are listed, by their own names.
 */
export interface Product {
  id: string;
  name: string;
  what: string;
  /** Strokes of a 24 by 24 icon. */
  icon: string;
}

const DISKS =
  'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3';
const QUEUE = 'M4 5h16v4H4zM4 15h16v4H4zM12 9v6M9.5 12.5L12 15l2.5-2.5';

export interface ProductSection {
  /** Left out where a page has only one. */
  name?: string;
  products: Product[];
}

/** One page under Self-Checkout in the sidebar. */
export interface ProductGroup {
  id: string;
  name: string;
  path: string;
  what: string;
  sections: ProductSection[];
}

/** The picture on the card of a product, for where it is shown again. */
export const iconOf = (group: ProductGroup, id: string): string =>
  group.sections.flatMap(({ products }) => products).find(p => p.id === id)?.icon ?? '';

export const INFRASTRUCTURE = {
  id: 'infrastructure',
  name: 'Infrastructure',
  path: '/evocloud/self-checkout',
};

export const GROUPS: ProductGroup[] = [
  {
    id: 'paas-services',
    name: 'PaaS Services',
    path: '/evocloud/self-checkout/paas-services',
    what: 'Where your applications keep and find their data, and how they send it to each other.',
    sections: [
      {
        name: 'Databases',
        products: [
          {
            id: 'postgresql',
            name: 'PostgreSQL',
            what: 'A database for most applications, with copies that take over if one fails.',
            icon: DISKS,
          },
          {
            id: 'mariadb',
            name: 'MariaDB',
            what: 'A database for applications made for MySQL, with copies that take over if one fails.',
            icon: 'M4 5h16v14H4zM4 10h16M4 14.5h16M10 5v14',
          },
          {
            id: 'documentdb',
            name: 'DocumentDB',
            what: 'A database for documents without fixed columns. Works with most MongoDB apps.',
            icon: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
          },
          {
            id: 'clickhouse',
            name: 'ClickHouse',
            what: 'A database for reports over very large amounts of data.',
            icon: 'M5 4v16M9.5 4v16M14 4v16M18.5 10v4',
          },
        ],
      },
      {
        name: 'Cache',
        products: [
          {
            id: 'redis',
            name: 'Redis',
            what: 'A fast memory for things applications look up often. Works with Valkey apps too.',
            icon: 'M13 2.5L5 13.5h6l-1 8 8-11h-6z',
          },
          {
            id: 'dragonfly',
            name: 'Dragonfly',
            what: 'Does the same job as Redis, made for very busy apps. Works with Redis apps.',
            icon: 'M12 4v16M12 8L4 5v4l8 2M12 8l8-3v4l-8 2M12 13l-6 1v3l6-2M12 13l6 1v3l-6-2',
          },
        ],
      },
      {
        name: 'Messaging',
        products: [
          {
            id: 'rabbitmq',
            name: 'RabbitMQ',
            what: 'Queues that hand work from one application to another.',
            icon: QUEUE,
          },
          {
            id: 'kafka',
            name: 'Kafka',
            what: 'Streams of events between applications, kept so they can be read again.',
            icon: 'M4 7h11M4 12h16M4 17h11M12.5 4.5L15 7l-2.5 2.5M17.5 9.5L20 12l-2.5 2.5M12.5 14.5L15 17l-2.5 2.5',
          },
        ],
      },
      {
        name: 'Search',
        products: [
          {
            id: 'opensearch',
            name: 'OpenSearch',
            what: 'Finds words in large amounts of text, for a search box or for logs.',
            icon: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L20 20',
          },
        ],
      },
    ],
  },
  {
    id: 'middleware',
    name: 'Middleware',
    path: '/evocloud/self-checkout/middleware',
    what: 'What an application needs around it to be reached, connected and watched.',
    sections: [
      {
        products: [
          {
            id: 'certificates',
            name: 'Certificates',
            what: 'What makes the address of your application open with https, renewed for you.',
            icon: 'M12 3l7 3v5c0 4.6-3 8-7 10-4-2-7-5.4-7-10V6zM9 11.5l2.2 2.2L15 9.5',
          },
          {
            id: 'dns-records',
            name: 'DNS Records',
            what: 'A name for your application, so people do not need its IP address.',
            icon: 'M3 5h12l5 7-5 7H3zM7 12h6',
          },
          {
            id: 'dapr-connectors',
            name: 'Dapr Connectors',
            what: 'Links your application to a database, queue or outside service through Dapr.',
            icon: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6zM10 7h4M10 17h4M7 10v4M17 10v4',
          },
          {
            id: 'grafana-dashboard',
            name: 'Grafana Dashboard',
            what: 'Charts of how your application is doing.',
            icon: 'M4 4v16h16M8 16v-4M12 16V8M16 16v-6',
          },
        ],
      },
    ],
  },
  {
    id: 'ai-plugins',
    name: 'AI Plugins',
    path: '/evocloud/self-checkout/ai-plugins',
    what: 'AI models and tools for your applications.',
    sections: [
      {
        products: [
          {
            id: 'ai-gateway',
            name: 'AI Gateway',
            what: 'One address and one key for all the AI models your applications use.',
            icon: 'M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z',
          },
          {
            id: 'ai-models',
            name: 'AI Models',
            what: 'An AI model that runs on your own servers, so your data stays with you.',
            icon: 'M7 7h10v10H7zM10 10h4v4h-4zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
          },
          {
            id: 'mcp-servers',
            name: 'MCP Servers',
            what: 'Tools an AI assistant can use, such as reading web pages or a database.',
            icon: 'M9 3v5M15 3v5M6 8h12v4a6 6 0 01-12 0zM12 18v3',
          },
        ],
      },
    ],
  },
];
