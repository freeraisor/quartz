# Quartz v4 (canvas fork)

> “[One] who works with the door open gets all kinds of interruptions, but [they] also occasionally gets clues as to what the world is and what might be important.” — Richard Hamming

Quartz is a set of tools that helps you publish your [digital garden](https://jzhao.xyz/posts/networked-thought) and notes as a website for free.

🔗 Upstream docs: https://quartz.jzhao.xyz/ — [Discord](https://discord.gg/cRFFHYye7t)

## What's added in this fork

This fork adds a **canvas** extension that turns `.tldr` files in your vault
into interactive [tldraw](https://tldraw.dev) pages on the site:

- Boards and maps are first-class graph nodes — backlinks, search, popovers,
  and the graph view treat them like regular notes.
- Shapes can carry wikilinks (`meta.link = "[[Note]]"`) — clicks navigate
  via SPA, and the link counts as a backlink on the target.
- Hierarchical layers with per-layer visibility and a soft DM-only flag.
- Map mode: optional background image + camera bounds + scale indicator.
- Edit mode runs in the Quartz dev server (`npx quartz build --serve`) and
  writes `.tldr` (and dropped assets) back to your vault via File System
  Access. Production builds are pure static, view-only.

See [`docs/features/canvas.md`](docs/features/canvas.md) for usage and
[`spec/canvas.md`](spec/canvas.md) for the per-phase development notes
and design decisions.

## Sponsors

<p align="center">
  <a href="https://github.com/sponsors/jackyzha0">
    <img src="https://cdn.jsdelivr.net/gh/jackyzha0/jackyzha0/sponsorkit/sponsors.svg" />
  </a>
</p>
