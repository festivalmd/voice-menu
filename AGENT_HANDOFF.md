# Agent Handoff — Menu & Admin (/pad)

_Снимок фактического состояния репозитория на 2026-12-18. Всё ниже сверено с файлами, `git status`, `git log` и запущенными офлайн-проверками._

## 1. Контекст и окружение

- **Платформа**: Cloudflare Pages + Pages Functions (`functions/`), локальный запуск — `wrangler pages dev .` (в `wrangler.toml`: `pages_build_output_dir = "."`, `compatibility_date = "2024-12-01"`).
- **Хранилище**:
  - KV: binding `CONFIG`, namespace id `ffa4b724a89343c09dc8da25a6b06386` (ключ конфига `menu-config`).
  - R2: binding `IMAGES`, bucket `voicemenu` (изображения меню и загруженные страницы).
- **Доступ к админке**: Basic Auth в `functions/_middleware.js` (`env.ADMIN_USER` / `env.ADMIN_PASS`; локально — `.dev.vars`, в git не попадает). Защищены `/pad`, `/pad.html`, `/api/admin/*` и любые мутирующие методы; гостевые `GET /api/config`, `GET /api/images/*` и статика открыты.
- **Ветка**: `main`, отслеживает `origin/main`.
- **HEAD**: `f31aa43 Fix menu subdomain OG tags` (`origin/main` = `f31aa43`). Предыдущие коммиты: `c7d8a5c Add Open Graph preview for menu`, `6d6d46b debug_debug`, `75cdb74 debug_last_commit`, `377b5d3 admin_fix24pxbold_user_modal_arrows_fix_clone _price_tag_styles_fix`, `98a784b Add fullscreen swipe slider for promo and birthday modals`, `52400cc keyboard_pointer_movement`, `4ba0470 duplicate_price_tag`.
- **Рабочая копия грязная (изменения не закоммичены, не проиндексированы, push не выполнялся)**:
  - Изменены (tracked): `.clinerules`, `assets/css/styles.css`, `assets/js/admin.js`, `assets/js/app.js`, `functions/api/admin/config.js`, `index.html`, `pad.html`.
  - Не отслеживаются (untracked): `verify-page-visibility.mjs`, `PROJECT_INFO.md`, `PROJECT_BRIEF_MENU.md`, `MENU CLINE.csv`.
  - `git diff --stat`: `.clinerules` +2/-1, `styles.css` +336/-50, `admin.js` +979/-115, `app.js` +225/-25, `functions/api/admin/config.js` +85/-1, `index.html` +2/-1, `pad.html` +82/-25. Итого 7 файлов, +1711/-218.
  - `index.html` в диффе содержит только пустую строку перед `</body>` и завершающий перевод строки — функциональных изменений нет.
- **Ограничения текущей сессии**: по указанию пользователя сервер (`wrangler pages dev`) и браузер не запускались, `git commit`/`push` не делались, `PROJECT_BRIEF_MENU.md` и `MENU CLINE.csv` не трогались.

## 2. Ключевые файлы проекта

