---
title: Canvas (boards and maps)
---

This fork of Quartz ships a `canvas` extension that turns `.tldr` files in
your vault into interactive [tldraw](https://tldraw.dev) pages on the site.
Boards become first-class graph nodes alongside notes: backlinks, search,
popovers, and the graph view treat them like any other page.

The same component is used both for **viewing** (production build) and
**editing** (dev server). When you run `npx quartz build --serve` the page
becomes a full tldraw editor that writes changes back to your vault via the
File System Access API. When you run `npx quartz build` the page is a
read-only viewer with no editor chrome.

## Authoring a board

1. Drop a `.tldr` file anywhere under `content/` — for example
   `content/maps/krynn.tldr`.
2. Start the dev server: `npx quartz build --serve`.
3. Open the corresponding page in your browser (Chromium/Edge).
4. Click **Connect vault** in the top toolbar and select your `content/`
   folder. The handle is remembered in IndexedDB.
5. Edit. Hit **Save** (or `Ctrl/Cmd+S`). The `.tldr` is written back to
   `content/maps/krynn.tldr`.

The exact same page in a production build is read-only — visitors get a
fully interactive tldraw canvas (pan/zoom/follow links) without any of the
edit chrome.

## Linking notes from shapes

Set `meta.link` on a shape to a wikilink:

```text
[[Tasslehoff Burrfoot]]
[[Tasslehoff Burrfoot|My alias]]
[[Notes/Krynn#History]]
```

In the editor, select a shape and use the **Link** field in the
selection panel (bottom-left). The picker autocompletes against the
vault's content index.

At build time the wikilink is resolved exactly as Quartz resolves
markdown wikilinks (`strategy: shortest`). The board's `file.data.links`
gets the target slug, so:

- the target note shows the board in its **Backlinks** block,
- the **Graph** draws an edge from the board to the target,
- the search index covers the board's text shapes.

External URLs (`https://…`) on `meta.link` are supported — they open in
a new tab.

## Layers

Layers live in `document.meta.layers` on the snapshot, and shapes opt
into a layer via `meta.layerId`. A layer record looks like:

```ts
{ id, name, parentId: string | null,
  defaultVisible: boolean, dmOnly: boolean, order: number }
```

The right-side **Layers** panel renders a hierarchical tree. In view
mode the panel only toggles visibility; the current visibility set is
encoded into the URL hash (`#L=+foo,-bar`) so you can share a specific
view. In edit mode you can create, rename, drag-to-reparent, reorder,
delete, and flip `defaultVisible` / `dmOnly` per layer.

`dmOnly` layers are hidden by default on the public site but the toggle
is still available to anyone curious. Shapes whose layer is hidden are
removed from the rendered DOM (and therefore from clicks) via a scoped
`<style>` injected into the tldraw container — the underlying store
isn't touched, so toggling is instant and safe for bindings/arrows.

## Maps

Add a `map` block to `document.meta` to promote a board into a map:

```json
{
  "map": {
    "background": "./krynn.assets/world.jpg",
    "bounds": { "width": 4000, "height": 3000 },
    "scale": { "units": "miles", "pxPerUnit": 12 }
  }
}
```

The background renders as a DOM overlay underneath the canvas, tracked
to the camera (it never enters the snapshot file). Bounds become tldraw
camera constraints (`behavior: "contain"`). The scale block shows a
rounded scale bar in the corner.

In edit mode the **Map** panel (bottom-right) toggles map mode and
exposes the fields above.

## Assets

When you drop an image or video into the editor with a vault connected,
the file is SHA-256-hashed and written to
`<basename>.assets/<hash>.<ext>` next to the source `.tldr`. The
snapshot only stores a page-relative URL (`./<basename>.assets/<hash>.<ext>`),
which the browser resolves to the copy of `<basename>.assets/` placed
next to the emitted HTML at build time.

- Dedup by content: identical drops produce one file.
- Orphan GC: every successful Save also removes files in the asset
  folder that no longer have a reference in the snapshot.
- Fallback: if no vault is connected, assets are embedded as data URLs
  (standard tldraw behaviour) so the editor still works for ephemeral
  experiments.

## File conventions

```text
content/
├── maps/
│   ├── krynn.tldr
│   └── krynn.assets/        # auto-managed
│       ├── 8f23a1.jpg
│       └── b50c92.png
├── boards/
│   └── relationships.tldr
└── notes/
    └── tasslehoff.md
```

A `.tldr` file can live in any folder. Slug uses the same rule as
markdown notes: relative path under `content/` with the extension
stripped. So `content/maps/krynn.tldr` is served at `/maps/krynn`.

## Limitations

- Edit mode requires File System Access API, available in Chromium-
  based browsers only. Other browsers see a read-only canvas with a
  status message.
- The editor bundle (`static/canvas.bundle.js`, ~1.7 MB minified) is
  loaded only on canvas pages, never on plain notes.
- Map mode currently supports a single static background image. Tiled
  background layers and per-region overrides aren't planned for now.

## Development

- `npx quartz build` — production build, view-only.
- `npx quartz build --serve` — dev server, edit mode enabled.
- `npm run check` — TypeScript + Prettier.
- See [`spec/canvas.md`](https://github.com/jackyzha0/quartz/blob/v4/spec/canvas.md) in
  this fork for the per-phase development notes and design decisions.
