/**
 * EvoCloud Overview — what this cluster looks like through the plugin's eyes.
 *
 * Deliberately not a dashboard of Kubernetes health: Headlamp already has one,
 * and a second set of pod counts would be a worse copy of it. This answers the
 * question the plugin is for — what is published here, and what contracts do
 * the custom resources declare — and hands you to the page that goes deeper.
 *
 * Reads the same queries the section pages do rather than a summary endpoint,
 * because there is no such endpoint and because Headlamp watches these lists
 * over one websocket: opening Overview first makes the pages behind it warm
 * rather than costing a second fetch.
 *
 * {@link SECTIONS} is the extension point. A future section is a new entry
 * there plus its route in index.tsx — this file needs no other edit, which is
 * the whole reason the cards are generated from data instead of written out.
 *
 * Two of those sections are conditional. Every cluster has custom resources and
 * something that publishes an app, so those cards always apply; KubeVela may
 * genuinely not be installed, and advertising two pages that can only report
 * nothing would make the Overview a worse account of the cluster rather than a
 * fuller one. They appear when the Application CRD answers, and not otherwise.
 *
 * Tiles carry a ring where a real proportion exists and only there — see the
 * note on `Stat.ratio` in ui/chrome.tsx for why a grand total does not get one.
 */
import { K8s, Router } from '@kinvolk/headlamp-plugin/lib';
import { useCluster } from '@kinvolk/headlamp-plugin/lib/k8s';
import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { appsFromAnnotations, HTTPRoute, HTTPRouteLike } from '../k8s/annotatedApps';
import { cveTotals, FrameworkScore, scanTotals, scoreAllFrameworks } from '../k8s/kubescape';
import { addonOf, appHealth, Application, componentsOf } from '../k8s/kubevela';
import { AppEndpoint, IngressLike, LegacyPublishedApp } from '../k8s/publishedApp';
import { EvoCloudPalette } from '../palette';
import {
  allNotFound,
  Chip,
  EvoPage,
  firstRealError,
  isForbidden,
  isNotFound,
  ListQuery,
  Notice,
  Panel,
  queryError,
  Spinner,
  Stat,
  StatGrid,
  usePalette,
} from '../ui/chrome';
import { buildAppViews, groupsOf as appGroupsOf } from './appEndpoints/model';
import { COMPLIANCE_POLICIES_ROUTE, useKyverno } from './compliance/useKyverno';
import {
  COMPLIANCE_ROUTE,
  cveStats,
  scoreColor,
  useScanResults,
} from './compliance/useScanResults';
import { buildSchemaViews, groupsOf as schemaGroupsOf } from './crdSchemas/model';
import { CRD_SCHEMAS_ROUTE } from './crdSchemas/routes';
import { BarChart, Slice, SourceRow, SourceTable, StackedBar } from './overview/Charts';

// Via the namespace, not `lib/lib/router` — see the note in ui/chrome.tsx.
const { createRouteURL } = Router;

/** Route name of the catalog, kept beside the one it is paired with. */
const APP_ENDPOINTS_ROUTE = 'evocloud-app-endpoints';

/** The two KubeVela sections, named here for the same reason. */
const VELA_APPS_ROUTE = 'evocloud-vela-applications';
const VELA_ADDONS_ROUTE = 'evocloud-vela-addons';

/** A section of the plugin, as the Overview advertises it. */
interface SectionCard {
  /** Route name registered in index.tsx. */
  route: string;
  title: string;
  /** One line: what the page answers, not what it contains. */
  blurb: string;
  /** Live count, or null while it cannot be known. */
  count: number | null;
  /** What the count counts, singular. Pluralised with a bare "s". */
  unit: string;
  /** The plural, for a unit a bare "s" gets wrong. */
  plural?: string;
  /** Second line of detail — a breakdown, a caveat. */
  detail?: React.ReactNode;
}

/**
 * One bar per framework, its length and colour the score.
 *
 * Not the shared BarChart: that one reads each bar as a share of the whole,
 * which a set of independent percentages is not.
 */