- `index.html` — гостевая SPA-страница меню (Tailwind CDN, `i18n.js`, `app.js`).
- `pad.html` — админ-панель `/pad` (Tailwind CDN, `admin.js`, `initializeAdmin()`); редактор ценников, загрузка изображений, вкладки.
- `config.json` — исходный/локальный конфиг (секции, страницы, цены); в рабочей копии **не изменён**.
- `assets/js/app.js` — гостевая логика: рендер секций/страниц, видимость страниц (`isPageHidden`, `normalizePage`, `visiblePages`, `legacyPageId`, `isTargetAvailable`), навигация, модалки-слайдеры, теги цен (`renderPriceTags`), `fontSizeToCqw`, WAAPI-анимации `applyPriceAnimation`.
- `assets/js/admin.js` — админ SPA: нормализация страниц (`normalizePage`, `normalizeConfigPages`), `findPage`, `setPageVisibility`, загрузка (`handleUpload`/`confirmUpload`), редактор ценников (режимы PLACE/PRICE, drag/resize, мультивыделение, групповой drag, copy/paste разметки, массовое применение стиля, дублирование/удаление зон), `savePrices`, `syncCurrentImageZones`, `buildZonesForSave`.
- `assets/js/i18n.js` — i18n (RO/RU/EN), `data-i18n`.
- `assets/css/styles.css` — Tailwind + кастомные стили: ценники, `.price-style-*` (textStyle), выделение зон, адаптив редактора, модалки/слайдеры, подсказки стрелок.
- `locales/ro.json`, `locales/ru.json`, `locales/en.json` — переводы.
- `functions/_middleware.js` — Basic Auth для админки и мутирующих запросов.
- `functions/api/config.js` — публичный `GET /api/config` (KV `menu-config`, без нормализации).
- `functions/api/admin/config.js` — `GET/PUT /api/admin/config`; `normalizePage`/`normalizeConfig` (стабильные id, `hidden` boolean по умолчанию `false`, сохранение `priceZones`/`prices`), версия конфига и `updatedAt` при PUT. В рабочей копии **изменён** (нормализация), дефолт `hidden` для legacy-страниц намеренно `false`.
- `functions/api/admin/upload.js` — `POST /api/admin/upload`: файл → R2 (`menu/<sectionId>/<ts>-<rand>.<ext>`), возвращает `{ success, url }`.
- `functions/api/admin/images/[id].js` — `DELETE /api/admin/images/:id` (удаление объекта из R2).
- `functions/api/images/[key].js` и `functions/api/images/[[path]].js` — отдача изображений из R2 (короткие/вложенные ключи, `Cache-Control: immutable`).
- `wrangler.toml` — конфигурация Pages, KV и R2 binding'ов.
- `.clinerules` — техправила проекта (в рабочей копии дополнены описанием `hidden` и видимости страниц).
- `.dev.vars` — локальные секреты (`ADMIN_USER`, `ADMIN_PASS`), **не коммитить**.
- `.gitignore` — исключает `.wrangler/`, `.wrangler-dev.log`, `.dev.vars`, `.env*`, `.kilo/`, `*.log`, `test.jpg`, `test2.jpg`, `test3.jpg`, `test-config.json`, `node_modules/` и т.п.
- `README.md` — старый README (описывает Vercel/статический запуск; фактический деплой — Cloudflare Pages через wrangler).
- `HANDOFF.md`, `voice_menu_project_brief.md` — прежние заметки (в git, в рабочей копии не изменялись).
- Проверочные скрипты (офлайн, Node ESM, без зависимостей):
  - `verify-slider-hints.mjs` (tracked) — подсказки/edge-зоны модальных слайдеров; **в текущей рабочей копии 2 проверки падают** (см. §6).
  - `verify-slider-hint-loop.mjs` (tracked) — цикл подсказок стрелок; проходит.
  - `verify-page-visibility.mjs` (untracked, новый) — регрессия видимости страниц (гость, админка, Worker, `confirmUpload` → `hidden: true`); 19/19 PASS.

## 3. Что уже сделано

### 3.1. Уже в HEAD (`f31aa43`)
- Конфиг-ориентированный рендер меню, i18n (RO/RU/EN), горизонтальная/вертикальная навигация, модалки promo/birthday с полноэкранным свайп-слайдером, дедупликация ценников, управление зонами с клавиатуры, стили ценников (`textStyle`), дублирование ценника, правки админки (24px/bold, стрелки модалок, клонирование), OG-превью и фикс OG-тегов поддомена.
- Все перечисленные ниже крупные изменения (видимость страниц, copy/paste, мультивыделение, bulk, 26px, BOLD 900, анимации `textStyle` через WAAPI) **в HEAD отсутствуют** — они лежат в незакоммиченном рабочем слое.

