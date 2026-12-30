import React from 'react';
import { Logo } from '../../clouds/logos';

/** A logo on a tile. On white in both themes, as part of AWS's is nearly black. */
export function LogoTile({ logo, size = 34 }: { logo: Logo; size?: number }) {
  return (
    <span
      aria-hidden
      style={{
        flexShrink: 0,
        width: size,
        height: size,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        background: '#FFFFFF',
        borderRadius: '9px',
        // The white tile would have no edge on a white card.
        boxShadow: logo.fills ? undefined : 'inset 0 0 0 1px rgba(0, 0, 0, 0.14)',
      }}
    >
      <svg
        viewBox={logo.box}
        width={logo.fills ? '100%' : '74%'}
        height={logo.fills ? '100%' : '74%'}
      >
        {logo.paths.map(({ fill, d }) => (
          <path key={d} fill={fill} d={d} />
        ))}
      </svg>
    </span>
  );
}
