/** @jsxImportSource preact */
import { useEffect, useRef } from 'preact/hooks';
import { sceneWeather, type SceneWeather } from '../../domain/tabletop/sceneWeather';
import { createAsh, drawFog } from './sceneAtmosphere';
import styles from './WeatherLayer.module.css';

export function WeatherLayer({ weather: input }: { weather?: SceneWeather }) {
  const weather = sceneWeather(input);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext('2d');
    if (weather === 'none' || !canvas || !context) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const rain = weather === 'rain';
    const sparks = weather === 'sparks';
    const fog = weather === 'fog';
    const drawAsh = weather === 'ash' ? createAsh() : null;
    const particles = fog || drawAsh ? [] : Array.from({ length: rain ? 300 : 125 }, () => ({
      x: Math.random(), y: Math.random(), depth: 0.3 + Math.random() * 0.7, phase: Math.random() * Math.PI * 2
    }));
    let scale = 1;
    let density = 0;
    let frame = 0;
    let last = 0;
    let time = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - last < (fog ? 48 : 32)) return;
      const seconds = Math.min(64, now - last) / 1000;
      last = now;
      const { width, height } = canvas;
      context.clearRect(0, 0, width, height);
      time += seconds;
      if (fog) return drawFog(context, time);
      if (drawAsh) return drawAsh(context, time, seconds, scale, density);
      context.fillStyle = sparks ? '#ffdb84' : '#f6f7ff';
      context.strokeStyle = '#d7e8f4';
      const count = Math.round(particles.length * density);
      for (let i = 0; i < count; i++) {
        const p = particles[i];
        const wind = Math.sin(now / 1250 + p.phase);
        const speed = seconds * p.depth * scale;
        p.y = (p.y + 1 + speed * (rain ? 850 : sparks ? -23 : 45) / height) % 1;
        p.x = (p.x + 1 + speed * (rain ? 96 : 12 + wind * 22) / width) % 1;
        const x = p.x * width;
        const y = p.y * (height + 40) - 20;
        context.beginPath();
        if (rain) {
          context.globalAlpha = p.depth * .38;
          context.moveTo(x, y);
          context.lineTo(x + p.depth * 2 * scale, y + p.depth * 22 * scale);
          context.stroke();
        } else {
          context.globalAlpha = p.depth * (0.53 + wind * 0.38);
          context.arc(x, y, p.depth * 2.4 * scale, 0, Math.PI * 2);
          context.fill();
        }
      }
    };
    const reset = () => {
      cancelAnimationFrame(frame);
      const { clientWidth: width, clientHeight: height } = canvas;
      if (document.hidden || !width || !height || reduced.matches) return;
      // Mist needs little detail. Bound the backing store even on a Retina display.
      const ratio = fog ? Math.min(.5, 800 / Math.max(width, height))
        : drawAsh ? Math.min(window.devicePixelRatio, 1.5, Math.sqrt(2_000_000 / (width * height))) : 1;
      canvas.width = Math.max(1, Math.floor(width * ratio));
      canvas.height = Math.max(1, Math.floor(height * ratio));
      const sceneScale = Math.max(.52, Math.min(1.4, Math.sqrt(width * height / 950000)));
      scale = sceneScale * ratio;
      density = Math.min(1, sceneScale * .8);
      last = 0;
      frame = requestAnimationFrame(draw);
    };
    reset();
    const observer = new ResizeObserver(reset);
    observer.observe(canvas);
    reduced.addEventListener('change', reset);
    document.addEventListener('visibilitychange', reset);
    return () => {
      observer.disconnect();
      reduced.removeEventListener('change', reset);
      document.removeEventListener('visibilitychange', reset);
      cancelAnimationFrame(frame);
    };
  }, [weather]);
  return weather !== 'none' ? <canvas ref={ref} data-weather={weather} aria-hidden="true" className={styles.weather} /> : null;
}
