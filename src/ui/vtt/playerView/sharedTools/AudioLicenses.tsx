/** @jsxImportSource preact */
import { ambience, layerTitles } from '../../../../domain/audio/ambience';
import { layers } from '../../../../domain/audio/bard';
import { standardTracks } from '../../../../domain/audio/standardTracks';
import { SectionHeader } from '../../../components/common';
import styles from './AudioLicenses.module.css';

function Credit({ name, title, source, author, authorUrl, license, licenseUrl }: {
  name: string; title: string; source: string; author: string; authorUrl: string; license: string; licenseUrl: string;
}) {
  return (
    <li>
      <strong>{name}</strong> — <a href={source} target="_blank" rel="noopener noreferrer">{title}</a><br />
      <a href={authorUrl} target="_blank" rel="noopener noreferrer">{author}</a>
      {' — '}<a href={licenseUrl} target="_blank" rel="noopener noreferrer">{license}</a>
    </li>
  );
}

export function AudioLicenses() {
  return (
    <section className="player-tools-settings-panel">
      <SectionHeader title="Daggerheart Play" subtitle={__APP_RELEASE__} />
      <details className={styles.credits}>
        <summary>Лицензии звуков и музыки</summary>
        <SectionHeader title="Окружение" subtitle="Оригинальные звуки созданы в Sound для Daggerheart Play. Уровни выровнены, границы петель сглажены." />
        <ul>
          {layers.map(key => <li key={key}>
            <strong>{layerTitles[key]}</strong> — {ambience[key].title} — {ambience[key].seconds} с<br />
            {ambience[key].edit}
          </li>)}
        </ul>
        <SectionHeader title="Музыка" subtitle="MP3 включены без изменений. Для изданий Creative Commons при подготовке фонотеки выровняли громкость и выполнили кодирование в MP3." />
        <ul>{standardTracks.map(track => 'source' in track
          ? <Credit key={track.id} {...track} />
          : <li key={track.id}><strong>{track.name}</strong> — {track.title}<br />Оригинал создан в Sound</li>)}</ul>
      </details>
    </section>
  );
}
