/**
 * Self-Checkout, Infrastructure — order servers, networks and storage on a cloud.
 *
 * Select a cloud provider and an account there, order from what EvoCloud can make on it, then
 * approve, change or delete what was ordered. Orders stay on the account they were
 * placed on; picking another only decides where new ones go. The clouds, what each has and
 * what each form asks are in src/clouds; what an order is, is in k8s/orders.ts.
 */
import { useCluster } from '@kinvolk/headlamp-plugin/lib/k8s';
import React from 'react';
import { blankForm } from '../clouds/form';
import { KINDS } from '../clouds/kinds';
import { Form, Provider, Resource } from '../clouds/types';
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
  Loading,
  Mono,
  Pill,
  SearchBox,
  SectionHeading,
  SidePanel,
  usePalette,
} from '../ui/chrome';
import { REVEAL_MARGIN, useRevealSection } from '../ui/reveal';
import { AccountCards, CloudCards, CloudMark } from './infrastructure/CloudCards';
import { ConnectPanel } from './infrastructure/ConnectPanel';
import { InstallGuide } from './infrastructure/InstallGuide';
import { OrderForm } from './infrastructure/OrderForm';
import { isMoving, OrderPanel } from './infrastructure/OrderPanel';
import { useCloudSetup } from './infrastructure/useCloudSetup';
import { accountKey, Cloud, isUsable, useInfrastructure } from './infrastructure/useInfrastructure';
import { MissingOrder, Note, SideButton } from './selfCheckout/parts';
import { ProductCard } from './selfCheckout/ProductCard';

