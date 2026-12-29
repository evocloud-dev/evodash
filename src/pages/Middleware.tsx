/**
 * Self-Checkout, Middleware — what an app needs around it: a certificate, a name,
 * a dashboard, a link to its database.
 *
 * What each one is made of and asks is in src/middleware. The cards are in
 * selfCheckout/products.ts.
 */
import React from 'react';
import { MIDDLEWARE } from '../middleware';
import { usePalette } from '../ui/chrome';
import { obstacleTo } from './middleware/obstacles';
import { aboutIt, Usage } from './middleware/usage';
import { useMiddleware } from './middleware/useMiddleware';
import { OrdersPage } from './selfCheckout/OrdersPage';
import { ProductGroup } from './selfCheckout/products';

/** Said when installing the program behind each. */
const WHY: Record<string, string> = {
  certificates:
    'cert-manager makes each certificate that is ordered here, and renews it before it runs out.',
  'dapr-connectors':
    'Dapr runs beside your app and does the talking to databases and queues for it.',
  'grafana-dashboard':
    'Grafana draws the charts. Prometheus comes with it and collects the numbers.',
};

const BEWARE: Record<string, string> = {
  'dapr-connectors': 'It needs about 0.4 GB of memory, so make sure the cluster has that to spare.',
  'grafana-dashboard':
    'It needs about 1.5 GB of memory, so make sure the cluster has that to spare.',
};

export default function Middleware({ group }: { group: ProductGroup }) {
  const C = usePalette();
  const here = useMiddleware();
  return (
    <OrdersPage
      group={group}
      kinds={MIDDLEWARE}
      here={here}
      why={WHY}
      beware={BEWARE}
      obstacleTo={kind => obstacleTo(kind, here, C)}
      about={aboutIt}
      usage={order => <Usage C={C} order={order} around={here.around} issuers={here.issuers} />}
    />
  );
}
