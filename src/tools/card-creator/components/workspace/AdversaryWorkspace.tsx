/** @jsxImportSource preact */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ArrowLeft, Download, Printer } from 'lucide-react';
import { useStream } from '../../../../core/hooks/useStream';
import { contentService, persistenceService, p2pSessionService } from '../../../../services/serviceRegistry';
import type { RawAdversary } from '../../../../domain/content/types';
import { validateCustomContentDraft } from '../../../../domain/content/customContentDraft';
import { AdversaryFields } from '../../../../ui/vtt/playerView/library/CompendiumEntityEditor';
import { AssetImage, Button, FilePicker, Notice, RichText, SectionHeader, SelectControl, Surface, Toolbar } from '../../../../ui/components/common';
import { cardDraft, parseCard, printableAdversary } from '../../lib/adversaryCard';
import { downloadAdversary, saveWorldAdversary } from '../../services/adversaryCardService';
import { exportCardAsPng } from '../../lib/exportUtils';
import '../../../../ui/vtt/playerView/player-tools.css';
import './adversary-workspace.css';

export default function AdversaryWorkspace({ onClose }: { onClose: () => void }) {
  const { adversaries } = useStream(contentService.content$);
  const worlds = useStream(persistenceService.storedWorlds$);
  const world = p2pSessionService.isConnectedPlayerSession() ? undefined : worlds.find(w => w.active);
  const custom = world ? adversaries.filter(a => a.raw.source_slugs?.includes('custom')) : [];
  const templates = adversaries.filter(a => !a.raw.source_slugs?.includes('custom'));
  const [original, setOriginal] = useState<{ worldId: string; record: RawAdversary }>();
  const [draft, setDraft] = useState(() => cardDraft());
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string }>();
  const [busy, setBusy] = useState(false);
  const [overflow, setOverflow] = useState(false);
  const paper = useRef<HTMLDivElement>(null);
  const card = printableAdversary(draft);
  const worldChanged = original && original.worldId !== world?.id;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  useLayoutEffect(() => {
    const el = paper.current;
    if (!el) return;
    const fit = () => {
      for (let n = 44; n >= 34; n -= 2) {
        el.style.setProperty('--adversary-font', `${n / 10}cqw`);
        if (el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth) break;
      }
      setOverflow(el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth);
    };
    fit();
    const resize = new ResizeObserver(fit);
    resize.observe(el);
    document.fonts.addEventListener('loadingdone', fit);
    return () => { resize.disconnect(); document.fonts.removeEventListener('loadingdone', fit); };
  }, [draft]);

  const discard = () => !dirty || window.confirm('Закрыть карточку без сохранения изменений?');
  function open(raw: RawAdversary = {}, record?: RawAdversary) {
    if (!discard()) return;
    setDraft(cardDraft(raw));
    setOriginal(record && world ? { worldId: world.id, record } : undefined);
    setDirty(false);
    setNotice(undefined);
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setNotice(undefined);
    try { await action(); }
    catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Не удалось обработать карточку.' }); }
    finally { setBusy(false); }
  }
  async function importFile(file: File) {
    const raw = parseCard(await file.text());
    const found = custom.find(a => a.raw.id === raw.id && a.raw.slug === raw.slug);
    // Preserve the file revision. A stale file can still be printed, but cannot overwrite newer world data.
    open(raw, found ? raw : undefined);
  }
  async function save() {
    if (!world || worldChanged) return;
    const record = await saveWorldAdversary(world.id, draft, original?.record);
    setOriginal({ worldId: world.id, record });
    setDraft(cardDraft(record));
    setDirty(false);
    setNotice({ tone: 'success', text: `Сохранено в справочнике мира «${world.name}».` });
  }
  async function output(print: boolean) {
    const error = validateCustomContentDraft('adversaries', draft);
    if (error) throw new Error(error);
    await document.fonts.ready;
    const node = paper.current!;
    await Promise.all(Array.from(node.querySelectorAll('img'), img => img.decode()));
    if (print) window.print();
    else await exportCardAsPng(node, card.name, { primeImages: true });
  }

  return (
    <div className="adversary-workspace">
      <div className="adversary-workspace__layout">
        <div className="adversary-workspace__controls">
          <SectionHeader title="Карточка противника" actions={
            <Button size="sm" disabled={busy} variant="ghost" iconBefore={<ArrowLeft size={15} />} onClick={() => discard() && onClose()}>К шаблонам</Button>
          } />
          <div className="adversary-workspace__sources">
            <SelectControl aria-label="Открыть противника" disabled={busy} value="" onChange={event => {
              const item = adversaries.find(a => a.id === event.currentTarget.value);
              event.currentTarget.value = '';
              if (item) open(item.raw, custom.includes(item) ? item.raw : undefined);
            }}>
              <option value="" disabled>Открыть противника…</option>
              {custom.length > 0 && <optgroup label={`Мир · ${world?.name}`}>{custom.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>}
              <optgroup label="Шаблоны справочника">{templates.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>
            </SelectControl>
            <Button size="sm" disabled={busy} onClick={() => open()}>Новый</Button>
            <FilePicker size="compact" label="Открыть JSON" hideLabel aspectRatio="3 / 1" accept=".json,application/json" previewContent={<span>Открыть JSON</span>} onFileSelect={file => run(() => importFile(file))} />
          </div>
          {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
          {worldChanged && <Notice tone="warning">Мир изменился. Скачайте JSON или откройте другую запись.</Notice>}
          <Surface className="player-compendium-editor" padding="md">
            <fieldset disabled={busy} className="player-custom-compendium-form">
              <AdversaryFields portable draft={draft} setField={(key, value) => {
                setDraft(current => ({ ...current, [key]: value }));
                setDirty(true);
                setNotice(undefined);
              }} />
            </fieldset>
          </Surface>
          <Toolbar>
            <Button size="sm" disabled={busy} iconBefore={<Download size={14} />} onClick={() => void run(async () => { await downloadAdversary(draft); setDirty(false); })}>Скачать JSON</Button>
            {world && !worldChanged && <Button size="sm" variant="primary" disabled={busy} onClick={() => void run(save)}>
              {original ? 'Обновить' : 'Добавить'} в мире «{world.name}»
            </Button>}
          </Toolbar>
        </div>
        <aside className="adversary-workspace__preview" aria-label="Предпросмотр печати">
          <SectionHeader title="Печать" subtitle="63 × 88 мм · масштаб 100%" />
          <div className="adversary-paper" ref={paper}>
            <div className="adversary-paper__body">
              {card.imageUrl && <AssetImage src={card.imageUrl} loading="eager" alt="" />}
              <h2>{String(draft.name || 'Без названия')}</h2>
              <strong>{card.role} · Ранг {card.tier}</strong>
              {card.summary && <p><i>{card.summary}</i></p>}
              {card.motives && <p><b>Мотивы и тактика</b> · {card.motives}</p>}
              <div className="adversary-paper__rules">
                <b>Сложность</b> {card.difficulty}　<b>Пороги</b> {card.thresholdsText}<br />
                <b>Раны</b> {card.hp}　<b>Стресс</b> {card.stress}
                {card.hordePerHp && <>　<b>На Рану</b> {card.hordePerHp}</>}
                <p><b>Атака</b> {card.attack} · {card.damage}</p>
                {card.experiencesText && <p><b>Опыт</b> · {card.experiencesText}</p>}
              </div>
              {card.features.map((f, i) => <article key={f.id ?? i}>
                <b>{f.name}</b>
                {(f.main_body || f.text) && <RichText text={String(f.main_body ?? f.text)} />}
              </article>)}
            </div>
          </div>
          {overflow && <Notice tone="warning">Текст не помещается на карточке. Сократите его перед печатью или сохраните JSON.</Notice>}
          <Toolbar>
            <Button disabled={busy || overflow} iconBefore={<Download size={15} />} onClick={() => void run(() => output(false))}>PNG</Button>
            <Button disabled={busy || overflow} variant="primary" iconBefore={<Printer size={15} />} onClick={() => void run(() => output(true))}>Печать / PDF</Button>
          </Toolbar>
        </aside>
      </div>
    </div>
  );
}
