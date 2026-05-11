# quartz-extended — agent instructions

## Что это

Форк [Quartz v4](https://quartz.jzhao.xyz/), расширенный плагином `canvas` для встраивания интерактивных бордов и карт (на базе [tldraw](https://tldraw.dev/)) в статический сайт.

Назначение — публикация мира TTRPG-кампании из Obsidian-vault: заметки + связанные с ними борды и карты.

## Источник правды и режимы работы

- **Vault** (= папка `content/`) — единственный источник правды. Заметки в `.md`, борды/карты в `.tldr`, ассеты в подпапках рядом с файлом.
- **Edit mode** — `npx quartz build --serve`. Borda/map-страницы рендерятся как редактор tldraw. Сохранение через File System Access API пишет `.tldr` напрямую в vault. Только Chromium, только локально.
- **View mode** — `npx quartz build`. Тот же компонент, но в `readOnly`. Никакого бэкенда. Файлы сайта запекаются из vault.

Та же страница, тот же `.tldr`, разница только в флаге `mode`. Все настройки видимости слоёв сохраняются прямо в `.tldr` и переносятся в прод как есть.

## Архитектурные решения

- **Движок**: tldraw (React), lazy-loaded только на canvas-страницах. Остальной сайт остаётся на Preact как был.
- **Формат**: tldraw store snapshot (`.tldr`). Один формат для борд и карт.
- **Карта** = борд + опциональный frontmatter-сайдкар (`.tldr.md` рядом с `.tldr`), задающий фон, шкалу, границы пана.
- **Слои**: иерархическое дерево в `meta` документа tldraw, шейпы тегируются `meta.layerId`. Видимость `defaultVisible` + `dmOnly` (мягкий toggle, без auth-стены).
- **Ассеты**: рядом с файлом в `<имя>.assets/`. URL в `.tldr` относительные, патчатся при загрузке.
- **Интеграция в Quartz**: трансформер генерит синтетический `ProcessedContent` на каждый `.tldr` → борды попадают в graph, search, backlinks, popovers нативно, без дублирования компонентов.

## Структура плагина

```
quartz/plugins/transformers/canvas.ts        # парсинг .tldr, синтетический ProcessedContent, резолв wikilinks
quartz/plugins/emitters/canvasPage.tsx       # генерация HTML-страниц для .tldr
quartz/components/pages/Canvas.tsx           # серверный шелл страницы
quartz/components/scripts/canvas.inline.ts   # клиентский bootstrap, lazy-load React+tldraw
quartz/components/canvas/                    # React-аппа редактора/вьювера
  BoardApp.tsx
  LayerPanel.tsx
  LinkPicker.tsx
  layers.ts
  persistence.ts
quartz/components/styles/canvas.scss
```

## Конвенции

- Файлы `.tldr` лежат **где угодно** в `content/`. Никаких зарезервированных папок и префиксов.
- Для `myfile.tldr` ассеты складываются в подпапку `myfile.assets/` рядом с ним.
- Карта: рядом с `myfile.tldr` лежит `myfile.tldr.md` с frontmatter (`canvas: map`, `background:`, `scale:`, `bounds:`).
- Slug страницы борды совпадает с обычной логикой Quartz: путь файла относительно `content/` без расширения.

## Где статус

Текущий план и прогресс разработки: [`spec/canvas.md`](spec/canvas.md). Этот файл — авторитетный источник состояния. Обновляй статусы фаз по мере выполнения.

## Команды

- `npx quartz build --serve` — dev-сервер, edit-режим бордов
- `npx quartz build` — production билд, view-only
- `npm run check` — typecheck + prettier check
- `npm test` — тесты

## Что НЕ делать

- Не плодить «MVP-версии». Каждая фаза — законченный, работающий слой функциональности, готовый к ежедневному использованию.
- Не подключать React глобально — только lazy на canvas-страницах. Остальной сайт — Preact.
- Не ломать существующее поведение Quartz: graph, search, popover, backlinks должны продолжать работать как было, **плюс** работать с canvas-узлами.
- Не вводить бэкенд для production-сайта. Только статика.
- Не вводить отдельные «editor» и «viewer» аппы. Один компонент, два режима через флаг.