### 3.2. В незакоммиченном рабочем слое
- **Видимость страниц для гостей** (`assets/js/app.js`, `assets/js/admin.js`, `functions/api/admin/config.js`, `.clinerules`):
  - `hidden` хранится на объекте страницы рядом с её `priceZones`/`prices`; рендер только фильтрует массив (`visiblePages`) без переиндексации, поэтому зоны остаются привязаны к id страницы (`data-image-id`).
  - `app.js`: `isPageHidden`, `normalizePage` (legacy `"url"` → объект `{ id: page-<slug>, src, alt, prices: [], priceZones: [], hidden: false }`), `visiblePages`, `isTargetAvailable`; секции без видимых страниц не рендерятся, их nav-кнопки скрываются (внешние ссылки сохраняются); модальные слайдеры считают только видимые слайды; hero не берёт скрытую страницу; `openModal()` отказывает при пустой модалке.
  - `admin.js`: `normalizePage`/`normalizeConfigPages` (добавляют `hidden: false`, сохраняют зоны и legacy-страницы), `findPage` (находит и скрытые — редактор остаётся доступным), `setPageVisibility(imageId, visible)` (меняет только флаг, сохраняет зоны, сразу вызывает `saveConfig()`, оптимистично обновляет карточку), `renderImagesTab()` рисует переключатель «Показать / Скрыть для гостей», бейдж «Скрыто от гостей», затемнение, счётчики скрытых.
  - `functions/api/admin/config.js`: `GET`/`PUT` нормализуют конфиг; `PUT` сохраняет `hidden`, `priceZones`, `prices`; legacy строки превращаются в объекты без потери данных. **Дефолт Worker'а для legacy-страниц без флага — `hidden: false`** (намеренно, чтобы существующие страницы не исчезли у гостей).
  - `.clinerules`: задокументированы `hidden` и правила видимости.
- **Новые загруженные страницы скрыты по умолчанию** (`assets/js/admin.js`, `pad.html`, `verify-page-visibility.mjs`):
  - `AdminPanel.confirmUpload()` создаёт страницу с `hidden: true` (стабильный id, `alt`, `prices: []`, `priceZones: []` как раньше); тост: `... (hidden from guests until switched on)`.
  - `pad.html`: под `#upload-section-select` добавлена подсказка, что новые страницы скрыты и включаются через «Показать / Скрыть для гостей».
  - Загрузка **не** сохраняет конфиг автоматически: вызывается `markDirty()`, для записи в KV нужен Save или переключатель видимости (он сохраняет сразу).
  - `verify-page-visibility.mjs`: новый чек `confirmUpload() creates new pages hidden from guests, still editable in /pad` (проверяет `hidden === true`, `isPageHidden`, `findPage`, отсутствие в `visiblePages`, затем `setPageVisibility(id, true)`).
- **Копирование/вставка разметки страницы** (`assets/js/admin.js`, `pad.html`):
  - Кнопки `#price-copy-markup` («Скопировать разметку») и `#price-paste-markup` («Вставить разметку»).
  - Буфер: `PRICE_CLIPBOARD_KEY = 'vc-admin-price-clipboard'` в `localStorage` + in-memory fallback (`getPriceClipboard`).
  - `copyCurrentPageMarkup()` — снимок всех зон текущей страницы (позиция, размер, шрифт, цвета, `textShadow`, `bold`, `textStyle`, доп. поля) без записи в KV.
  - `pastePageMarkup()` — клонирует зоны с новыми уникальными id; если на странице уже есть ценники, через `showConfirmChoice` предлагает «Заменить» или «Добавить» (`#confirm-alt` в `pad.html`); `applyPastedZones(clones, 'replace'|'append')` обновляет редактор, сбрасывает выделение, вызывает `markDirty()` и `syncCurrentImageZones()` (обновляет `image.priceZones` и legacy `image.prices` в памяти), но **не пишет в KV** — только по кнопке Save (`savePrices`).

