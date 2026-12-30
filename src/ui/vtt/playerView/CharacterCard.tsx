/** @jsxImportSource preact */
import { Minus, Pin, Plus, X } from 'lucide-react';
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { DOMAIN_CARD_TYPE_LABELS } from '@cards/lib/constants';
import { useStream } from '../../../core/hooks/useStream';
import { equipmentPickerImageBackdrop } from '../../../domain/content/equipmentPresentation';
import { DAMAGE_TYPE_LABELS } from '../../../domain/rules/constants';
import { recallLabel, type HandEntry } from '../../../domain/tabletop/abilityHand';
import type { PlayerViewAdversarySummary, PlayerViewCharacterSummary } from '../../../domain/tabletop/playerView';
import { characterService } from '../../../services/serviceRegistry';
import { AssetImage, Button, IconButton, ImagePreview, Notice, Surface } from '../../components/common';
import { isInteractiveAdversaryFeatureTextMacro, runAdversaryFeatureMacro } from './AdversarySheet';
import { prefillAdversaryAttack, prefillAdversaryDamage } from './AdversaryAttackConfirm';
import { parseContextualDiceMacros } from '../../../domain/rules/contextualDiceBindings';
import { cleanRulesTextForInlineMacros } from './sheetText';
import { RulesMacroText } from './domainCards/RulesMacroText';
import { prefillCharacterRoll, prefillPreparedDiceRoll } from './CharacterRollDialog';
import { CharacterCardControls } from './ContentPreviewPanel';
import { usePreviewHistory } from './PlayerContextPanel';
import { DomainCardMacroText } from './domainCards/DomainCardMacroText';
import { runDomainCardMacroAction } from './domainCards/domainCardMacroActions';
import type { PlayerViewDomainCard, PlayerViewDomainCardMacro } from './domainCards/types';
import { FeatureRules } from './playerChrome/feedCards/FeatureFeedCard';
import type { TableViewRole } from './types';
import styles from './AbilityHand.module.css';

