import { useLayoutEffect, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import type { PlayerViewToken } from '../../../domain/tabletop/playerView';
import { overlappingTokenLabels, type TokenLabelGeometry } from './tokenLabelLayout';

export function useTokenLabelCollisions(boardRef: RefObject<HTMLDivElement>, tokens: PlayerViewToken[]): Set<string> {
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  useLayoutEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    let frame = 0;
    let movingUntil = 0;
    const measure = () => {
      const geometry: TokenLabelGeometry[] = [];
      board.querySelectorAll<HTMLButtonElement>('.player-token[data-token-id]').forEach(token => {
        const label = token.querySelector('footer');
        if (!label || !token.dataset.tokenId) return;
        geometry.push({
          id: token.dataset.tokenId,
          token: token.getBoundingClientRect(),
          label: label.getBoundingClientRect(),
          priority: token.classList.contains('player-token--character'),
          active: token.matches(':hover, :focus-visible, .dh-is-selected'),
          highlighted: token.hasAttribute('data-highlighted')
        });
      });
      const next = overlappingTokenLabels(geometry);
      setHidden(previous => previous.size === next.size && [...next].every(id => previous.has(id)) ? previous : next);
    };
    const tick = (time: number) => {
      frame = 0;
      measure();
      if (time < movingUntil) frame = requestAnimationFrame(tick);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(tick);
    };
    // The measured footer keeps its layout even when hidden. Observe font and
    // viewport changes, and follow the short position transitions on remote moves.
    const observer = new ResizeObserver(schedule);
    observer.observe(board);
    const activeObserver = new MutationObserver(schedule);
    board.querySelectorAll('.player-token').forEach(element => {
      observer.observe(element);
      const label = element.querySelector('footer');
      if (label) observer.observe(label);
      activeObserver.observe(element, { attributes: true, attributeFilter: ['class', 'data-highlighted'] });
    });
    const transition = (event: TransitionEvent) => {
      if (!(event.target instanceof HTMLElement) || !event.target.classList.contains('player-token') ||
          (event.propertyName !== 'left' && event.propertyName !== 'top')) return;
      movingUntil = performance.now() + 350;
      schedule();
    };
    board.addEventListener('transitionrun', transition);
    board.addEventListener('pointerover', schedule);
    board.addEventListener('pointerout', schedule);
    board.addEventListener('focusin', schedule);
    board.addEventListener('focusout', schedule);
    measure();
    return () => {
      observer.disconnect();
      activeObserver.disconnect();
      board.removeEventListener('transitionrun', transition);
      board.removeEventListener('pointerover', schedule);
      board.removeEventListener('pointerout', schedule);
      board.removeEventListener('focusin', schedule);
      board.removeEventListener('focusout', schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [boardRef, tokens]);
  return hidden;
}
