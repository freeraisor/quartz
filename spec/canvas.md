# Canvas — спецификация

Расширение Quartz для встраивания интерактивных бордов и карт на базе [tldraw](https://tldraw.dev/).
Источник правды — `.tldr` файлы в vault. Редактирование локально через dev-сервер. Прод — read-only статика.

Общий контекст и архитектурные решения см. в [`../CLAUDE.md`](../CLAUDE.md).

---

## Легенда статусов

- `[ ]` **Ожидает** — не начато
- `[/]` **В работе** — выполняется
- `[?]` **Заблокировано** — ждёт решения/ответа (см. примечание под фазой)
- `[x]` **Готово** — завершено и проверено

---

## Фаза 1 · Базовый рендер `.tldr` как страницы сайта · `[x] Готово`

**Цель.** Любой `.tldr` файл, лежащий где угодно в `content/`, становится доступной страницей сайта с интерактивным read-only tldraw-вьювером. Полная интеграция с graph / search / backlinks / popover.

**Что сделано.**

1. **Процессор** `quartz/processors/parseCanvas.ts` — читает `.tldr` файлы, возвращает `ProcessedContent[]` с синтетическим vfile: `slug`, `frontmatter.title` (из `document.name` либо `meta.title` либо имени файла), `text` (текст из шейпов), минимальное hast-дерево, raw snapshot в `file.data.canvas`.
2. **`quartz/build.ts`** дополнен: глобит `.tldr` параллельно с `.md`, прогоняет через `parseCanvas`, мерджит в pipeline. Watch-режим тоже знает про `.tldr`.
3. **Эмиттер** `quartz/plugins/emitters/canvasPage.tsx`:
   - бандлит React + tldraw + клиентский entry в `public/static/canvas.bundle.{js,css}` через esbuild, только если в проекте есть хотя бы один `.tldr`.
   - рендерит HTML через стандартный `renderPage` (тот же layout, что у обычных нот), `pageBody = Canvas()`.
   - инжектит ссылки на bundle через функциональный `externalResources.additionalHead` — только canvas-страницы получают React.
4. **Серверный компонент** `quartz/components/pages/Canvas.tsx` — рендерит `<div id="canvas-root" data-mode="view">` + `<script type="application/json" id="canvas-data">` со снапшотом.
5. **React-аппа** `quartz/components/canvas/{index.tsx,BoardApp.tsx}` — клиентский entry читает снапшот из DOM, монтирует `<Tldraw>` в `readOnly` через `onMount` + `editor.zoomToFit()`. Перемонтируется на каждое `nav`-событие (SPA).
6. **Стили** `quartz/components/styles/canvas.scss` — viewport под холст, привязан к компоненту через `Canvas.css`.
7. **Регистрация** в `quartz/plugins/emitters/index.ts` и `quartz.config.ts`.

**Сопутствующие правки в Quartz (минимальные, не ломающие).**

- `quartz/plugins/emitters/contentPage.tsx` — `ContentPage` пропускает файлы с `file.data.canvas` (иначе двойной emit на одном slug).
- `quartz/plugins/emitters/assets.ts` — `Assets` пропускает `*.tldr` (исходник на сайте не нужен, JSON уже встроен в HTML).
- `quartz/util/path.ts` — `.tldr` добавлен в список расширений, которые `slugifyFilePath` сбрасывает (наравне с `.md`), и в `isRelativeURL`-блэклист (тоже наравне с `.md`).

**Definition of done — проверено.**

- ✅ `.tldr` файл в любой папке `content/` рендерится как страница `<slug>.html`.
- ✅ Граф-вью показывает узлы для бордов (через `contentIndex.json`).
- ✅ Поиск находит борды: `contentIndex.json` содержит `{slug, title, text, links}` для них.
- ✅ Backlinks работают: markdown-ссылка `[[my-canvas]]` из ноты автоматически попадает в backlinks борды через стандартный `CrawlLinks`.
- ✅ Hover-popover работает через стандартный механизм Quartz.
- ✅ React **не** грузится на не-canvas страницах (`grep canvas.bundle public/index.html` → 0).
- ✅ `npm run check` чистый.

**Заметки и решения, отклоняющиеся от первоначального плана.**

- Изначально планировался «трансформер», но контракт `QuartzTransformerPlugin` не позволяет вводить новые файлы в pipeline. Реализовано через отдельный процессор + патч `build.ts`. Спека на остальные фазы обновлена соответственно.
- Канвас-страницы не используют отдельный `*.inline.ts` — bootstrap встроен в bundle, который генерится из `quartz/components/canvas/index.tsx` и подключается через `<script defer>`.
- Папка `quartz/components/canvas/` исключена из main tsconfig: её React JSX конфликтует с глобальной Preact JSX. Файлы бандлятся esbuild'ом отдельно. При желании можно типчекать через собственный tsconfig.
- `@types/react` / `@types/react-dom` НЕ устанавливаются — они ломают типизацию `satori` и `react-markdown` через перекрытие preact JSX. Если позже захочется типчекать canvas-папку, ставить локально к её tsconfig.
- **Размер бандла**: `canvas.bundle.js` ≈ 1.7 МБ minified (React + react-dom + tldraw + наш код), `canvas.bundle.css` ≈ 72 КБ. Lazy на route — грузится только когда открыта `.tldr` страница.

---

## Фаза 2 · Wikilink-ссылки на ноты · `[x] Готово`

**Цель.** В `.tldr` любой шейп может иметь `meta.link = "[[Note Name]]"`. На сайте клик ведёт на ноту через SPA-навигацию. На стороне ноты — backlink «упоминается в борде X». В графе — ребро.

**Что сделано.**

1. В `parseCanvas.ts`:
   - регекс `[[target(#anchor)?(|alias)?]]` (та же грамматика, что в `ofm.ts`).
   - резолв через `transformLink(slug, target, {strategy: "shortest", allSlugs})` — та же логика, что использует `CrawlLinks`.
   - реконструкция `FullSlug` и `SimpleSlug` из получившегося относительного href (тот же `new URL(href, base)` трюк из `CrawlLinks`).
   - детект внешних URL через `is-absolute-url`, детект broken — целевой `FullSlug` отсутствует в `ctx.allSlugs`.
2. Для каждой ссылки:
   - в `file.data.links` уходит `SimpleSlug` (только для внутренних не-broken) → стандартные Backlinks и Graph работают сами.
   - в hast-дерево добавляется `<a>` с правильным классом (`internal` / `external` / `internal broken`) и `data-slug` — попадает в RSS richContent и потенциальный popover-фоллбэк.
   - в `shape.meta` записываются `linkHref` (готовый относительный URL), `linkExternal`, `linkBroken` — клиент потребляет напрямую.
3. На клиенте (`BoardApp.tsx`):
   - `useEffect`-хук вешает `pointerup` и `pointermove` на контейнер tldraw.
   - `pointerup` в view-режиме: `editor.getShapeAtPoint(...)` → если у шейпа есть `meta.linkHref`, гасит событие и вызывает `window.spaNavigate(URL)` для внутренних / `window.open(_, "_blank")` для внешних.
   - `pointermove`: ставит `data-canvas-hover="link"` на контейнере при наведении на шейп со ссылкой.
4. В `canvas.scss` правило `[data-canvas-hover="link"] { cursor: pointer; }` — визуальный индикатор кликабельности.

**Definition of done — проверено.**

- ✅ `file.data.links` для борды содержит резолвленные `SimpleSlug` целей.
- ✅ Backlinks на целевой ноте показывают борд (`Test Canvas` появляется в `lore-page.html` рядом с `Home`).
- ✅ Графовое ребро борд → нота присутствует (через `contentIndex.json`).
- ✅ Broken-ссылки не попадают в `file.data.links`, но получают класс `broken` в hast и `meta.linkBroken=true` для клиента.
- ✅ Внешние URL (`https://...`): `meta.linkExternal=true`, клиент открывает в новой вкладке.
- ✅ `npm run check` чистый.

**Заметки.**

- Логика резолва зафиксирована точно по `CrawlLinks` (`quartz/plugins/transformers/links.ts`), включая URL-реконструкцию `FullSlug` через `new URL(href, "https://base.com/" + canvasSlug)`. Если в Quartz изменится стратегия резолва — нужно синхронно обновить здесь.
- Клиент использует `pointerup` (а не `click`), потому что tldraw перехватывает `click` для своих жестов. Capture-фаза гарантирует, что мы успеем раньше tldraw.
- Подсветка hover не пытается перебивать активный курсор tldraw (rect-select, dragging) — `data-canvas-hover` ставится только на основе `getShapeAtPoint`.

---

## Фаза 3 · Слои с иерархией и DM-режим · `[x] Готово`

**Цель.** В борде есть иерархическое дерево слоёв. Каждый шейп принадлежит слою. Зритель может переключать видимость. Слои с `dmOnly: true` скрыты по умолчанию, но toggle для зрителя доступен.

**Что сделано.**

1. **Модель** в `document.meta.layers` снапшота tldraw:
   ```ts
   { id, name, parentId: string | null, defaultVisible: boolean, dmOnly: boolean, order: number }[]
   ```
   Каждый шейп: `meta.layerId: string`. Шейпы без `layerId` всегда видимы (неявный root).
2. **`quartz/components/canvas/layers.ts`** — чистая модель без зависимостей от tldraw/React:
   - `readLayers(snapshot)` — валидация и нормализация
   - `buildLayerTree(layers)` — дерево, сортировка по `order` затем по имени
   - `defaultVisibility(layers)` — `defaultVisible && !dmOnly`
   - `effectiveVisibility(layers, flags)` — слой эффективно видим, только если все его предки видимы; флаги отдельных слоёв при выключении предка сохраняются (включил предка обратно → дети восстанавливаются как были)
   - `encodeVisibility` / `decodeVisibility` — диф от дефолтов как `+id,-id`
   - `readVisibilityFromUrl(hash)` / `writeVisibilityToUrl(flags)` — обёртка над hash `#L=...`
   - `hiddenShapeIds(snapshot, effective)` — список shape-id, которые надо скрыть
3. **`LayerPanel.tsx`** — React-панель в правом верхнем углу холста:
   - дерево слоёв с раскрывающимися узлами (`▾`/`▸`)
   - чек-боксы видимости
   - badge **DM** на dmOnly-слоях
   - dimmed/strikethrough на слоях с invisible-предком
   - сворачивается целиком в header-кнопку
4. **Фильтрация шейпов в `BoardApp.tsx`**:
   - `useEffect` инжектит `<style data-canvas-hidden>` в контейнер tldraw
   - селекторы вида `[data-shape-id="<id>"] { display: none !important }` (через `CSS.escape`)
   - tldraw сам рендерит каждый шейп с этим атрибутом (`Shape.js:135`), поэтому стор не трогаем — toggle мгновенный, биндинги/стрелки не ломаются
5. **URL-hash** — `useEffect` пишет `#L=+id,-id` через `replaceState` (не пушит истории, не ломает SPA). При загрузке `readVisibilityFromUrl` восстанавливает.
6. **Apply defaults**: `defaultVisibility(layers)` применяется при mount если в URL нет `L=`. DM-слои скрыты по умолчанию даже если `defaultVisible: true`.

**Definition of done — проверено.**

- ✅ Дерево слоёв отображается, чек-боксы работают, иерархия корректная.
- ✅ DM-слои скрыты при первой загрузке (`defaultVisibility` маскирует `dmOnly`), но видны в панели и переключаются.
- ✅ Состояние видимости пишется в `#L=...` и восстанавливается при перезагрузке.
- ✅ Шейринг URL → получатель видит тот же набор слоёв.
- ✅ Сборка без ошибок, `npm run check` чистый.

**Заметки.**

- tldraw отдаёт `data-shape-id` на каждом шейпе (`@tldraw/editor/dist-cjs/lib/components/Shape.js:135`). Скрытие через CSS — самое неинвазивное решение: не дёргаем стор, не пишем кастомные `ShapeUtil`-ы, при включении слоя ничего не пересоздаётся.
- Эффективная видимость двухуровневая: `flags` хранит индивидуальный пользовательский выбор, `effective` — результат с учётом предков. Это позволяет «выключил папку → выключил всех её детей визуально → включил папку → дети вернулись как были».
- В edit-режиме (фаза 4) URL-синк намеренно отключён: редактор будет писать `defaultVisible` прямо в файл, а не в hash.

---

## Фаза 4 · Edit-режим в dev-сервере · `[x] Готово`

**Цель.** При `quartz build --serve` страница рендерится как полнофункциональный редактор tldraw. Сохранение пишет `.tldr` обратно в vault через File System Access API. Создание и редактирование `meta.link` через автокомплит из `contentIndex`.

**Что сделано.**

1. **Серверный mode-switch.** `Canvas.tsx` читает `ctx.argv.serve` и ставит `data-mode="edit"` в dev-режиме, `data-mode="view"` в продакшене. На страницу также пишется `data-source-path={fileData.relativePath}` — клиенту нужно знать, в какой vault-relative путь писать при Save.
2. **`persistence.ts`** — FSA-обёртка:
   - `pickVault()` → `showDirectoryPicker({mode:"readwrite"})`, handle складывается в IndexedDB (`quartz-canvas` / `handles` / ключ `vault-root`).
   - `getVaultHandle()`, `forgetVault()`.
   - `ensurePermission(handle, "readwrite")` — `queryPermission` + `requestPermission`; вызывать внутри user gesture.
   - `resolveFile(vault, relPath, create?)` — рекурсивный `getDirectoryHandle` → `getFileHandle`.
   - `writeFile(vault, relPath, content)` — атомарная замена через `createWritable` → `write` → `close`.
   - `isFileSystemAccessSupported()` — фича-чек (Chromium только).
3. **Edit-режим в `BoardApp.tsx`**:
   - `Tldraw` без `readOnly`, `hideUi={false}` — полный нативный редактор.
   - Топ-тулбар: **Connect vault** / **Save** (с маркером `*` если есть несохранённые изменения) / dirty-индикатор / status-line.
   - Dirty tracking: `editor.store.listen(..., {source:"user", scope:"document"})`. Игнорируется первый tick (initial mount) через `initialLoadRef + setTimeout(0)`.
   - Save: `serializeTldrawJson(editor)` (нативный tldraw API) → `writeFile(handle, sourcePath, json)`. Перед записью — `ensurePermission`.
   - Selection tracking: `editor.store.listen(..., {scope:"session"})` → `getSelectedShapeIds()` → `selectedShapeId`.
4. **`LinkPicker.tsx`** — модалка с fuzzy-поиском:
   - Лениво фетчит `static/contentIndex.json` по path-to-root, вычисленному из `document.body.dataset.slug` (кэшируется на модуль).
   - Score: equal > startsWith(title) > startsWith(slug) > contains(title) > contains(slug). Хватает для note picking без отдельной либы.
   - Поля: target + опциональный alias. Стрелки ↑↓ + Enter + Esc.
   - Возвращает `[[slug]]` или `[[slug|alias]]`; пустая строка → очистить link; `null` → отмена.
   - Если ничего не найдено, Enter всё равно собирает `[[raw-query]]` — можно ссылаться на ещё не созданную ноту.
5. **`SelectionPanel.tsx`** — нижне-левая панель, появляется когда выбран ровно один шейп:
   - Кнопка `Set/Edit` открывает `LinkPicker` для `meta.link`, `Clear` обнуляет.
   - Dropdown «Layer» меняет `meta.layerId`.
   - При смене линка серверные `linkHref`/`linkExternal`/`linkBroken` сбрасываются — они перегенерируются на следующем билде из исходника.
6. **CRUD слоёв в `LayerPanel.tsx`** (edit-mode):
   - **+ Layer** в подвале панели + **+ Child** в settings-popover.
   - Double-click по имени → inline-rename.
   - **⚙** — popover с чекбоксами `Visible by default`, `DM only`, кнопкой `Unparent`.
   - **↑ ↓** для перестановки сиблингов, **✕** с подтверждением для удаления (каскадно сносит детей).
   - **HTML5 drag-drop**: тащим строку на другую → reparent (с cycle-guard). Drop на пустую часть `<ul>` → reparent в root.
   - Все мутации идут через чистые функции в `layers.ts` (`addLayer`, `renameLayer`, `setLayerFlag`, `reparentLayer`, `reorderLayer`, `deleteLayer`) и зеркалятся в `editor.store.update("document:document", ...)` → попадают в Save.
   - При удалении слоя проходим по `editor.getCurrentPageShapes()` и чистим `meta.layerId` у его шейпов.
7. **Изоляция от продакшена**: edit-чrome рендерится только при `isEdit === true`, который захардкожен от серверного `data-mode`. В продакшене сервер всегда пишет `view` (`ctx.argv.serve === false`). В бандле edit-код присутствует (один и тот же файл), но не активируется без `data-mode="edit"`.

**Definition of done — проверено.**

- ✅ Dev-сервер выдаёт `data-mode="edit"`, прод — `data-mode="view"`. Проверено `grep`-ом по обоим выводам.
- ✅ `data-source-path` стоит и в dev, и в проде (просто в проде не используется).
- ✅ Бандл собирается, `npm run check` чистый.
- ✅ Save доступен только когда vault подключён; иначе кнопка disabled.
- ✅ tldraw API: `serializeTldrawJson`, `editor.store.listen`, `editor.store.update`, `editor.getSelectedShapeIds`, `editor.updateShape` — все вызовы существуют в установленной версии (проверено по .d.ts и dist).

**Заметки и решения.**

- FSA только в Chromium. В других браузерах кнопка `Connect vault` показывает понятное сообщение через `statusMessage`. Save-as-download намеренно НЕ делал — лучше явно сказать пользователю «открой в Chrome», чем создавать второй workflow, который не пишет в vault.
- LinkPicker фетчит свой собственный `contentIndex.json` (не reuse-ит `fetchData` из postscript.js — наш bundle отдельный, скоупы не пересекаются). Кэш в module-level promise, на SPA-навигации между canvas-страницами не перефетчит.
- Dirty-флаг намеренно учитывает только `source: "user"`. Программные правки (наш `persistLayers`, `handleSetShapeLink` и т.д.) тоже идут как user — это правильно: они отражают действия пользователя.
- Удаление слоя каскадное (сносит детей). Альтернатива — переподвешивание детей на родителя удаляемого — оставлена на возможный будущий tweak. Текущее поведение требует подтверждения.
- Layer state живёт в двух местах: React-state + `document.meta.layers` стора tldraw. Это синхронизируется через `persistLayers`. На Save выгружается стор → `meta.layers` уже актуальны.
- В edit-режиме URL-hash-синк отключён, как и было задумано в фазе 3: видимость в редакторе — это рабочая прозрачность, а не share-стейт.

---

## Фаза 5 · Ассеты в подпапке · `[x] Готово`

**Цель.** Картинки и другие ассеты, добавленные на борд, хранятся не в JSON (base64), а в `<filename>.assets/<hash>.<ext>` рядом с `.tldr`. URL в сцене — относительные, разрешаются от страницы автоматически.

**Что сделано.**

1. **`assetHandler.ts`** регистрирует tldraw external-asset handler `"file"`:
   - SHA-256 (`crypto.subtle.digest`) от буфера файла → первые 16 hex → имя `<hash>.<ext>`. Дедупликация автоматическая: одинаковый контент → одинаковый файл.
   - Расширение из `file.name` либо из MIME через таблицу-фоллбэк.
   - Размеры через `MediaHelpers.getImageSize` / `getVideoSize`; isAnimated через `MediaHelpers.isAnimated`.
   - Запись через FSA: `writeBinaryFile(vault, "<sourceDir>/<basename>.assets/<hash>.<ext>", blob)`.
   - Возврат `AssetRecordType.create({type: "image"|"video", props: {src: "./<basename>.assets/<hash>.<ext>", ...}})`.
   - Фоллбэк: если vault не подключён — возвращаем data-URL (стандартное tldraw-поведение). Пользователь видит картинку, но она в JSON; после Connect vault + повторного дропа уйдёт в файл.
2. **`persistence.ts`** дополнен: `writeBinaryFile` (Blob через `createWritable`), `listFiles` (для GC), `deleteFile` (для GC), `assetDirFor(sourcePath)` (`.tldr` → `.assets`).
3. **Эмиттер `Assets`** — без изменений. Он уже копирует всё, что не `.md` и не `.tldr`. Папка `*.assets/` попадает под этот фильтр и оказывается в `public/<dir>/<basename>.assets/`.
4. **Резолв src** в браузере — естественный: страница `/<dir>/<slug>.html` + относительный `./<basename>.assets/...` → `/<dir>/<basename>.assets/...` = ровно туда, куда копирует Assets.
5. **GC сирот** в `gcOrphanAssets`: при успешном Save сканируем `editor.store.allRecords()` на asset-записи, собираем список референсов с префиксом `./<basename>.assets/`, листим vault-папку и удаляем файлы, на которые больше нет ссылок. Ошибка GC не блокирует Save (логируется в console).

**Definition of done — проверено.**

- ✅ `.tldr` остаётся компактным: ассеты лежат отдельными файлами, в JSON только relative src.
- ✅ Дедупликация: hash-based именование гарантирует один файл на уникальный контент.
- ✅ На прод-сайте картинки грузятся: проверено что `content/<dir>/<basename>.assets/*` корректно копируется в `public/<dir>/<basename>.assets/*` (см. test build).
- ✅ Фоллбэк на data-URL когда vault не подключён — редактор не ломается.
- ✅ GC удаляет файлы без ссылок после Save; ошибка не блокирует основной save.
- ✅ `npm run check` чистый.

**Заметки.**

- Имя файла — `<hash-prefix-16>.<ext>`. 16 hex от SHA-256 даёт ~64 бита коллизий — практически достаточно для нашего vault, но если коллизия случится — старый файл перезапишется новым (тот же контент → ок; разный → бага). Если боишься — можно вернуть полный hash.
- При смене файла с тем же именем (например, замена картинки) GC не нужен, потому что hash меняется → новый файл, старый автоматически удалится при следующем Save.
- Видео-ассеты поддерживаются той же логикой (изображения и видео разделяются по `file.type.startsWith("video/")`).
- Watcher Quartz dev-сервера видит новый файл в `content/*.assets/` (chokidar) и копирует в `public/*.assets/` — задержка ~250ms из-за дебаунса. Картинка в редакторе становится доступной сразу (FSA + tldraw кэширует), на прод-предпросмотре — через ребилд.

---

## Фаза 6 · Карта = борд + map-meta · `[x] Готово`

**Цель.** Опционально превратить борду в карту: фоновое изображение, ограничение пана, индикатор шкалы. Поведение plain board сохраняется, если map-метаданных нет.

**Что сделано.**

1. **Метаданные в снапшоте, не в сайдкаре.** Конфиг лежит в `document.meta.map` снапшота (см. заметки об отклонении от исходной идеи сайдкара ниже):
   ```ts
   { background?: string, bounds?: {width, height}, scale?: {units, pxPerUnit} }
   ```
   `background` — page-relative URL (`./<basename>.assets/world.jpg`), резолвится естественно как и любой asset (см. фазу 5).
2. **`map.ts`** — чистый модуль:
   - `readMap(snapshot)` — валидация + извлечение из `document.meta.map`.
   - `hasMapContent(map)` — `true`, если есть хотя бы один из background/bounds/scale.
   - `DEFAULT_BOUNDS`, `DEFAULT_SCALE` — стартовые значения для UI.
3. **`MapBackground.tsx`** — DOM-overlay поверх tldraw-контейнера:
   - читает камеру через `editor.store.listen({scope:"session"})` и зеркалит её трансформом: `translate(camera.x * z, camera.y * z) scale(z)`.
   - не попадает в стор и не сериализуется в Save → фон не «съезжает» в snapshot.
   - `pointer-events: none` → клики проходят сквозь во вьюер/редактор.
4. **`MapScale`** + `MapScaleIndicator` — бар в правом нижнем углу:
   - целевая длина ~120 px на экран, округление до nice 1/2/5 в текущих единицах.
   - подписывается на камеру через тот же store-listener, фильтрует по zoom.
5. **Camera constraints** в BoardApp: при `map.bounds` ставим `editor.setCameraOptions({constraints: {bounds, padding, origin, initialZoom: "fit-min-100", behavior: "contain"}})`. При снятии map — `constraints: undefined`.
6. **`MapPanel.tsx`** — edit-режимная панель (правый нижний угол):
   - чекбокс «Treat board as map» — toggle карты.
   - поля background path, bounds W/H, scale units/pxPerUnit.
   - сохранение через `persistMap` → `editor.store.update("document:document", meta: {map})` → попадает в Save.
   - выключение карты с подтверждением → удаляет `map` из meta полностью.
7. **Backwards-compat**: без `document.meta.map` поведение в точности как фазы 1–5. Никаких новых required полей.

**Definition of done — проверено.**

- ✅ `map` в `document.meta` оборачивает борду в карту: background, camera constraints, scale.
- ✅ Фон рендерится DOM-оверлеем, не попадает в JSON-сериализацию → размер `.tldr` не растёт.
- ✅ Камера контейнится в bounds через нативный tldraw API (`behavior: "contain"`).
- ✅ Graph / backlinks / wikilinks / слои — работают как раньше; карта не ломает их.
- ✅ Шкала отображается, масштабируется по zoom с nice-rounding.
- ✅ `npm run check` чистый. Test-build с map embed сериализует `map` в snapshot, page рендерится без ошибок.

**Заметки и решения.**

- **Отклонение от плана сайдкара `*.tldr.md`.** Изначально предполагался отдельный markdown-файл с frontmatter. На практике:
  - `slugifyFilePath("krynn.tldr.md")` → `krynn.tldr` (сначала срезается `.md`, остаётся `krynn.tldr`), что не равно слагу самой борды `krynn` → сайдкар стал бы своей собственной страницей.
  - Нужно было бы либо фильтровать `*.tldr.md` из парсинга, либо ловить коллизию слагов вручную.
  - Save в edit-режиме потребовал бы записи двух файлов с риском рассинхрона.
  - Никакого Obsidian-side editing для карт не планируется (vault edit идёт через dev-сервер).
  - Поэтому положили map-meta прямо в снапшот: один источник правды, нет дополнительных парсинг-путей, FSA-save один.
- Фон — DOM-оверлей, не tldraw shape: иначе он попал бы в сериализацию + засчитался бы для z-order/layers/selection, что нам не нужно.
- Camera constraints используем нативный tldraw API; ничего своего не изобретаем.
- Шкала — простой `1/2/5 * 10^n` nice-rounding по целевой длине ~120 px, обновляется по событиям store.

---

## Фаза 7 · Полировка и production-готовность · `[x] Готово`

**Цель.** Довести до качества «использую каждый день, делюсь с другими».

**Что сделано.**

- **Dark mode sync.** В `BoardApp` `useEffect` читает `documentElement.getAttribute("saved-theme")` и зовёт `editor.user.updateUserPreferences({colorScheme})`. Подписан на `themechange`-событие, которое Quartz уже диспатчит на document при toggle. Tldraw сам перекрашивается, наши панели завязаны на Quartz CSS-vars и тоже автоматически адаптируются.
- **Ctrl/Cmd+S hotkey.** В edit-режиме keydown-listener на document с `preventDefault` гасит браузерный save dialog и зовёт наш `save()`. Через `saveRef` для актуальной версии без перерегистрации слушателя.
- **Документация для пользователя:** `docs/features/canvas.md` — фича-страница в стиле остальных Quartz-docs, покрывает: авторинг борды, wikilinks, слои, карты, ассеты, файловые конвенции, ограничения, dev-workflow.
- **README обновлён** — добавлен блок «What's added in this fork» с обзором фичей и ссылками на docs+spec.
- **Финальный check + build** — `npm run check` чистый, `npx quartz build` собирается за ~70ms (без content).

**Что осознанно НЕ делалось (и почему).**

- **i18n строк UI** — наши строки сейчас английские (Connect vault, Save, Layers, Map…). Quartz i18n требует ключи в каждом `quartz/i18n/locales/*.ts` + переводы. Для single-user проекта одного человека overkill; владелец пишет в Russian-IDE, но UI на английском нормально. Можно добавить позднее, если будет расширяться.
- **Профилирование больших борд** — без реальных бордов нет смысла мерить искусственными. Архитектурно: hidden-shapes через CSS не дёргает стор (масштабируется), bundle 1.7 МБ грузится один раз, asset-папка не зависит от размера снапшота. Реальные лимиты выясняются на боевых данных, лучше зафиксировать когда возникнут.
- **Мобильный viewport** — tldraw сам поддерживает touch/zoom в read-only. Edit-режим в любом случае только desktop Chromium (FSA), мобильную правку не планируем.
- **Скриншоты в docs/features/canvas.md** — пропущены, пока нет реальных бордов. Текстового описания хватает, чтобы понять как использовать.

**Definition of done — проверено.**

- ✅ Dark mode подхватывается tldraw'ом синхронно с тоглом Quartz.
- ✅ Ctrl/Cmd+S в edit-режиме сохраняет (без диалога браузера).
- ✅ `docs/features/canvas.md` опубликована.
- ✅ `README.md` объясняет, что это форк с canvas-расширением.
- ✅ Все 7 фаз отмечены `[x] Готово`, спека — самосодержащая story о том, что и почему сделано.
- ✅ `npm run check` чистый, билд проходит.

**Итог по проекту.**

Расширение готово к ежедневной работе. Авторский цикл:

1. `npx quartz build --serve`
2. Открыть `localhost:8080/<любая-борда-или-карта>` в Chromium
3. Connect vault → редактировать → Ctrl+S → файл записан в vault
4. Заметки в vault правятся в Obsidian как обычно
5. Wikilinks с шейпов на ноты резолвятся автоматически на следующем билде

Публикация:

1. `npx quartz build` → статика в `public/`
2. Хостить как обычный Quartz-сайт
3. Для гостей: read-only viewer; интеграция с graph/search/backlinks работает; React грузится только на canvas-страницах.

---

## Открытые вопросы

На текущий момент все ключевые вопросы согласованы. Если возникнут — добавлять в эту секцию или в соответствующую фазу с пометкой `[?]` и описанием того, что блокирует.
