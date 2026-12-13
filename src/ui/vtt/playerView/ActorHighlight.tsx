/** @jsxImportSource preact */
import { createContext, type ComponentChildren } from 'preact';
import { useContext, useState } from 'preact/hooks';

const Highlight = createContext<{
  current: string | null;
  set: (key: string | null) => void;
}>({ current: null, set: () => undefined });

export function ActorHighlight({ children }: { children: ComponentChildren }) {
  const [current, set] = useState<string | null>(null);
  return <Highlight.Provider value={{ current, set }}>{children}</Highlight.Provider>;
}

/** Roster rows represent actors. Several tokens can share one actor. */
export function useActorHighlight() {
  const { current, set } = useContext(Highlight);
  return ({ kind, actorId }: { kind: string; actorId: string }) => {
    const key = `${kind}:${actorId}`;
    return {
      'data-highlighted': current === key || undefined,
      onPointerEnter: (event: PointerEvent) => { if (event.pointerType === 'mouse') set(key); },
      onPointerLeave: () => set(null),
      onFocusIn: (event: FocusEvent) => {
        if (event.target instanceof Element && event.target.matches(':focus-visible')) set(key);
      },
      onFocusOut: () => set(null)
    };
  };
}
