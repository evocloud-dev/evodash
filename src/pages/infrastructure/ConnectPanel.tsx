/**
 * Connecting an account at a cloud: how to get a key, checking it with the
 * provider, and saving it. Once saved a key can be replaced or taken away, never
 * looked at.
 */
import React from 'react';
import { accountId, secretOf } from '../../clouds/form';
import { KeyField, KeyRefused } from '../../clouds/types';
import {
  Account,
  addModules,
  forgetKey,
  nameProblem,
  renameAccount,
  REPOSITORY_URL,
  saveKey,
  settingsOf,
  twinOf,
} from '../../k8s/cloudKeys';
import { EvoCloudPalette } from '../../palette';
import { Code, KeyValues, Loading } from '../../ui/chrome';
import { explain, MainButton, Note, SideButton } from '../selfCheckout/parts';
import { controlStyle, Input, Labelled, Select } from './inputs';
import { InstallGuide } from './InstallGuide';
import { FOLDED, START, useGuide } from './keyGuide';
import { KeySteps } from './KeySteps';
import { Programs } from './useCloudSetup';
import { Cloud } from './useInfrastructure';
import { useMay } from './useMay';

type Values = Record<string, string>;

export function ConnectPanel({
  C,
  cloud,
  account,
  orders,
  programs,
  cluster,
  onSaved,
  onGone,
}: {
  C: EvoCloudPalette;
  cloud: Cloud;
  /** Null to add one. */
  account: Account | null;
  /** How much was ordered on this account. */
  orders: number;
  programs: Programs;
  /** This cluster's name. */
  cluster: string;
  /** The id of the account whose key or name was saved. */
  onSaved: (id: string) => void;
  onGone: () => void;
}) {
  const { provider, source, home } = cloud;
  const { called } = provider.key;
  const isConnected = !!account && account.state !== 'missing';
  const [replacing, setReplacing] = React.useState(false);
  const mayWrite = useMay(isConnected ? 'patch' : 'create', home, 'secrets');

  if (!cloud.accounts) {
    return <Loading C={C}>Checking whether {provider.name} is connected</Loading>;
  }

  if (!isConnected && cloud.needsFlux && programs.setup) {
    return (
      <div style={{ display: 'grid', gap: '16px' }}>
        <InstallGuide C={C} programs={programs} cluster={cluster} />
        <p style={{ margin: 0, fontSize: '13px', lineHeight: 1.6, color: C.textMuted }}>
          After that, this panel shows how to get your {called}. Do not make one yet: it could not
          be saved.
        </p>
      </div>
    );
  }

  if (!isConnected || replacing) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        {cloud.obstacle && (
          <Note C={C} bad>
            {provider.name} cannot be connected on this cluster yet: {cloud.obstacle}. An admin has
            to set that up first, so do not make a key for it yet.
          </Note>
        )}
        {mayWrite === false && !cloud.obstacle && (
          <Note C={C}>
            You may not save keys on this cluster, so ask an admin to connect {provider.name}.
          </Note>
        )}
        {account && orders > 0 && (
          <Note C={C}>
            You have things on “{account.label}”. The {replacing && 'new '}
            {called} has to be for the same account or project, or EvoCloud loses track of them.
          </Note>
        )}
        {!account && cloud.accounts.length > 0 && (
          <Note C={C}>
            First go to the other account or project at {provider.name}. The links below open the
            one your browser is signed in to.
          </Note>
        )}
        <KeyForm
          C={C}
          cloud={cloud}
          account={account}
          key={String(replacing)}
          replacing={replacing}
          locked={orders > 0}
          disabled={mayWrite === false || !!cloud.obstacle}
          onSaved={id => {
            setReplacing(false);
            onSaved(id);
          }}
        />
        {replacing && (
          <SideButton C={C} onClick={() => setReplacing(false)}>
            Keep the one there is
          </SideButton>
        )}
      </div>
    );
  }

  const settings = provider.key.fields
    .filter(field => account.settings[field.key])
    .map(field => ({
      k: field.label,
      v:
        field.choices?.find(c => c.value === account.settings[field.key])?.label ??
        account.settings[field.key],
    }));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <KeyValues
        C={C}
        rows={[
          { k: 'Name', v: account.label },
          ...(account.account ? [{ k: 'Belongs to', v: account.account }] : []),
          ...settings,
          {
            k: 'Checked',
            v:
              account.state === 'unknown'
                ? 'You may not see this'
                : account.checked
                ? `${provider.name} accepted it on ${new Date(account.checked).toLocaleString()}`
                : 'Never, so it may not work',
          },
          { k: 'Kept in', v: `Secret ${secretOf(provider, account.id)}, namespace ${home}` },
        ]}
      />
      <Modules C={C} cloud={cloud} />
      {account.state === 'connected' && mayWrite && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
          <Rename C={C} cloud={cloud} account={account} onSaved={() => onSaved(account.id)} />
          <SideButton C={C} onClick={() => setReplacing(true)}>
            Replace the {called}
          </SideButton>
          <Disconnect C={C} cloud={cloud} account={account} orders={orders} onGone={onGone} />
        </div>
      )}
      {source && !source.problem && (
        <p style={{ margin: 0, fontSize: '12.5px', lineHeight: 1.5, color: C.textMuted }}>
          The {called} itself is never shown here again.
        </p>
      )}
    </div>
  );
}

