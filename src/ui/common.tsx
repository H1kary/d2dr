import { create } from 'zustand';
import { useDraft } from '../state/draftStore';
import type { Hero, HeroId } from '../types';

export function Portrait({ hero, small = false }: { hero: Hero; small?: boolean }) {
  return (
    <img
      className={small ? 'portrait small' : 'portrait'}
      src={`/heroes/${hero.key}.webp`}
      alt={hero.name}
      draggable={false}
      loading="lazy"
    />
  );
}

export function RefreshIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" strokeLinecap="round" />
      <path d="M13.5 2.5v3h-3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function GearIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" strokeLinecap="round" />
    </svg>
  );
}

/** A window with its bottom panel: the draft analysis. */
export function PanelIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <rect x="1.75" y="2.25" width="12.5" height="11.5" rx="1.5" />
      <path d="M1.75 9.5h12.5" />
      <path d="M4.5 11.6h3M9.5 11.6h2" strokeLinecap="round" />
    </svg>
  );
}

/** Which hero the pointer rests on, for the details card. */
interface HoverStore {
  hero: HeroId | null;
  rect: DOMRect | null;
  show(hero: HeroId, el: Element): void;
  hide(): void;
}

let timer: ReturnType<typeof setTimeout> | undefined;

export const useHover = create<HoverStore>((set) => ({
  hero: null,
  rect: null,
  show(hero, el) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      // The element may have been removed while the pointer rested on it.
      if (el.isConnected) set({ hero, rect: el.getBoundingClientRect() });
    }, 350);
  },
  hide() {
    clearTimeout(timer);
    set({ hero: null, rect: null });
  },
}));

// Removing an element under the pointer never fires mouseleave: close the card on every draft change.
useDraft.subscribe((s, prev) => {
  if (s.draft !== prev.draft) useHover.getState().hide();
});

/** Props that make an element open the hero card on hover. */
export function hoverProps(hero: HeroId) {
  return {
    onMouseEnter: (e: React.MouseEvent) => useHover.getState().show(hero, e.currentTarget),
    onMouseLeave: () => useHover.getState().hide(),
  };
}

export const fmtSigned = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1).replace('.', ',')}`;
