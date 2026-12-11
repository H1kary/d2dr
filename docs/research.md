# Ресёрч источников данных и платформы (20.10.2026)

## Вывод
- Основной источник: **STRATZ GraphQL** (пабовые матчапы vs/with по рангу, винрейт и доля по позициям 1–5).
- Запасной и статика: **OpenDota** (`/heroStats`, `/constants/*`, `/explorer` по `public_matches`) + **dota2.com datafeed**.
- GSI отдаёт `draft` только зрителям/в CM-лобби; в пабах — только фаза, сторона и свой герой. Поэтому пики
  читаются с экрана (верхняя полоса), а GSI говорит, когда читать и за какую команду мы играем (см. ниже).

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

## Верхняя полоса экрана выбора героев (29.10.2026)
- Полоса масштабируется по высоте экрана и центрирована: в единицах «1/1080 высоты» геометрия одинакова на
  1920×1080, 2560×1440, 3840×2160. Слоты шириной ~107: Radiant с −741 от центра шагом 124, Dire с +137.
- Портрет в слоте — та же картинка героя, что на CDN Valve (`dota_react/heroes/*.png`), уменьшенная в 1,35 раза.
  Наведённый (не взятый) герой — серый, смещение (13; 0,5) px картинки; взятый — цветной, (17; −8) слева и
  (3; −8) справа (рамки наклонены в разные стороны). Корреляция по яркости с эталоном 0,82–0,97, отрыв от
  второго места 0,11–0,55.
- Признак пика — цветная полоса игрока: сверху слота после пика, снизу до него (0% / 99–100% ширины).
- Нижнюю часть портрета закрывает значок ранга — сравнивается только верх (линии 8–40).
- Пустой слот — плавный градиент: плоскость объясняет 90% дисперсии против ≤61% у портретов.
- Свой слот — по цвету ника: ярко-белый с голубым (231,241,255), у остальных серо-голубой (144,162,186),
  у игрока, который ещё выбирает, нейтрально-белый с подсветкой. Подсветка под слотом — «ещё выбирает», а не «свой».
- Ограничение: портрет героя в наборе предметов бывает другим (Skywrath Mage) — такой слот «не распознан».
- Не проверено на живом клиенте: правая сторона для наведённых героев (смещение взято по аналогии), 16:10 и 21:9,
  поле `player.team_slot` в GSI, захват в эксклюзивном полноэкранном режиме.
