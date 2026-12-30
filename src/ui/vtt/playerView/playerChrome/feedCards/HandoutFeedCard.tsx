/** @jsxImportSource preact */
import type { TableFeedItem } from '../../../../../domain/tabletop/feed';
import { ImagePreview } from '../../../../components/common/ImagePreview';
import { renderRulesText } from '../../sheetText';
import { FeedCardHeader } from './RollFeedCard';

export function HandoutFeedCard({ item }: { item: TableFeedItem }) {
  const handout = item.handout;
  const isPreview = Boolean(item.ephemeral && handout);
  const content = (
    <div className={`feed-handout-card${isPreview ? ' feed-handout-card--preview' : ''}`}>
      {handout?.imageUrl && <ImagePreview src={handout.imageUrl} title={handout.title || item.title} />}
      <div>
        <strong>{handout?.title ?? item.title}</strong>
        <p>{renderRulesText(handout?.body || item.body)}</p>
      </div>
    </div>
  );
  if (isPreview) return content;
  return (
    <>
      <FeedCardHeader item={item} label={item.kicker || 'Раздатка'} />
      {content}
    </>
  );
}
