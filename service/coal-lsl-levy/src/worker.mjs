import { httpServerHandler } from 'cloudflare:node';
import { env } from 'cloudflare:workers';
import { createApp, throttleKey } from './server.mjs';
import { createRegister } from './register.mjs';
import { rateBytes, methodBytes, engineBytes, codeRevision } from '../work/worker-evidence.mjs';

const app = createApp({
  register: createRegister({ rateBytes, methodBytes, engineBytes }),
  codeRevision,
  publicBaseUrl: '/',
  rateLimitScope: 'per IPv4 address or IPv6 /64, per Cloudflare location; eventually consistent',
  log: () => {},
  // ponytail: Cloudflare counters are local to a location and eventually
  // consistent. A strict global quota would need a coordinated store.
  throttle: {
    async take(socketKey, request) {
      // Cloudflare supplies this header. Forwarded headers are never trusted.
      const address = request.headers['cf-connecting-ip'];
      const key = address ? throttleKey(address) : socketKey;
      const { success } = await env.COAL_LSL_RATE_LIMITER.limit({ key });
      return { allowed: success, retryAfterSeconds: 60 };
    },
  },
});

app.server.listen(8080);
export default httpServerHandler({ port: 8080 });