function KeyForm({
  C,
  cloud,
  account,
  replacing,
  locked,
  disabled,
  onSaved,
}: {
  C: EvoCloudPalette;
  cloud: Cloud;
  /** Null for a new one. */
  account: Account | null;
  /** There is a key already. */
  replacing: boolean;
  /** Things exist already, so the region cannot change. */
  locked: boolean;
  disabled: boolean;
  onSaved: (id: string) => void;
}) {
  const { provider, source, home } = cloud;
  const { called, fields, steps } = provider.key;
  const { guide, move, forget } = useGuide(
    `${provider.id} ${account?.id ?? '+'} ${replacing}`,
    replacing ? FOLDED : START
  );
  const [values, setValues] = React.useState<Values>(() => ({
    ...Object.fromEntries(fields.map(f => [f.key, ''])),
    ...account?.settings,
  }));
  const others = (cloud.accounts ?? []).filter(a => a.id !== account?.id);
  // With only one there is nothing to tell it apart from.
  const needsName = !account && others.length > 0;
  const [name, setName] = React.useState('');
  const badName =
    nameProblem(name, others) ??
    (needsName && !name.trim() ? 'Give it a name, to tell your accounts apart.' : null);
  // The first has the Secret the modules' guide names. Not when that may be taken.
  const id =
    account?.id ??
    (cloud.complete && others.every(a => a.id)
      ? ''
      : accountId(
          name,
          others.map(a => a.id)
        ));
  const [left, setLeft] = React.useState<Record<string, boolean>>({});
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  /** The step that puts the error right, from 0. */
  const [redo, setRedo] = React.useState<number | null>(null);
  /** Why the provider could not be asked. The key may still be fine. */
  const [unchecked, setUnchecked] = React.useState<string | null>(null);
  const root = React.useRef<HTMLFormElement>(null);
  /** Counts the times a step was asked for, to go there once it shows. */
  const [showing, setShowing] = React.useState(0);
  React.useEffect(() => {
    if (showing) {
      root.current?.querySelector<HTMLElement>('[data-step][aria-expanded="true"]')?.focus();
    }
  }, [showing]);

  const set = (key: string, value: string) => {
    setValues(before => ({ ...before, [key]: value }));
    setError(null);
    setRedo(null);
    setUnchecked(null);
  };

  const isFilled = fields.every(f => f.choices || !f.problem(values[f.key]));
  React.useEffect(() => {
    if (isFilled) {
      move({ type: 'filled', steps: steps.length });
    }
  }, [isFilled, move, steps.length]);

  const save = async (check: { account: string | null } | null) => {
    setBusy('Saving');
    try {
      // The modules first: without them the key would be of no use here.
      if (!source) {
        await addModules(home);
      }
      await saveKey(provider, home, values, check, { id, name, isNew: !account });
      forget();
      onSaved(id);
    } catch (err: any) {
      setError(
        err?.status === 409
          ? 'An account was just saved under this name by somebody else. Close this, look at the list, and try again.'
          : err?.status === 404
          ? `This could not be saved: the cluster has no namespace "${home}", or no Flux to fetch EvoCloud’s modules with. An admin has to set that up first.`
          : explain(err)
      );
      setBusy(null);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLeft({ name: true, ...Object.fromEntries(fields.map(f => [f.key, true])) });
    if (!account && badName) {
      root.current?.querySelector<HTMLElement>('#key-name')?.focus();
      return;
    }
    const wrong = fields.find(f => f.problem(values[f.key]));
    if (wrong) {
      root.current?.querySelector<HTMLElement>(`[id="key-${wrong.key}"]`)?.focus();
      return;
    }
    setError(null);
    setRedo(null);
    setUnchecked(null);
    setBusy(`Asking ${provider.name}`);
    let owner: string | null;
    try {
      const trimmed = Object.fromEntries(
        Object.entries(values).map(([key, value]) => [key, value.trim()])
      );
      owner = await provider.key.check(trimmed);
    } catch (err: any) {
      setBusy(null);
      if (err instanceof KeyRefused) {
        setError(err.message);
        setRedo(err.step - 1);
      } else if (!window.crypto?.subtle) {
        setUnchecked('Your browser only allows this check on an https address.');
      } else if (err instanceof TypeError) {
        // All a browser says when a request got no answer.
        setUnchecked('It did not answer. Your network may block it.');
      } else {
        setUnchecked(err?.message ?? String(err));
      }
      return;
    }
    if (locked && account?.account && owner && owner !== account.account) {
      setBusy(null);
      setError(`This ${called} is for ${owner}, but what you ordered is in ${account.account}.`);
      return;
    }
    const twin = twinOf(others, owner, settingsOf(provider, values));
    if (twin) {
      setBusy(null);
      setError(`This ${called} is for ${owner}, which you have already as “${twin.label}”.`);
      return;
    }
    await save({ account: owner });
  };

  return (
    <form
      ref={root}
      onSubmit={submit}
      noValidate
      style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
    >
      {!account && (
        <Labelled
          C={C}
          id="key-name"
          label="What do you call this account?"
          optional={!needsName}
          hint="Such as Personal, Work, or the name of a client. You can change it later."
          problem={left.name ? badName : null}
        >
          <Input
            C={C}
            id="key-name"
            value={name}
            bad={!!left.name && !!badName}
            disabled={disabled}
            onChange={setName}
            onBlur={() => name && setLeft(l => ({ ...l, name: true }))}
          />
        </Labelled>
      )}
      <KeySteps C={C} provider={provider} guide={guide} move={move} />
      {fields.map(field => (
        <KeyInput
          key={field.key}
          C={C}
          field={field}
          value={values[field.key]}
          disabled={disabled || (locked && !!field.choices && !!account?.settings[field.key])}
          problem={left[field.key] ? field.problem(values[field.key]) : null}
          onChange={value => set(field.key, value)}
          onLeave={() => values[field.key] && setLeft(l => ({ ...l, [field.key]: true }))}
        />
      ))}
      {error && (
        <Note C={C} bad>
          {error}
          {redo !== null && (
            <div style={{ marginTop: '6px' }}>
              <SideButton
                C={C}
                onClick={() => {
                  move({ type: 'redo', step: redo });
                  setShowing(n => n + 1);
                }}
              >
                Show me step {redo + 1}: {steps[redo].title}
              </SideButton>
            </div>
          )}
        </Note>
      )}
      {unchecked && (
        <Note C={C}>
          {provider.name} could not be asked whether this {called} works. {unchecked}
          <div style={{ marginTop: '8px' }}>
            <SideButton C={C} onClick={() => save(null)}>
              Save it without checking
            </SideButton>
          </div>
        </Note>
      )}
      <div>
        <MainButton C={C} busy={!!busy} disabled={disabled}>
          {busy ?? 'Check and connect'}
        </MainButton>
      </div>
      <p style={{ margin: 0, fontSize: '12px', lineHeight: 1.5, color: C.textDim }}>
        Your browser checks it with {provider.name}. It is then kept on this cluster, in the Secret{' '}
        <Code>{secretOf(provider, id)}</Code> in <Code>{home}</Code>, and never shown here again.
        Connecting costs nothing and creates nothing at {provider.name}.
      </p>
    </form>
  );
}

function KeyInput({
  C,
  field,
  value,
  disabled,
  problem,
  onChange,
  onLeave,
}: {
  C: EvoCloudPalette;
  field: KeyField;
  value: string;
  disabled: boolean;
  problem: string | null;
  onChange: (value: string) => void;
  onLeave: () => void;
}) {
  const id = `key-${field.key}`;
  let control: React.ReactNode;
  if (field.choices) {
    control = (
      <Select
        C={C}
        id={id}
        value={value}
        bad={!!problem}
        disabled={disabled}
        choices={[{ value: '', label: 'Pick one', disabled: true }, ...field.choices]}
        onChange={onChange}
      />
    );
  } else if (field.file) {
    control = (
      <>
        <input
          type="file"
          accept=".json,application/json"
          disabled={disabled}
          aria-label={`Pick the ${field.label.toLowerCase()}`}
          onChange={async e => {
            const file = e.target.files?.[0];
            if (file) {
              onChange(await file.text());
            }
          }}
          style={{ fontFamily: 'inherit', fontSize: '12.5px', color: C.textMuted }}
        />
        <textarea
          id={id}
          value={value}
          disabled={disabled}
          rows={4}
          placeholder="Or paste it here"
          autoComplete="off"
          spellCheck={false}
          onChange={e => onChange(e.target.value)}
          onBlur={onLeave}
          aria-invalid={!!problem}
          aria-describedby={`${id}-note`}
          style={{
            ...controlStyle(C, !!problem),
            padding: '9px 11px',
            resize: 'vertical',
            fontFamily: 'monospace',
            fontSize: '12px',
            // Not to be read over somebody's shoulder, or in a screenshot.
            ...({ WebkitTextSecurity: 'disc' } as React.CSSProperties),
          }}
        />
      </>
    );
  } else {
    control = (
      <Input
        C={C}
        id={id}
        type={field.secret ? 'password' : 'text'}
        // "off" is ignored for passwords; this keeps saved ones from being filled in.
        autoComplete={field.secret ? 'new-password' : 'off'}
        value={value}
        bad={!!problem}
        disabled={disabled}
        placeholder={field.placeholder}
        onChange={onChange}
        onBlur={onLeave}
      />
    );
  }
  return (
    <Labelled C={C} id={id} label={field.label} hint={field.hint} problem={problem}>
      {control}
    </Labelled>
  );
}

/** EvoCloud's modules, which do the work once a cloud is connected. */
function Modules({ C, cloud }: { C: EvoCloudPalette; cloud: Cloud }) {
  const { provider, source, home } = cloud;
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  if (source && !source.problem) {
    return null;
  }
  if (source) {
    return (
      <Note C={C} bad>
        EvoCloud’s modules for {provider.name} could not be fetched, so nothing can be ordered yet.
        Flux says: {source.problem}
      </Note>
    );
  }
  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      await addModules(home);
    } catch (err: any) {
      setBusy(false);
      setError(
        err?.status === 404
          ? 'This cluster has no Flux that can fetch them. An admin has to install it first.'
          : explain(err)
      );
    }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <Note C={C}>
        One component is missing — EvoCloud’s Terraform modules, which provision resources on{' '}
        {provider.name}. These modules are available at <Code>{REPOSITORY_URL}</Code>.
      </Note>
      {error && (
        <Note C={C} bad>
          {error}
        </Note>
      )}
      <div>
        <MainButton C={C} busy={busy} onClick={add}>
          {busy ? 'Adding' : 'Add the modules'}
        </MainButton>
      </div>
    </div>
  );
}

