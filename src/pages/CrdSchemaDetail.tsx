/**
 * One custom resource contract, field by field.
 *
 * The page answers the question you actually have in front of an unfamiliar
 * CRD — what may I put in this manifest — so it opens on a copyable stub and a
 * searchable field tree rather than on the CRD object itself. Headlamp's own CRD
 * page shows the resource; this shows the schema inside it.
 *
 * Reached from the schema index at /evocloud/schema-catalog, keyed by the CRD's
 * name and one of its versions, because a version is the unit of contract — see
 * crdSchemas/model.ts.
 *
 * Renders two ways from one body. As a page it takes its subject from the route
 * and wraps itself in {@link EvoPage}; `embedded` drops that chrome and takes
 * the subject from props instead, so the index can show the same view in a side
 * panel without navigating away. The route stays registered either way — a
 * shared link has to keep working, and the panel has no URL of its own.
 */
import { K8s, Router } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import { Link as RouterLink, useHistory, useParams } from 'react-router-dom';
import { countFields, fieldsOf, manifestStub } from '../k8s/crdSchema';
import { jsonSchemaFileName, toJsonSchema, yamlModeline } from '../k8s/jsonSchema';
import {
  age,
  Chip,
  Code,
  CopyButton,
  EvoPage,
  FilterSelect,
  GhostButton,
  isForbidden,
  isNotFound,
  KeyValues,
  MONO,
  Mono,
  Notice,
  NUMERIC,
  Panel,
  SearchBox,
  usePalette,
} from '../ui/chrome';
import { download } from '../ui/listView';
import { revealSection } from '../ui/reveal';
import {
  apiVersionOf,
  buildBuiltinViews,
  buildSchemaViews,
  countTree,
  groupLabel,
  pruneFields,
  versionsOf,
} from './crdSchemas/model';
import { sourceDetails } from './crdSchemas/projects';
import { CRD_SCHEMAS_ROUTE, schemaURL } from './crdSchemas/routes';
import { runningVersionOf } from './crdSchemas/runningVersions';
import { SchemaTree } from './crdSchemas/SchemaTree';
import {
  useBuiltinResources,
  useBuiltinSchema,
  usePrograms,
  useProjects,
} from './crdSchemas/useBuiltins';

// Via the namespace, not `lib/lib/router` — see the note in ui/chrome.tsx.
const { createRouteURL } = Router;

const PRE: React.CSSProperties = {
  margin: 0,
  padding: '13px 14px',
  overflowX: 'auto',
  fontFamily: MONO,
  fontSize: '12px',
  lineHeight: 1.6,
  whiteSpace: 'pre',
};

export interface CrdSchemaDetailProps {
  /** Overrides the route's CRD name. Required when embedded. */
  name?: string;
  /** Overrides the route's version. Required when embedded. */
  version?: string;
  /** Render bare, for a side panel, instead of as a full page. */
  embedded?: boolean;
  /**
   * Where the version switcher goes when embedded. Without this the switcher
   * would navigate the page underneath the panel, which is the one thing the
   * panel exists to avoid.
   */
  onVersionChange?: (version: string) => void;
}

