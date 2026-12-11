import { useMemo } from 'react';
import { withIntents } from '../engine/autoDraft';
import { suggestBans } from '../engine/bans';
import { evaluateDraft } from '../engine/evaluate';
import { inferPositions } from '../engine/positions';
import { suggest, type SuggestOptions } from '../engine/score';
import { useAuto } from '../state/autoStore';
import { useData } from '../state/dataStore';
import { useDraft } from '../state/draftStore';
import { useSettings } from '../state/settingsStore';

/** All engine results for the current draft, recomputed only when inputs change. */
export function useEngine() {
  const ds = useData((s) => s.loaded?.dataset ?? null);
  const comfort = useData((s) => s.comfort);
  const entered = useDraft((s) => s.draft);
  const intents = useAuto((s) => s.intents);
  const settings = useSettings((s) => s.settings);

  return useMemo(() => {
    if (!ds) return null;
    // Allied hovers count as picks when the user asked for it; our own hover never does (see reconcile).
    const draft = settings.usePreliminary ? withIntents(entered, intents) : entered;
    const base: SuggestOptions = { mode: 'team', myPos: settings.myPos, weights: settings.weights, showOffRole: settings.showOffRole, comfort };
    const allyReserve = settings.myPos !== null && !draft.ally.some((s) => s.hero !== null && s.pos === settings.myPos) ? settings.myPos : null;
    return {
      ds,
      forMe: settings.myPos !== null ? suggest(ds, draft, { ...base, mode: 'me' }) : [],
      forTeam: suggest(ds, draft, base),
      bans: suggestBans(ds, draft, base),
      evaluation: evaluateDraft(ds, draft),
      allyPlan: inferPositions(ds, draft.ally, allyReserve),
      enemyPlan: inferPositions(ds, draft.enemy),
    };
  }, [ds, comfort, entered, intents, settings.usePreliminary, settings.myPos, settings.weights, settings.showOffRole]);
}

export type EngineResult = NonNullable<ReturnType<typeof useEngine>>;
