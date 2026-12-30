/** @jsxImportSource preact */
import { handoutDeletionNotice, handoutPresentation } from './handoutPresentation';
import { Archive, GalleryHorizontalEnd, Ellipsis, Eye, EyeOff, LockKeyhole, Pencil, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'preact/hooks';
import { useStream } from '../../../core/hooks/useStream';
import { characterHandSize } from '../../../domain/rules/characterRuleModifiers';
import { domainCardRecallStressCost, planDomainCardMove, type DomainCardMoveContext } from '../../../domain/rules/cardLoadout';
import { domainLabel } from '../../../domain/rules/constants';
import { automaticUsageTrackerCandidatesForCharacter, missingAutomaticUsageTrackerCandidates } from '../../../domain/rules/usageTrackers';
import type { Character, DomainCardRecord } from '../../../domain/rules/types';
import type { PlayerViewCharacterSummary } from '../../../domain/tabletop/playerView';
import type { HandEntry } from '../../../domain/tabletop/abilityHand';
import { isStoredWeapon } from '../../../domain/rules/weaponInventory';
import { toastService } from '../../../services/ToastService';
import { prefillCharacterRoll, prefillWeaponDamage } from './CharacterRollDialog';
import { WealthFields } from './playerChrome/feedCards/WealthFeedCard';
import { BeastformControls } from './BeastformControls';
import type { TableFeedItem } from '../../../domain/tabletop/feed';
import { characterService, contentService, feedService, gameService } from '../../../services/serviceRegistry';
import { UsageTrackerControl } from '../../characters/UsageTrackerControl';
import { ActionMenu, Badge, Button, Checkbox, ConfirmDialog, Dialog, IconButton, Notice, ResourcePips, RichChoicePicker, SectionHeader } from '../../components/common';
import { PlayerContextPanel } from './PlayerContextPanel';
import type { TableViewRole } from './types';
import styles from './AbilityHand.module.css';
import { FeedCard } from './playerChrome/feedCards/FeedCard';

interface PendingRecall {
  cardId: string;
  context: DomainCardMoveContext;
  replaceCardId: string;
}

export function ContentPreviewPanel({ item, role, playerActorId, onClose, onEditHandout }: {
  item: TableFeedItem;
  role: TableViewRole;
  playerActorId?: string | null;
  onClose: () => void;
  onEditHandout?: (handoutId: string) => void;
}) {
  return (
    <PlayerContextPanel ariaLabel="Предпросмотр" className={item.kind === 'handout' ? 'player-handout-context' : ''} closeLabel="Закрыть предпросмотр" onClose={onClose}>
        <article className={`player-activity-event player-activity-event--${item.kind} player-activity-event--${item.tone} player-activity-event--ephemeral`}>
          <FeedCard
            actorId={playerActorId ?? null}
            item={item}
            waitingForResult={false}
            role={role}
            onRevealToPublic={() => undefined}
          />
          {role === 'gm' && item.kind === 'handout' && item.handout && (
            <HandoutPreviewControls item={item} handoutId={item.handout.id} onClose={onClose} onEdit={onEditHandout} />
          )}
        </article>
    </PlayerContextPanel>
  );
}

export function CharacterCardControls({character, entry, hero, showCoins}: {
  character: Character;
  hero: PlayerViewCharacterSummary;
  entry: HandEntry;
  showCoins: boolean;
}) {
  const { beastforms } = useStream(contentService.content$);
  const { weapon, inventory: inventoryItem, source, special } = entry;
  const domain = 'inHand' in source ? source : null;
  const card = domain ? character.domainCards.find((candidate) => candidate.id === domain.id) : null;
  const trackerTarget = special === 'wealth' || special === 'beastform' ? null : source;
  const trackerKind = domain ? 'card' : inventoryItem ? 'inventory' : special === 'armor' ? 'armor' : 'feature';
  const trackers = trackerTarget && character.usageTrackers?.filter((candidate) => (
    candidate.targetKind === trackerKind && candidate.targetId === trackerTarget.id
  )) || [];
  const trackerCandidates = trackerTarget
    ? automaticUsageTrackerCandidatesForCharacter(character, trackerKind, trackerTarget.id)
    : [];
  const missingTrackerCandidates = missingAutomaticUsageTrackerCandidates(trackers, trackerCandidates);
  const hasDedicatedResource = Boolean(inventoryItem?.uses || ((domain?.tokens.max ?? 0) > 0));
  const showManualTrackerFallback = !hasDedicatedResource && trackers.length === 0 && trackerCandidates.length === 0;
  const trackerControls = trackerTarget && !showManualTrackerFallback ? (
    <>
      {domain && domain.tokens.max > 0 && (
        <ResourcePips
          current={Math.min(card?.tokens.value ?? domain.tokens.value, domain.tokens.max)}
          max={domain.tokens.max}
          tone="hope"
          variant="token"
          label={`Жетоны карты ${domain.name}`}
          showHeader={false}
          onChange={(value) => characterService.updateDomainCardTokens(character.id, domain.id, value)}
        />
      )}
      {trackers.map((tracker) => (
        <UsageTrackerControl
          inline
          key={tracker.id}
          characterId={character.id}
          targetKind={trackerKind}
          targetId={trackerTarget.id}
          targetName={trackerTarget.name}
          tracker={tracker}
        />
      ))}
      {missingTrackerCandidates.map(({ effect, tracker }) => (
        <UsageTrackerControl
          inline
          key={tracker.id}
          characterId={character.id}
          targetKind={trackerKind}
          targetId={trackerTarget.id}
          targetName={trackerTarget.name}
          suggestedId={tracker.id}
          suggestedUsage={effect}
          onlyWhenSuggested
        />
      ))}
    </>
  ) : null;

  if (special === 'wealth') return <WealthFields character={character} showCoins={showCoins} />;
  if (special === 'beastform') return <BeastformControls character={hero} beastforms={beastforms} />;
  return (
    <div className={styles.controls}>
      {trackerControls}
      {weapon && (
        <>
          <Button size="sm" variant="primary" onClick={() => prefillCharacterRoll(hero, {
            kind: 'weapon', title: weapon.name, subtitle: weapon.range, trait: weapon.trait,
            damageFormula: weapon.damageFormula, damageType: weapon.damageType
          })}>Атака</Button>
          <Button size="sm" onClick={() => prefillWeaponDamage(hero, weapon)}>Урон</Button>
          {!weapon.id.startsWith('beastform:') && (
            <Button size="sm" variant="ghost" aria-label={`Снять оружие ${weapon.name}`} onClick={() => {
              const result = characterService.unequipWeapon(character.id, weapon.id);
              if (!result.applied) toastService.show(result.message ?? 'Не удалось снять оружие.', 'error');
            }}>Снять</Button>
          )}
        </>
      )}
      {inventoryItem && inventoryItem.weapon !== undefined && (
        <Button size="sm" disabled={!isStoredWeapon(inventoryItem.weapon)} aria-label={`Надеть оружие ${inventoryItem.name}`} onClick={() => {
          const result = characterService.equipInventoryWeapon(character.id, inventoryItem.id);
          if (!result.applied) toastService.show(result.message ?? 'Не удалось надеть оружие.', 'error');
        }}>Надеть оружие</Button>
      )}
      {special === 'armor' && (
        <Button size="sm" onClick={() => characterService.setArmorEquipped(character.id, !hero.armor.equipped)}>
          {hero.armor.equipped ? 'Снять броню' : 'Надеть броню'}
        </Button>
      )}
      {inventoryItem && (inventoryItem.kind === 'consumable' || inventoryItem.uses) && (
        <>
          {inventoryItem.uses && (
            <ResourcePips
              current={inventoryItem.uses.current}
              label="Осталось"
              max={inventoryItem.uses.max}
              tone="hope"
              variant="token"
              onChange={(value) => characterService.adjustInventoryUses(character.id, inventoryItem.id, value - inventoryItem.uses!.current)}
            />
          )}
          <Button variant="primary" size="sm" disabled={!canUseInventoryItem(inventoryItem)} onClick={() => characterService.useInventoryItem(character.id, inventoryItem.id)}>
            Использовать
          </Button>
        </>
      )}
      {trackerTarget && showManualTrackerFallback && (
        <UsageTrackerControl
          inline
          compact={Boolean(weapon || inventoryItem?.weapon || inventoryItem?.kind === 'consumable' || special === 'armor')}
          characterId={character.id}
          targetKind={trackerKind}
          targetId={trackerTarget.id}
          targetName={trackerTarget.name}
        />
      )}
      {card && <DomainCardPreviewControls character={character} card={card} />}
    </div>
  );
}

function DomainCardPreviewControls({ character, card }: { character: Character; card: DomainCardRecord }) {
  const [pendingRecall, setPendingRecall] = useState<PendingRecall | null>(null);
  const [permanentCandidate, setPermanentCandidate] = useState(false);
  const hand = character.domainCards.filter((candidate) => Boolean(candidate.inLoadout) && !candidate.permanentlyVaulted);
  const handLimit = characterHandSize(character.ruleModifiers);
  const inHand = Boolean(card.inLoadout) && !card.permanentlyVaulted;
  const plan = useMemo(() => pendingRecall ? planDomainCardMove(character, {
    cardId: pendingRecall.cardId,
    to: 'hand',
    context: pendingRecall.context,
    replaceCardId: pendingRecall.replaceCardId || undefined
  }) : null, [character, pendingRecall]);

  const beginRecall = () => {
    if (hand.length < handLimit && domainCardRecallStressCost(card) === 0) {
      characterService.moveDomainCard(character.id, { cardId: card.id, to: 'hand', context: 'adventure' });
      return;
    }
    setPendingRecall({ cardId: card.id, context: 'adventure', replaceCardId: '' });
  };
  const recall = () => {
    if (!pendingRecall || !plan?.canApply) return;
    characterService.moveDomainCard(character.id, {
      cardId: card.id,
      to: 'hand',
      context: pendingRecall.context,
      replaceCardId: pendingRecall.replaceCardId || undefined
    });
    setPendingRecall(null);
  };

  return (
    <>
      {card.permanentlyVaulted ? <Badge>Навсегда в Хранилище</Badge> : inHand ? (
        <Button size="sm" variant="secondary" className={styles.moveCard} iconBefore={<Archive size={16} aria-hidden="true" />} onClick={() => characterService.moveDomainCard(character.id, { cardId: card.id, to: 'vault', context: 'adventure' })}>
          В Хранилище
        </Button>
      ) : (
        <>
          <Button size="sm" variant="secondary" className={styles.moveCard} iconBefore={<GalleryHorizontalEnd size={16} aria-hidden="true" />} onClick={beginRecall}>В Руку</Button>
          <ActionMenu
            ariaLabel={`Другие действия карты ${card.name}`}
            items={[{ id: 'permanent', label: 'Убрать навсегда', icon: <LockKeyhole size={14} />, onSelect: () => setPermanentCandidate(true) }]}
            renderTrigger={(props) => <IconButton {...props} size="sm" variant="ghost" title="Другие действия" aria-label={`Другие действия карты ${card.name}`}><Ellipsis size={15} /></IconButton>}
          />
        </>
      )}
      {pendingRecall && plan && (
        <Dialog className="player-domain-card-recall" aria-label={`Вернуть в Руку: ${card.name}`} onClose={() => setPendingRecall(null)}>
          <SectionHeader title={card.name} actions={<IconButton variant="ghost" size="sm" title="Закрыть" aria-label="Закрыть перемещение карты" onClick={() => setPendingRecall(null)}><X size={16} /></IconButton>} />
          {plan.stressCost > 0 ? <Notice tone="info">Цена возврата: {plan.stressCost} Стресс.</Notice> : null}
          {domainCardRecallStressCost(card) > 0 && (
            <Checkbox layout="row" checked={pendingRecall.context === 'rest'} label="Во время отдыха — без Стресса" onChange={(event) => setPendingRecall((current) => current ? { ...current, context: event.currentTarget.checked ? 'rest' : 'adventure' } : current)} />
          )}
          {plan.handSize >= plan.handLimit && (
            <RichChoicePicker
              label="Заменить карту в Руке"
              value={pendingRecall.replaceCardId}
              placeholder="Выберите карту"
              items={hand.map((candidate) => ({ id: candidate.id, title: candidate.name, subtitle: `${domainLabel(candidate.domain)} ${candidate.level}`, description: candidate.text, imageUrl: candidate.imageUrl ?? '' }))}
              onChange={(itemId) => setPendingRecall((current) => current ? { ...current, replaceCardId: itemId } : current)}
            />
          )}
          {plan.issues.length > 0 && <p className="form-hint">{plan.issues.map((issue) => issue.message).join(' ')}</p>}
          <div className="player-domain-card-dialog-actions">
            <Button onClick={() => setPendingRecall(null)}>Отмена</Button>
            <Button variant="primary" disabled={!plan.canApply} onClick={recall}>Вернуть в Руку</Button>
          </div>
        </Dialog>
      )}
      {permanentCandidate && (
        <ConfirmDialog
          title={`Навсегда убрать «${card.name}»?`}
          body="Карта останется в Хранилище, и обычным действием вернуть её больше нельзя. Отмена останется доступна в Истории листа."
          confirmLabel="Убрать навсегда"
          onCancel={() => setPermanentCandidate(false)}
          onConfirm={() => { characterService.permanentlyVaultDomainCard(character.id, card.id); setPermanentCandidate(false); }}
        />
      )}
    </>
  );
}

function HandoutPreviewControls({ item, handoutId, onClose, onEdit }: { item: TableFeedItem; handoutId: string; onClose: () => void; onEdit?: (handoutId: string) => void }) {
  const game = useStream(gameService.game$);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const handout = game.handouts.find((candidate) => candidate.id === handoutId);
  if (!handout) return null;
  const presented = game.presentedHandoutId === handout.id && handout.visibleToPlayers;
  const copy = handoutPresentation(handout.visibleToPlayers, presented);
  return (
    <>
      <div className="player-content-preview__actions">
        <div className="player-handout-context__status">
          <Badge tone={presented ? 'gold' : 'neutral'}>{copy.status}</Badge>
          <ActionMenu
            ariaLabel={`Действия: ${handout.title || 'Без названия'}`}
            items={[
              { id: 'edit', label: 'Редактировать', icon: <Pencil size={14} />, disabled: !onEdit, onSelect: () => { onClose(); onEdit?.(handout.id); } },
              { id: 'delete', label: 'Удалить', icon: <Trash2 size={14} />, onSelect: () => setDeleteOpen(true) }
            ]}
            renderTrigger={(props) => <IconButton {...props} size="sm" variant="ghost" title="Действия" aria-label={`Действия: ${handout.title || 'Без названия'}`}><Ellipsis size={15} /></IconButton>}
          />
        </div>
        <div className="player-handout-context__action">
          <Button size="sm" variant={presented ? 'ghost' : 'primary'} iconBefore={presented ? <EyeOff size={14} /> : <Eye size={14} />} onClick={() => presented ? gameService.hidePresentedHandout() : gameService.presentHandout(handout.id)}>
            {copy.action}
          </Button>
          <p className="form-hint" role="status">{copy.hint}</p>
        </div>
        {item.ephemeral && item.handout && (
          <div className="player-handout-context__action">
            <Button variant="secondary" size="sm" type="button"
              aria-label={`Отправить в чат раздатку ${handout.title || item.title}`}
              iconBefore={<Eye size={13} aria-hidden="true" />}
              onClick={() => {
                if (!item.handout) return;
                feedService.addHandout('Мастер', item.handout, { title: 'Раздатка' });
                onClose();
              }}>
              Отправить в чат
            </Button>
            <p className="form-hint">В чат уйдёт отдельная копия. Удаление раздатки её не отзовёт.</p>
          </div>
        )}
      </div>
      {deleteOpen && <ConfirmDialog title={`Удалить «${handout.title || 'Без названия'}»?`} body={handoutDeletionNotice} onCancel={() => setDeleteOpen(false)} onConfirm={() => { gameService.removeHandout(handout.id); onClose(); }} />}
    </>
  );
}

function canUseInventoryItem(item: Character['inventory'][number]): boolean {
  if (item.quantity <= 0) return false;
  return item.uses ? item.uses.current > 0 || item.quantity > 1 : true;
}