- **Мультивыделение зон и групповой drag** (`assets/js/admin.js`, `pad.html`, `assets/css/styles.css`):
  - `selectedZoneIds` (`Set`) — все выделенные зоны; `selectedZoneId` — активная зона (её стиль показан в сайдбаре, её двигают стрелки).
  - Клик — выбор одной зоны; Shift/Ctrl/Cmd+клик — добавить/убрать зону (`toggleZoneSelection`); кнопки `#price-select-all` («Выбрать все») и `#price-clear-selection` («Снять выделение»); счётчик `#price-selection-count` («Выбрано: N / M»); `pruneZoneSelection()` чистит исчезнувшие id.
  - Групповой drag: если тянуть зону из мультивыделения, двигается вся группа. Дельта считается от точки mousedown (не инкрементально), общая для группы, один раз ограничивается по границам листа (`clampGroupDelta`), затем переводится в % и округляется один раз (`round1`); координаты каждой зоны берутся из её собственных стартовых процентов — дрейф/изменение взаимных смещений исключены. Resize — только одиночной зоны (выделение не сбрасывает). После drag `renderZoneOverlay()` не сбрасывает выделение; `_zoneDragEndedAt` гасит хвостовой synthetic `click`, чтобы группа не схлопнулась в одну зону. Обычный press по невыделенной зоне схлопывает выделение на неё.
  - CSS: `.price-zone.zone-selected`, `.price-zone-item.zone-selected`, `.zone-active`, `.dragging` (z-index).
- **Массовое применение стиля/размера ко всем ценникам страницы** (`assets/js/admin.js`, `pad.html`):
  - Панель `#price-bulk-panel` в сайдбаре: стиль текста, размер шрифта, цвет (с чекбоксом «Цвет текста (всем)», иначе цвет не меняется), жирность (bold/regular), кнопка «Применить ко всем ценникам», счётчик `#price-bulk-count`.
  - `applyBulkStyleToAllZones()` применяет только выбранные параметры (пустые «— не менять —» пропускаются), вызывает `markDirty()`, перерисовывает список/оверлей, сохраняет мультивыделение; `resetPriceBulkControls()` при открытии редактора.
- **Шрифт 26px** (`pad.html`): опция `26px` добавлена в селект размера в сайдбаре (`#price-font-size`) и в bulk-селект (`#price-bulk-font-size`); значение по умолчанию в разметке осталось `24px`. `fontSizeToCqw(px) = px / 5.6` (baseline 14px == 2.5cqw при 560px), рендер `clamp(8px, Xcqw, 96px)` идентичен в admin и client; в `buildZonesForSave` `fontSize` сохраняется как есть.
- **Усиленный BOLD** (`assets/js/app.js`, `assets/js/admin.js`, `assets/css/styles.css`): жирный вес поднят с 800 до **900** (`price.bold === false ? 400 : 900` в `app.js` и `admin.js`; `.price-style-*` имеют `font-weight: 900`). `bold` по умолчанию включён (UI-чекбокс `checked`, отсутствие `bold === false` трактуется как bold).
- **Стили/анимации `textStyle`** (`assets/js/app.js`, `assets/js/admin.js`, `assets/css/styles.css`, `pad.html`):
  - Значения: `flat`, `liquid-gold`, `gold-shimmer`, `gold-pulse`, `club-neon`; устаревшее `champagne-3d` трактуется как `flat`.
  - CSS `.price-style-*` задаёт только статический вид (градиент золота / базовый цвет неона); не-flat стили сами владеют типографикой, поэтому JS опускает inline `color`/`text-shadow`.
  - Живые анимации — только через Web Animations API (`applyPriceAnimation(el, textStyle)`): `gold-pulse` (opacity + scale, 3800ms), `gold-shimmer` (opacity, 6000ms), `club-neon` (color + text-shadow, 2400ms), `iterations: Infinity`; предыдущая анимация отменяется (`el._priceAnim.cancel()`). Дублированная копия функции в `admin.js` для `.zone-content` должна оставаться синхронной с `app.js`.
  - UI: `#price-style` (`.js-price-style`) в сайдбаре и `#price-bulk-style` (`.js-price-bulk-style`) в bulk-панели; привязка по классам. В списке зон отображается текущий `textStyle` (или `flat`).

## 4. Важные правила и нюансы

