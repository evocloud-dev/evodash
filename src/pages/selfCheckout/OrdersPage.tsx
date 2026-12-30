/**
 * A Self-Checkout page: a card for each thing to order, and what was ordered. Used
 * by Middleware and AI Plugins.
 */
import { useCluster } from '@kinvolk/headlamp-plugin/lib/k8s';
import React from 'react';
import { Form } from '../../clouds/types';
import { readyTone } from '../../k8s/conditions';
import { Around, Middleware as Kind, MiddlewareOrder } from '../../middleware/types';
import { without } from '../../services/shared';
import {
  age,
  Column,
  DataTable,
  EvoPage,
  fuzzyMatchAny,
  KeyValue,
  Mono,
  Pill,
  SearchBox,
  SectionHeading,
  SidePanel,
  usePalette,
} from '../../ui/chrome';
import { REVEAL_MARGIN, useRevealSection } from '../../ui/reveal';
import { MiddlewareForm } from '../middleware/MiddlewareForm';
import { MiddlewarePanel } from '../middleware/MiddlewarePanel';
import { InstallProgram } from '../paas/InstallProgram';
import { Programs } from '../paas/usePrograms';
import { explain, MissingOrder, Note, SideButton } from './parts';
import { ProductCard, ProductMark } from './ProductCard';
import { iconOf, ProductGroup } from './products';

/** What the side panel shows. A new one starts with what has to be done first. */
type Open = { view: 'new'; kind: Kind } | { view: 'order' | 'edit'; key: string };

/** What the page works from, read by the hook of each. */
export interface OrdersHere {
  programs: Programs;
  around: Around;
  /** The newest first. */
  orders: MiddlewareOrder[];
  loading: boolean;
  /** Kinds that are there and could not be read. */
  unreadable: { what: string; error: any }[];
}

/** What has to be done before something can be ordered, besides installing its program. */
export interface Obstacle {
  action: string;
  title: string;
  content: React.ReactNode;
}