function FrameworkBars({ C, scores }: { C: EvoCloudPalette; scores: FrameworkScore[] }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {scores.map(fs => {
        const score = Math.round(fs.score);
        const color = scoreColor(C, fs.score);
        return (
          <div
            key={fs.framework.name}
            title={`${fs.framework.label} — ${score}% · ${fs.failingControls} failing controls`}
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 150px) 1fr 40px',
              alignItems: 'center',
              gap: '10px',
              fontSize: '12.5px',
            }}
          >
            <span style={{ color: C.textMuted, whiteSpace: 'nowrap', overflow: 'hidden' }}>
              {fs.framework.label}
            </span>
            <div
              style={{
                height: '8px',
                borderRadius: '4px',
                background: C.surfaceSunken,
                overflow: 'hidden',
              }}
            >
              <div style={{ width: `${score}%`, height: '100%', background: color }} />
            </div>
            <span
              style={{
                textAlign: 'right',
                fontWeight: 700,
                fontVariantNumeric: 'tabular-nums',
                color,
              }}
            >
              {score}%
            </span>
          </div>
        );
      })}
    </div>
  );
}

export default function Overview() {
  const C = usePalette();

  // The same four lists App Endpoints reads. Any of them may 404 — an absent
  // CRD, a cluster with no Gateway API — which means "none of those" and not a
  // failure; see the error handling below.
  const appQuery = AppEndpoint.useList();
  const legacyQuery = LegacyPublishedApp.useList();
  const ingressQuery = K8s.ResourceClasses.Ingress.useList();
  const routeQuery = HTTPRoute.useList();
  const crdQuery = K8s.ResourceClasses.CustomResourceDefinition.useList();

  // KubeVela, which unlike the rest may simply not be installed. A 404 here is
  // an answer, not a failure, and it is what decides whether the two KubeVela
  // sections are advertised at all.
  const velaQuery = Application.useList() as unknown as ListQuery;

  const ingresses = React.useMemo(
    () =>
      (ingressQuery.items ?? []).map((i: any) => ({
        metadata: i.metadata,
        spec: i.jsonData?.spec ?? i.spec,
      })) as IngressLike[],
    [ingressQuery.items]
  );

  const httpRoutes = React.useMemo(
    () =>
      (routeQuery.items ?? []).map((r: any) => ({
        metadata: r.metadata,
        spec: r.jsonData?.spec ?? r.spec,
      })) as HTTPRouteLike[],
    [routeQuery.items]
  );

  const annotated = React.useMemo(
    () => appsFromAnnotations(ingresses, httpRoutes),
    [ingresses, httpRoutes]
  );

  const resources = React.useMemo(
    () => [...(appQuery.items ?? []), ...(legacyQuery.items ?? [])],
    [appQuery.items, legacyQuery.items]
  );

  const apps = React.useMemo(
    () => buildAppViews(resources, ingresses, annotated),
    [resources, ingresses, annotated]
  );

  const schemas = React.useMemo(() => buildSchemaViews(crdQuery.items), [crdQuery.items]);

  /** Counts the two KubeVela tiles and cards need, off the one list. */
  const vela = React.useMemo(() => {
    let running = 0;
    let addons = 0;
    let components = 0;

    for (const item of velaQuery.items ?? []) {
      const json = (item as any).jsonData ?? item;
      if (appHealth(json).state === 'ready') {
        running += 1;
      }
      if (addonOf(json)) {
        addons += 1;
      }
      components += componentsOf(json).length;
    }

    return { total: (velaQuery.items ?? []).length, running, addons, components };
  }, [velaQuery.items]);

  /**
   * Whether KubeVela is here at all.
   *
   * Held off until the query has settled: an unanswered list and an empty one
   * are both zero, and letting the tiles appear on the first would flash two
   * sections that are about to be withdrawn.
   */
  const velaInstalled = !velaQuery.isLoading && !isNotFound(queryError(velaQuery));

  // Kubescape's scan results — shared with the Compliance page and cached, as
  // they take seconds to read. The rest of the Overview never waits on them:
  // compliance tiles join once scores exist, and nothing is shown for it at all
  // on a cluster without Kubescape.
  const cluster = useCluster() ?? '';
  const scan = useScanResults(cluster);
  const kubescapeInstalled = scan.phase !== 'not-installed';
  const scanned = scan.phase === 'ready' ? scan.snapshot?.resources ?? [] : [];
  const frameworkScores = React.useMemo(
    () => (scanned.length ? scoreAllFrameworks(scanned) : []),
    [scanned]
  );
  const compliance = React.useMemo(() => scanTotals(scanned), [scanned]);

  // Kyverno, behind the Compliance Policies page. Its lists are watched like
  // the rest, so unlike the scans above there is nothing to wait for.
  const kyverno = useKyverno();
  const kyvernoInstalled = kyverno.phase !== 'loading' && kyverno.phase !== 'not-installed';
  const kyvernoDeclared = kyverno.posture.policies.filter(p => p.kind);
  const kyvernoPolicies = kyvernoDeclared.length;
  const kyvernoEnforcing = kyvernoDeclared.filter(
    p => p.action === 'Enforce' || p.action === 'Mixed'
  ).length;
  const weakest = frameworkScores.reduce<FrameworkScore | null>(
    (low, fs) => (!low || fs.score < low.score ? fs : low),
    null
  );

  const appQueries = [appQuery, legacyQuery, ingressQuery, routeQuery];
  const loading =
    [...appQueries, crdQuery].some(q => q.isLoading) && apps.length === 0 && schemas.length === 0;
  // KubeVela joins the error list but not the loading one: a 404 from it is
  // handled above, and anything else it reports is a genuine problem worth
  // showing — but the page must not wait on a CRD that may not exist.
  const error = firstRealError([...appQueries, crdQuery, velaQuery]);

  const byResource = apps.filter(a => a.source === 'Resource').length;
  const byAnnotation = apps.length - byResource;
  const unreachable = apps.filter(a => !a.link.url).length;
  const reachable = apps.length - unreachable;
  const restricted = apps.filter(a => a.restricted).length;
  const namespaced = schemas.filter(s => s.namespaced).length;

  /**
   * Schemas per API group, largest first.
   *
   * Tailed off past the eighth: a cluster with Gateway API and a service mesh
   * runs to twenty-odd groups, and the long tail of one-schema groups tells you
   * nothing a single "Other" row does not.
   */
  const schemasByGroup: Slice[] = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const schema of schemas) {
      counts.set(schema.group, (counts.get(schema.group) ?? 0) + 1);
    }

    const sorted = [...counts]
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));

    const TOP = 8;
    if (sorted.length <= TOP + 1) {
      return sorted;
    }
    const tail = sorted.slice(TOP).reduce((n, g) => n + g.value, 0);
    return [
      ...sorted.slice(0, TOP),
      { label: `Other (${sorted.length - TOP} groups)`, value: tail },
    ];
  }, [schemas]);

  // Fixed order, so a source dropping to zero never repaints the others.
  const sourceRows: SourceRow[] = React.useMemo(() => {
    const rowOf = (label: string, list: typeof apps): SourceRow => ({
      label,
      apps: list.length,
      reachable: list.filter(a => a.link.url).length,
      restricted: list.filter(a => a.restricted).length,
    });
    return (['Resource', 'Ingress', 'HTTPRoute'] as const).map(source =>
      rowOf(
        source,
        apps.filter(a => a.source === source)
      )
    );
  }, [apps]);
  const sourceTotal: SourceRow = React.useMemo(
    () => ({
      label: 'Total',
      apps: apps.length,
      reachable: apps.filter(a => a.link.url).length,
      restricted: apps.filter(a => a.restricted).length,
    }),
    [apps]
  );
  const bySource: Slice[] = sourceRows.map(r => ({ label: r.label, value: r.apps }));

  // One filled segment is a stat tile with extra ink, and one bar is not a bar
  // chart — below two categories each figure is dropped rather than drawn.
  const sourcesUsed = bySource.filter(s => s.value > 0).length;

  const appGroups = appGroupsOf(apps).length;
  const appNamespaces = new Set(apps.map(a => a.ns)).size;
  const apiGroups = schemaGroupsOf(schemas).length;

  // Every list 404ing is a cluster with nowhere for apps to come from, which is
  // worth saying once here rather than as four empty tiles.
  const noAppSources = allNotFound(appQueries);

  const stats: Stat[] = [
    {
      label: 'Applications',
      value: apps.length,
      sub: `${reachable} reachable`,
      route: APP_ENDPOINTS_ROUTE,
      ratio: { value: reachable, total: apps.length, of: 'reachable' },
    },
    {
      label: 'HTTP routes',
      value: byAnnotation,
      sub: 'Ingress · HTTPRoute',
      tone: byAnnotation > 0 ? C.brand : undefined,
      ratio: { value: byAnnotation, total: apps.length, of: 'HTTP routes' },
    },
    {
      label: 'External URL',
      value: byResource,
      sub: 'AppEndpoint',
      tone: byResource > 0 ? C.brand : undefined,
      ratio: { value: byResource, total: apps.length, of: 'external URL' },
    },
    {
      label: 'Internal URL',
      value: restricted,
      sub: restricted === 1 ? '1 of ' + apps.length : `${restricted} of ${apps.length}`,
      tone: restricted > 0 ? C.gold : undefined,
      ratio: { value: restricted, total: apps.length, of: 'internal URL' },
    },
    {
      label: 'Unreachable URL',
      value: unreachable,
      sub: 'published, no working URL',
      tone: unreachable > 0 ? C.danger : C.healthy,
      ratio: { value: unreachable, total: apps.length, of: 'unreachable URL' },
    },
    {
      label: 'Schema catalog',
      value: schemas.length,
      // One figure, not two: the tile is narrower than it was now that it
      // carries a ring, and the group count is already on the card below and in
      // the chart beside it.
      sub: `${namespaced} namespaced`,
      route: CRD_SCHEMAS_ROUTE,
      ratio: { value: namespaced, total: schemas.length, of: 'namespaced' },
    },
  ];

  if (velaInstalled) {
    stats.push(
      {
        label: 'Self managed apps',
        value: vela.total,
        sub: `${vela.running} running`,
        route: VELA_APPS_ROUTE,
        tone: vela.total > 0 && vela.running === vela.total ? C.healthy : undefined,
        ratio: { value: vela.running, total: vela.total, of: 'running' },
      },
      {
        label: 'Platform addons',
        value: vela.addons,
        // Of the KubeVela applications, not of the catalog: the Overview holds
        // to the cluster and does not reach out to a registry to fill a tile.
        sub: `of ${vela.total} ${vela.total === 1 ? 'application' : 'applications'}`,
        route: VELA_ADDONS_ROUTE,
        ratio: { value: vela.addons, total: vela.total, of: 'installed by an addon' },
      }
    );
  }

  if (weakest) {
    const score = Math.round(weakest.score);
    stats.push(
      {
        // The weakest framework rather than an average: averaging NSA with CIS
        // gives a number no framework actually has.
        label: 'Compliance',
        value: `${score}%`,
        sub: `lowest · ${weakest.framework.label}`,
        route: COMPLIANCE_ROUTE,
        tone: scoreColor(C, weakest.score),
        ratio: { value: score, total: 100, of: `${weakest.framework.label} score` },
      },
      {
        label: 'Failing resources',
        value: compliance.failingResources,
        sub: `of ${compliance.resources} resources scanned`,
        route: COMPLIANCE_ROUTE,
        tone: compliance.failingResources > 0 ? C.danger : C.healthy,
        ratio: {
          value: compliance.failingResources,
          total: compliance.resources,
          of: 'resources failing a check',
        },
      },
      ...cveStats(C, scan.snapshot?.images ?? null, COMPLIANCE_ROUTE)
    );
  }

  if (kyverno.phase === 'ready' && kyvernoPolicies > 0) {
    const { resources, failingResources } = kyverno.posture;
    stats.push({
      // Resources rather than rule results, as on the Policies page: one bad
      // Deployment fails a policy's Pod rule and every copy Kyverno makes of
      // it, but it is still one thing to fix.
      label: 'Policy violations',
      value: resources ? failingResources : '—',
      sub: resources ? `of ${resources} resources checked` : 'no Kyverno reports yet',
      route: COMPLIANCE_POLICIES_ROUTE,
      tone: resources ? (failingResources ? C.danger : C.healthy) : undefined,
      ratio: resources
        ? { value: failingResources, total: resources, of: 'resources failing a Kyverno policy' }
        : undefined,
    });
  }

  const SECTIONS: SectionCard[] = [
    {
      route: APP_ENDPOINTS_ROUTE,
      title: 'App Endpoints',
      blurb: 'Everything published in this cluster, and how to reach it.',
      count: apps.length,
      unit: 'application',
      detail: (
        <>
          <Chip C={C}>{byAnnotation} HTTP routes</Chip>
          <Chip C={C}>{byResource} external URL</Chip>
          {/* Moved down from the tile, which no longer has room for it beside
              the ring — the figure is worth keeping, just not up there. */}
          <Chip C={C}>{appGroups === 1 ? '1 group' : `${appGroups} groups`}</Chip>
        </>
      ),
    },
    {
      route: CRD_SCHEMAS_ROUTE,
      title: 'Schema Catalog',
      blurb: 'What may go in a manifest, field by field, for every custom resource.',
      count: schemas.length,
      unit: 'schema',
      detail: <Chip C={C}>{apiGroups} API groups</Chip>,
    },
  ];

  if (velaInstalled) {
    SECTIONS.push(
      {
        route: VELA_APPS_ROUTE,
        // Spelled out here, unlike in the sidebar, where the KubeVela heading
        // above it already supplies the qualifier.
        title: 'Self Managed Apps',
        blurb: 'What KubeVela has delivered here, and the settings behind every part of it.',
        count: vela.total,
        unit: 'application',
        detail: (
          <>
            <Chip C={C}>{vela.running} running</Chip>
            <Chip C={C}>{vela.components} components</Chip>
            {vela.addons > 0 && <Chip C={C}>{vela.addons} from addons</Chip>}
          </>
        ),
      },
      {
        route: VELA_ADDONS_ROUTE,
        title: 'Addons',
        blurb: 'The capabilities KubeVela can install, and which of them this cluster has.',
        count: vela.addons,
        unit: 'addon',
        detail: <Chip C={C}>installed on this cluster</Chip>,
      }
    );
  }

  if (kubescapeInstalled) {
    let detail: React.ReactNode;
    if (frameworkScores.length) {
      const images = scan.snapshot?.images;
      const cves = images?.length ? cveTotals(images) : null;
      detail = (
        <>
          {frameworkScores.map(fs => (
            <Chip C={C} key={fs.framework.name}>
              {fs.framework.label} {Math.round(fs.score)}%
            </Chip>
          ))}
          {cves && (
            <Chip C={C}>
              {cves.critical} critical · {cves.high} high CVEs
            </Chip>
          )}
        </>
      );
    } else if (scan.phase === 'loading') {
      detail = (
        <Chip C={C}>
          <Spinner size={9} /> reading Kubescape scans
        </Chip>
      );
    } else if (scan.phase === 'ready') {
      detail = <Chip C={C}>no scan results yet</Chip>;
    } else {
      detail = <Chip C={C}>scan results unavailable</Chip>;
    }
    SECTIONS.push({
      route: COMPLIANCE_ROUTE,
      // Qualified here, as the KubeVela cards are, because the sidebar's
      // Compliance heading is not above it.
      title: 'Security Benchmark',
      blurb:
        'How the cluster scores against NSA, MITRE, CIS, SOC 2 and ArmoBest, from Kubescape scans.',
      count: frameworkScores.length ? frameworkScores.length : null,
      unit: 'framework',
      detail,
    });
  }

  if (kyvernoInstalled) {
    const { resources, failingResources } = kyverno.posture;
    let detail: React.ReactNode;
    if (kyverno.phase !== 'ready') {
      detail = <Chip C={C}>policies unavailable</Chip>;
    } else if (resources) {
      detail = (
        <>
          <Chip C={C}>
            {failingResources} of {resources} resources failing
          </Chip>
          <Chip C={C}>
            {kyvernoEnforcing} enforcing · {kyvernoPolicies - kyvernoEnforcing} audit only
          </Chip>
        </>
      );
    } else {
      detail = <Chip C={C}>no reports yet</Chip>;
    }
    SECTIONS.push({
      route: COMPLIANCE_POLICIES_ROUTE,
      title: 'Kyverno Policies',
      blurb:
        'Which Kyverno policies the resources here pass and fail, and whether they are enforced.',
      count: kyverno.phase === 'ready' ? kyvernoPolicies : null,
      unit: 'policy',
      plural: 'policies',
      detail,
    });
  }

  let body: React.ReactNode;
  if (loading) {
    body = (
      <Notice C={C} busy title="Reading the cluster">
        Collecting published applications and custom resource definitions.
      </Notice>
    );
  } else if (isForbidden(error)) {
    body = (
      <Notice C={C} title="Not allowed to read this cluster">
        The overview needs list access to ingresses, custom resources and customresourcedefinitions.
      </Notice>
    );
  } else if (error) {
    body = (
      <Notice C={C} title="Could not read the cluster">
        {error.message || String(error)}
      </Notice>
    );
  } else {
    body = (
      <>
        {/* Wider than the default: a tile now carries a ring beside the figure,
            and at 168px the label underneath it starts to wrap. */}
        <StatGrid C={C} stats={stats} min="220px" />

        {(sourcesUsed > 1 || schemasByGroup.length > 1 || frameworkScores.length > 0) && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
              gap: '12px',
              marginBottom: '26px',
            }}
          >
            {sourcesUsed > 1 && (
              <Panel C={C} caption="Applications by source">
                <div style={{ padding: '16px 16px 14px' }}>
                  <StackedBar C={C} slices={bySource} unit="application" legend={false} />
                  <SourceTable
                    C={C}
                    rows={sourceRows}
                    total={sourceTotal}
                    note={`Across ${appNamespaces} namespace${
                      appNamespaces === 1 ? '' : 's'
                    }, filed in ${appGroups} group${appGroups === 1 ? '' : 's'}`}
                  />
                </div>
              </Panel>
            )}

            {schemasByGroup.length > 1 && (
              <Panel C={C} caption="Schemas by API group">
                <div style={{ padding: '12px 16px 14px' }}>
                  <BarChart C={C} rows={schemasByGroup} unit="schema" />
                </div>
              </Panel>
            )}

            {frameworkScores.length > 0 && (
              <Panel C={C} caption="Compliance by framework">
                <div style={{ padding: '14px 16px' }}>
                  <FrameworkBars C={C} scores={frameworkScores} />
                </div>
              </Panel>
            )}
          </div>
        )}

        {noAppSources && (
          <div style={{ marginBottom: '22px' }}>
            <Notice C={C} title="Nothing can publish an app here yet">
              None of the sources the catalog reads exist on this cluster. Installing the
              AppEndpoint CRD, or annotating an Ingress or HTTPRoute, gives it something to show.
            </Notice>
          </div>
        )}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
            gap: '12px',
          }}
        >
          {SECTIONS.map(section => (
            <RouterLink
              key={section.route}
              to={createRouteURL(section.route)}
              className="evo-navcard"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                padding: '15px 16px 14px',
                background: C.surface,
                border: `1px solid ${C.border}`,
                borderRadius: '10px',
                transition: 'border-color 140ms ease, background 140ms ease',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '9px' }}>
                <span
                  className="evo-navcard-title"
                  style={{ fontSize: '14.5px', fontWeight: 700, letterSpacing: '-0.005em' }}
                >
                  {section.title}
                </span>
                <span style={{ flex: 1 }} />
                {section.count !== null && (
                  <span style={{ fontSize: '13px', color: C.textMuted }}>
                    {section.count}{' '}
                    {section.count === 1 ? section.unit : section.plural ?? `${section.unit}s`}
                  </span>
                )}
              </div>
              <div style={{ fontSize: '12.5px', color: C.textDimmer, lineHeight: 1.55 }}>
                {section.blurb}
              </div>
              {section.detail && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '2px' }}>
                  {section.detail}
                </div>
              )}
            </RouterLink>
          ))}
        </div>
      </>
    );
  }

  return (
    <EvoPage
      section="Overview"
      title="Platform Overview"
      summary={
        loading
          ? 'Reading the cluster'
          : `${apps.length} application${apps.length === 1 ? '' : 's'} · ${schemas.length} schema${
              schemas.length === 1 ? '' : 's'
            }`
      }
    >
      {body}
    </EvoPage>
  );
}
