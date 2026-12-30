/** @jsxImportSource preact */
import type { ComponentChildren } from 'preact';
import { Heart, Shield, Zap } from 'lucide-react';
import type { PlayerViewCharacterSummary } from '../../../domain/tabletop/playerView';
import { Avatar, Badge, ListItem, ResourcePips } from '../../components/common';
import { cssImageUrl, initials, signed, compactDamageTypeLabel } from './helpers';
import { SheetSection, TrackRow } from './PlayerSheetControls';
import { SheetHero } from './SheetContent';
import { renderRulesText } from './sheetText';

type PartyMember = { character: PlayerViewCharacterSummary; playerName: string };

export function PartyRoster({ navigation, members, onInspect }: {
  navigation?: ComponentChildren;
  members: PartyMember[];
  onInspect: (id: string) => void;
}) {
  return (
    <div className="player-character-panel-shell">
      {navigation}
      <aside className="player-character-panel" aria-label="Группа" data-vtt-side-panel>
        <SheetSection title="Группа">
          {members.map(({ character, playerName }) => (
            <ListItem key={character.id} title={character.name} subtitle={playerName || character.subtitle}
              tooltip={`Открыть лист ${character.name}`}
              leftAccessory={<Avatar src={character.portraitUrl ? cssImageUrl(character.portraitUrl) : undefined} fallback={initials(character.name)} size="sm" />}
              rightAccessory={<span className="player-party-roster__resources" title="Надежда / Раны / Стресс">
                <span>Надежда {character.hope.value}/{character.hope.max}</span>
                <span>Раны {character.hp.marked}/{character.hp.max}</span>
                <span>Стресс {character.stress.marked}/{character.stress.max}</span>
              </span>}
              onClick={() => onInspect(character.id)} />
          ))}
        </SheetSection>
      </aside>
    </div>
  );
}

