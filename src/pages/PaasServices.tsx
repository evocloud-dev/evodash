/**
 * Self-Checkout, PaaS Services — order a database or a queue inside this cluster.
 *
 * What each service is made of and asks is in src/services, writing it to the
 * cluster in k8s/serviceOrders.ts. How a service is doing is read the way the
 * Databases page reads it. The cards, with those still to come, are in
 * selfCheckout/products.ts.
 */
import { useCluster } from '@kinvolk/headlamp-plugin/lib/k8s';
import React from 'react';
import { Form } from '../clouds/types';
import { readyTone } from '../k8s/conditions';
import { ServiceOrder, serviceOrdersOf } from '../k8s/serviceOrders';
import { SERVICES } from '../services';
import { without } from '../services/shared';
import { Service } from '../services/types';
import {
  age,
  Column,
  DataTable,
  EvoPage,
  fuzzyMatchAny,
  Mono,
  Pill,
  SearchBox,
  SectionHeading,
  SidePanel,
  usePalette,
} from '../ui/chrome';
import { REVEAL_MARGIN, useRevealSection } from '../ui/reveal';
import { copiesText, copiesTitle } from './databases/model';
import { useDatabases } from './databases/useDatabases';
import { InstallProgram } from './paas/InstallProgram';
import { ServiceForm } from './paas/ServiceForm';
import { ServicePanel } from './paas/ServicePanel';
import { usePrograms } from './paas/usePrograms';
import { MissingOrder, Note, SideButton } from './selfCheckout/parts';
import { ProductCard, ProductMark } from './selfCheckout/ProductCard';
import { iconOf, ProductGroup } from './selfCheckout/products';

/** What the side panel shows. */
type Open =
  | { view: 'install'; service: Service }
  | { view: 'new'; service: Service }
  | { view: 'order' | 'edit'; key: string };

