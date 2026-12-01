/**
 * One kind as a card in the grid view, with a chip for each of its versions.
 *
 * The card opens on the kind's newest served version; a version chip opens
 * that version instead. Before, every version had a card of its own, which
 * put two near-identical cards side by side for most multi-version CRDs.
 *
 * Header, action footer, and a properties panel that opens on demand — the same
 * three parts as appEndpoints/AppCard.tsx, because it is the same gesture over
 * different data.
 *
 * The card is no longer one big link. It cannot be: the disclosure control is a
 * button, and a button inside an anchor is invalid markup that navigates when
 * you click it. So the kind is the link and the footer carries the actions,
 * which is how the application card already worked.
 */
import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { EvoCloudPalette } from '../../palette';
import {
  ChevronIcon,
  Chip,
  CLIP,
  MONO,
  NUMERIC,
  openInPanel,
  openOnClick,
  Pill,
} from '../../ui/chrome';
import {
  apiVersionOf,
  groupLabel,
  KIND_TYPE_LABEL,
  KIND_TYPE_NOTE,
  KindType,
  KindView,
  metaTone,
  scopeNote,
} from './model';

/**
 * What defines a kind, as a coloured tag: CRD in blue, built-in in grey,
 * add-on API in green. Three tones so the table's Type column reads at a
 * glance down a long list; none in gold, which this page uses for warnings.
 */
export function TypePill({ C, type }: { C: EvoCloudPalette; type: KindType }) {
  const tone =
    type === 'crd'
      ? { fg: C.brand, bg: C.brandSoft, border: C.brandBorder }
      : type === 'addon'
      ? { fg: C.healthy, bg: C.healthySoft, border: C.healthyBorder }
      : { fg: C.textMuted, bg: C.surfaceSunken, border: C.border };
  return (
    <Pill fg={tone.fg} bg={tone.bg} border={tone.border} title={KIND_TYPE_NOTE[type]}>
      {KIND_TYPE_LABEL[type]}
    </Pill>
  );
}

/** "Go to this page", as opposed to chrome's OpenIcon, which leaves Headlamp. */
const ArrowIcon = () => (
  <svg
    width="13"
    height="13"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M5 12h13" />
    <path d="M12.5 6.5 19 12l-6.5 5.5" />
  </svg>
);

/**
 * The versions of a kind as small links. The one the card opens on is
 * highlighted; one the API server no longer serves is in gold, because the
 * schema reads normally and the server will still refuse it.
 */
export function VersionChips({
  C,
  kind,
  href,
  onOpen,
}: {
  C: EvoCloudPalette;
  kind: KindView;
  href: (version: string) => string;
  onOpen?: (version: string) => void;
}) {
  return (
    <span style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', minWidth: 0 }}>
      {kind.versions.map(v => {
        const primary = v.version === kind.version;
        const notes = [
          primary && 'opens on this version',
          v.storage && 'storage version',
          !v.served && 'not served by the API server',
        ].filter(Boolean);
        return (
          <RouterLink
            key={v.version}
            to={href(v.version)}
            onClick={openInPanel(onOpen && (() => onOpen(v.version)))}
            className="evo-verchip"
            title={`${apiVersionOf({ group: kind.group, version: v.version })}${
              notes.length ? ` — ${notes.join(', ')}` : ''
            }`}
            style={{
              fontFamily: MONO,
              fontSize: '10.5px',
              lineHeight: '16px',
              padding: '0 6px',
              borderRadius: '4px',
              border: `1px solid ${primary ? C.accentBorder : C.border}`,
              background: primary ? C.accentSoft : 'transparent',
              color: !v.served ? C.gold : primary ? C.accent : C.textDim,
            }}
          >
            {v.version}
          </RouterLink>
        );
      })}
    </span>
  );
}