// This is deliberately presentation-only, not CharacterSheet with hidden buttons.
// There are no mutation services, roll drafts or interactive card macros here.
export function PartyReadOnlySheet({ navigation, character, playerName }: PartyMember & { navigation?: ComponentChildren }) {
  const armorRemaining = Math.max(0, character.armor.score - character.armor.marked);
  const trackerCounters = (kind: 'feature' | 'card' | 'inventory', targetId: string) => character.usageTrackers
    .filter(tracker => tracker.targetKind === kind && tracker.targetId === targetId)
    .map(tracker => `${tracker.label}: ${tracker.current}/${tracker.max}`);
  const counterLabel = (...counters: Array<string | undefined>) => counters.filter(Boolean).join(' / ') || undefined;
  const active = character.domainCards.filter(card => card.inHand);
  const vault = character.domainCards.filter(card => !card.inHand);
  return (
    <div className="player-character-panel-shell">
      {navigation}
      <aside className="player-character-panel player-character-panel--party" aria-label={`Лист союзника: ${character.name}`} data-vtt-side-panel>
        <SheetHero imageUrl={character.portraitUrl} title={character.name}
          subtitle={`Уровень ${character.level} / ${character.subtitle || character.className}`}
          meta={[playerName, `Мастерство ${character.proficiency}`].filter(Boolean)}
          action={<span className="player-party-readonly-badge"><Badge tone="neutral">Только просмотр</Badge></span>} />
        <SheetSection title="Ресурсы">
          <ResourcePips current={character.hope.value} max={character.hope.max} tone="hope" variant="token" label="Надежда" />
          <section className="player-track-list">
            <TrackRow icon={<Heart size={16} aria-hidden="true" />} label="Раны" value={character.hp.marked} max={character.hp.max} />
            <TrackRow icon={<Zap size={16} aria-hidden="true" />} label="Стресс" value={character.stress.marked} max={character.stress.max} tone="stress" />
            <div className="player-track-row">
              <Shield size={16} aria-hidden="true" /><span>Броня</span>
              <ResourcePips current={character.armor.marked} max={character.armor.score} tone="armor" variant="token" label="Броня" showHeader={false} />
              <strong>{armorRemaining}/{character.armor.score}</strong>
            </div>
          </section>
          <section className="player-threshold-row" aria-label="Пороги урона">
            <div><span>Лёгкий</span><strong>&lt; {character.thresholds.major}</strong></div>
            <div><span>Ощутимый</span><strong>{character.thresholds.major}+</strong></div>
            <div><span>Тяжёлый</span><strong>{character.thresholds.severe}+</strong></div>
          </section>
          <ListItem title="Уклонение" value={String(character.evasion)} density="compact" />
          {character.conditions.length > 0 && <div className="player-party-statuses">{character.conditions.map(condition => <Badge key={condition.id}>{condition.name}</Badge>)}</div>}
        </SheetSection>
        <SheetSection title="Характеристики и опыт">
          <section className="player-trait-grid">
            {character.traits.map(trait => <div className="player-party-trait" key={trait.id}><span>{trait.label}</span><strong>{signed(trait.value)}</strong></div>)}
          </section>
          {character.experiences.map(experience => <ListItem key={experience.id} title={experience.name} value={signed(experience.modifier)} density="compact" />)}
        </SheetSection>
        <SheetSection title="Карты в руке" emptyLabel="Нет карт в руке.">
          {active.map(card => <ReadOnlyAbility key={card.id} title={card.name} subtitle={`${card.domainLabel} / Уровень ${card.level}`} imageUrl={card.imageUrl} text={card.text} counter={counterLabel(card.tokens.max > 0 ? `${card.tokens.value}/${card.tokens.max}` : undefined, ...trackerCounters('card', card.id))} />)}
        </SheetSection>
        <SheetSection title="Свойства" emptyLabel="Нет свойств.">
          {character.features.map(feature => <ReadOnlyAbility key={feature.id} title={feature.name} subtitle={feature.sourceLabel} imageUrl={feature.imageUrl} text={feature.text} counter={counterLabel(...trackerCounters('feature', feature.id))} />)}
        </SheetSection>
        {vault.length > 0 && <SheetSection title="Карты в запасе">
          {vault.map(card => <ReadOnlyAbility key={card.id} title={card.name} subtitle={`${card.domainLabel} / Уровень ${card.level}`} imageUrl={card.imageUrl} text={card.text} />)}
        </SheetSection>}
        <SheetSection title="Снаряжение">
          {character.weapons.map(weapon => <ReadOnlyAbility key={weapon.id} title={weapon.name} subtitle={`${weapon.traitLabel} / ${weapon.range} / ${weapon.damage} ${compactDamageTypeLabel(weapon.damageType)}`} text={weapon.featureText} />)}
          <ReadOnlyAbility title={character.armor.name || 'Броня'} subtitle={`Броня ${character.armor.score}`} text={character.armor.feature} />
          {character.inventory.map(item => <ListItem key={item.id} title={item.name}
            subtitle={counterLabel(item.uses ? `Использования: ${item.uses.current}/${item.uses.max}` : undefined, ...trackerCounters('inventory', item.id))}
            value={String(item.quantity)} density="compact" />)}
          {character.companion && <ListItem title={character.companion.name} subtitle={`Компаньон / Уклонение ${character.companion.evasion}`} value={`Стресс ${character.companion.stress.marked}/${character.companion.stress.max}`} />}
        </SheetSection>
      </aside>
    </div>
  );
}

function ReadOnlyAbility({ title, subtitle, imageUrl, text, counter }: {
  title: string; subtitle?: string; imageUrl?: string; text?: string; counter?: string;
}) {
  if (!text?.trim()) return <ListItem title={title} subtitle={subtitle} value={counter} />;
  return <details className="player-party-ability">
    <summary>
      {imageUrl && <Avatar src={cssImageUrl(imageUrl)} fallback={initials(title)} size="sm" />}
      <span><strong>{title}</strong>{subtitle && <small>{subtitle}</small>}</span>
      {counter && <Badge>{counter}</Badge>}
    </summary>
    <p>{renderRulesText(text, {cleanHtml:true})}</p>
  </details>;
}