export function CardReader({ hero, adversary, entry, role, showCoins, pinned, pin, togglePin, toggleVisibility, close, left, right, handOpen }: {
  hero: PlayerViewCharacterSummary | null;
  adversary?: PlayerViewAdversarySummary | null;
  entry: HandEntry;
  role: TableViewRole;
  showCoins: boolean;
  pinned: boolean;
  pin: () => void;
  togglePin: () => void;
  toggleVisibility?: () => void;
  close: () => void;
  left: number;
  right: number;
  handOpen: boolean;
}) {
  const reader = useRef<HTMLElement>(null);
  usePreviewHistory(pinned ? close : null);
  // A free-floating hand may have been dragged over the default reading area.
  useLayoutEffect(() => {
    const element = reader.current;
    const tray = document.querySelector('[data-card-tray] > section');
    if (!element) return;
    const place = () => {
      element.style.removeProperty('max-height');
      element.style.removeProperty('left');
      element.style.removeProperty('right');
      element.style.removeProperty('bottom');
      if (!tray) return;
      const rect = element.getBoundingClientRect();
      const hand = tray.getBoundingClientRect();
      if (hand.bottom <= rect.top || hand.top >= rect.bottom || hand.right <= rect.left || hand.left >= rect.right) return;
      // A dragged tray can cross the reader. Keep the sheet, chat and dice dock usable.
      if (hand.left - left >= rect.width + 20 || window.innerWidth - right - hand.right >= rect.width + 20) {
        element.style.left = 'auto';
        const offset = hand.left - left >= rect.width + 20 ? window.innerWidth - hand.left + 8 : right + 12;
        element.style.right = offset + 'px';
        return;
      }
      const dock = window.innerWidth > 920 ? 97 : 155;
      const top = rect.height < 489 ? rect.top : 76;
      const above = hand.top - top - 8;
      const below = window.innerHeight - dock - hand.bottom - 8;
      if (Math.max(above, below) < 170 && hand.left >= rect.width + 20) {
        // On a short display, use the space beside the tray before clipping the text.
        element.style.left = 'auto';
        element.style.right = (window.innerWidth - hand.left + 8) + 'px';
        return;
      }
      element.style.bottom = (above >= below ? window.innerHeight - hand.top + 8 : dock) + 'px';
      element.style.maxHeight = Math.max(above, below) + 'px';
    };
    place();
    // Recheck after the draggable tray has applied its new bounds.
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    const observer = new ResizeObserver(schedule);
    if (tray) observer.observe(tray);
    window.addEventListener('resize', schedule);
    tray?.addEventListener('lostpointercapture', place);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      tray?.removeEventListener('lostpointercapture', place);
    };
  }, [left, right, handOpen]);
  const character = useStream(characterService.characters$).entities[hero?.id ?? ''];
  const [result, setResult] = useState<{ message: string; tone: 'success' | 'warning' } | null>(null);
  if (!adversary && (!character || !hero)) return null;
  const { source } = entry;
  const pinLabel = pinned ? 'Снять закрепление' : 'Закрепить карту';
  const pinOnInteraction = (event: Event) => {
    if (!toggleVisibility && event.target instanceof Element && !event.target.closest('header')) pin();
  };
  const macro = (card: PlayerViewDomainCard, action: PlayerViewDomainCardMacro) => hero && character && runDomainCardMacroAction(card, action, {
    character: hero, role, sourceLabel: 'inHand' in source ? undefined : source.sourceLabel,
    openRollDraft: (draft) => prefillCharacterRoll(hero, draft),
    openDiceDraft: (draft) => prefillPreparedDiceRoll(character, draft, role),
    onResourceResult: setResult
  });
  return (
    <article ref={reader} className={styles.reader} aria-label={source.name} data-hand={handOpen} data-pinned={pinned} data-long-rules={source.text.length > 700}
      style={{ '--rail': right + 'px' }} onPointerDown={pinOnInteraction} onFocusIn={pinOnInteraction}>
      <CardFront entry={entry}>
        {adversary && !('inHand' in source)
          ? <AdversaryCardRules adversary={adversary} feature={source} />
          : 'inHand' in source
          ? <p><DomainCardMacroText card={source} role={role} onMacro={toggleVisibility ? undefined : macro} /></p>
          : <FeatureRules feature={source} onMacro={toggleVisibility ? undefined : macro} />}
      </CardFront>
      <header className={styles.tools}>
        {!toggleVisibility && <IconButton size="xs" variant="ghost" aria-label={pinLabel} title={pinLabel} aria-pressed={pinned} onClick={togglePin}>
          <Pin size={15} fill={pinned ? 'currentColor' : 'none'} aria-hidden="true" />
        </IconButton>}
        <IconButton size="xs" variant="ghost" aria-label="Закрыть карту" title={toggleVisibility ? 'Закрыть карту' : 'Закрыть карту (Esc)'} onClick={close}><X size={16} /></IconButton>
      </header>
      {toggleVisibility ? (entry.visibilityKey &&
        <Button variant="secondary" onClick={toggleVisibility}
          iconBefore={entry.hiddenFromTray ? <Plus size={16} /> : <Minus size={16} />}>
          {entry.hiddenFromTray ? 'Показать в колоде' : 'Скрыть из колоды'}
        </Button>
      ) : adversary ? (entry.adversaryAttack && <Surface className={styles.actions + " " + styles.adversaryActions} padding="sm" tone="solid" aria-label="Действия карты">
        <Button variant="primary" onClick={() => prefillAdversaryAttack(adversary)}>Атака</Button>
        <Button variant="secondary" onClick={() => prefillAdversaryDamage(adversary)}>Урон</Button>
      </Surface>) : hero && character && <Surface className={styles.actions} padding="sm" tone="solid" aria-label="Действия карты">
        {result && <Notice role="status" tone={result.tone}>{result.message}</Notice>}
        <CharacterCardControls hero={hero} character={character} entry={entry} showCoins={showCoins} />
      </Surface>}
    </article>
  );
}