export function SchemaCard({
  C,
  schema,
  href,
  onOpen,
  expanded,
  onToggle,
}: {
  C: EvoCloudPalette;
  schema: KindView;
  /** Where a version's page is. The card itself links to the version it opens on. */
  href: (version: string) => string;
  /**
   * Given, a plain click anywhere on the card (the kind link included) opens
   * the side panel instead of navigating, on the version clicked or else the
   * one the card opens on.
   */
  onOpen?: (version: string) => void;
  expanded: boolean;
  onToggle: () => void;
}) {
  const openPrimary = onOpen && (() => onOpen(schema.version));
  return (
    <div
      className="evo-card"
      {...(openPrimary ? openOnClick(openPrimary, schema.kind) : {})}
      style={{
        cursor: onOpen ? 'pointer' : undefined,
        background: C.surface,
        border: `1px solid ${C.border}`,
        borderRadius: '10px',
        overflow: 'hidden',
        transition: 'border-color 140ms ease, background 140ms ease',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '7px',
          padding: '13px 14px 12px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
          <RouterLink
            to={href(schema.version)}
            onClick={openInPanel(openPrimary)}
            className="evo-navcard-title"
            style={{ ...CLIP, fontSize: '14px', fontWeight: 700, minWidth: 0, color: C.text }}
          >
            {schema.kind}
          </RouterLink>
          <span style={{ flex: 1 }} />
          {/*
            One tone for both scopes. The word in the pill already says which
            it is, so colouring them apart was spending the loudest signal on
            the page to repeat a label — and "Cluster" in gold read as a
            warning about something that is only a different scope.
          */}
          <Pill
            fg={C.accent}
            bg={C.accentSoft}
            border={C.accentBorder}
            title={
              schema.namespaced
                ? 'Lives in a namespace'
                : 'Cluster-scoped — no namespace on the manifest'
            }
          >
            {schema.namespaced ? 'Namespaced' : 'Cluster'}
          </Pill>
        </div>

        <span style={{ ...CLIP, fontSize: '11.5px', fontFamily: MONO, color: C.textMuted }}>
          {groupLabel(schema.group)}
        </span>
        <VersionChips C={C} kind={schema} href={href} onOpen={onOpen} />
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          padding: '7px 10px 7px 12px',
          borderTop: `1px solid ${C.divider}`,
          background: C.surfaceSunken,
        }}
      >
        {/*
          Only the marks that change which version you should be writing
          against stay on the face. The short names and categories moved into
          the panel below — they were the reason this footer wrapped to two
          lines on a CRD with three of them.
        */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
          <TypePill C={C} type={schema.type} />
          {/* A built-in's schema loads when it is opened, so there is no count yet. */}
          {!schema.builtin && (
            <span style={{ ...NUMERIC, fontSize: '11.5px', fontFamily: MONO, color: C.textDimmer }}>
              {schema.fieldCount} fields
            </span>
          )}
          {!schema.served && (
            <Chip C={C} title="Not served by the API server — kept only for stored objects">
              not served
            </Chip>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '2px', flex: 'none' }}>
          <button
            type="button"
            className="evo-iconbtn"
            onClick={onToggle}
            title="Show details"
            aria-expanded={expanded}
            aria-label={`Show details for ${schema.kind}`}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              height: '26px',
              padding: '0 6px',
              background: 'transparent',
              border: 0,
              borderRadius: '6px',
              color: C.textDim,
              fontFamily: MONO,
              fontSize: '10.5px',
              cursor: 'pointer',
            }}
          >
            {/* Right-aligned floor so the caret does not shift as counts grow. */}
            <span style={{ ...NUMERIC, minWidth: '13px', textAlign: 'right' }}>
              {schema.meta.length}
            </span>
            <ChevronIcon open={expanded} />
          </button>
          <RouterLink
            to={href(schema.version)}
            onClick={openInPanel(openPrimary)}
            className="evo-openlink"
            title="Open schema"
            aria-label={`Open the ${schema.kind} ${schema.version} schema`}
            style={{
              width: '26px',
              height: '26px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: '6px',
              color: C.textDim,
            }}
          >
            <ArrowIcon />
          </RouterLink>
        </div>
      </div>

      {expanded && (
        <div
          style={{
            borderTop: `1px solid ${C.divider}`,
            background: C.surfaceDeep,
            padding: '11px 12px 12px',
          }}
        >
          <div
            style={{
              fontSize: '9.5px',
              fontWeight: 700,
              letterSpacing: '0.11em',
              textTransform: 'uppercase',
              color: C.textFaint,
              marginBottom: '8px',
            }}
          >
            Definition
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'auto 1fr',
              gap: '5px 14px',
              alignItems: 'baseline',
            }}
          >
            {schema.meta.map(row => {
              const tone = metaTone(C, row, schema);
              return (
                <React.Fragment key={row.k}>
                  <span
                    style={{
                      fontSize: '11px',
                      fontFamily: MONO,
                      color: C.textDim,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {row.k}
                  </span>
                  <span
                    style={{
                      fontSize: '12px',
                      color: tone ?? C.textValue,
                      fontFamily: tone ? MONO : undefined,
                      fontWeight: tone ? 500 : undefined,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {row.v}
                  </span>
                </React.Fragment>
              );
            })}
          </div>
          <div
            style={{
              marginTop: '9px',
              paddingTop: '9px',
              borderTop: `1px dashed ${C.divider}`,
              fontSize: '11px',
              color: C.textDimmer,
            }}
          >
            {scopeNote(schema)}
          </div>
        </div>
      )}
    </div>
  );
}
