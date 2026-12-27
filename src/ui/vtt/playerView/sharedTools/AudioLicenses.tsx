/** @jsxImportSource preact */
import { ambience, layerTitles, natureLicense } from '../../../../domain/audio/ambience';
import { layers } from '../../../../domain/audio/bard';
import { standardTracks } from '../../../../domain/audio/standardTracks';
import { SectionHeader } from '../../../components/common';
import styles from './AudioLicenses.module.css';

function Credit({ name, title, source, author, authorUrl, license, licenseUrl }: {
  name: string; title: string; source: string; author: string; authorUrl: string; license: string; licenseUrl: string;
}) {
  return (
    <li>
      <strong>{name}</strong> · <a href={source} target="_blank" rel="noopener noreferrer">{title}</a><br />
      <a href={authorUrl} target="_blank" rel="noopener noreferrer">{author}</a>
      {' · '}<a href={licenseUrl} target="_blank" rel="noopener noreferrer">{license}</a>
    </li>
  );
}

export function AudioLicenses() {
  return (
    <section className="player-tools-settings-panel">
      <SectionHeader title="Daggerheart Play" subtitle={__APP_RELEASE__} />
      <details className={styles.credits}>
        <summary>Лицензии звуков и музыки</summary>
        <SectionHeader title="Окружение" subtitle="Записи с Freesound обработаны и зациклены. Применены фильтрация, выравнивание громкости и плавный стык." />
        <ul>
          {layers.map(key => <Credit key={key} name={layerTitles[key]} {...ambience[key]}
            authorUrl={new URL('../../', ambience[key].source).href} license="CC0 1.0" licenseUrl={natureLicense} />)}
        </ul>
        <SectionHeader title="Музыка" subtitle="Все пять треков включены без изменений." />
        <ul>{standardTracks.map(track => <Credit key={track.id} {...track} />)}</ul>
      </details>
    </section>
  );
}
