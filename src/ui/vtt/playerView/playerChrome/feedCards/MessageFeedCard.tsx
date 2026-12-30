/** @jsxImportSource preact */
import { libraryMessageText } from '../../../../../domain/content/libraryPresentation';
import type { TableFeedItem } from '../../../../../domain/tabletop/feed';
import { renderRulesText } from '../../sheetText';
import { FeedActorHeader, FeedCardHeader } from './RollFeedCard';

export function MessageFeedCard({ item }: { item: TableFeedItem }) {
  return (
    <>
      {item.kind === 'message' || (item.kind === 'system' && item.id !== 'feed-empty') ? (
        <FeedActorHeader item={item} name={item.title} label={item.kind === 'message' && item.kicker === 'Сообщение' ? undefined : item.kicker} />
      ) : (
        <>
          <FeedCardHeader item={item} label={item.kicker} />
          <strong>{item.title}</strong>
        </>
      )}
      <p>{renderRulesText(item.kind === 'system' ? libraryMessageText(item.body) : item.body)}</p>
    </>
  );
}
