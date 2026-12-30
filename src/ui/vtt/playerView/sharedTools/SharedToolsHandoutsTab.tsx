/** @jsxImportSource preact */
import { Ellipsis, EyeOff, Image, RadioTower, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'preact/hooks';
import { cleanMarkdownText } from '../../../../core/utils/markdownText';
import type { GameHandout, GameState } from '../../../../domain/rules/types';
import { assetIdFromReference, worldAssetImageSource } from '../../../../domain/game/assetReferences';
import { gameService, assetService } from '../../../../services/serviceRegistry';
import { ImagePreview } from "../../../components/common/ImagePreview";
import { AssetImage } from '../../../components/common/AssetImage';
import { Badge } from '../../../components/common/Badge';
import { Button } from '../../../components/common/Button';
import { Checkbox } from '../../../components/common/Checkbox';
import { ConfirmDialog } from '../../../components/common/ConfirmDialog';
import { EmptyState } from '../../../components/common/EmptyState';
import { TextAreaField, TextField } from '../../../components/common/Field';
import { IconButton } from '../../../components/common/IconButton';
import { ImageFilePicker } from '../../../components/common/ImageFilePicker';
import { ListItem } from '../../../components/common/ListItem';
import { SectionHeader } from '../../../components/common/SectionHeader';
import { ActionMenu, Toolbar, SegmentedControl, WorkspaceBrowser } from '../../../components/common';
import { cssImageUrl } from '../helpers';
import { renderRulesText } from '../sheetText';
import { handoutDeletionNotice, handoutPresentation } from '../handoutPresentation';
import type { TableViewRole } from '../types';

export function SharedToolsHandoutsTab({ game, role, initialHandoutId, onHandoutChange }: {
  game: GameState;
  role: TableViewRole;
  initialHandoutId?: string | null;
  onHandoutChange?: (handoutId: string) => void;
}) {
  const visibleHandouts = role === 'gm' ? game.handouts : game.handouts.filter((handout) => handout.visibleToPlayers);
  const [selectedHandoutId, setSelectedHandoutId] = useState(initialHandoutId ?? visibleHandouts[0]?.id ?? '');
  const selectedHandout = visibleHandouts.find((handout) => handout.id === selectedHandoutId) ?? visibleHandouts[0] ?? null;
  useEffect(() => {
    if (initialHandoutId && visibleHandouts.some((handout) => handout.id === initialHandoutId)) {
      setSelectedHandoutId(initialHandoutId);
      return;
    }
    if (selectedHandoutId && visibleHandouts.some((handout) => handout.id === selectedHandoutId)) return;
    setSelectedHandoutId(visibleHandouts[0]?.id ?? '');
  }, [initialHandoutId, selectedHandoutId, visibleHandouts]);

  const selectHandout = (handoutId: string) => {
    setSelectedHandoutId(handoutId);
    onHandoutChange?.(handoutId);
  };

  const addHandout = () => {
    const handout = gameService.addHandout({ title: `Раздатка ${game.handouts.length + 1}`, visibleToPlayers: false });
    selectHandout(handout.id);
  };

  return (
    <section className={`player-tools-section player-tools-handouts-section ${role === 'gm' ? '' : 'player-tools-handouts-section--readonly'}`}>
      <WorkspaceBrowser title="Раздатка" createLabel="Новая раздатка" onCreate={role === 'gm' ? addHandout : undefined}
        selected={selectedHandout?.id} back="Вся раздатка" list={open => (
          <nav className="player-tools-master-detail__list" aria-label="Список раздаток">
            {visibleHandouts.map((handout) => (
              <ListItem
                className={selectedHandout?.id === handout.id ? 'dh-is-selected' : ''}
                key={handout.id}
                title={handout.title || 'Без названия'}
                subtitle={role === 'gm' ? (game.presentedHandoutId === handout.id ? 'На столе и в раздатке' : handout.visibleToPlayers ? 'Доступна игрокам' : 'Черновик') : handoutPreview(handout.body)}
                leftAccessory={<HandoutThumbnail handout={handout} />}
                lines={2}
                align="start"
                onClick={() => { selectHandout(handout.id); open(); }}
              />
            ))}
            {!visibleHandouts.length && <EmptyState tone="transparent" icon={<Image size={22} />}
              title={role === 'gm' ? 'Раздаток пока нет' : 'Мастер ещё ничего не открыл'} />}
          </nav>
        )}>
        {selectedHandout && (role === 'gm'
          ? <HandoutEditor key={selectedHandout.id} handout={selectedHandout} presented={game.presentedHandoutId === selectedHandout.id} />
          : <HandoutReader handout={selectedHandout} />)}
      </WorkspaceBrowser>
    </section>
  );
}

function HandoutEditor({ handout, presented }: { handout: GameHandout; presented: boolean }) {
  const copy = handoutPresentation(handout.visibleToPlayers, presented);
  const [mode, setMode] = useState('edit');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const selectHandoutImage = async (file: File) => {
    const imageUrl = worldAssetImageSource(await assetService.saveFile(file));
    gameService.updateHandout(handout.id, { imageUrl });
  };

  return (
    <section className="player-tools-detail-editor player-tools-handout-editor" aria-label={`Редактор раздатки ${handout.title}`}>
      <SectionHeader
        title={handout.title || 'Без названия'}
        actions={(
          <Toolbar aria-label="Действия раздатки">
            <ActionMenu ariaLabel="Действия с раздаткой"
              items={[{ id: 'delete', label: 'Удалить раздатку', icon: <Trash2 size={14} />, onSelect: () => setDeleteOpen(true) }]}
              renderTrigger={props => <IconButton {...props} size="sm" aria-label="Действия с раздаткой" title="Действия с раздаткой"><Ellipsis size={16} /></IconButton>}
            />
          </Toolbar>
        )}
      />
      <div className="workspace-state">
        <Badge tone={handout.visibleToPlayers ? 'success' : 'gold'}>{copy.status}</Badge>
        {!handout.visibleToPlayers && <span>Видит только мастер</span>}
      </div>
      <SegmentedControl label="Просмотр раздатки" tone="gold" value={mode} onChange={setMode}
        options={[{ value: 'edit', label: 'Редактор' }, { value: 'preview', label: 'Вид игрока' }]} />
      {mode === 'preview' ? <HandoutReader handout={handout} /> : (
      <div className={handout.imageUrl ? 'player-tools-handout-editor__workspace' : 'handout-text-first'}>
        <div className="player-tools-handout-editor__fields">
          <TextField label="Название" value={handout.title} onInput={(event) => gameService.updateHandout(handout.id, { title: event.currentTarget.value })} />
          <TextAreaField label="Текст" rows={7} value={handout.body} placeholder="Что увидят игроки?" onInput={(event) => gameService.updateHandout(handout.id, { body: event.currentTarget.value })} />
        </div>
        <ImageFilePicker
          className="player-tools-handout-image"
          hideLabel={!handout.imageUrl} label="Изображение"
          imageUrl={handout.imageUrl ? cssImageUrl(handout.imageUrl) : ''}
          previewTitle={handout.title || 'Раздатка'}
          aspectRatio="4 / 3"
          onFileSelect={selectHandoutImage}
          selectedAssetId={assetIdFromReference(handout.imageUrl ?? '') ?? undefined}
          onAssetSelect={(asset) => gameService.updateHandout(handout.id, { imageUrl: worldAssetImageSource(asset) })}
          onClear={() => gameService.updateHandout(handout.id, { imageUrl: null })}
        />
      </div>)}
      <div className="handout-sharing">
          <Checkbox
            boxPosition="start"
            checked={handout.visibleToPlayers}
            label="Доступна игрокам в библиотеке"
            onChange={(event) => gameService.updateHandout(handout.id, { visibleToPlayers: event.currentTarget.checked })}
          />
        <p role="status">{copy.hint} Сообщения в чате сохранятся.</p>
        <Toolbar aria-label="Показ раздатки">
            {presented ? (
              <Button size="action" iconBefore={<EyeOff size={15} />} onClick={() => gameService.hidePresentedHandout()}>{copy.action}</Button>
            ) : (
              <Button variant="primary" size="action" iconBefore={<RadioTower size={15} />} onClick={() => gameService.presentHandout(handout.id)}>{copy.action}</Button>
            )}
        </Toolbar>
      </div>
      {deleteOpen && (
        <ConfirmDialog
          title={`Удалить раздатку «${handout.title || 'Без названия'}»?`}
          body={handoutDeletionNotice}
          onCancel={() => setDeleteOpen(false)}
          onConfirm={() => {
            setDeleteOpen(false);
            gameService.removeHandout(handout.id);
          }}
        />
      )}
    </section>
  );
}

function HandoutReader({ handout }: { handout: GameHandout }) {
  return (
    <article className="player-tools-handout-reader" aria-label={handout.title || 'Раздатка'}>
      {handout.imageUrl && <ImagePreview src={handout.imageUrl} title={handout.title || "Раздатка"} />}
      <SectionHeader title={handout.title || 'Без названия'} />
      <div className="player-tools-handout-reader__body">{renderRulesText(handout.body || 'Без текста')}</div>
    </article>
  );
}

function HandoutThumbnail({ handout }: { handout: GameHandout }) {
  return (
    <span className="player-tools-handout-thumbnail" aria-hidden="true">
      {handout.imageUrl ? <AssetImage src={cssImageUrl(handout.imageUrl)} alt="" /> : <Image size={16} />}
    </span>
  );
}

function handoutPreview(value: string): string {
  const text = cleanMarkdownText(value, { stripEmphasis: true }).replace(/\s+/g, ' ').trim();
  if (!text) return 'Без текста';
  return text.length > 90 ? `${text.slice(0, 87).trim()}…` : text;
}