- **`priceZones` ↔ `prices[]`**: `savePrices()` и `syncCurrentImageZones()` пишут полный `image.priceZones` (после `buildZonesForSave()`, с клампингом координат и фильтром пустых текстов в PRICE-режиме) и синхронизируют legacy `image.prices[]` как `{ id, price: text, x_percent, y_percent }` только для зон с непустым текстом. Гость предпочитает `priceZones`, при отсутствии — `prices[]`.
- **Запись в KV — только явными действиями**:
  - `confirmUpload()` — НЕ сохраняет (только `markDirty()`); нужен Save или переключатель видимости.
  - `copyCurrentPageMarkup()` / `pastePageMarkup()` / `applyPastedZones()` — НЕ пишут в KV (только память/`localStorage` и `markDirty()`); сохраняет кнопка Save в редакторе (`savePrices` → `saveConfig`).
  - `applyBulkStyleToAllZones()`, `duplicatePriceZone()`, drag/resize/правки стиля — только `markDirty()`, без записи в KV.
  - `setPageVisibility()` — сохраняет сразу (`await saveConfig()`), как и удаление изображения.
- **`hidden: true` по умолчанию — только для НОВЫХ страниц при загрузке** (`confirmUpload`). Worker специально оставляет дефолт `hidden: false` для legacy-страниц/объектов без флага. Не менять дефолт в Worker без миграции — иначе существующие страницы пропадут у гостей.
- **Видимость не должна теряться при работе с ценами**: `savePrices()` не меняет `hidden`, `alt`, `src`; скрытая страница остаётся доступной в `/pad` (`findPage` ищет по всем страницам, включая скрытые).
- **Защита от дрейфа/сброса выделения**: дельта drag только от mousedown-origin; групповой сдвиг — один общий clamped delta; проценты округляются один раз; `_zoneDragEndedAt` блокирует хвостовой click после drag; `renderZoneOverlay()` и bulk-apply не вызывают `selectZone()` (который схлопнул бы мультивыделение); `applyPastedZones()` намеренно сбрасывает выделение.
- **Не коммитить в git**: `PROJECT_BRIEF_MENU.md`, `MENU CLINE.csv` (явное указание пользователя), `PROJECT_INFO.md` (untracked, не относится к фиче — решить отдельно), `.dev.vars`, `.wrangler/`, `.wrangler-dev.log`, `test*.jpg`, `test-config.json` (последние уже в `.gitignore`). `verify-page-visibility.mjs` — новый тест фичи, его стоит включить в коммит вместе с изменениями (сейчас untracked).
- **`index.html`**: в диффе только пустая строка/EOF — можно не включать в коммит (или включить как форматирование, не влияет на поведение).
- **Дублирование кода**: `applyPriceAnimation` и `fontSizeToCqw` намеренно продублированы в `app.js` и `admin.js` (разные бандлы без модулей); при правках менять обе копии синхронно.

## 5. На чём остановились и что дальше

**Состояние**: код фич в рабочей копии готов, синтаксис и офлайн-тесты видимости проходят; живая проверка в браузере/через `wrangler pages dev` ещё НЕ выполнялась.

1. **Живая проверка** (когда разрешат запуск):
   ```powershell
   npx wrangler pages dev .
   ```
   Открыть `http://localhost:8788/pad` (креды из `.dev.vars`).
2. **Чеклист ручной проверки**:
   - Загрузка новой страницы в `/pad`: карточка показывает бейдж «Скрыто от гостей» / переключатель выключен; у гостя (`/`) страницы нет, секция/кнопка nav не появилась (если других видимых страниц нет); после «Показать» страница появляется, навигация/слайдеры корректны.
   - Существующие страницы (без `hidden`) остаются видимыми у гостя.
   - Редактор ценников на скрытой странице открывается, зоны сохраняются, после Save страница остаётся скрытой; тумблер видимости сохраняется сразу (KV).
   - Copy/paste разметки: «Скопировать» → открыть другую страницу → «Вставить» → выбор «Заменить/Добавить» → зоны на месте с новыми id → без Save перезагрузка не сохраняет, после Save — сохраняет.
   - Мультивыделение: клик, Shift/Ctrl/Cmd+клик, «Выбрать все»/«Снять выделение», счётчик N/M; групповой drag сохраняет взаимные смещения и не выводит зоны за границы; одиночный resize; стрелки двигают активную зону; после drag выделение не сбрасывается.
   - Bulk-панель: применить только стиль / только размер 26 / цвет с чекбоксом / bold-regular; пустые параметры не меняются.
   - `textStyle`: все 5 значений (flat, liquid-gold, gold-shimmer, gold-pulse, club-neon) в админ-превью и у гостя совпадают; анимации идут; BOLD 900.
   - Регресс модалок: подсказки стрелок (3 цикла по 1600 мс) и edge-tap зоны.
