/** Everything on the AI Plugins page that can be ordered. */
import { Middleware } from '../middleware/types';
import { AI_GATEWAY } from './gateway';
import { MCP_SERVERS } from './mcpServers';
import { AI_MODELS } from './models';

export const AI: Middleware[] = [AI_GATEWAY, AI_MODELS, MCP_SERVERS];
