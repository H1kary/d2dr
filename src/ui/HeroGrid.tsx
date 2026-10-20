import { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import { buildIndex, searchHeroes } from '../engine/search';
import { ATTR_LABEL } from '../i18n/ru';
import { heroes } from '../state/dataStore';
import { type Target, useDraft } from '../state/draftStore';
import type { Attr, Hero, HeroId, Pos } from '../types';
import { hoverProps, Portrait } from './common';
import { Bans } from './DraftBoard';

const index = buildIndex(heroes);
const ATTRS: Attr[] = ['str', 'agi', 'int', 'all'];
const TARGETS: { t: Target; label: string; key: string }[] = [
  { t: 'ally', label: 'Союзники', key: 'F1' },
  { t: 'enemy', label: 'Враги', key: 'F2' },
  { t: 'ban', label: 'Бан', key: 'F3' },
];

interface Props {
  recommended: Set<HeroId>;
}

export const HeroGrid = forwardRef<HTMLInputElement, Props>(function HeroGrid({ recommended }, searchRef) {
  const [query, setQuery] = useState('');
  const draft = useDraft((s) => s.draft);
  const target = useDraft((s) => s.target);
  const setTarget = useDraft((s) => s.setTarget);
  const add = useDraft((s) => s.add);

  const owner = useMemo(() => {
    const m = new Map<HeroId, 'ally' | 'enemy' | 'ban'>();
    for (const s of draft.ally) if (s.hero !== null) m.set(s.hero, 'ally');
    for (const s of draft.enemy) if (s.hero !== null) m.set(s.hero, 'enemy');
    for (const b of draft.bans) m.set(b, 'ban');
    return m;
  }, [draft]);

  const results = useMemo(() => (query.trim() ? searchHeroes(index, query) : null), [query]);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(noticeTimer.current), []);

  const tryAdd = (hero: HeroId, where: Target) => {
    const result = add(hero, where);
    if (result === 'ok') {
      setQuery('');
      setNotice(null);
      return;
    }
    const why = result === 'taken' ? 'Этот герой уже выбран или забанен' : where === 'ban' ? 'Банов уже максимум' : `${where === 'ally' ? 'Союзники' : 'Враги'}: уже 5 героев`;
    setNotice(why);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 2500);
  };

  const pick = (hero: Hero, e: React.MouseEvent) => {
    if (owner.has(hero.id)) return;
    tryAdd(hero.id, e.ctrlKey || e.metaKey ? 'ban' : e.button === 2 ? 'enemy' : target);
  };

  const button = (h: Hero) => {
    const taken = owner.get(h.id);
    return (
      <button
        key={h.id}
        className={taken ? `hero-btn taken ${taken}` : 'hero-btn'}
        onClick={(e) => pick(h, e)}
        onContextMenu={(e) => {
          e.preventDefault();
          pick(h, e);
        }}
        aria-label={h.name}
        aria-disabled={!!taken}
        {...hoverProps(h.id)}
      >
        <Portrait hero={h} />
        <span className="label">{h.name}</span>
        {!taken && recommended.has(h.id) && <span className="star" title="В топе рекомендаций" />}
      </button>
    );
  };

  return (
    <section aria-label="Герои">
      <div className="picker-head">
        <input
          ref={searchRef}
          className="search"
          type="search"
          placeholder="Поиск: «пудж», «ам», «sf»…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const first = results?.find((h) => !owner.has(h.id));
              if (first) tryAdd(first.id, target);
            } else if (e.key === 'Escape') {
              setQuery('');
              e.currentTarget.blur();
            } else if (!query && !e.repeat) {
              // After "name + Enter" focus stays here: with an empty box the draft shortcuts still work.
              // Auto-repeat is ignored so holding Backspace to clear the box never removes picks.
              const d = useDraft.getState();
              if (/^[1-5]$/.test(e.key)) {
                e.preventDefault();
                d.setLastPos(Number(e.key) as Pos);
              } else if (e.key === 'Backspace') {
                e.preventDefault();
                d.removeLast();
              } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
                e.preventDefault();
                d.undo();
              }
            }
          }}
          aria-label="Поиск героя"
        />
        <div className="segmented target" role="group" aria-label="Куда добавлять">
          {TARGETS.map(({ t, label, key }) => (
            <button key={t} data-t={t} aria-pressed={target === t} onClick={() => setTarget(t)} title={`${label} (${key})`}>
              {label}
            </button>
          ))}
        </div>
        {notice && <span className="grid-notice" role="status">{notice}</span>}
        <Bans />
      </div>
      <div className="grid-wrap scroll" onContextMenu={(e) => e.preventDefault()}>
        {results ? (
          results.length ? (
            <div className="hero-grid">{results.map(button)}</div>
          ) : (
            <p className="empty-state">Никого не нашлось. Попробуйте английское имя или прозвище.</p>
          )
        ) : (
          ATTRS.map((attr) => (
            <div key={attr} className="attr-group">
              <h3>{ATTR_LABEL[attr]}</h3>
              <div className="hero-grid">
                {heroes.filter((h) => h.attr === attr).sort((a, b) => a.name.localeCompare(b.name)).map(button)}
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
});
