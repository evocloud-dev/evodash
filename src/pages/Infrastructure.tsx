/**
 * Self-Checkout, Infrastructure — order servers, networks and storage on a cloud.
 *
 * Select a cloud provider, connect it with its key, order from what EvoCloud can make there,
 * then approve, change or delete what was ordered. The clouds, what each has and
 * what each form asks are in src/clouds; what an order is, is in k8s/orders.ts.
 */
import { useCluster } from '@kinvolk/headlamp-plugin/lib/k8s';
import React from 'react';
import { blankForm } from '../clouds/form';
import { KINDS } from '../clouds/kinds';
import { Form, Resource } from '../clouds/types';
import { isIncomplete } from '../k8s/cloudSetup';
import { readyTone } from '../k8s/conditions';
import { Order, ORDER_TONE, OrderState, usersOf } from '../k8s/orders';
import {
  age,
  Column,
  DataTable,
  EvoPage,
  FilterSelect,
  fuzzyMatchAny,
  GhostButton,
  Loading,
  Mono,
  Pill,
  SearchBox,
  SectionHeading,
  SidePanel,
  usePalette,
} from '../ui/chrome';
import { REVEAL_MARGIN, useRevealSection } from '../ui/reveal';
import { CloudCards } from './infrastructure/CloudCards';
import { ConnectPanel } from './infrastructure/ConnectPanel';
import { InstallGuide } from './infrastructure/InstallGuide';
import { OrderForm } from './infrastructure/OrderForm';
import { isMoving, OrderPanel } from './infrastructure/OrderPanel';
import { useCloudSetup } from './infrastructure/useCloudSetup';
import { Cloud, useInfrastructure } from './infrastructure/useInfrastructure';
import { Note } from './selfCheckout/parts';
import { ProductCard } from './selfCheckout/ProductCard';

/** What the side panel shows. */
type Open =
  | { view: 'connect'; cloud: string }
  | { view: 'new'; cloud: string; resource: string }
  | { view: 'order' | 'edit'; key: string };

const STATES: Record<OrderState, string> = {
  approval: 'Needs approval',
  working: 'In progress',
  ready: 'Ready',
  failed: 'Failed',
  removing: 'Being deleted',
};

