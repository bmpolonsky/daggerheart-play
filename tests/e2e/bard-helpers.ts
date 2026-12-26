import type { Page } from '@playwright/test';

export async function listen(page: Page, blockOnce = false) {
  await page.addInitScript(block => {
    const voices: HTMLAudioElement[] = [];
    (window as any).voices = voices;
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
  })));
}
