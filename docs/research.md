# Ресёрч источников данных и платформы (20.10.2026)

## Вывод
- Основной источник: **STRATZ GraphQL** (пабовые матчапы vs/with по рангу, винрейт и доля по позициям 1–5).
- Запасной и статика: **OpenDota** (`/heroStats`, `/constants/*`, `/explorer` по `public_matches`) + **dota2.com datafeed**.
- Автоопределение драфта игроку недоступно: GSI отдаёт `draft` только зрителям/в CM-лобби; в пабах — только
  фаза, сторона и свой герой. Остаётся распознавание экрана (отложено) — пользователь выбрал ручной ввод.

## STRATZ (`https://api.stratz.com/graphql`)
- Заголовки: `Authorization: Bearer <token>` (бесплатный, stratz.com/api → My Tokens) и **`User-Agent: STRATZ_API`**
  (иначе Cloudflare-челлендж). Без токена — 403.
- Лимиты (данные 2020 г., не подтверждены): 20/с, 250/мин, 2000/ч, 10000/сутки.
- `heroStats.heroVsHeroMatchup(heroId!, bracketBasicIds, take)` → `advantage/disadvantage[{heroId, vs[], with[]}]`,
  элемент `{heroId1, heroId2, matchCount, winCount, synergy, ...}`. Фильтр только по рангу, не по позиции.
- `heroStats.stats(bracketBasicIds, positionIds, groupByPosition)` → `{heroId, position, matchCount, winCount}`.
- `heroStats.winWeek(bracketIds, positionIds, gameModeIds)`; `laneOutcome(heroId, isWith, ...)`.
- Енумы: `RankBracketBasicEnum` {UNCALIBRATED, HERALD_GUARDIAN, CRUSADER_ARCHON, LEGEND_ANCIENT, DIVINE_IMMORTAL, ALL};
  `RankBracket` {HERALD..IMMORTAL}; позиции `POSITION_1..5`. Пересчёт — по четвергам 00:00 UTC.
- Смысл поля `synergy` не документирован → преимущество считаем сами из `winCount/matchCount`.

## OpenDota (`https://api.opendota.com/api`)
- Без ключа: 60/мин, 3000/сутки (по IP); премиум $0.01/100 запросов. CORS открыт.
- `/heroStats`: `1_pick..8_pick`, `1_win..8_win` (Herald..Immortal), `pub_*`, `turbo_*`, `pro_*`, базовые статы, `roles[]`.
- `/heroes/{id}/matchups` — **только про-матчи** за год → для пабов не годится.
- `/explorer?sql=` (15 с таймаут): `public_matches(radiant_team int[], dire_team int[], avg_rank_tier, radiant_win)` —
  пабовые контрпики/синергия ~3.4 с на героя за 2 дня.
- `/constants/abilities`: `dmg_type`, `bkbpierce`, `dispellable`, `behavior`, `attrib[{key,header,value}]`
  (структурированного поля «контроль» нет — выводим эвристикой).
- `/heroes/{id}/durations` — винрейт по длительности матча (про) → тайминг силы.
- `/players/{account_id}/heroes` — личная статистика (нужен открытый профиль).

## dota2.com datafeed
- `/datafeed/herodata?language=english&hero_id=N`: `role_levels[9]` (Carry, Support, Nuker, Disabler, Jungler,
  Durable, Escape, Pusher, Initiator), `attack_capability` (1 мили, 2 ренж), `complexity`, способности с
  `damage`, `immunity`, `dispellable`, `special_values`, `desc_loc`.
- Иконки: `https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/heroes/{short_name}.png`.

## Идеи из похожих проектов
- dota2picker: score = Σ advantage vs врагов + Σ synergy с союзниками; сжатие малых выборок.
- kSabchev/dota-drafter: эмпирический Байес (α≈400), «деной»-баны, лимиты тегов состава, перебор ролей (≤120).
- counterdraft: у каждого совета — список причин.

## Сборка под Windows с Linux
- `tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis` (только NSIS).
- Нужны: свежий Rust, clang, lld, llvm (`llvm-rc`), nsis, cargo-xwin — всё в Docker-образе `d2dr-build`.
