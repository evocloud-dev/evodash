/*
 * Copyright 2025 The Kubernetes Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import './themes';
import {
  registerRoute,
  registerSidebarEntry,
  registerSidebarEntryFilter,
} from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import { EVOCLOUD_ICON_MONO } from './icons/evocloud';
import AiPlugins from './pages/AiPlugins';
import AppEndpoints from './pages/AppEndpoints';
import ClusterHealth from './pages/ClusterHealth';
import Compliance from './pages/Compliance';
import { COMPLIANCE_POLICIES_ROUTE } from './pages/compliance/useKyverno';
import { COMPLIANCE_ROUTE } from './pages/compliance/useScanResults';
import CompliancePolicies from './pages/CompliancePolicies';
import Costs from './pages/Costs';
import CrdSchemaDetail from './pages/CrdSchemaDetail';
import CrdSchemas from './pages/CrdSchemas';
import { CRD_SCHEMA_ROUTE, CRD_SCHEMAS_ROUTE } from './pages/crdSchemas/routes';
// import Databases from './pages/Databases';
import Infrastructure from './pages/Infrastructure';
import Marketplace from './pages/Marketplace';
import Middleware from './pages/Middleware';
import Overview from './pages/Overview';
import PaasServices from './pages/PaasServices';
import { GROUPS as CHECKOUT_GROUPS, INFRASTRUCTURE } from './pages/selfCheckout/products';
import VelaAddons from './pages/VelaAddons';
import VelaApplications from './pages/VelaApplications';
import { toTop } from './ui/menuTop';
// import { EvoCloudAppLogo } from './ui/AppLogo';

// Navbar wordmark — DISABLED, and it should stay that way unless the logo is
// meant to be this plugin's job.
//
// Headlamp holds exactly one logo slot (`state.theme.logo`). Registering here
// does not add a logo beside anyone else's, it takes the slot: Headlamp's own
// OriginalAppLogo stops rendering entirely, and a second plugin that registers
// a logo either overwrites this or is overwritten by it, decided by nothing
// more than plugin load order. That is what was breaking the standalone logo
// plugin.
//
// It also has nothing left to do. The wordmark only read "EvoCloud" while an
// EvoCloud theme was selected, and those registrations are commented out in
// themes.ts — so this could only ever render the word "Headlamp" over
// Headlamp's own mark, at the cost of the slot.
//
// registerAppLogo(EvoCloudAppLogo);

// 1. Top-Level EvoCloud Parent Sidebar Item
registerSidebarEntry({
  parent: null,
  name: 'evocloud',
  label: 'EvoCloud',
  icon: EVOCLOUD_ICON_MONO,
  url: '/evocloud/overview',
});

// ...which comes first in the menu, above Headlamp's own entries
toTop('evocloud').forEach(filter => registerSidebarEntryFilter(filter as any));

// 2. Child Item: Overview
registerSidebarEntry({
  parent: 'evocloud',
  name: 'evocloud-overview',
  label: 'Overview',
  url: '/evocloud/overview',
});

registerRoute({
  path: '/evocloud/overview',
  sidebar: 'evocloud-overview',
  name: 'evocloud-overview',
  exact: true,
  component: () => <Overview />,
});

// 3. Child Item: Schema Catalog — the contracts behind every custom resource
registerSidebarEntry({
  parent: 'evocloud',
  name: CRD_SCHEMAS_ROUTE,
  label: 'Schema Catalog',
  url: '/evocloud/schema-catalog',
});

registerRoute({
  path: '/evocloud/schema-catalog',
  sidebar: CRD_SCHEMAS_ROUTE,
  name: CRD_SCHEMAS_ROUTE,
  exact: true,
  component: () => <CrdSchemas />,
});

// The schema of one version. Not a sidebar entry of its own — it keeps the
// index's entry lit, so the section a detail page belongs to stays marked while
// you are inside it.
registerRoute({
  path: '/evocloud/schema-catalog/:name/:version',
  sidebar: CRD_SCHEMAS_ROUTE,
  name: CRD_SCHEMA_ROUTE,
  exact: true,
  component: () => <CrdSchemaDetail />,
});

// 4. Child Item: App Endpoints — the published application catalog
registerSidebarEntry({
  parent: 'evocloud',
  name: 'evocloud-app-endpoints',
  label: 'App Endpoints',
  url: '/evocloud/app-endpoints',
});

registerRoute({
  path: '/evocloud/app-endpoints',
  sidebar: 'evocloud-app-endpoints',
  name: 'evocloud-app-endpoints',
  exact: true,
  component: () => <AppEndpoints />,
});

// 5. Child Item: Databases — every operator's databases in one list. HIDDEN
//
// Self-Checkout lists the databases ordered there, and shares this page's code.
// To bring the page back, uncomment this and its import.
//
// registerSidebarEntry({
//   parent: 'evocloud',
//   name: 'evocloud-databases',
//   label: 'Databases',
//   url: '/evocloud/databases',
// });
//
// registerRoute({
//   path: '/evocloud/databases',
//   sidebar: 'evocloud-databases',
//   name: 'evocloud-databases',
//   exact: true,
//   component: () => <Databases />,
// });

// 6. Child Item: Costs — what each namespace costs, as OpenCost works it out
registerSidebarEntry({
  parent: 'evocloud',
  name: 'evocloud-costs',
  label: 'Costs',
  url: '/evocloud/costs',
});

registerRoute({
  path: '/evocloud/costs',
  sidebar: 'evocloud-costs',
  name: 'evocloud-costs',
  exact: true,
  component: () => <Costs />,
});

// 7. Child Item: SaaS Marketplace — the apps EvoCloud packages, ready to install
registerSidebarEntry({
  parent: 'evocloud',
  name: 'evocloud-marketplace',
  label: 'SaaS Marketplace',
  url: '/evocloud/marketplace',
});

registerRoute({
  path: '/evocloud/marketplace',
  sidebar: 'evocloud-marketplace',
  name: 'evocloud-marketplace',
  exact: true,
  component: () => <Marketplace />,
});

// 8. Child Group: Self-Checkout — one heading over the four kinds of thing to order
//
// The heading leads to Infrastructure, the first of them, for the reason given
// under App Delivery below.
registerSidebarEntry({
  parent: 'evocloud',
  name: 'evocloud-self-checkout',
  label: 'Self-Checkout',
  url: '/evocloud/self-checkout',
});

// 8a. Infrastructure, 8b. PaaS Services, 8c. Middleware, 8d. AI Plugins
[
  { ...INFRASTRUCTURE, page: () => <Infrastructure /> },
  ...CHECKOUT_GROUPS.map(group => ({
    ...group,
    page: () =>
      group.id === 'paas-services' ? (
        <PaasServices group={group} />
      ) : group.id === 'middleware' ? (
        <Middleware group={group} />
      ) : (
        <AiPlugins group={group} />
      ),
  })),
].forEach(group => {
  const name = `evocloud-self-checkout-${group.id}`;
  registerSidebarEntry({
    parent: 'evocloud-self-checkout',
    name,
    label: group.name,
    url: group.path,
  });

  registerRoute({
    path: group.path,
    sidebar: name,
    name,
    exact: true,
    component: group.page,
  });
});

// 9. Child Group: App Delivery — one heading over the pages that read KubeVela
//
// A group rather than two more siblings of Overview. Sidebar entries nest to
// any depth: `SidebarItem` renders its children recursively and indents each
// level, and a group expands when anything inside it is selected, so the pages
// below are reachable in one click from anywhere in the section.
//
// It also settles a naming problem. Flat beside "App Endpoints", a page called
// "Applications" would be two entries whose labels do not distinguish them —
// one is the catalog of what is published, the other the delivery model behind
// it. Under an App Delivery heading the shorter label is already unambiguous, so the
// heading carries the qualifier instead of every child repeating it.
//
// The group points at Applications: a heading has to lead somewhere when it is
// clicked, and Headlamp otherwise falls back to whichever child happens to be
// registered first.
registerSidebarEntry({
  parent: 'evocloud',
  name: 'evocloud-kubevela',
  label: 'App Delivery',
  url: '/evocloud/kubevela/applications',
});

// 9a. Applications — what has been delivered, and how it is configured
registerSidebarEntry({
  parent: 'evocloud-kubevela',
  name: 'evocloud-vela-applications',
  label: 'Applications',
  url: '/evocloud/kubevela/applications',
});

registerRoute({
  path: '/evocloud/kubevela/applications',
  sidebar: 'evocloud-vela-applications',
  name: 'evocloud-vela-applications',
  exact: true,
  component: () => <VelaApplications />,
});

// 9b. Addons — the catalog KubeVela installs capabilities from
registerSidebarEntry({
  parent: 'evocloud-kubevela',
  name: 'evocloud-vela-addons',
  label: 'Addons',
  url: '/evocloud/kubevela/addons',
});

registerRoute({
  path: '/evocloud/kubevela/addons',
  sidebar: 'evocloud-vela-addons',
  name: 'evocloud-vela-addons',
  exact: true,
  component: () => <VelaAddons />,
});

// 10. Child Group: Compliance — one heading over the two engines that report it
//
// A group for the same reasons as App Delivery above, and one more: the two pages
// do not behave alike. Kubescape's results are a snapshot read on request,
// with a Refresh button; Kyverno's are watched and move on their own. On one
// page that button would refresh half of it.
//
// The children are named for what they answer rather than the engine behind
// each. Kubescape's own Headlamp plugin, commonly installed beside this one,
// already puts a "Kubescape" entry in the sidebar, and a second one here would
// read as a duplicate of it.
//
// Security Benchmark keeps the address the single Compliance page had, so links to it
// still land where they did.
registerSidebarEntry({
  parent: 'evocloud',
  name: 'evocloud-compliance',
  label: 'Compliance',
  url: '/evocloud/compliance',
});

// 10a. Security Benchmark — Kubescape's scores against NSA, MITRE, CIS, SOC 2 and ArmoBest
registerSidebarEntry({
  parent: 'evocloud-compliance',
  name: 'evocloud-compliance-frameworks',
  label: 'Security Benchmark',
  url: '/evocloud/compliance',
});

registerRoute({
  path: '/evocloud/compliance',
  sidebar: 'evocloud-compliance-frameworks',
  name: COMPLIANCE_ROUTE,
  exact: true,
  component: () => <Compliance />,
});

// 10b. Kyverno Policies — what Kyverno's policy reports found
registerSidebarEntry({
  parent: 'evocloud-compliance',
  name: 'evocloud-compliance-policies',
  label: 'Kyverno Policies',
  url: '/evocloud/compliance/policies',
});

registerRoute({
  path: '/evocloud/compliance/policies',
  sidebar: 'evocloud-compliance-policies',
  name: COMPLIANCE_POLICIES_ROUTE,
  exact: true,
  component: () => <CompliancePolicies />,
});

// 10c. Cluster Health — KubeBuddy's hygiene checks, run in the browser with
// nothing installed in the cluster
registerSidebarEntry({
  parent: 'evocloud-compliance',
  name: 'evocloud-compliance-health',
  label: 'Cluster Health',
  url: '/evocloud/compliance/health',
});

registerRoute({
  path: '/evocloud/compliance/health',
  sidebar: 'evocloud-compliance-health',
  name: 'evocloud-compliance-health',
  exact: true,
  component: () => <ClusterHealth />,
});
