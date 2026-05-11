// Layer model for canvas pages. Lives in the document record's `meta.layers`
// of the tldraw snapshot. Each shape opts into a layer via `meta.layerId`.
// Shapes without `layerId` belong to an implicit root that is always visible.

export interface Layer {
  id: string
  name: string
  parentId: string | null
  defaultVisible: boolean
  dmOnly: boolean
  order: number
}

export interface LayerNode {
  layer: Layer
  children: LayerNode[]
}

export type VisibilityFlags = Record<string, boolean>

interface DocumentRecordLike {
  typeName?: string
  id?: string
  meta?: { layers?: unknown }
}

interface ShapeRecordLike {
  typeName?: string
  id?: string
  meta?: { layerId?: unknown }
}

interface SnapshotLike {
  records?: Array<DocumentRecordLike | ShapeRecordLike | { typeName?: string }>
}

function isLayer(x: unknown): x is Layer {
  if (!x || typeof x !== "object") return false
  const r = x as Partial<Layer>
  return (
    typeof r.id === "string" &&
    typeof r.name === "string" &&
    (r.parentId === null || typeof r.parentId === "string" || r.parentId === undefined) &&
    typeof r.defaultVisible === "boolean" &&
    typeof r.dmOnly === "boolean"
  )
}

export function readLayers(snapshot: SnapshotLike): Layer[] {
  const doc = snapshot.records?.find(
    (r) => r.typeName === "document" || r.id === "document:document",
  ) as DocumentRecordLike | undefined
  const raw = doc?.meta?.layers
  if (!Array.isArray(raw)) return []
  return raw.filter(isLayer).map<Layer>((l) => ({
    id: l.id,
    name: l.name,
    parentId: l.parentId ?? null,
    defaultVisible: l.defaultVisible,
    dmOnly: l.dmOnly,
    order: typeof l.order === "number" ? l.order : 0,
  }))
}

