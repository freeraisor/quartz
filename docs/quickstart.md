---
title: Quickstart — boards and maps
---

A 5-minute tour: launch the site, create your first board, turn it into a
map. Assumes you've cloned this repo and run `npm install`.

## Two ways to run

```bash
npx quartz build              # production build → ./public, view-only
npx quartz build --serve      # dev server on :8080, EDIT mode
```

The same canvas page is read-only in production and a full editor in dev.
There is no separate editor app — edit mode is just the dev server.

> Edit mode writes to your vault via the File System Access API, which only
> works in Chromium-based browsers (Chrome/Edge/Brave). Use one of those
> while authoring.

## Create a board

A board is just a `.tldr` file anywhere under `content/`.

```bash
# new, empty board
echo '{"tldrawFileFormatVersion":1,"schema":{"schemaVersion":2,"sequences":{}},"records":[
  {"id":"document:document","typeName":"document","name":"My board","gridSize":10,"meta":{}},
  {"id":"page:page","typeName":"page","name":"Page 1","index":"a1","meta":{}}
]}' > content/my-board.tldr
```

Then:

1. `npx quartz build --serve`
2. Open <http://localhost:8080/my-board>
3. Top of the page → **Connect vault** → pick your `content/` folder once
4. Draw anything → **Save** (or `Ctrl+S`)

Saved snapshot lands back in `content/my-board.tldr`.

### Linking a shape to a note

1. Select a shape.
2. Bottom-left **Selected shape** panel → **Set** next to _Link_.
3. Pick the target note (or type any wikilink target, even a not-yet-existing
   one). Aliases work too.
4. Save.

On the next build the wikilink resolves to a real slug; on the note's page
the board appears in **Backlinks** and as a graph edge.

### Layers

Right-side **Layers** panel — only shows up when the snapshot has layers.
In edit mode:

- **+ Layer** at the bottom adds a root layer.
- **⚙** on a row toggles _Visible by default_ and _DM only_.
- Drag a row onto another row to make it a child.
- **↑ ↓** reorder siblings.
- A shape's layer is set via the **Selected shape** panel → _Layer_ dropdown.

In view mode visitors can toggle layer visibility; current state is encoded
in the URL hash so you can share a specific view.

## Create a map

A map is a board with extra metadata. The simplest way is to edit the
`.tldr`'s document record by hand, then open in the editor.

1. Drop a background image somewhere convenient, e.g.
   `content/my-board.assets/world.jpg`. (Folder name must be
   `<basename>.assets/` — that's where the editor will store new uploads too.)

2. Edit `content/my-board.tldr` and add a `map` block to the document
   record's `meta`:

```json
{
  "id": "document:document",
  "typeName": "document",
  "name": "My map",
  "gridSize": 10,
  "meta": {
    "map": {
      "background": "./my-board.assets/world.jpg",
      "bounds": { "width": 4000, "height": 3000 },
      "scale": { "units": "miles", "pxPerUnit": 12 }
    }
  }
}
```

3. Open the page. Background renders behind the canvas, camera is contained
   inside the bounds, and a scale bar appears in the corner.

4. In edit mode the bottom-right **Map** panel lets you toggle map mode and
   tweak the same fields without editing JSON by hand.

That's it. Drop pins (shapes with `meta.link = "[[Note]]"`) on top of the
map; clicks navigate to the note via SPA.

## Where things live

```text
content/
├── my-board.tldr            # the board / map
├── my-board.assets/         # auto-managed: hashed image / video files
│   └── 8f23a1.jpg
└── my-note.md               # regular Quartz note
```

A `.tldr` at `content/<dir>/<name>.tldr` is served at `/<dir>/<name>`.
The asset folder name has to match the basename (`<name>.assets/`).

## Common operations

- **Move a board** — `mv content/old.tldr content/new-folder/old.tldr` and
  rename the assets folder alongside it. Quartz picks it up on next build.
- **Delete a board** — just delete the `.tldr` and its `.assets/`. No
  registration anywhere.
- **Inspect outgoing links** — open `public/static/contentIndex.json` after
  a build; each board has a `links` array of resolved slugs.

## See also

- [Canvas feature page](features/canvas.md) — deeper reference (layers,
  assets, picker, dev workflow, limitations).
- [Deployment](deployment.md) — how to host the site on a VPS with two
  repos and automated rebuilds.