// Wrap between words. A word wider than its slot gets an ellipsis inside
// that line. The reader and the accessible name always retain the full title.
function MiniTitle({ name }: { name: string }) {
  const parts = name.split(/(\s+)/);
  const longest = parts.reduce((length, part) => Math.max(length, part.length), 1);
  return (
    <span aria-hidden="true" className={styles.caption} style={{ '--longest': longest }}>
      {parts.map((part, index) => index % 2 ? part : <span key={index}>{part}</span>)}
    </span>
  );
}

// All sizes share the same art, banners and divider geometry. The miniatures have no live controls.
export function CardFront({ entry, mini = false, children }: { entry: HandEntry; mini?: boolean; children?: ComponentChildren }) {
  const { source, ornament, image } = entry;
  const [failedImage, setFailedImage] = useState<string>();
  const face = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const card = face.current;
    const body = paper.current;
    if (mini || !source.text || !card || !body) return;
    // Measure the real wrapped rules, including macros and the available area
    // after controls resize. Never truncate rules or shrink past a readable floor.
    const fit = () => {
      delete card.dataset.compactArt;
      body.style.removeProperty('--card-rules-size');
      const fits = () => body.scrollHeight <= body.clientHeight + 1 && card.scrollHeight <= card.clientHeight + 1;
      if (fits() || !card.clientHeight) return;
      card.dataset.compactArt = 'true';
      if (fits()) return;
      for (let size = parseFloat(getComputedStyle(body).fontSize) - .5; size >= 11.5; size -= .5) {
        body.style.setProperty('--card-rules-size', size + 'px');
        if (fits()) break;
      }
    };
    let frame = 0;
    let disposed = false;
    const schedule = () => {
      if (disposed) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    fit();
    const observer = new ResizeObserver(schedule);
    observer.observe(card);
    void document.fonts?.ready.then(schedule);
    return () => {
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [mini, entry.weapon, source.text, source.name, entry.detail]);
  const domain = 'inHand' in source ? source : undefined;
  const type = domain?.cardType?.toLowerCase();
  const label = type && Object.hasOwn(DOMAIN_CARD_TYPE_LABELS, type) ? DOMAIN_CARD_TYPE_LABELS[type] : entry.label;
  const [family, slug] = ornament?.split('/') ?? [];
  const layout = ornament ? family : entry.layout === 'ancestry' ? 'ancestry' : 'community';
  const divider = ornament ? `./image/${family}/divider/${slug}.webp` : `./image/${layout}/divider.webp`;
  return (
    <div ref={face} className={mini ? styles.mini : styles.face} data-brief={!entry.weapon && source.text.length < 145} data-layout={layout} data-kind={entry.special || entry.label}
      data-dark={entry.darkText} aria-hidden={mini || undefined}>
      <span className={styles.picture}>
        {image && image !== failedImage
          ? mini
            ? <AssetImage className={styles.art} src={image} alt="" draggable={false} loading="eager"
                data-backdrop={entry.zone === 'gear' ? equipmentPickerImageBackdrop(image) : undefined}
                onError={() => setFailedImage(image)} />
            : <ImagePreview src={image} title={source.name} imageClassName={styles.art} imageProps={{
                loading: 'eager', 'data-backdrop': entry.zone === 'gear' ? equipmentPickerImageBackdrop(image) : undefined,
                onError: () => setFailedImage(image)
              }} />
          : <Engraving entry={entry} />}
        {ornament && <span className={styles.ribbon}>
          <AssetImage src={`./image/${family}/banner/${slug}.webp`} alt="" loading="eager" />
          {domain && <b>{domain.level}</b>}
        </span>}
        {!mini && entry.recallCost != null && <span className={styles.recall} title={recallLabel(entry.recallCost)}>
          <AssetImage src="./image/domain/stress-cost.webp" alt="" /><b>{entry.recallCost}</b>
        </span>}
        <span className={styles.divider}><AssetImage src={divider} alt="" /><b>{label}</b></span>
      </span>
      {mini ? <MiniTitle name={source.name} /> : (
        <div ref={paper} className={styles.paper} tabIndex={0} aria-label="Текст карты">
          <h3>{source.name}</h3>
          {entry.weapon ? (
            <dl className={styles.stats}>
              <div><dt>Характеристика</dt><dd>{entry.weapon.traitLabel}</dd></div>
              <div><dt>Дистанция</dt><dd>{entry.weapon.range}</dd></div>
              <div><dt>{DAMAGE_TYPE_LABELS[entry.weapon.damageType]} урон</dt><dd>{entry.weapon.damage}</dd></div>
            </dl>
          ) : entry.adversaryAttack ? (
            <dl className={styles.stats}>
              <div><dt>Атака</dt><dd>{entry.adversaryAttack.modifier}</dd></div>
              <div><dt>Дистанция</dt><dd>{entry.adversaryAttack.range}</dd></div>
              <div><dt>{entry.adversaryAttack.damageType} урон</dt><dd>{entry.adversaryAttack.damage}</dd></div>
            </dl>
          ) : entry.detail && entry.detail !== label && <div className={styles.detail}>{entry.detail}</div>}
          {children}
        </div>
      )}
    </div>
  );
}

function Engraving({ entry }: { entry: HandEntry }) {
  const weapon = entry.adversaryAttack || entry.weapon || entry.inventory?.weapon;
  const armor = entry.special === 'armor';
  const coins = entry.special === 'wealth';
  const potion = entry.inventory?.kind === 'consumable';
  return (
    <svg className={styles.seal} aria-hidden="true" viewBox="-110 -60 220 120" fill="none" stroke="currentColor">
      <g opacity=".56" strokeWidth=".7">
        <path d="M-110 0H110M-99 -5H99M-99 5H99 M-68 0 0-55 68 0 0 55Z M-85 0 0-50 85 0 0 50Z" />
        <circle r="46" /><circle r="43" strokeDasharray="1 3" />
      </g>
      <circle r="39" fill="#181826" /><circle r="36" strokeWidth=".5" />
      <g strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
        {weapon ? <path d="M-11 16 19-14 23-24 13-20 -16 10 M-22 4 -5 21 M-13 13 -22 22 M-24 19 -19 24 M-9 9 18-18" />
          : armor ? <path d="M0-25Q11-17 22-18Q21 13 0 26Q-21 13-22-18Q-11-17 0-25Z M0-17 5-4 14 0 5 3 0 17 -5 3 -14 0 -5-4Z" />
          : coins ? <><circle cx="-8" cy="6" r="16" /><circle cx="-8" cy="6" r="12" /><path d="M-8-2 -4 6 -8 14 -12 6Z M-7-10A16 16 0 1 1 8 9 M-3-10A12 12 0 1 1 8 5" /></>
          : potion ? <path d="M-8-24H8V-18H-8Z M-5-18V-9C-35 13 -8 24 0 23C8 24 35 13 5-9V-18 M-15 4 Q-6-1 0 4T15 4 M-11 10Q-8 16 -3 16" />
          : <path d="M-22-10 0-23 22-10V12L0 24 -22 12Z M-22-10 0 2 22-10 M0 2V24 M-12-16 11-4V8 M-11-4 11-16" />}
      </g>
    </svg>
  );
}

function AdversaryCardRules({ adversary, feature }: { adversary: PlayerViewAdversarySummary; feature: import('../../../domain/tabletop/feed').TableFeedFeaturePreview }) {
  const text = cleanRulesTextForInlineMacros(feature.text);
  if (!text) return null;
  return <p><RulesMacroText text={text}
    macros={parseContextualDiceMacros({ ...feature, cardId: feature.id, text }, { proficiency: Number.NaN, level: Number.NaN, hp: adversary.hp })}
    isInteractive={isInteractiveAdversaryFeatureTextMacro}
    onMacro={(macro) => runAdversaryFeatureMacro(adversary, { ...feature, text }, macro, (draft) => prefillPreparedDiceRoll(adversary, draft, 'gm'))}
  /></p>;
}
