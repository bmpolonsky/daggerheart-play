import type { BrowserContext } from '@playwright/test';

type Probe = { action: string; part?: number; size: number; markerFound: boolean };

// WebKit can omit service-worker-controlled requests from context.route.
// Observe only metadata before the native fetch, never pass auth or packets to the binding.
export async function probeRoomstep(context: BrowserContext,
  inspect: (probe: Probe) => void | boolean | Promise<void | boolean>, marker = '') {
  await context.exposeFunction('__inspectLocalRoomstep', inspect);
  await context.addInitScript(marker => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.hostname === '127.0.0.1' && url.pathname === '/functions/v1/roomstep'
          && init?.method === 'POST' && typeof init.body === 'string') {
        const { action, part } = JSON.parse(init.body);
        const allowed = await (window as any).__inspectLocalRoomstep({
          action, part, size: new Blob([init.body]).size, markerFound: !!marker && init.body.includes(marker)
        });
        if (allowed === false) throw new TypeError('Simulated connection loss');
      }
      return nativeFetch(input, init);
    };
  }, marker);
}