/** What the side panel shows. */
type Open =
  /** Without an account: to add one. */
  | { view: 'connect'; cloud: string; account?: string }
  | { view: 'new'; cloud: string; account: string; resource: string }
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
  const { clouds, orders, setup, error, changed, refresh, forgotten } = useInfrastructure();
  const programs = useCloudSetup();
  const isMissing = !!programs.setup && isIncomplete(programs.setup);
  const [picked, setPicked] = React.useState<string | null>(null);
  /** The account last picked on each cloud. */
  const [pickedAccounts, setPickedAccounts] = React.useState<Record<string, string>>({});
  const [open, setOpen] = React.useState<Open | null>(null);
  /** The order last shown, to tell one that is gone from one that is not there yet. */
  const seen = React.useRef<string | null>(null);
  /** Forms being filled in, by what they order. */
  const [drafts, setDrafts] = React.useState<Record<string, Form>>({});
  const [search, setSearch] = React.useState('');
  const [state, setState] = React.useState('');
  const [shownAccount, setShownAccount] = React.useState('');
  const [ordersRef, showOrders] = useRevealSection<HTMLElement>();
  // Stable, because the panel takes the focus back each time it changes, which
  // would pull it out of the field being typed in.
  const close = React.useCallback(() => setOpen(null), []);

  const cloud =
    clouds.find(c => c.provider.id === picked) ??
    clouds.find(c => c.working && c.accounts?.length) ??
    clouds[0];
  const account =
    cloud.accounts?.find(a => a.id === pickedAccounts[cloud.provider.id]) ??
    cloud.accounts?.find(a => a.state !== 'missing') ??
    cloud.accounts?.[0];
  const pickAccount = (id: string) =>
    setPickedAccounts(before => ({ ...before, [cloud.provider.id]: id }));
  const ordersOn = (c: Cloud, id: string) =>
    orders.filter(o => o.provider.id === c.provider.id && o.account === id);
  const accountOf = (o: Order) =>
    clouds.find(c => c.provider.id === o.provider.id)?.accounts?.find(a => a.id === o.account);
  // A dash until the accounts are known.
  const nameOf = (o: Order) => accountOf(o)?.label ?? (o.account || '—');

  const allAccounts = clouds.flatMap(c =>
    (c.accounts ?? []).map(a => ({
      value: accountKey(c.provider, a.id),
      label: `${c.provider.name}: ${a.label}`,
    }))
  );

  const openForm = (c: Cloud, id: string, resource: Resource) => {
    const key = `${accountKey(c.provider, id)}/${resource.id}`;
    setDrafts(d => (d[key] ? d : { ...d, [key]: blankForm(resource) }));
    setOpen({ view: 'new', cloud: c.provider.id, account: id, resource: resource.id });
  };

  const forgetDraft = (draft: string) =>
    setDrafts(d => Object.fromEntries(Object.entries(d).filter(([key]) => key !== draft)));

  const waiting = orders.filter(o => o.state === 'approval').length;
  const shownOrders = orders.filter(
    o =>
      (!state || o.state === state) &&
      (!shownAccount || accountKey(o.provider, o.account) === shownAccount) &&
      fuzzyMatchAny(search, [
        o.title,
        o.resource.name,
        o.provider.name,
        nameOf(o),
        o.orderedBy,
        o.purpose,
      ])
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
      key: 'account',
      label: 'Account',
      width: 'minmax(120px, 1.2fr)',
      render: o => (
        <span style={{ fontSize: '12.5px', color: C.textMuted, overflowWrap: 'anywhere' }}>
          {nameOf(o)}
        </span>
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
          <SideButton C={C} onClick={showOrders}>
            See orders ({orders.length})
          </SideButton>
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
        onSelect={setPicked}
        onConnect={
          setup !== 'ready'
            ? undefined
            : id => {
                setPicked(id);
                setOpen({ view: 'connect', cloud: id });
              }
        }
      />

      {account && (
        <>
          <SectionHeading C={C} label="2. Select an account" count={cloud.accounts!.length} />
          <AccountCards
            C={C}
            cloud={cloud}
            selected={account.id}
            counts={Object.fromEntries(
              cloud.accounts!.map(a => [a.id, ordersOn(cloud, a.id).length])
            )}
            onSelect={pickAccount}
            {...(setup === 'ready' && {
              onManage: (id: string) => {
                pickAccount(id);
                setOpen({ view: 'connect', cloud: cloud.provider.id, account: id });
              },
              onAdd: () => setOpen({ view: 'connect', cloud: cloud.provider.id }),
            })}
          />
          {!cloud.complete && (
            <p style={{ margin: '-14px 0 26px', fontSize: '12.5px', color: C.textMuted }}>
              You may not list the accounts on this cluster, so there can be more than these.
            </p>
          )}
        </>
      )}

      <section style={{ marginBottom: '26px' }}>
        <SectionHeading
          C={C}
          label={
            account
              ? `3. Request resources on ${cloud.provider.name}, ${account.label}`
              : `2. Request resources on ${cloud.provider.name}`
          }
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
            } else if (resource && account && isUsable(cloud, account)) {
              const count = ordersOn(cloud, account.id).filter(o => o.resource === resource).length;
              action = isPart
                ? 'Part of a VM Instance'
                : count
                ? `Order another (${count} so far)`
                : 'Order';
              onOpen = () => openForm(cloud, account.id, resource);
            } else if (resource && cloud.accounts) {
              const isConnected = !!account && account.state !== 'missing';
              action = isConnected ? 'Finish setting up' : 'Connect first';
              onOpen = () =>
                setOpen({ view: 'connect', cloud: cloud.provider.id, account: account?.id });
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
            {allAccounts.length > 1 && (
              <FilterSelect
                C={C}
                value={shownAccount}
                onChange={setShownAccount}
                label="Account"
                options={[{ value: '', label: 'All accounts' }, ...allAccounts]}
              />
            )}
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
    let on: Provider | undefined;
    let title = '';
    let subtitle: string | undefined;
    let content: React.ReactNode = null;

    if (open?.view === 'connect') {
      const target = clouds.find(c => c.provider.id === open.cloud)!;
      const { account: id } = open;
      on = target.provider;
      const shown = id === undefined ? null : target.accounts?.find(a => a.id === id);
      title = shown ? `${target.provider.name}: ${shown.label}` : target.provider.name;
      subtitle =
        shown && shown.state !== 'missing'
          ? 'Connection'
          : target.accounts?.length && !shown
          ? 'Add another account'
          : `Connect with your ${target.provider.key.called}`;
      content =
        shown === undefined ? (
          // One just saved is not in the list for a moment.
          <Loading C={C}>Looking for this account</Loading>
        ) : (
          <ConnectPanel
            key={`${open.cloud}/${id ?? '+'}`}
            C={C}
            cloud={target}
            account={shown}
            orders={id === undefined ? 0 : ordersOn(target, id).length}
            programs={programs}
            cluster={cluster}
            onSaved={saved => {
              refresh(accountKey(target.provider, saved));
              setPickedAccounts(before => ({ ...before, [open.cloud]: saved }));
              setOpen({ ...open, account: saved });
            }}
            onGone={() => {
              forgotten(accountKey(target.provider, id!));
              close();
            }}
          />
        );
    } else if (open?.view === 'new') {
      const target = clouds.find(c => c.provider.id === open.cloud)!;
      const resource = target.provider.resources.find(r => r.id === open.resource)!;
      const account = target.accounts?.find(a => a.id === open.account);
      on = target.provider;
      const draft = `${accountKey(target.provider, open.account)}/${open.resource}`;
      title = `Order: ${resource.name}`;
      subtitle = `${target.provider.name}, ${account?.label}`;
      content = target.source && account && drafts[draft] && (
        <OrderForm
          key={draft}
          C={C}
          provider={target.provider}
          account={account}
          resource={resource}
          modules={target.source}
          orders={ordersOn(target, account.id)}
          form={drafts[draft]}
          onChange={patch => setDrafts(d => ({ ...d, [draft]: { ...d[draft], ...patch } }))}
          onDone={key => {
            forgetDraft(draft);
            setOpen({ view: 'order', key });
          }}
          onOrderOther={id =>
            openForm(target, account.id, target.provider.resources.find(r => r.id === id)!)
          }
        />
      );
    } else if (open) {
      const order = orders.find(o => o.key === open.key);
      if (order) {
        seen.current = order.key;
      }
      const target = order && clouds.find(c => c.provider === order.provider)!;
      on = order?.provider;
      title = order ? (open.view === 'edit' ? `Change ${order.title}` : order.title) : 'Your order';
      subtitle = order && `${order.resource.name} on ${order.provider.name}, ${nameOf(order)}`;
      if (!order || !target) {
        // An order just placed is not in the watched list for a moment.
        content = <MissingOrder C={C} openKey={open.key} seen={seen.current} />;
      } else if (open.view === 'edit' && order.form) {
        const draft = order.key;
        content = (
          <OrderForm
            key={`edit ${draft}`}
            C={C}
            provider={order.provider}
            account={{ id: order.account, label: nameOf(order) }}
            resource={order.resource}
            modules={{ kind: 'GitRepository', name: '', path: '', namespace: order.namespace }}
            orders={ordersOn(target, order.account)}
            form={drafts[draft] ?? order.form}
            editing={order}
            onChanged={changed}
            onChange={patch =>
              setDrafts(d => ({ ...d, [draft]: { ...(d[draft] ?? order.form), ...patch } }))
            }
            onDone={key => {
              forgetDraft(draft);
              setOpen({ view: 'order', key });
            }}
            onOrderOther={id =>
              openForm(target, order.account, target.provider.resources.find(r => r.id === id)!)
            }
          />
        );
      } else {
        content = (
          <OrderPanel
            key={order.key}
            C={C}
            order={order}
            account={nameOf(order)}
            users={usersOf(order, orders)}
            connected={accountOf(order)?.state !== 'missing'}
            onChanged={changed}
            onEdit={() => setOpen({ view: 'edit', key: order.key })}
            onDeleted={close}
          />
        );
      }
    }
    return (
      <SidePanel
        C={C}
        open={!!open}
        icon={on && <CloudMark provider={on} />}
        title={title}
        subtitle={subtitle}
        onClose={close}
      >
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