export function OrdersPage({
  group,
  kinds,
  here,
  why,
  beware,
  obstacleTo = () => null,
  about,
  usage,
}: {
  group: ProductGroup;
  kinds: Kind[];
  here: OrdersHere;
  /** Said when installing the program behind each, by its card. */
  why: Record<string, string>;
  beware: Record<string, string>;
  /** Undefined while it is not known yet. */
  obstacleTo?: (kind: Kind) => Obstacle | null | undefined;
  /** What there is to say about an order. */
  about: (order: MiddlewareOrder) => KeyValue[];
  /** How to use it. */
  usage: (order: MiddlewareOrder) => React.ReactNode;
}) {
  const C = usePalette();
  const cluster = useCluster() ?? '';
  const { programs, around, orders, loading, unreadable } = here;
  const [open, setOpen] = React.useState<Open | null>(null);
  /** The order last shown, to tell one that is gone from one that is not there yet. */
  const seen = React.useRef<string | null>(null);
  /** Forms being filled in: by card for a new one, by order for a change. */
  const [drafts, setDrafts] = React.useState<Record<string, Form>>({});
  const [search, setSearch] = React.useState('');
  const [ordersRef, showOrders] = useRevealSection<HTMLElement>();
  // Stable, for the reason given in PaasServices.tsx.
  const close = React.useCallback(() => setOpen(null), []);

  const shown = orders.filter(o =>
    fuzzyMatchAny(search, [o.name, o.kind.name, o.detail, o.namespace, o.orderedBy, o.purpose])
  );

  const columns: Column<MiddlewareOrder>[] = [
    {
      key: 'name',
      label: 'Name',
      width: 'minmax(90px, 1fr)',
      render: o => <span style={{ fontSize: '13.5px', fontWeight: 600 }}>{o.name}</span>,
    },
    {
      key: 'what',
      label: 'What',
      width: 'minmax(116px, 1fr)',
      render: o => <span style={{ fontSize: '12.5px', color: C.textMuted }}>{o.kind.name}</span>,
    },
    {
      key: 'for',
      label: 'For',
      width: 'minmax(110px, 1.4fr)',
      render: o => (
        <Mono C={C} title={o.detail}>
          {o.detail}
        </Mono>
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
      width: '132px',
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
      key: 'age',
      label: 'Age',
      width: '44px',
      render: o => <Mono C={C}>{age(o.created)}</Mono>,
    },
  ];

  return (
    <EvoPage
      section="Self-Checkout"
      title={group.name}
      summary={group.what}
      actions={
        orders.length > 0 && (
          <SideButton C={C} onClick={showOrders}>
            View Your Orders ({orders.length})
          </SideButton>
        )
      }
    >
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
          gap: '12px',
          marginBottom: '26px',
        }}
      >
        {group.sections
          .flatMap(({ products }) => products)
          .map(product => (
            <ProductCard key={product.id} C={C} product={product} {...offerOf(product.id)} />
          ))}
      </div>

      {unreadable.length > 0 && (
        <div style={{ marginBottom: '22px' }}>
          <Note C={C}>
            Some orders could not be read, so the list below may miss some:{' '}
            {unreadable.map(({ what, error }) => `${what} (${explain(error)})`).join(' ')}
          </Note>
        </div>
      )}
      {(orders.length > 0 || loading) && (
        <section ref={ordersRef} style={REVEAL_MARGIN}>
          <SectionHeading C={C} label="Your orders" count={orders.length || undefined} />
          {orders.length > 0 && (
            <div style={{ marginBottom: '12px' }}>
              <SearchBox C={C} value={search} onChange={setSearch} placeholder="Search orders" />
            </div>
          )}
          {orders.length > 0 && !shown.length ? (
            <p style={{ fontSize: '13px', color: C.textMuted }}>No order matches.</p>
          ) : (
            <DataTable
              C={C}
              columns={columns}
              rows={shown}
              rowKey={o => o.key}
              onRowClick={o => setOpen({ view: 'order', key: o.key })}
              rowLabel={o => o.name}
              loading={orders.length ? undefined : 'Loading your orders'}
            />
          )}
        </section>
      )}

      {panel()}
    </EvoPage>
  );

  /** Its program is not there, or does not run yet. */
  function installOf({ id }: Kind): 'needed' | 'busy' | null {
    const state = programs.found?.programs[id]?.state;
    return state === 'starting' || programs.installing.includes(id)
      ? 'busy'
      : state === 'missing'
      ? 'needed'
      : null;
  }

  /** What a card says and does. */
  function offerOf(id: string): { action: string; busy?: boolean; onOpen?: () => void } {
    const kind = kinds.find(k => k.id === id);
    if (!kind) {
      return { action: 'Coming soon' };
    }
    const obstacle = obstacleTo(kind);
    if (obstacle === undefined) {
      return { action: 'Checking', busy: true };
    }
    const install = installOf(kind);
    const count = orders.filter(o => o.kind === kind).length;
    return {
      action: obstacle
        ? obstacle.action
        : install
        ? install === 'busy'
          ? 'Being installed'
          : 'Install first'
        : count
        ? `Order another (${count} so far)`
        : 'Order',
      busy: !obstacle && install === 'busy',
      onOpen: () => setOpen({ view: 'new', kind }),
    };
  }

  function panel() {
    let productId: string | undefined;
    let title = '';
    let subtitle: string | undefined;
    let content: React.ReactNode = null;

    if (open?.view === 'new') {
      const { kind } = open;
      productId = kind.id;
      const obstacle = obstacleTo(kind);
      if (obstacle) {
        title = obstacle.title;
        subtitle = kind.name;
        content = obstacle.content;
      } else if (kind.needs && installOf(kind)) {
        title = `Install ${kind.needs.program.name}`;
        subtitle = `For ${kind.needs.name}`;
        content = (
          <InstallProgram
            key={kind.id}
            C={C}
            service={kind.needs}
            programs={programs}
            cluster={cluster}
            why={why[kind.id]}
            beware={beware[kind.id]}
          />
        );
      } else {
        title = `Order: ${kind.name}`;
        subtitle = 'Inside this cluster';
        content = form(kind, kind.id);
      }
    } else if (open) {
      const order = orders.find(o => o.key === open.key);
      if (order) {
        seen.current = order.key;
      }
      title = order ? (open.view === 'edit' ? `Change ${order.name}` : order.name) : 'Your order';
      subtitle = order?.kind.name;
      productId = order?.kind.id;
      content = !order ? (
        // One just ordered is not in the watched list for a moment.
        <MissingOrder C={C} openKey={open.key} seen={seen.current} />
      ) : open.view === 'edit' ? (
        form(order.kind, order.key, order)
      ) : (
        <MiddlewarePanel
          key={order.key}
          C={C}
          order={order}
          around={around}
          about={about(order)}
          usage={usage(order)}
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

  function form(kind: Kind, draft: string, editing?: MiddlewareOrder) {
    return (
      <MiddlewareForm
        key={draft}
        C={C}
        kind={kind}
        around={around}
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
