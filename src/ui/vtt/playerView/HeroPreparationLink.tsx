/** @jsxImportSource preact */
import { Copy } from 'lucide-react';
import { buildHeroPreparationUrl } from '../../../domain/p2p/sessionLinks';
import { gmLobbyService } from '../../../services/serviceRegistry';
import { IconButton } from '../../components/common/IconButton';
import { TextControl } from '../../components/common/Field';
import { currentSettingsInviteContext } from './helpers';

export function HeroPreparationLink() {
  const link = buildHeroPreparationUrl(currentSettingsInviteContext());
  return <div className="player-tools-invite-link">
    <TextControl readOnly aria-label="Ссылка для создания героя" value={link} onFocus={event => event.currentTarget.select()} />
    <IconButton aria-label="Копировать ссылку для создания героя" title="Копировать ссылку для создания героя"
      onClick={() => void gmLobbyService.copyInvite(link, {
        copied: 'Ссылка для создания героя скопирована.', manual: 'Скопируйте ссылку для создания героя вручную.'
      })}><Copy size={18} aria-hidden="true" /></IconButton>
  </div>;
}