export function buildLayerTree(layers: Layer[]): LayerNode[] {
  const byId = new Map<string, LayerNode>()
  for (const l of layers) byId.set(l.id, { layer: l, children: [] })
  const roots: LayerNode[] = []
  for (const node of byId.values()) {
    const parentId = node.layer.parentId
    const parent = parentId ? byId.get(parentId) : undefined
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  const byOrder = (a: LayerNode, b: LayerNode) =>
    a.layer.order - b.layer.order || a.layer.name.localeCompare(b.layer.name)
  roots.sort(byOrder)
  for (const node of byId.values()) node.children.sort(byOrder)
  return roots
}

export function defaultVisibility(layers: Layer[]): VisibilityFlags {
  const flags: VisibilityFlags = {}
  for (const l of layers) flags[l.id] = l.defaultVisible && !l.dmOnly
  return flags
}

/**
 * A layer is *effectively* visible iff it is flagged visible AND every ancestor
 * is also flagged visible. This means toggling a parent off hides children
 * without losing their individual flags.
 */
export function effectiveVisibility(layers: Layer[], flags: VisibilityFlags): VisibilityFlags {
  const byId = new Map(layers.map((l) => [l.id, l] as const))
  const cache = new Map<string, boolean>()
  function visit(id: string): boolean {
    const cached = cache.get(id)
    if (cached !== undefined) return cached
    const layer = byId.get(id)
    if (!layer) {
      cache.set(id, false)
      return false
    }
    if (!flags[id]) {
      cache.set(id, false)
      return false
    }
    if (layer.parentId) {
      const parentVisible = visit(layer.parentId)
      cache.set(id, parentVisible)
      return parentVisible
    }
    cache.set(id, true)
    return true
  }
  const result: VisibilityFlags = {}
  for (const l of layers) result[l.id] = visit(l.id)
  return result
}

/**
 * Encode the diff from defaults as a short hash payload. Each toggled-from-
 * default flag appears as `+id` (forced visible) or `-id` (forced hidden).
 * Returns an empty string when current state matches defaults.
 */
export function encodeVisibility(layers: Layer[], flags: VisibilityFlags): string {
  const def = defaultVisibility(layers)
  const parts: string[] = []
  for (const l of layers) {
    if (flags[l.id] !== def[l.id]) {
      parts.push((flags[l.id] ? "+" : "-") + l.id)
    }
  }
  return parts.join(",")
}

export function decodeVisibility(layers: Layer[], spec: string): VisibilityFlags {
  const flags = defaultVisibility(layers)
  if (!spec) return flags
  for (const part of spec.split(",")) {
    if (!part) continue
    const sign = part[0]
    const id = part.slice(1)
    if (sign === "+") flags[id] = true
    else if (sign === "-") flags[id] = false
  }
  return flags
}

const HASH_KEY = "L"

export function readVisibilityFromUrl(layers: Layer[], hash: string): VisibilityFlags {
  // Hash may look like #L=+a,-b or #foo&L=... — be liberal about parsing.
  const stripped = hash.startsWith("#") ? hash.slice(1) : hash
  for (const segment of stripped.split("&")) {
    const [k, v] = segment.split("=", 2)
    if (k === HASH_KEY) {
      return decodeVisibility(layers, decodeURIComponent(v ?? ""))
    }
  }
  return defaultVisibility(layers)
}

export function writeVisibilityToUrl(layers: Layer[], flags: VisibilityFlags): string {
  const encoded = encodeVisibility(layers, flags)
  return encoded ? `#${HASH_KEY}=${encodeURIComponent(encoded)}` : ""
}

/**
 * Return the shape ids whose layer (transitively) is invisible under the given
 * effective-visibility map. Shapes without `meta.layerId` are never hidden.
 */
export function hiddenShapeIds(snapshot: SnapshotLike, effective: VisibilityFlags): string[] {
  const hidden: string[] = []
  for (const record of snapshot.records ?? []) {
    if (record.typeName !== "shape") continue
    const shape = record as ShapeRecordLike
    if (!shape.id) continue
    const layerId = shape.meta?.layerId
    if (typeof layerId !== "string") continue
    if (effective[layerId] === false) hidden.push(shape.id)
  }
  return hidden
}

// ─── edit-mode mutations ─────────────────────────────────────────────────────
// Pure functions that return a new `Layer[]`. Callers decide when to persist.

function nextOrder(layers: Layer[], parentId: string | null): number {
  let max = -1
  for (const l of layers) {
    if (l.parentId === parentId && l.order > max) max = l.order
  }
  return max + 1
}

function genId(): string {
  return "layer-" + Math.random().toString(36).slice(2, 10)
}

export function addLayer(layers: Layer[], name: string, parentId: string | null = null): Layer[] {
  return [
    ...layers,
    {
      id: genId(),
      name: name || "New layer",
      parentId,
      defaultVisible: true,
      dmOnly: false,
      order: nextOrder(layers, parentId),
    },
  ]
}

export function renameLayer(layers: Layer[], id: string, name: string): Layer[] {
  return layers.map((l) => (l.id === id ? { ...l, name } : l))
}

export function setLayerFlag(
  layers: Layer[],
  id: string,
  key: "defaultVisible" | "dmOnly",
  value: boolean,
): Layer[] {
  return layers.map((l) => (l.id === id ? { ...l, [key]: value } : l))
}

/** Returns the new layer array plus the set of ids removed (incl. descendants). */
export function deleteLayer(
  layers: Layer[],
  id: string,
): { layers: Layer[]; removed: Set<string> } {
  const removed = new Set<string>([id])
  let changed = true
  while (changed) {
    changed = false
    for (const l of layers) {
      if (l.parentId && removed.has(l.parentId) && !removed.has(l.id)) {
        removed.add(l.id)
        changed = true
      }
    }
  }
  return { layers: layers.filter((l) => !removed.has(l.id)), removed }
}

function isDescendant(layers: Layer[], maybeAncestor: string, candidate: string): boolean {
  const byId = new Map(layers.map((l) => [l.id, l] as const))
  let cursor: string | null = candidate
  while (cursor) {
    if (cursor === maybeAncestor) return true
    cursor = byId.get(cursor)?.parentId ?? null
  }
  return false
}

/** Move `id` under `newParentId`. Refuses cycles. */
export function reparentLayer(layers: Layer[], id: string, newParentId: string | null): Layer[] {
  if (id === newParentId) return layers
  if (newParentId && isDescendant(layers, id, newParentId)) return layers
  return layers.map((l) =>
    l.id === id ? { ...l, parentId: newParentId, order: nextOrder(layers, newParentId) } : l,
  )
}

/** Swap sibling order with the neighbour `delta` positions away (e.g. -1 = up). */
export function reorderLayer(layers: Layer[], id: string, delta: number): Layer[] {
  const target = layers.find((l) => l.id === id)
  if (!target) return layers
  const siblings = layers
    .filter((l) => l.parentId === target.parentId)
    .sort((a, b) => a.order - b.order)
  const idx = siblings.findIndex((l) => l.id === id)
  const nextIdx = idx + delta
  if (idx < 0 || nextIdx < 0 || nextIdx >= siblings.length) return layers
  const swap = siblings[nextIdx]
  return layers.map((l) => {
    if (l.id === target.id) return { ...l, order: swap.order }
    if (l.id === swap.id) return { ...l, order: target.order }
    return l
  })
}
