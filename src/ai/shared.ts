/** Pieces more than one of these uses. */
import { Form } from '../clouds/types';
import { SERVICE_LABEL } from '../k8s/serviceOrders';

/** On its pods too, so they are found by it. */
export const podLabels = (name: string, id: string) => ({
  'app.kubernetes.io/instance': name,
  [SERVICE_LABEL]: id,
});

export const meta = (form: Form, suffix = '', labels?: Record<string, string>) => ({
  name: `${form.name}${suffix}`,
  namespace: form.namespace,
  ...(labels && { labels }),
});

/** Nothing here needs to be root, or to write anywhere but its own disk. */
export const locked = {
  pod: {
    runAsNonRoot: true,
    runAsUser: 1000,
    runAsGroup: 1000,
    seccompProfile: { type: 'RuntimeDefault' },
  },
  container: {
    allowPrivilegeEscalation: false,
    readOnlyRootFilesystem: true,
    capabilities: { drop: ['ALL'] },
  },
};
