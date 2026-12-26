// Epoch-shaped timestamps for old peers, elapsed time from a monotonic clock.
// A wall-clock correction after page load must not move a playing track.
const origin = Date.now() - performance.now();
export const audioNow = () => Math.round(origin + performance.now());

export class AudioClock {
  private best = Infinity;
  private offset?: number;

  // Use the shortest exchange to limit network asymmetry. This estimate
  // belongs to one connection and never participates in Roomstep ordering.
  observe(sent: number, received: number, server?: number) {
    const rtt = received - sent;
    if (server === undefined || !Number.isSafeInteger(server) || server <= 0 ||
        rtt < 0 || rtt >= this.best || rtt > 2000) return;
    this.best = rtt;
    this.offset = Math.round(server - (sent + received) / 2);
  }

  get serverMinusLocalMs() { return this.offset; }

  authorityMinusLocalMs(serverMinusAuthorityMs?: number) {
    if (this.offset === undefined || !Number.isSafeInteger(serverMinusAuthorityMs)) return 0;
    return this.offset - serverMinusAuthorityMs!;
  }
}