export default function Infrastructure() {
  const C = usePalette();
  const cluster = useCluster() ?? '';
  const { clouds, orders, setup, error, refresh } = useInfrastructure();
  const programs = useCloudSetup();
  const isMissing = !!programs.setup && isIncomplete(programs.setup);
  const [picked, setPicked] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState<Open | null>(null);
  /** Forms being filled in, by what they order. */
  const [drafts, setDrafts] = React.useState<Record<string, Form>>({});
  const [search, setSearch] = React.useState('');
  const [state, setState] = React.useState('');
  const [ordersRef, showOrders] = useRevealSection<HTMLElement>();
  // Stable, because the panel takes the focus back each time it changes, which
  // would pull it out of the field being typed in.
  const close = React.useCallback(() => setOpen(null), []);

  const cloud =
    clouds.find(c => c.provider.id === picked) ?? clouds.find(c => c.usable) ?? clouds[0];
  const ordersOn = (c: Cloud) => orders.filter(o => o.provider.id === c.provider.id);

  const openForm = (c: Cloud, resource: Resource) => {
    const key = `${c.provider.id}/${resource.id}`;
    setDrafts(d => (d[key] ? d : { ...d, [key]: blankForm(resource) }));
    setOpen({ view: 'new', cloud: c.provider.id, resource: resource.id });
  };

  const forgetDraft = (draft: string) =>
    setDrafts(d => Object.fromEntries(Object.entries(d).filter(([key]) => key !== draft)));

  const waiting = orders.filter(o => o.state === 'approval').length;
  const shownOrders = orders.filter(
    o =>
      (!state || o.state === state) &&
      fuzzyMatchAny(search, [o.title, o.resource.name, o.provider.name, o.orderedBy, o.purpose])
  );

  const columns: Column<Order>[] = [
    {
      key: 'title',
      label: 'Name',
      width: 'minmax(130px, 1.2fr)',
      render: o => <span style={{ fontSize: '13.5px', fontWeight: 600 }}>{o.title}</span>,
    },
    {
      key: 'what',
      label: 'What',
      width: 'minmax(120px, 1fr)',
      render: o => (
        <span style={{ fontSize: '12.5px', color: C.textMuted }}>{o.resource.name}</span>
      ),
    },
    {
      key: 'cloud',
      label: 'Cloud',
      width: 'minmax(120px, 1fr)',
      render: o => (
        <span style={{ fontSize: '12.5px', color: C.textMuted }}>{o.provider.name}</span>
      ),
    },
    {
      key: 'state',
      label: 'State',
      width: '190px',
      render: o => (
        <Pill
          {...readyTone(C, ORDER_TONE[o.state])}
          title={o.message ?? undefined}
          busy={isMoving(o)}
        >
          {o.label}
        </Pill>
      ),
    },
    {
      key: 'by',
      label: 'Ordered by',
      width: 'minmax(120px, 1fr)',
      render: o => (
        <Mono C={C} title={o.orderedBy ?? undefined}>
          {o.orderedBy ?? '—'}
        </Mono>
      ),
    },
    {
      key: 'age',
      label: 'Age',
      width: '70px',
      render: o => <Mono C={C}>{age(o.created)}</Mono>,
    },
  ];

  const isBlocked = setup !== 'ready' && setup !== 'loading';
  let summary =
    'Request cloud resources from your selected infrastructure provider. All orders require administrator approval before provisioning.';
  if (waiting) {
    summary += ` ${waiting} ${waiting === 1 ? 'order needs' : 'orders need'} approval.`;
  }

  return (
    <EvoPage
      section="Self-Checkout"
      title="Infrastructure"
      summary={summary}
      actions={
        orders.length > 0 && (
          <GhostButton C={C} onClick={showOrders}>
            See orders ({orders.length})
          </GhostButton>
        )
      }
    >
      {isMissing && (
        <div style={{ marginBottom: '22px' }}>
          <InstallGuide C={C} programs={programs} cluster={cluster} />
        </div>
      )}
      {isBlocked && setup !== 'no-controller' && (
        <div style={{ marginBottom: '22px' }}>
          <Note C={C}>
            {setup === 'forbidden'
              ? 'You are not allowed to see orders on this cluster. Ask an admin for access.'
              : `Orders could not be read: ${error?.message ?? String(error)}`}
          </Note>
        </div>
      )}

      {setup === 'ready' && !cloud.needsFlux && cloud.obstacle && (
        <div style={{ marginBottom: '22px' }}>
          <Note C={C}>
            {cloud.provider.name} cannot be connected on this cluster yet: {cloud.obstacle}. An
            admin has to set that up first.
          </Note>
        </div>
      )}

      <SectionHeading C={C} label="1. Select a cloud provider" count={clouds.length} />
      <CloudCards
        C={C}
        clouds={clouds}
        selected={cloud.provider.id}
        counts={Object.fromEntries(clouds.map(c => [c.provider.id, ordersOn(c).length]))}
        onSelect={setPicked}
        onManage={
          setup !== 'ready'
            ? undefined
            : id => {
                setPicked(id);
                setOpen({ view: 'connect', cloud: id });
              }
        }
      />

      <section style={{ marginBottom: '26px' }}>
        <SectionHeading
          C={C}
          label={`2. Request resources on ${cloud.provider.name}`}
          count={new Set(cloud.provider.resources.map(r => r.kind)).size}
        />
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))',
            gap: '12px',
          }}
        >
          {offersOf(cloud).map(({ kind, resource, isPart }) => {
            let action = `Not on ${cloud.provider.name} yet`;
            let isChecking = false;
            let onOpen: (() => void) | undefined;
            if (resource && isBlocked) {
              action = setup === 'no-controller' ? 'Install the programs first' : 'Not available';
            } else if (resource && cloud.usable) {
              const count = ordersOn(cloud).filter(o => o.resource === resource).length;
              action = isPart
                ? 'Part of a VM Instance'
                : count
                ? `Order another (${count} so far)`
                : 'Order';
              onOpen = () => openForm(cloud, resource);
            } else if (resource && cloud.connection) {
              action = cloud.connection.state === 'missing' ? 'Connect first' : 'Finish setting up';
              onOpen = () => setOpen({ view: 'connect', cloud: cloud.provider.id });
            } else if (resource) {
              action = 'Checking';
              isChecking = true;
            }
            return (
              <ProductCard
                key={kind.id}
                C={C}
                product={kind}
                action={action}
                busy={isChecking}
                onOpen={onOpen}
              />
            );
          })}
        </div>
      </section>

      {setup === 'loading' && orders.length === 0 && (
        <section>
          <SectionHeading C={C} label="Your orders" />
          <DataTable
            C={C}
            columns={columns}
            rows={[]}
            rowKey={o => o.key}
            loading="Loading your orders"
          />
        </section>
      )}

      {orders.length > 0 && (
        <section ref={ordersRef} style={REVEAL_MARGIN}>
          <SectionHeading C={C} label="Your orders" count={orders.length} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
            <SearchBox C={C} value={search} onChange={setSearch} placeholder="Search orders" />
            <FilterSelect
              C={C}
              value={state}
              onChange={setState}
              label="State"
              options={[
                { value: '', label: 'Any state' },
                ...Object.entries(STATES).map(([value, label]) => ({ value, label })),
              ]}
            />
          </div>
          {shownOrders.length ? (
            <DataTable
              C={C}
              columns={columns}
              rows={shownOrders}
              rowKey={o => o.key}
              onRowClick={o => setOpen({ view: 'order', key: o.key })}
              rowLabel={o => o.title}
            />
          ) : (
            <p style={{ fontSize: '13px', color: C.textMuted }}>No order matches.</p>
          )}
        </section>
      )}

      {panel()}
    </EvoPage>
  );

  function panel() {
    let title = '';
    let subtitle: string | undefined;
    let content: React.ReactNode = null;

    if (open?.view === 'connect') {
      const target = clouds.find(c => c.provider.id === open.cloud)!;
      title = target.provider.name;
      subtitle =
        target.connection?.state === 'missing'
          ? `Connect with your ${target.provider.key.called}`
          : 'Connection';
      content = (
        <ConnectPanel
          key={open.cloud}
          C={C}
          cloud={target}
          orders={ordersOn(target).length}
          programs={programs}
          cluster={cluster}
          onChanged={refresh}
        />
      );
    } else if (open?.view === 'new') {
      const target = clouds.find(c => c.provider.id === open.cloud)!;
      const resource = target.provider.resources.find(r => r.id === open.resource)!;
      const draft = `${open.cloud}/${open.resource}`;
      title = `Order: ${resource.name}`;
      subtitle = target.provider.name;
      content = target.source && drafts[draft] && (
        <OrderForm
          key={draft}
          C={C}
          provider={target.provider}
          resource={resource}
          modules={target.source}
          orders={ordersOn(target)}
          form={drafts[draft]}
          onChange={patch => setDrafts(d => ({ ...d, [draft]: { ...d[draft], ...patch } }))}
          onDone={key => {
            forgetDraft(draft);
            setOpen({ view: 'order', key });
          }}
          onOrderOther={id => openForm(target, target.provider.resources.find(r => r.id === id)!)}
        />
      );
    } else if (open) {
      const order = orders.find(o => o.key === open.key);
      const target = order && clouds.find(c => c.provider === order.provider)!;
      title = order ? (open.view === 'edit' ? `Change ${order.title}` : order.title) : 'Your order';
      subtitle = order && `${order.resource.name} on ${order.provider.name}`;
      if (!order || !target) {
        // An order just placed is not in the watched list for a moment.
        content = (
          <Loading C={C}>
            Looking for your order. If you just placed it, it should appear here shortly.
          </Loading>
        );
      } else if (open.view === 'edit' && order.form) {
        const draft = order.key;
        content = (
          <OrderForm
            key={`edit ${draft}`}
            C={C}
            provider={order.provider}
            resource={order.resource}
            modules={{ kind: 'GitRepository', name: '', path: '', namespace: order.namespace }}
            orders={ordersOn(target)}
            form={drafts[draft] ?? order.form}
            editing={order}
            onChange={patch =>
              setDrafts(d => ({ ...d, [draft]: { ...(d[draft] ?? order.form), ...patch } }))
            }
            onDone={key => {
              forgetDraft(draft);
              setOpen({ view: 'order', key });
            }}
            onOrderOther={id => openForm(target, target.provider.resources.find(r => r.id === id)!)}
          />
        );
      } else {
        content = (
          <OrderPanel
            key={order.key}
            C={C}
            order={order}
            users={usersOf(order, orders)}
            connected={target.connection?.state !== 'missing'}
            onEdit={() => setOpen({ view: 'edit', key: order.key })}
            onDeleted={close}
          />
        );
      }
    }
    return (
      <SidePanel C={C} open={!!open} title={title} subtitle={subtitle} onClose={close}>
        <div style={{ padding: '18px' }}>{content}</div>
      </SidePanel>
    );
  }
}

/** The cards for a cloud: what it has first, then what is still to come. */
function offersOf({ provider }: Cloud) {
  const resourceOf = (kind?: string) => provider.resources.find(r => r.kind === kind);
  const offers = KINDS.map(kind => ({
    kind,
    resource: resourceOf(kind.id) ?? resourceOf(kind.partOf),
    isPart: !resourceOf(kind.id),
  })).filter(({ kind, resource }) => resource || !kind.extra);
  return [...offers.filter(o => o.resource), ...offers.filter(o => !o.resource)];
}
