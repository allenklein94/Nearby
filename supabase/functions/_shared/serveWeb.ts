// `serve` for an edge function the business website calls: the std server + the one CORS rule (webCors.js).
// A function opts in by importing this in place of std's serve: `import { serveWeb as serve } from '../_shared/serveWeb.ts';`
// The list of functions that must do so is enforced by src/constants/webCorsGuard.test.js.
import { serve } from 'https://deno.land/std@0.203.0/http/server.ts';
import { EXTRA_ORIGINS_ENV, withWebCors } from './webCors.js';

// deno-lint-ignore no-explicit-any
export function serveWeb(handler: (req: Request) => Response | Promise<Response>): any {
  return serve(withWebCors(handler, { extraOrigins: Deno.env.get(EXTRA_ORIGINS_ENV) || '' }));
}
