# Voice Menu — краткая памятка по проекту

> Быстрый справочник «что где лежит и как проверять». Подробное описание фич —
> в `HANDOFF.md` и `.clinerules`. Актуализировано: 2026-12-17.

## Что это
Голосовое/визуальное меню ресторана (RU/RO/EN): сайт-витрина с картинками меню,
ценами поверх картинок, модалками Promo/Birthday и админкой `/pad`.
Репозиторий: `https://github.com/festivalmd/voice-menu.git` (ветка `main`).
Пуш в `main` = автодеплой Cloudflare Pages на боевой домен.

## Стек
- Vanilla JS (ES6), HTML, CSS (Tailwind через CDN + `assets/css/styles.css`)
- Cloudflare Pages + Pages Functions (`functions/`), KV (конфиг), R2 (картинки)
- Никаких сборщиков/зависимостей: `node_modules` нет, код отдаётся как есть

## Карта файлов
| Файл | Назначение |
|---|---|
| `index.html` | Гостевая SPA: разметка, модалки, подключает `i18n.js` + `app.js` |
| `pad.html` | Админка (SPA): разметка редактора цен, подключает `admin.js` |
| `config.json` | Конфиг в репо (fallback / источник истины по структуре) |
| `assets/js/app.js` | Гость: рендер секций/модалок, навигация, скролл, цены, i18n-хуки |
| `assets/js/admin.js` | Админка: CRUD картинок, сортировка, редактор зон цен, сохранение |
| `assets/js/i18n.js` | Переводы RO/RU/EN + переключатель |
| `assets/css/styles.css` | Все стили (в т.ч. `.price-tag`, `.price-style-*`, модалки, админка) |
| `functions/_middleware.js` | Basic Auth на `/pad`, `/api/admin/*` и мутирующие методы |
| `functions/api/config.js` | GET конфига для гостя (KV как есть) |
| `functions/api/admin/config.js` | GET/PUT конфига для админки + нормализация страниц |
| `functions/api/admin/upload.js` | POST картинки → R2 |
| `functions/api/admin/images/[id].js` | DELETE картинки из R2 |
| `functions/api/images/[[path]].js` | Раздача картинок из R2 |
| `wrangler.toml` | Биндинги KV `CONFIG`, R2 `IMAGES` |

## Модель данных (`config.json` / KV `menu-config`)
- `sections[]`: `food-section`, `drinks-section`, `promo-modal`, `birthday-modal`
- Страница (image): `{ id, src, alt, prices[], priceZones[], hidden }`
  - `hidden: true` — страница выключена для гостей («Показать / Скрыть для гостей»).
    Флаг живёт на объекте страницы; рендер только фильтрует (`app.js: visiblePages`),
    массив не переиндексируется → зоны цен остаются привязаны к `data-image-id`.
  - Legacy-страницы могут быть строкой URL → нормализуются в
    `{ id: page-<slug>, src, alt:'', prices:[], priceZones:[], hidden:false }`.
- Зона цены (`priceZones[]`): `{ id, x_percent, y_percent, w_percent, h_percent, text,
  fontSize, color, textShadow, bold, fontFamily, textStyle }` — координаты в %
  от области картинки (0–100). `textStyle`: `flat` (по умолчанию) / `liquid-gold` /
  `gold-shimmer` / `gold-pulse` / `club-neon`; `champagne-3d` удалён — трактуется как `flat`.
- `prices[]` — legacy-синк (пишется админкой вместе с `priceZones`), клиент
  предпочитает `priceZones`.

## Важные договорённости (не ломать)
1. **Нормализация страниц продублирована в 3 местах**: `BarMenuApp` (app.js),
   `AdminPanel` (admin.js), Worker (`functions/api/admin/config.js`). Функции
   `legacyPageId()` / `normalizePage()` должны давать одинаковый результат.
   Worker **не** добавляет дефолтов в зоны (копирует `priceZones` как есть);
   отсутствие `textStyle` клиент и админка сами трактуют как `flat`.
