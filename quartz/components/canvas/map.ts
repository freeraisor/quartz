// Map metadata for canvas pages. Stored in the tldraw document record's
// `meta.map`. Presence of this key in the snapshot promotes a plain board into
// a "map": locked background image, camera bounds, optional scale indicator.
//
// We diverged from the original `*.tldr.md` sidecar plan in favour of in-
// snapshot metadata. See spec/canvas.md (phase 6 notes) for the rationale —
// short version: a sidecar would slug-collide with the main page and force
// dual-file save, while no Obsidian-side editing is planned anyway.

export interface MapScale {
  units: string
  pxPerUnit: number
}

export interface MapBounds {
  width: number
  height: number
}

export interface MapConfig {
  /** Page-relative URL of the background image, e.g. `./krynn.assets/world.jpg`. */
  background?: string
  bounds?: MapBounds
  scale?: MapScale
}

interface SnapshotLike {
  records?: Array<{
    typeName?: string
    id?: string
    meta?: { map?: unknown }
  }>
}

function isMapConfig(x: unknown): x is MapConfig {
  if (!x || typeof x !== "object") return false
  const c = x as Record<string, unknown>
  if (c.background !== undefined && typeof c.background !== "string") return false
  if (c.bounds !== undefined) {
    const b = c.bounds as Record<string, unknown>
    if (typeof b?.width !== "number" || typeof b?.height !== "number") return false
  }
  if (c.scale !== undefined) {
    const s = c.scale as Record<string, unknown>
    if (typeof s?.units !== "string" || typeof s?.pxPerUnit !== "number") return false
  }
  return true
}

export function readMap(snapshot: SnapshotLike | undefined): MapConfig | null {
  if (!snapshot) return null
  const doc = snapshot.records?.find(
    (r) => r.typeName === "document" || r.id === "document:document",
  )
  const raw = doc?.meta?.map
  if (!isMapConfig(raw)) return null
  return raw
}

export function hasMapContent(map: MapConfig | null): boolean {
  if (!map) return false
  return Boolean(map.background || map.bounds || map.scale)
}

export const DEFAULT_BOUNDS: MapBounds = { width: 4000, height: 3000 }
export const DEFAULT_SCALE: MapScale = { units: "ft", pxPerUnit: 5 }
