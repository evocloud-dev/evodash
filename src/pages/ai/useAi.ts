/** What was ordered on the AI Plugins page, and what the cluster has for it. */
import { K8s } from '@kinvolk/headlamp-plugin/lib';
import { AI } from '../../ai';
import { McpServer } from '../../ai/mcpServers';
import { SERVICE_LABEL } from '../../k8s/serviceOrders';
import { ListQuery } from '../../ui/chrome';
import { useDatabases } from '../databases/useDatabases';
import { usePrograms } from '../paas/usePrograms';
import { OrdersHere } from '../selfCheckout/OrdersPage';
import { useOrders } from '../selfCheckout/useOrders';

const NEEDS = AI.flatMap(({ needs }) => needs ?? []);

const { Deployment, StatefulSet } = K8s.ResourceClasses;

export function useAi(): OrdersHere {
  const programs = usePrograms(NEEDS);
  const { databases, loading } = useDatabases();
  // In the order of AI, the same on every render.
  const lists: Record<string, ListQuery> = {
    'ai-gateway': Deployment.useList({
      labelSelector: `${SERVICE_LABEL}=ai-gateway`,
    }) as unknown as ListQuery,
    'ai-models': StatefulSet.useList({
      labelSelector: `${SERVICE_LABEL}=ai-models`,
    }) as unknown as ListQuery,
    'mcp-servers': McpServer.useList() as unknown as ListQuery,
  };
  return { programs, ...useOrders(AI, lists, programs.found, loading ? null : databases) };
}