/** What an account is called on screen. */
function Rename({
  C,
  cloud,
  account,
  onSaved,
}: {
  C: EvoCloudPalette;
  cloud: Cloud;
  account: Account;
  onSaved: () => void;
}) {
  const [name, setName] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  if (name === null) {
    return (
      <SideButton C={C} onClick={() => setName(account.named ? account.label : '')}>
        {account.named ? 'Rename it' : 'Give it a name'}
      </SideButton>
    );
  }
  const problem = nameProblem(
    name,
    cloud.accounts!.filter(a => a.id !== account.id)
  );
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problem || !name.trim()) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await renameAccount(cloud.provider, cloud.home, account.id, name);
      setName(null);
      onSaved();
    } catch (err) {
      setError(explain(err));
    }
    setBusy(false);
  };
  return (
    <form
      onSubmit={save}
      style={{ flexBasis: '100%', display: 'flex', flexDirection: 'column', gap: '10px' }}
    >
      <Labelled
        C={C}
        id="account-name"
        label="Name"
        hint="Only what it is called here. Nothing changes for what you ordered."
        problem={problem ?? error}
      >
        <Input C={C} id="account-name" value={name} bad={!!problem} onChange={setName} />
      </Labelled>
      <div style={{ display: 'flex', gap: '10px' }}>
        <MainButton C={C} busy={busy} disabled={!name.trim() || !!problem}>
          {busy ? 'Saving' : 'Save the name'}
        </MainButton>
        <SideButton C={C} onClick={() => setName(null)}>
          Leave it
        </SideButton>
      </div>
    </form>
  );
}

