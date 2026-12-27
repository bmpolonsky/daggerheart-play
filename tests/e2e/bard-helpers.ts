import type { Page } from '@playwright/test';

export async function listen(page: Page, blockOnce = false) {
  await page.addInitScript(block => {
    const voices: HTMLAudioElement[] = [];
    (window as any).voices = voices;
    // Observe the real nodes without mocking playback. Keep creation order
    // even when the three fetches finish in a different order.
    const connections = new WeakMap<AudioNode, AudioNode>();
    const sources = new Map<AudioBufferSourceNode, { start?: number }>();
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function(this: AudioNode, ...args: any[]) {
      if (args[0] instanceof GainNode) connections.set(this, args[0]);
      return Reflect.apply(connect, this, args);
    } as typeof connect;
    const create = AudioContext.prototype.createBufferSource;
    AudioContext.prototype.createBufferSource = function() {
      const node = create.call(this);
      const timing: { start?: number } = {};
      sources.set(node, timing);
      const start = node.start.bind(node);
      node.start = (when, offset, duration) => {
        timing.start = Math.max(when ?? 0, this.currentTime) - (offset ?? 0);
        start(when, offset, duration);
      };
      const stop = node.stop.bind(node);
      node.stop = when => { sources.delete(node); stop(when); };
      return node;
    };
    (window as any).loopNodes = () => Array.from(sources.keys()).filter(n => n.loop && n.buffer && sources.get(n)?.start !== undefined);
    (window as any).loopStatus = () => (window as any).loopNodes().map((node: AudioBufferSourceNode) => {
      const gain = connections.get(node) as GainNode;
      const output = connections.get(gain) as GainNode;
      const duration = node.buffer!.duration;
      return { time: (node.context.currentTime - sources.get(node)!.start!) % duration,
        paused: node.context.state !== 'running', volume: gain.gain.value, muted: output.gain.value === 0, duration };
    });
    window.Audio = new Proxy(window.Audio, {
      construct(target, args) {
        const audio = new target(...args);
        voices.push(audio);
        const events = ((window as any).audioEvents ??= []);
        for (const event of ['loadedmetadata','seeking','seeked','waiting','playing','stalled','error','timeupdate']) {
          audio.addEventListener(event, () => {
            if (events.length < 80) events.push([voices.indexOf(audio),event,Date.now(), Math.round(audio.currentTime*1000),audio.readyState]);
          });
        }
        const play = audio.play.bind(audio);
        audio.play = () => {
          if (!block) return play();
          block = false;
          return Promise.reject(new DOMException('Gesture required', 'NotAllowedError'));
        };
        return audio;
      }
    });
  }, blockOnce);
}

export async function status(page: Page) {
  return page.evaluate(() => ((window as any).voices as HTMLAudioElement[]).filter(a => a.getAttribute('src')).map(a => ({
    prefix: a.src.includes('/roomstep-audio/'), time: a.currentTime, paused: a.paused,
    volume: a.volume, muted: a.muted, duration: a.duration, error: a.error?.code
  })).concat((window as any).loopStatus()));
}