export default function PaasServices({ group }: { group: ProductGroup }) {
  const C = usePalette();
  const cluster = useCluster() ?? '';
  const { databases, loading, unreadable } = useDatabases();
  const programs = usePrograms();
  const [open, setOpen] = React.useState<Open | null>(null);
  /** The order last shown, to tell one that is gone from one that is not there yet. */
  const seen = React.useRef<string | null>(null);
  /** Forms being filled in: by service for a new one, by order for a change. */
  const [drafts, setDrafts] = React.useState<Record<string, Form>>({});
  const [search, setSearch] = React.useState('');
  const [ordersRef, showOrders] = useRevealSection<HTMLElement>();
  // Stable, because the panel takes the focus back each time it changes, which
  // would pull it out of the field being typed in.
  const close = React.useCallback(() => setOpen(null), []);

  const orders = React.useMemo(() => serviceOrdersOf(databases), [databases]);
  const shown = orders.filter(o =>
    fuzzyMatchAny(search, [o.name, o.service.name, o.namespace, o.orderedBy, o.purpose])
  );
  const hidden = unreadable.filter(u => SERVICES.some(({ main }) => main === u.what));

  const columns: Column<ServiceOrder>[] = [
    {
      key: 'name',
      label: 'Name',
      width: 'minmax(90px, 1.2fr)',
      render: o => <span style={{ fontSize: '13.5px', fontWeight: 600 }}>{o.name}</span>,
    },
    {
      key: 'what',
      label: 'What',
      width: 'minmax(104px, 1fr)',
      render: o => (
        <span style={{ fontSize: '12.5px', color: C.textMuted }}>
          {o.service.name} {o.db.version ?? ''}
        </span>
      ),
    },
    {
      key: 'namespace',
      label: 'Namespace',
      width: 'minmax(92px, 1fr)',
      render: o => (
        <Mono C={C} title={o.namespace}>
          {o.namespace}
        </Mono>
      ),
    },
    {
      key: 'state',
      label: 'State',
      width: '126px',
      render: o => (
        <Pill
          {...readyTone(C, o.state.state)}
          title={o.state.message}
          busy={o.state.state === 'reconciling'}
        >
          {o.state.label}
        </Pill>
      ),
    },
    {
      key: 'copies',
      label: 'Copies',
      width: '60px',
      render: o => (
        <Mono C={C} title={copiesTitle(o.db)}>
          {copiesText(o.db)}
        </Mono>
      ),
    },
    {
      key: 'storage',
      label: 'Disk',
      width: '56px',
      render: o => (
        <Mono C={C} title={o.db.storage?.detail}>
          {o.db.storage?.label ?? '—'}
        </Mono>
      ),
    },
    {
      key: 'age',
      label: 'Age',
      width: '44px',
      render: o => <Mono C={C}>{age(o.db.created)}</Mono>,
    },
  ];

  return (
    <EvoPage
      section="Self-Checkout"
      title={group.name}
      summary={`${group.what} They run inside this cluster, so you need no cloud account.`}
      actions={
        orders.length > 0 && (
          <SideButton C={C} onClick={showOrders}>
            See your services ({orders.length})
          </SideButton>
        )
      }
    >
      {group.sections.map(({ name, products }) => (
        <section key={name} style={{ marginBottom: '26px' }}>
          <SectionHeading C={C} label={name ?? group.name} count={products.length} />
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
              gap: '12px',
            }}
          >
            {products.map(product => (
              <ProductCard key={product.id} C={C} product={product} {...offerOf(product.id)} />
            ))}
          </div>
        </section>
      ))}

      {hidden.length > 0 && (
        <div style={{ marginBottom: '22px' }}>
          <Note C={C}>
            Some services could not be read, so the list below may miss some:{' '}
            {hidden.map(u => `${u.what} (${u.reason})`).join(', ')}.
          </Note>
        </div>
      )}
      {(orders.length > 0 || loading) && (
        <section ref={ordersRef} style={REVEAL_MARGIN}>
          <SectionHeading C={C} label="Your services" count={orders.length || undefined} />
          {orders.length > 0 && (
            <div style={{ marginBottom: '12px' }}>
              <SearchBox C={C} value={search} onChange={setSearch} placeholder="Search services" />
            </div>
          )}
          {orders.length > 0 && !shown.length ? (
            <p style={{ fontSize: '13px', color: C.textMuted }}>No service matches.</p>
          ) : (
            <DataTable
              C={C}
              columns={columns}
              rows={shown}
              rowKey={o => o.key}
              onRowClick={o => setOpen({ view: 'order', key: o.key })}
              rowLabel={o => o.name}
              loading={orders.length ? undefined : 'Loading your services'}
            />
          )}
        </section>
      )}

      {panel()}
    </EvoPage>
  );

  /** What a card says and does. */
  function offerOf(id: string): { action: string; busy?: boolean; onOpen?: () => void } {
    const service = SERVICES.find(s => s.id === id);
    if (!service) {
      return { action: 'Coming soon' };
    }
    if (!programs.found) {
      return { action: 'Checking', busy: true };
    }
    const { state } = programs.found.programs[id];
    // By itself, or along with the program of another one.
    const isInstalling =
      state === 'starting' ||
      programs.installing.some(
        other => other === id || SERVICES.find(s => s.id === other)?.program.brings?.service === id
      );
    if (isInstalling || state === 'missing') {
      return {
        action: isInstalling ? 'Being installed' : 'Install first',
        busy: isInstalling,
        onOpen: () => setOpen({ view: 'install', service }),
      };
    }
    const count = orders.filter(o => o.service === service).length;
    return {
      action: count ? `Order another (${count} so far)` : 'Order',
      onOpen: () => setOpen({ view: 'new', service }),
    };
  }

  function panel() {
    let productId: string | undefined;
    let title = '';
    let subtitle: string | undefined;
    let content: React.ReactNode = null;

    if (open?.view === 'install') {
      productId = open.service.id;
      title = `Install ${open.service.program.name}`;
      subtitle = `For ${open.service.name}`;
      content = (
        <InstallProgram
          key={open.service.id}
          C={C}
          service={open.service}
          programs={programs}
          cluster={cluster}
        />
      );
    } else if (open?.view === 'new') {
      productId = open.service.id;
      title = `Order: ${open.service.name}`;
      subtitle = 'Inside this cluster';
      content = formFor(open.service, open.service.id);
    } else if (open) {
      const order = orders.find(o => o.key === open.key);
      if (order) {
        seen.current = order.key;
      }
      title = order ? (open.view === 'edit' ? `Change ${order.name}` : order.name) : 'Your service';
      subtitle = order?.service.name;
      productId = order?.service.id;
      content = !order ? (
        // One just ordered is not in the watched list for a moment.
        <MissingOrder C={C} openKey={open.key} seen={seen.current} />
      ) : open.view === 'edit' ? (
        formFor(order.service, order.key, order)
      ) : (
        <ServicePanel
          key={order.key}
          C={C}
          order={order}
          isUntended={programs.found?.programs[order.service.id].state === 'missing'}
          onEdit={() => setOpen({ view: 'edit', key: order.key })}
          onDeleted={close}
        />
      );
    }
    return (
      <SidePanel
        C={C}
        open={!!open}
        icon={productId && <ProductMark C={C} icon={iconOf(group, productId)} size={34} />}
        title={title}
        subtitle={subtitle}
        onClose={close}
      >
        <div style={{ padding: '18px' }}>{content}</div>
      </SidePanel>
    );
  }

  function formFor(service: Service, draft: string, editing?: ServiceOrder) {
    return (
      <ServiceForm
        key={draft}
        C={C}
        service={service}
        serves={programs.found?.programs[service.id].serves ?? (() => true)}
        orders={orders}
        draft={drafts[draft] ?? {}}
        editing={editing}
        onChange={patch => setDrafts(d => ({ ...d, [draft]: { ...d[draft], ...patch } }))}
        onDone={key => {
          setDrafts(d => without(d, draft));
          setOpen({ view: 'order', key });
        }}
      />
    );
  }
}
