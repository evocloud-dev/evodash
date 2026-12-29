/** Everything on the Middleware page that can be ordered. */
import { CERTIFICATES } from './certificates';
import { DAPR_CONNECTORS } from './daprConnectors';
import { DNS_RECORDS } from './dnsRecords';
import { GRAFANA_DASHBOARDS } from './grafanaDashboards';
import { Middleware } from './types';

export const MIDDLEWARE: Middleware[] = [
  CERTIFICATES,
  DNS_RECORDS,
  DAPR_CONNECTORS,
  GRAFANA_DASHBOARDS,
];
