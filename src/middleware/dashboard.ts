/**
 * The dashboard itself, as Grafana wants it: what each copy of an app uses.
 *
 * It works from what every cluster with Prometheus or VictoriaMetrics measures,
 * so the app has to do nothing for it.
 */

/** Short enough for Grafana, and the same each time for the same order. */
export function uidOf(namespace: string, name: string): string {
  // FNV-1a, twice with a different start: one of 32 bits would meet too soon.
  const hash = (start: number) => {
    let h = start;
    for (const char of `${namespace}/${name}`) {
      h = Math.imul(h ^ char.charCodeAt(0), 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  };
  return `evo-${hash(0x811c9dc5)}${hash(0x01234567)}`;
}

/** Prometheus matches the whole name, so nothing has to mark the ends. */
export function podsOf(kind: string, name: string): string {
  const exact = name.replace(/\./g, '[.]');
  switch (kind) {
    case '':
      return '.+';
    case 'Pod':
      return exact;
    case 'Deployment':
      return `${exact}-[a-z0-9]+-[a-z0-9]+`;
    case 'StatefulSet':
      return `${exact}-[0-9]+`;
    case 'DaemonSet':
      return `${exact}-[a-z0-9]+`;
    case 'App':
      return `${exact}(-.+)?`;
    default:
      return `${exact}-.+`;
  }
}

const SOURCE = { type: 'prometheus', uid: '${datasource}' };

interface Query {
  expr: string;
  legend: string;
}

export function dashboardOf({
  uid,
  title,
  namespace,
  kind,
  name,
}: {
  uid: string;
  title: string;
  namespace: string;
  /** Of what runs the pods. Empty for everything in the namespace. */
  kind: string;
  name: string;
}) {
  const pods = `namespace="${namespace}", pod=~"${podsOf(kind, name)}"`;
  const containers = `${pods}, container!="", image!=""`;
  const disks = `namespace="${namespace}", persistentvolumeclaim=~"${
    name ? `(.+-)?${name.replace(/\./g, '[.]')}(-.+)?` : '.+'
  }"`;

  let id = 0;
  const panel = (
    type: string,
    called: string,
    description: string,
    unit: string,
    [x, y, w, h]: number[],
    queries: Query[],
    more: { defaults?: object; overrides?: object[]; options?: object } = {}
  ) => ({
    id: ++id,
    type,
    title: called,
    description,
    datasource: SOURCE,
    gridPos: { x, y, w, h },
    fieldConfig: {
      defaults: { unit, min: 0, noValue: 'Nothing yet', ...more.defaults },
      overrides: more.overrides ?? [],
    },
    options: more.options ?? {},
    targets: queries.map(({ expr, legend }, i) => ({
      refId: String.fromCharCode(65 + i),
      datasource: SOURCE,
      expr,
      legendFormat: legend,
    })),
  });

  const number = (
    called: string,
    description: string,
    unit: string,
    x: number,
    expr: string,
    defaults: object = {}
  ) =>
    panel('stat', called, description, unit, [x, 0, 6, 4], [{ expr, legend: '' }], {
      defaults: { color: { mode: 'fixed', fixedColor: 'blue' }, ...defaults },
      options: { colorMode: 'value', graphMode: 'area', reduceOptions: { calcs: ['lastNotNull'] } },
    });

  const lines = (
    called: string,
    description: string,
    unit: string,
    at: [number, number],
    queries: Query[],
    more: { defaults?: object; overrides?: object[] } = {}
  ) =>
    panel('timeseries', called, description, unit, [...at, 12, 8], queries, {
      ...more,
      defaults: { custom: { fillOpacity: 8, lineWidth: 2, showPoints: 'never' }, ...more.defaults },
      options: {
        legend: { displayMode: 'list', placement: 'bottom', showLegend: true },
        tooltip: { mode: 'multi', sort: 'desc' },
      },
    });

  const most = 'Most a copy may use';
  const dashed = {
    matcher: { id: 'byName', options: most },
    properties: [
      { id: 'color', value: { mode: 'fixed', fixedColor: 'orange' } },
      { id: 'custom.lineStyle', value: { fill: 'dash', dash: [8, 6] } },
      { id: 'custom.fillOpacity', value: 0 },
    ],
  };
  const limit = (resource: string) => ({
    legend: most,
    expr: `max(sum by (pod) (kube_pod_container_resource_limits{${pods}, resource="${resource}"}))`,
  });
  const cpu = `rate(container_cpu_usage_seconds_total{${containers}}[$__rate_interval])`;
  const memory = `container_memory_working_set_bytes{${containers}}`;

  return {
    uid,
    title,
    description:
      'Ordered on EvoCloud, under Self-Checkout. Change it there: changes made here are lost.',
    tags: ['evocloud'],
    schemaVersion: 39,
    editable: false,
    refresh: '30s',
    time: { from: 'now-3h', to: 'now' },
    templating: {
      list: [
        {
          name: 'datasource',
          label: 'Data source',
          type: 'datasource',
          query: 'prometheus',
          current: {},
        },
      ],
    },
    panels: [
      number(
        'Copies ready',
        'How many copies can take visitors right now.',
        'short',
        0,
        `sum(kube_pod_status_ready{${pods}, condition="true"})`
      ),
      number(
        'Restarts in 24 hours',
        'A few after an update are normal. Many mean that it keeps crashing.',
        'short',
        6,
        `round(sum(increase(kube_pod_container_status_restarts_total{${pods}}[24h])))`,
        {
          color: { mode: 'thresholds' },
          thresholds: {
            mode: 'absolute',
            steps: [
              { color: 'green', value: null },
              { color: 'orange', value: 3 },
              { color: 'red', value: 10 },
            ],
          },
        }
      ),
      number('Processor now', '1 is one whole processor core.', 'short', 12, `sum(${cpu})`, {
        decimals: 2,
      }),
      number('Memory now', 'Of all copies together.', 'bytes', 18, `sum(${memory})`),
      lines(
        'Processor',
        'In cores, for each copy. At the dashed line it is slowed down.',
        'short',
        [0, 4],
        [{ expr: `sum by (pod) (${cpu})`, legend: '{{pod}}' }, limit('cpu')],
        { overrides: [dashed] }
      ),
      lines(
        'Memory',
        'For each copy. One that reaches the dashed line is stopped and started again.',
        'bytes',
        [12, 4],
        [{ expr: `sum by (pod) (${memory})`, legend: '{{pod}}' }, limit('memory')],
        { overrides: [dashed] }
      ),
      lines(
        'Network',
        'What all copies together receive and send.',
        'Bps',
        [0, 12],
        [
          {
            expr: `sum(rate(container_network_receive_bytes_total{${pods}}[$__rate_interval]))`,
            legend: 'Received',
          },
          {
            expr: `sum(rate(container_network_transmit_bytes_total{${pods}}[$__rate_interval]))`,
            legend: 'Sent',
          },
        ]
      ),
      lines(
        'How full the disks are',
        'Empty for an app without a disk of its own.',
        'percent',
        [12, 12],
        [
          {
            expr:
              `100 * max by (persistentvolumeclaim) (kubelet_volume_stats_used_bytes{${disks}}` +
              ` / kubelet_volume_stats_capacity_bytes{${disks}})`,
            legend: '{{persistentvolumeclaim}}',
          },
        ],
        { defaults: { max: 100, noValue: 'No disks' } }
      ),
    ],
  };
}
