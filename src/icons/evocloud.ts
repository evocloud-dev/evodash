import { addIcon } from '@iconify/react';

/**
 * The EvoCloud shield as a sidebar icon.
 *
 * Drawn after the outline of the shield in FavLogo.svg, filled solid. The
 * server stack inside it is left out: at the sidebar's 20px it blurs into grey.
 * The shield fills the box nearly edge to edge, so it holds its own beside the
 * other icons.
 *
 * Following the surrounding text colour is what every other Headlamp sidebar
 * icon does, so this one dims, brightens and highlights with its entry like the
 * rest of the set rather than reading as a pasted-in logo.
 */
export const EVOCLOUD_ICON_MONO = 'custom:evocloud-mono';

addIcon(EVOCLOUD_ICON_MONO, {
  body: '<path fill="currentColor" d="M12 .5 21.7 5.84 21.25 11.3C21 15.2 19.6 18.3 16.6 20.35L12 23.5 7.4 20.35C4.4 18.3 3 15.2 2.75 11.3L2.3 5.84Z"/>',
  width: 24,
  height: 24,
});
