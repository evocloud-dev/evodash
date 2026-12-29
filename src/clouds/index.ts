/** The clouds things can be ordered on. Adding one is a file like hetzner.ts and a line here. */
import { aws } from './aws';
import { google } from './google';
import { hetzner } from './hetzner';
import { Provider } from './types';

export const PROVIDERS: Provider[] = [hetzner, aws, google];
