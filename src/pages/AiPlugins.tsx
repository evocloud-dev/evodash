/**
 * Self-Checkout, AI Plugins — models that run in this cluster, one address for
 * several of them, and tools for an assistant.
 *
 * What each one is made of and asks is in src/ai. The cards are in
 * selfCheckout/products.ts.
 */
import React from 'react';
import { AI } from '../ai';
import { usePalette } from '../ui/chrome';
import { aboutIt, Usage } from './ai/usage';
import { useAi } from './ai/useAi';
import { OrdersPage } from './selfCheckout/OrdersPage';
import { ProductGroup } from './selfCheckout/products';

/** Said when installing the program behind each. */
const WHY: Record<string, string> = {
  'mcp-servers': 'ToolHive runs the tools that are ordered here and gives each an address.',
};

const BEWARE: Record<string, string> = {};

export default function AiPlugins({ group }: { group: ProductGroup }) {
  const C = usePalette();
  return (
    <OrdersPage
      group={group}
      kinds={AI}
      here={useAi()}
      why={WHY}
      beware={BEWARE}
      about={aboutIt}
      usage={order => <Usage C={C} order={order} />}
    />
  );
}