2. **Анимации цен — один механизм**: `applyPriceAnimation(el, textStyle)` в
   `app.js` (для `.price-tag`) и `admin.js` (для `.zone-content`). Копии функций
   должны быть идентичны. Никаких inline-скриптов/`setInterval`-поллеров.
   - `gold-pulse` / `gold-shimmer`: анимируется только `opacity` (+ `transform: scale`
     у pulse), т.к. текст — градиент (`-webkit-background-clip:text`, в CSS
     `color: transparent !important; text-shadow: none !important`).
   - `club-neon`: анимируются `color` + `text-shadow`; в CSS для него НЕТ `!important`
     на этих свойствах.
   - Предыдущая анимация всегда отменяется через `el._priceAnim.cancel()`.
3. **Координаты зон**: `%` от области картинки, `.image-wrapper` обнимает `<img>`
   (`display:block; width:100%; height:auto`), оверлей `inset:0` == картинка;
   шрифт — `fontSizeToCqw(px) = px / 5.6` → `clamp(8px, Xcqw, 96px)`.
4. **Модалки**: секции `promo`/`birthday`/`promo-modal`/`birthday-modal` никогда
   не рендерятся в поток страницы (`isModalSection`), только в `#promo-modal` /
   `#birthday-modal` — иначе дубли id и ломаются слайдеры.
5. **Скролл/pinch**: `touch-action: pan-y pinch-zoom` на контенте (в модалках
   `pan-x`), `overflow-anchor:none`, `cancelSmooth` игнорирует two-finger pinch.
6. **Доступ**: `functions/_middleware.js` закрывает `/pad`, `/pad.html`,
   `/api/admin/*` и любые мутирующие запросы Basic Auth (креды — в Cloudflare env /
   `.dev.vars`, файл в `.gitignore` — не коммитить).

## Проверки (офлайн, без сервера и браузера)
```powershell
node --check assets/js/app.js
node --check assets/js/admin.js
node verify-page-visibility.mjs      # 16 проверок: гость / админка / Worker
node verify-slider-hints.mjs         # подсказки-стрелки в модалках
node verify-slider-hint-loop.mjs     # цикл подсказок
```
Ожидаемо: `node --check` без вывода (exit 0), verify-скрипты печатают
`ALL CHECKS PASSED` и выходят с кодом 0.

## Локальный запуск / деплой
- Dev: `wrangler pages dev .` (порт 8787; `index.html` на порту 8080 ходит на
  `http://127.0.0.1:8787` через `window.MENU_API_BASE`)
- Prod: коммит + `git push` в `main` (Cloudflare Pages) или `wrangler pages deploy .`
- Локальное состояние wrangler — в `.wrangler/` (в `.gitignore`)

## Текущее состояние рабочей копии (на 2026-12-17, НЕ закоммичено)
Незакоммиченные правки в `index.html`, `pad.html`, `assets/js/app.js`,
`assets/js/admin.js`, `assets/css/styles.css`, `functions/api/admin/config.js`,
`.clinerules`:
- **Видимость страниц для гостей**: `hidden` на странице + toggle в админке,
  фильтрация секций/навигации/модалок, нормализация legacy-страниц в Worker.
- **Стили цены (`textStyle`)**: селект `#price-style` в сайдбаре админки,
  CSS-классы `.price-style-*`, WAAPI-анимации через `applyPriceAnimation`.
- **Мобильная вёрстка прайс-редактора** (`@media (max-width: 1024px)`): сайдбар
  под канвасом; мёртвые правила `#price-toolbar` удалены.
- Неотслеживаемые файлы: `verify-page-visibility.mjs` — **добавить в git**;
  `PROJECT_BRIEF_MENU.md` и `MENU CLINE.csv` — **не коммитить** (черновик/сырые
  данные). Этот файл (`PROJECT_INFO.md`) — можно коммитить.
