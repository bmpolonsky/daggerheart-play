/** @jsxImportSource preact */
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
      {' '}<span className={styles.license}>— <a href={licenseUrl} target="_blank" rel="noopener noreferrer">{license}</a></span>
    </li>
  );
}

export function AudioLicenses() {
  return (
    <section className="player-tools-settings-panel">
      <SectionHeader title="Daggerheart Play" subtitle={
        <span className={styles.version}>
          <span>{__APP_RELEASE__}</span>
          <a href="https://github.com/bmpolonsky/daggerheart-play" target="_blank" rel="noopener noreferrer">Исходный код на GitHub</a>
        </span>
      } />
      <details className={styles.credits}>
        <summary>Лицензии звуков и музыки</summary>
        <p>При подготовке фонотеки выровняли громкость этих записей и преобразовали их в MP3.</p>
        <ul>{standardTracks.map(track => 'source' in track ? <Credit key={track.id} {...track} /> : null)}</ul>
      </details>
    </section>
  );
}