export default function CrdSchemaDetail({
  name: nameProp,
  version: versionProp,
  embedded = false,
  onVersionChange,
}: CrdSchemaDetailProps = {}) {
  const C = usePalette();
  const history = useHistory();
  const params = useParams<{ name: string; version: string }>();
  const name = nameProp ?? params.name ?? '';
  const version = versionProp ?? params.version ?? '';

  const [q, setQ] = React.useState('');
  const [openPaths, setOpenPaths] = React.useState<Record<string, boolean>>({});
  /** What a path with no entry in `openPaths` does — flipped by expand all. */
  const [expandedByDefault, setExpandedByDefault] = React.useState(false);
  const [showRaw, setShowRaw] = React.useState(false);
  const rawRef = React.useRef<HTMLDivElement | null>(null);

  // A single object rather than the whole list: the index may not have been
  // visited, and this page is routinely arrived at by a shared link.
  //
  // Read through `data` and `error`, not by index. The hook's result is typed as
  // a tuple but returned as a plain object with a `Symbol.iterator` bolted on,
  // so `[0]` type-checks and is undefined at runtime — it can be destructured or
  // read by name, and nothing else.
  const crdQuery = K8s.ResourceClasses.CustomResourceDefinition.useGet(name);
  const crd = crdQuery.data;
  const error = crdQuery.error;

  // No CRD by this name: it may be a kind the API server serves itself — Pod,
  // Deployment — which the catalog lists under the same `plural.group` ids.
  // Discovery is only read once the CRD lookup has come back empty.
  const builtinMode = !crd && isNotFound(error);
  const builtins = useBuiltinResources(builtinMode);

  const versions = React.useMemo(() => {
    const built = builtinMode
      ? buildBuiltinViews(builtins.resources, builtins.kubernetesVersion, new Set())
      : buildSchemaViews(crd ? [crd as any] : null);
    return versionsOf(built, name);
  }, [crd, name, builtinMode, builtins.resources, builtins.kubernetesVersion]);

  const selected = versions.find(v => v.version === version);

  // A built-in's schema is fetched now, for the version on screen.
  const builtinSchema = useBuiltinSchema(builtinMode && selected ? selected : null);
  const schema = React.useMemo(
    () =>
      selected?.builtin && builtinSchema.schema
        ? {
            ...selected,
            schema: builtinSchema.schema,
            fieldCount: countFields(builtinSchema.schema),
          }
        : selected,
    [selected, builtinSchema.schema]
  );
  // Built once per version on screen; Pod's runs to a few hundred kilobytes.
  const jsonSchemaFile = React.useMemo(() => {
    if (!schema?.schema) {
      return null;
    }
    const name = jsonSchemaFileName(schema.kind, schema.group, schema.version);
    return {
      name,
      modeline: yamlModeline(name),
      text: JSON.stringify(toJsonSchema(schema.schema, schema.kind, apiVersionOf(schema)), null, 2),
    };
  }, [schema]);
  // A CRD that records no version of its project: the one the catalog's heading
  // shows, which its other CRDs record or its running program gives.
  const unversioned = !!schema && !schema.projectVersion;
  const programs = usePrograms(unversioned);
  const projects = useProjects(unversioned);
  const running = React.useMemo(() => {
    if (!unversioned || !schema || !projects || !programs) {
      return null;
    }
    const recorded = projects.get(schema.project);
    if (recorded?.version) {
      return { version: recorded.version, from: `other ${schema.project} definitions` };
    }
    const groups = Array.from(new Set([...(recorded?.groups ?? []), schema.group]));
    const tags = recorded?.tags ?? [schema.tags];
    return runningVersionOf({ name: schema.project, groups, tags }, programs);
  }, [unversioned, schema, projects, programs]);
  const schemaLoading = !!selected?.builtin && builtinSchema.loading;
  const schemaError = selected?.builtin ? builtinSchema.error : null;

  const fields = React.useMemo(() => fieldsOf(schema?.schema), [schema?.schema]);
  const shown = React.useMemo(() => pruneFields(fields, q), [fields, q]);

  const searching = q.trim().length > 0;

  // A search opens what it finds, so a hit eight levels down is on screen
  // rather than behind eight chevrons. Leaving search puts the tree back the way
  // it was left, which is why the overrides are dropped on the way in and out.
  React.useEffect(() => setOpenPaths({}), [searching]);

  /**
   * Bring the raw schema into view when it is asked for.
   *
   * The button is in the header and the panel opens below the field tree, which
   * on anything the size of HTTPRoute is several screens down — so without this
   * the control appears to do nothing at all. Runs after the panel has mounted,
   * because `showRaw` is what renders it.
   */
  React.useEffect(() => {
    if (!showRaw || !rawRef.current) {
      return;
    }
    revealSection(rawRef.current);
  }, [showRaw]);

  const isOpen = (path: string) => openPaths[path] ?? (searching || expandedByDefault);
  const toggle = (path: string) =>
    setOpenPaths(s => ({ ...s, [path]: !(s[path] ?? (searching || expandedByDefault)) }));
  const setAll = (open: boolean) => {
    setExpandedByDefault(open);
    setOpenPaths({});
  };

  let body: React.ReactNode;
  if (!crd && !error) {
    body = <Notice C={C} busy title="Loading schema" />;
  } else if (isForbidden(error)) {
    body = (
      <Notice C={C} title="Not allowed to read this definition">
        Reading a schema needs get access on <Code>{name}</Code>.
      </Notice>
    );
  } else if (builtinMode && builtins.loading) {
    body = <Notice C={C} busy title="Loading schema" />;
  } else if ((error && !builtinMode) || versions.length === 0) {
    body = (
      <Notice C={C} title="No such definition on this cluster">
        Nothing is installed under <Code>{name}</Code>
        {builtinMode && builtins.error
          ? `, and the API server's kinds could not be read: ${builtins.error}`
          : '.'}
      </Notice>
    );
  } else if (!schema) {
    body = (
      <Notice C={C} title={`Version “${version}” is not one of this definition's versions`}>
        {versions.length > 0
          ? `It serves ${versions.map(v => v.version).join(', ')}.`
          : 'It declares no versions at all.'}
      </Notice>
    );
  } else {
    body = (
      <>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
            gap: '12px',
            marginBottom: '22px',
          }}
        >
          <Panel C={C} caption="Definition">
            <div style={{ padding: '13px 14px' }}>
              <KeyValues
                C={C}
                rows={[
                  { k: 'group', v: groupLabel(schema.group), color: C.textValue },
                  {
                    k: 'versions',
                    v: versions.map(v => `${v.version}${v.storage ? ' (storage)' : ''}`).join(', '),
                    color: C.textValue,
                  },
                  {
                    k: 'scope',
                    v: schema.namespaced ? 'Namespaced' : 'Cluster',
                    color: C.textValue,
                  },
                  { k: 'kubectl', v: schema.plural, color: C.textValue },
                  {
                    k: 'shortNames',
                    v: schema.shortNames.join(', ') || '—',
                    color: C.textValue,
                  },
                  { k: 'categories', v: schema.categories.join(', ') || '—', color: C.textValue },
                  // A built-in has no CRD object to date or to link to.
                  ...(schema.builtin
                    ? []
                    : [
                        { k: 'installed', v: age(schema.created), color: C.textValue },
                        {
                          k: 'resource',
                          v: (
                            <RouterLink
                              to={createRouteURL(
                                K8s.ResourceClasses.CustomResourceDefinition.detailsRoute,
                                { name: schema.crdName }
                              )}
                            >
                              {schema.crdName}
                            </RouterLink>
                          ),
                        },
                      ]),
                ]}
              />
            </div>
          </Panel>

          {/*
            Where the definition came from: the closest the cluster comes to the
            repository-and-commit line schemas.fluxoperator.dev shows. Read from
            the labels and annotations the installer left on the CRD, so a CRD
            applied by hand has little to say beyond its project.
          */}
          <Panel C={C} caption="Source">
            <div style={{ padding: '13px 14px' }}>
              <KeyValues
                C={C}
                rows={[
                  {
                    k: 'project',
                    v: schema.projectVersion
                      ? `${schema.project} ${schema.projectVersion}`
                      : running
                      ? `${schema.project} ${running.version}`
                      : schema.project,
                    color: C.textValue,
                  },
                  ...(running ? [{ k: 'version from', v: running.from, color: C.textValue }] : []),
                  {
                    k: 'installed by',
                    v: schema.source ?? 'Nothing on the definition says',
                    color: schema.source ? C.textValue : C.textDimmer,
                  },
                  ...sourceDetails(schema.tags).map(row => ({
                    k: row.k.toLowerCase(),
                    v: row.href ? (
                      <a href={row.href} target="_blank" rel="noopener noreferrer">
                        {row.v}
                      </a>
                    ) : (
                      row.v
                    ),
                    color: C.textValue,
                  })),
                ]}
              />
            </div>
          </Panel>

          {/*
            A stub rather than a full example. Everything below the first four
            lines is what the field tree is for, and a generated example would
            have to invent values the schema does not supply.
          */}
          <Panel
            C={C}
            caption="Manifest"
            right={
              <CopyButton
                C={C}
                value={manifestStub(schema.group, schema.version, schema.kind, schema.namespaced)}
                label={`the ${schema.kind} stub`}
              />
            }
          >
            <pre style={{ ...PRE, color: C.textValue }}>
              {manifestStub(schema.group, schema.version, schema.kind, schema.namespaced)}
            </pre>
          </Panel>

          {/*
            The schema as a file an editor can check YAML against while it is
            being written — what schemas.fluxoperator.dev publishes per kind,
            made here from the cluster's own copy so it matches what this
            cluster will accept.
          */}
          {jsonSchemaFile && (
            <Panel
              C={C}
              caption="Check your YAML while you type"
              right={
                <CopyButton
                  C={C}
                  value={jsonSchemaFile.text}
                  label={`the ${schema.kind} JSON Schema`}
                />
              }
            >
              <div style={{ padding: '13px 14px', display: 'grid', gap: '10px' }}>
                <div style={{ fontSize: '12.5px', color: C.textMuted, lineHeight: 1.55 }}>
                  Writing a {schema.kind} YAML file by hand? Your editor can underline typos and
                  fields that don&rsquo;t exist, before you apply it.
                </div>
                <div style={{ fontSize: '12.5px', color: C.textValue, lineHeight: 1.55 }}>
                  1. Download this file into the same folder as your YAML file.
                </div>
                <div>
                  <GhostButton
                    C={C}
                    onClick={() =>
                      download(jsonSchemaFile.name, jsonSchemaFile.text, 'application/json')
                    }
                    title={`Save ${jsonSchemaFile.name}`}
                  >
                    Download {jsonSchemaFile.name}
                  </GhostButton>
                </div>
                <div style={{ fontSize: '12.5px', color: C.textValue, lineHeight: 1.55 }}>
                  2. Paste this line at the very top of your YAML file.
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    background: C.surfaceSunken,
                    border: `1px solid ${C.border}`,
                    borderRadius: '6px',
                    padding: '6px 8px',
                    minWidth: 0,
                  }}
                >
                  {/* Wrapped, not scrolled: the whole line should be readable at once. */}
                  <code
                    style={{
                      flex: 1,
                      minWidth: 0,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-all',
                      fontFamily: MONO,
                      fontSize: '11.5px',
                      color: C.textValue,
                    }}
                  >
                    {jsonSchemaFile.modeline}
                  </code>
                  <CopyButton C={C} value={jsonSchemaFile.modeline} label="the line" />
                </div>
                <div style={{ fontSize: '11.5px', color: C.textDimmer, lineHeight: 1.5 }}>
                  Works in VS Code (with the YAML extension), Zed, and other editors that use the
                  YAML language server.
                </div>
              </div>
            </Panel>
          )}
        </div>

        <Panel
          C={C}
          caption="Fields"
          right={
            <span
              style={{
                ...NUMERIC,
                fontWeight: 500,
                letterSpacing: 0,
                textTransform: 'none',
                fontFamily: MONO,
              }}
            >
              {schemaLoading || schemaError
                ? ''
                : searching
                ? `${countTree(shown)} of ${schema.fieldCount} match`
                : `${schema.fieldCount} fields · type .path to search by path`}
            </span>
          }
        >
          {schemaLoading ? (
            <div style={{ padding: '14px' }}>
              <Notice C={C} busy title="Loading schema">
                Fetching the {apiVersionOf(schema)} OpenAPI document from the API server.
              </Notice>
            </div>
          ) : schemaError ? (
            <div style={{ padding: '14px' }}>
              <Notice C={C} title="Could not load this schema">
                {schemaError}
              </Notice>
            </div>
          ) : fields.length === 0 ? (
            <div style={{ padding: '20px 14px', fontSize: '12.5px', color: C.textMuted }}>
              This version publishes no structural schema, so the API server accepts any content
              under <Code>spec</Code>.
            </div>
          ) : shown.length === 0 ? (
            <div style={{ padding: '20px 14px', fontSize: '12.5px', color: C.textMuted }}>
              No field matches “{q}”.
            </div>
          ) : (
            <SchemaTree C={C} fields={shown} isOpen={isOpen} onToggle={toggle} />
          )}
        </Panel>

        {showRaw && (
          <div ref={rawRef} style={{ marginTop: '12px', scrollMarginTop: '12px' }}>
            <Panel
              C={C}
              caption="Raw schema"
              right={
                <CopyButton
                  C={C}
                  value={JSON.stringify(schema.schema ?? {}, null, 2)}
                  label={`the ${schema.kind} schema`}
                />
              }
            >
              <pre style={{ ...PRE, maxHeight: '520px', overflowY: 'auto', color: C.textValue }}>
                {JSON.stringify(schema.schema ?? {}, null, 2)}
              </pre>
            </Panel>
          </div>
        )}
      </>
    );
  }

  const actions = schema && (
    <>
      <SearchBox C={C} value={q} onChange={setQ} placeholder="Filter fields" />
      {versions.length > 1 && (
        <FilterSelect
          C={C}
          value={schema.version}
          onChange={v =>
            onVersionChange ? onVersionChange(v) : history.push(schemaURL(schema.crdName, v))
          }
          label="Schema version"
          options={versions.map(v => ({
            value: v.version,
            label: v.storage ? `${v.version} (storage)` : v.version,
          }))}
        />
      )}
      <GhostButton C={C} onClick={() => setAll(true)} title="Open every field">
        Expand all
      </GhostButton>
      <GhostButton C={C} onClick={() => setAll(false)} title="Close every field">
        Collapse all
      </GhostButton>
      <GhostButton
        C={C}
        onClick={() => setShowRaw(v => !v)}
        active={showRaw}
        title="The OpenAPI v3 schema as the cluster publishes it"
      >
        Raw schema
      </GhostButton>
    </>
  );

  const content = (
    <>
      {body}
      {/* Only reachable when a query hid everything; the tree above is the page. */}
      {schema && searching && shown.length === 0 && (
        <div style={{ marginTop: '12px', display: 'flex', gap: '8px', alignItems: 'center' }}>
          <Chip C={C}>tip</Chip>
          <span style={{ fontSize: '12px', color: C.textMuted }}>
            A leading dot searches paths only — <Code>.spec.</Code> lists everything under spec.
          </span>
        </div>
      )}
    </>
  );

  if (embedded) {
    return (
      <div className="evo-root" style={{ padding: '14px 16px 24px', color: C.text }}>
        {actions && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '8px',
              marginBottom: '14px',
            }}
          >
            {actions}
          </div>
        )}
        {content}
      </div>
    );
  }

  return (
    <EvoPage
      section="Schema Catalog"
      sectionRoute={CRD_SCHEMAS_ROUTE}
      title={schema?.kind ?? name}
      summary={
        schema ? (
          <>
            <Mono C={C}>{apiVersionOf(schema)}</Mono>
            {'  ·  '}
            {schema.namespaced ? 'Namespaced' : 'Cluster-scoped'}
            {'  ·  '}
            {schema.fieldCount} fields
            {schema.storage && '  ·  storage version'}
            {!schema.served && '  ·  not served'}
          </>
        ) : (
          name
        )
      }
      actions={actions}
    >
      {content}
    </EvoPage>
  );
}