function Disconnect({
  C,
  cloud,
  account,
  orders,
  onGone,
}: {
  C: EvoCloudPalette;
  cloud: Cloud;
  account: Account;
  orders: number;
  onGone: () => void;
}) {
  const { provider, home } = cloud;
  const [asking, setAsking] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  if (orders > 0) {
    return (
      <p
        style={{
          flexBasis: '100%',
          margin: 0,
          fontSize: '12.5px',
          lineHeight: 1.5,
          color: C.textMuted,
        }}
      >
        To disconnect “{account.label}”, first delete what you ordered on it ({orders}). Without the{' '}
        {provider.key.called}, EvoCloud could not delete those any more, and they would keep costing
        money.
      </p>
    );
  }
  if (!asking) {
    return (
      <SideButton C={C} does="delete" onClick={() => setAsking(true)}>
        Disconnect “{account.label}”
      </SideButton>
    );
  }
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await forgetKey(provider, home, account.id);
      onGone();
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  };
  return (
    <div style={{ flexBasis: '100%', display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <Note C={C}>
        This deletes the {provider.key.called} from the cluster. It keeps working at {provider.name}{' '}
        until you delete it.
      </Note>
      {error && (
        <Note C={C} bad>
          {error}
        </Note>
      )}
      <div style={{ display: 'flex', gap: '10px' }}>
        <MainButton C={C} busy={busy} onClick={go}>
          {busy ? 'Disconnecting' : 'Disconnect'}
        </MainButton>
        <SideButton C={C} onClick={() => setAsking(false)}>
          Cancel
        </SideButton>
      </div>
    </div>
  );
}