3. **Порядок коммита и пуша в `main`** (после успешной живой проверки):
   - Проверить `git status`; убедиться, что `PROJECT_BRIEF_MENU.md`, `MENU CLINE.csv` (и, вероятно, `PROJECT_INFO.md`) не попадают в индекс.
   - Добавить: `git add .clinerules assets/css/styles.css assets/js/admin.js assets/js/app.js functions/api/admin/config.js pad.html verify-page-visibility.mjs` (+ при желании `index.html`).
   - Коммит с осмысленным сообщением (например, `Page visibility, hidden-by-default uploads, zone multi-select/group drag, markup copy/paste, bulk styles, textStyle effects`).
   - `git push origin main` — только по явному разрешению пользователя (в текущей сессии push запрещён).

## 6. Команды проверки

Все команды выполнялись из корня репозитория (`d:\My Projects\voice menu`) в PowerShell, без запуска сервера/браузера.

### Синтаксис (все прошли без ошибок, пустой вывод)
```powershell
node --check assets/js/admin.js
node --check assets/js/app.js
node --check assets/js/i18n.js
node --check functions/api/admin/config.js
node --check functions/api/config.js
```

### Офлайн-тесты
```powershell
node verify-page-visibility.mjs      # 19/19 PASS, "ALL CHECKS PASSED"
node verify-slider-hint-loop.mjs     # ALL CHECKS PASSED
node verify-slider-hints.mjs         # 2 CHECK(S) FAILED — см. ниже
```
- **`verify-page-visibility.mjs`** — 19/19 PASS: 8 проверок гостя (`app.js`), 7 админки (`admin.js`, включая `confirmUpload() creates new pages hidden from guests, still editable in /pad`), 4 Worker'а (`functions/api/admin/config.js`).
- **`verify-slider-hint-loop.mjs`** — `ALL CHECKS PASSED`.
- **`verify-slider-hints.mjs` — 2 падения (устаревшие ожидания теста относительно текущего `styles.css`)**:
  1. `CSS pulse/halo run exactly 3 iterations on the same 1600ms cycle` — сообщение `pulse animation is not "3 ... forwards"`: тест ждёт `animation: modalArrowPulse var(--modal-hint-cycle, 1600ms) ease-in-out 3 forwards`, а в `styles.css` используются направленные `modalArrowPulseNext` / `modalArrowPulsePrev` (обе — `... ease-in-out 3 forwards`). Проверка `modalArrowHalo` (3 итерации, 1600ms) проходит.
  2. `keyframes start AND end at the resting value (no visible jump)` — сообщение `pulse keyframes do not start/end at scale(1)`: тест ищет `@keyframes modalArrowPulse`, которого нет (есть `@keyframes modalArrowPulseNext` / `modalArrowPulsePrev`; `@keyframes modalArrowHalo` с `0%, 100% { transform: scale(1); opacity: 1; }` присутствует и проходит проверку).
  - Итог: это несоответствие теста и CSS (переименование keyframes под направленные стрелки), а не обязательно регресс поведения. Нужно решить: обновить регэкспы `verify-slider-hints.mjs` под `modalArrowPulseNext/Prev` отдельной правкой либо вернуть прежнее имя анимации, если переименование нежелательно.
- Прочие проверки `verify-slider-hints.mjs` (таймеры 4800ms + 80ms, выбор стрелки на первом/последнем слайде, edge-tap зоны, рестарт подсказок) проходят.

### Локальный запуск (в этой сессии не выполнялся)
```powershell
npx wrangler pages dev .
# гостевой сайт: http://localhost:8788/
# админка:      http://localhost:8788/pad  (Basic Auth из .dev.vars)
# деплой (только по разрешению): npx wrangler pages deploy .
```

