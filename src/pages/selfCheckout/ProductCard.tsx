/** One thing to order, as a card. */
import React from 'react';
import { EvoCloudPalette } from '../../palette';
import { openOnClick, Spinner } from '../../ui/chrome';
import { buttonLook } from './parts';
import { Product } from './products';

/** The picture of something to order. */
export const ProductMark = ({
  C,
  icon,
  off = false,
  size = 38,
}: {
  C: EvoCloudPalette;
  icon: string;
  /** It cannot be ordered. */
  off?: boolean;
  size?: number;
}) => (
  <span
    aria-hidden
    style={{
      flexShrink: 0,
      width: size,
      height: size,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: off ? C.tile : C.goldSoft,
      border: `1px solid ${off ? C.tileBorder : C.goldBorder}`,
      borderRadius: '9px',
    }}
  >
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke={off ? C.textDim : C.gold}
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icon} />
    </svg>
  </span>
);

export function ProductCard({
  C,
  product,
  action,
  busy = false,
  onOpen,
}: {
  C: EvoCloudPalette;
  product: Product;
  /** What clicking does, or why it does nothing. */
  action: string;
  /** That is not known yet. */
  busy?: boolean;
  onOpen?: () => void;
}) {
  return (
    <div
      className={onOpen ? 'evo-card' : undefined}
      {...(onOpen ? openOnClick(onOpen, product.name) : {})}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        padding: '16px',
        minHeight: '178px',
        background: onOpen ? C.surface : C.surfaceSunken,
        border: `1px ${onOpen ? 'solid' : 'dashed'} ${C.border}`,
        borderRadius: '10px',
        cursor: onOpen ? 'pointer' : undefined,
        transition: 'border-color 140ms ease, background 140ms ease',
      }}
    >
      <ProductMark C={C} icon={product.icon} off={!onOpen} />
      <div style={{ fontSize: '14.5px', fontWeight: 600, color: onOpen ? C.text : C.textMuted }}>
        {product.name}
      </div>
      <p style={{ margin: 0, flex: 1, fontSize: '12.5px', lineHeight: 1.45, color: C.textMuted }}>
        {product.what}
      </p>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '7px',
          fontSize: '12.5px',
          fontWeight: 600,
          color: C.textDim,
          // The whole card is the button. This shows that it is one.
          ...(onOpen && buttonLook(C)),
        }}
      >
        {busy && <Spinner size={11} />}
        {onOpen ? `${action} →` : action}
      </div>
    </div>
  );
}
