import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Tldraw, Editor, TLEditorSnapshot, serializeTldrawJson } from "tldraw"
import "tldraw/tldraw.css"
import { LayerPanel } from "./LayerPanel"
import { SelectionPanel } from "./SelectionPanel"
import {
  Layer,
  VisibilityFlags,
  addLayer,
  buildLayerTree,
  defaultVisibility,
  deleteLayer,
  effectiveVisibility,
  hiddenShapeIds,
  readLayers,
  readVisibilityFromUrl,
  renameLayer,
  reorderLayer,
  reparentLayer,
  setLayerFlag,
  writeVisibilityToUrl,
} from "./layers"
import {
  ensurePermission,
  getVaultHandle,
  isFileSystemAccessSupported,
  pickVault,
  writeFile,
} from "./persistence"
import { gcOrphanAssets, registerVaultAssetHandler } from "./assetHandler"
import { MapBackground, MapScale } from "./MapBackground"
import { MapPanel } from "./MapPanel"
import { MapConfig, readMap } from "./map"

declare global {
  interface Window {
    spaNavigate?: (url: URL, isBack?: boolean) => Promise<unknown> | void
  }
}

interface ShapeLinkMeta {
  link?: string
  linkHref?: string
  linkExternal?: boolean
  linkBroken?: boolean
  layerId?: string
}

export interface BoardAppProps {
  snapshot: TLEditorSnapshot | undefined
  mode: "view" | "edit"
}

function navigate(href: string, external: boolean) {
  if (external) {
    window.open(href, "_blank", "noopener,noreferrer")
    return
  }
  const target = new URL(href, window.location.href)
  if (typeof window.spaNavigate === "function") {
    window.spaNavigate(target)
  } else {
    window.location.assign(target.toString())
  }
}

function initialVisibility(snapshot: BoardAppProps["snapshot"], layers: Layer[]): VisibilityFlags {
  if (!snapshot) return {}
  if (typeof window === "undefined") return defaultVisibility(layers)
  return readVisibilityFromUrl(layers, window.location.hash)
}

function readSourcePath(): string {
  if (typeof document === "undefined") return ""
  return document.getElementById("canvas-root")?.dataset.sourcePath ?? ""
}

export function BoardApp({ snapshot, mode }: BoardAppProps) {
  const isEdit = mode === "edit"
  const [editor, setEditor] = useState<Editor | null>(null)

  const initialLayers = useMemo(() => (snapshot ? readLayers(snapshot as never) : []), [snapshot])
  // In edit mode we own a local copy of the layer array and mirror it back to
  // the tldraw document.meta. In view mode we just consult the snapshot.
  const [layers, setLayers] = useState<Layer[]>(initialLayers)
  useEffect(() => setLayers(initialLayers), [initialLayers])

  const initialMap = useMemo(() => readMap(snapshot as never), [snapshot])
  const [map, setMap] = useState<MapConfig | null>(initialMap)
  useEffect(() => setMap(initialMap), [initialMap])

  const tree = useMemo(() => buildLayerTree(layers), [layers])
  const [flags, setFlags] = useState<VisibilityFlags>(() => initialVisibility(snapshot, layers))
  useEffect(() => {
    setFlags(initialVisibility(snapshot, layers))
    // intentionally reset whenever the *snapshot* changes (SPA nav); layer
    // CRUD inside this session is captured separately below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot])

  // Keep flags in sync when layers change in edit mode (new layer → visible by
  // default; deleted layer → drop its flag).
  useEffect(() => {
    setFlags((prev) => {
      const next: VisibilityFlags = {}
      for (const l of layers) next[l.id] = prev[l.id] ?? l.defaultVisible
      return next
    })
  }, [layers])

  const effective = useMemo(() => effectiveVisibility(layers, flags), [layers, flags])
  // hiddenShapeIds uses the *snapshot* in view mode and the live editor store
  // in edit mode, because the latter is the moving source of truth.
  const [editorTick, setEditorTick] = useState(0)
  const hiddenIds = useMemo(() => {
    if (isEdit && editor) {
      const snap = { records: editor.store.allRecords() }
      return hiddenShapeIds(snap as never, effective)
    }
    if (snapshot) return hiddenShapeIds(snapshot as never, effective)
    return []
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit, editor, snapshot, effective, editorTick])

  // ─── editor lifecycle ────────────────────────────────────────────────────
  const handleMount = useCallback(
    (instance: Editor) => {
      if (!isEdit) instance.updateInstanceState({ isReadonly: true })
      instance.zoomToFit({ animation: { duration: 0 } })
      setEditor(instance)
    },
    [isEdit],
  )

  // Mirror Quartz's saved-theme into tldraw's color scheme. Quartz dispatches
  // a `themechange` event on the document whenever the user flips the toggle.
  useEffect(() => {
    if (!editor) return
    function readScheme(): "dark" | "light" {
      return document.documentElement.getAttribute("saved-theme") === "dark" ? "dark" : "light"
    }
    function apply() {
      editor!.user.updateUserPreferences({ colorScheme: readScheme() })
    }
    apply()
    document.addEventListener("themechange", apply)
    return () => document.removeEventListener("themechange", apply)
  }, [editor])

  // Apply / clear camera constraints whenever the active map bounds change.
  useEffect(() => {
    if (!editor) return
    if (map?.bounds) {
      editor.setCameraOptions({
        constraints: {
          bounds: { x: 0, y: 0, w: map.bounds.width, h: map.bounds.height },
          padding: { x: 32, y: 32 },
          origin: { x: 0.5, y: 0.5 },
          initialZoom: "fit-min-100",
          baseZoom: "default",
          behavior: "contain",
        },
      })
    } else {
      editor.setCameraOptions({ constraints: undefined })
    }
  }, [editor, map?.bounds?.width, map?.bounds?.height, map?.bounds])

  // ─── view-mode: click navigation ─────────────────────────────────────────
  useEffect(() => {
    if (!editor || isEdit) return
    const container = editor.getContainer()
    if (!container) return

    function getLinkForPoint(clientX: number, clientY: number): ShapeLinkMeta | null {
      const pagePoint = editor!.screenToPage({ x: clientX, y: clientY })
      const shape = editor!.getShapeAtPoint(pagePoint, { hitInside: true, hitLabels: true })
      if (!shape) return null
      const meta = (shape.meta ?? {}) as ShapeLinkMeta
      return typeof meta.linkHref === "string" ? meta : null
    }

    function onPointerUp(e: PointerEvent) {
      if (e.button !== 0) return
      const link = getLinkForPoint(e.clientX, e.clientY)
      if (!link?.linkHref) return
      e.preventDefault()
      e.stopPropagation()
      navigate(link.linkHref, Boolean(link.linkExternal))
    }

    function onPointerMove(e: PointerEvent) {
      const link = getLinkForPoint(e.clientX, e.clientY)
      container.dataset.canvasHover = link?.linkHref ? "link" : ""
    }

    container.addEventListener("pointerup", onPointerUp, true)
    container.addEventListener("pointermove", onPointerMove)
    return () => {
      container.removeEventListener("pointerup", onPointerUp, true)
      container.removeEventListener("pointermove", onPointerMove)
      delete container.dataset.canvasHover
    }
  }, [editor, isEdit])

  // ─── hide invisible-layer shapes via scoped CSS ──────────────────────────
  useEffect(() => {
    if (!editor) return
    const container = editor.getContainer()
    if (!container) return
    let style = container.querySelector("style[data-canvas-hidden]") as HTMLStyleElement | null
    if (!style) {
      style = document.createElement("style")
      style.setAttribute("data-canvas-hidden", "")
      container.appendChild(style)
    }
    if (hiddenIds.length === 0) {
      style.textContent = ""
    } else {
      const selectors = hiddenIds.map((id) => `[data-shape-id="${CSS.escape(id)}"]`).join(",")
      style.textContent = `${selectors} { display: none !important; }`
    }
    return () => {
      style?.remove()
    }
  }, [editor, hiddenIds])

  // ─── view-mode URL hash sync ─────────────────────────────────────────────
  useEffect(() => {
    if (isEdit) return
    if (layers.length === 0) return
    const newHash = writeVisibilityToUrl(layers, flags)
    const current = window.location.hash
    if (current !== newHash && !(current === "" && newHash === "")) {
      const url = window.location.pathname + window.location.search + newHash
      window.history.replaceState(null, "", url)
    }
  }, [layers, flags, isEdit])

  const handleToggle = useCallback((id: string) => {
    setFlags((prev) => ({ ...prev, [id]: !prev[id] }))
  }, [])

  // ─── edit-mode: selection, dirty, save ───────────────────────────────────
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [vaultConnected, setVaultConnected] = useState(false)
  const [saving, setSaving] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const initialLoadRef = useRef(true)
  // Latest vault handle, consulted lazily by the asset handler. Using a ref
  // means we don't have to re-register the handler whenever the connection
  // status flips.
  const vaultHandleRef = useRef<FileSystemDirectoryHandle | null>(null)

  useEffect(() => {
    if (!isEdit) return
    if (!isFileSystemAccessSupported()) {
      setStatusMessage(
        "File System Access API isn't available — try Chrome/Edge to save back to the vault.",
      )
      return
    }
    getVaultHandle().then((h) => {
      vaultHandleRef.current = h
      setVaultConnected(!!h)
    })
  }, [isEdit])

  // Register the asset handler once we have an editor in edit mode. It pulls
  // the current vault from vaultHandleRef on each upload, falling back to a
  // data-URL embed when no vault is connected yet.
  useEffect(() => {
    if (!editor || !isEdit) return
    const sourcePath = readSourcePath()
    if (!sourcePath) return
    return registerVaultAssetHandler(editor, () => vaultHandleRef.current, sourcePath)
  }, [editor, isEdit])

  // Selection tracking
  useEffect(() => {
    if (!editor || !isEdit) return
    function refresh() {
      const ids = editor!.getSelectedShapeIds()
      setSelectedShapeId(ids.length === 1 ? ids[0] : null)
      setEditorTick((t) => t + 1)
    }
    refresh()
    return editor.store.listen(refresh, { scope: "session" })
  }, [editor, isEdit])

  // Dirty tracking — only user-sourced document changes count. The initial
  // mount fires a "remote" snapshot load which we explicitly ignore.
  useEffect(() => {
    if (!editor || !isEdit) return
    initialLoadRef.current = true
    const unsub = editor.store.listen(
      () => {
        if (initialLoadRef.current) return
        setDirty(true)
        setEditorTick((t) => t + 1)
      },
      { source: "user", scope: "document" },
    )
    // Wait a tick before arming dirty so the initial onMount + zoomToFit doesn't
    // trip it. tldraw initial load completes synchronously after onMount.
    const handle = window.setTimeout(() => {
      initialLoadRef.current = false
    }, 0)
    return () => {
      window.clearTimeout(handle)
      unsub()
    }
  }, [editor, isEdit])

  // Mirror layer state into the tldraw document.meta so saving captures it.
  const persistLayers = useCallback(
    (next: Layer[]) => {
      setLayers(next)
      if (!editor) return
      editor.store.update("document:document" as never, (rec) => ({
        ...(rec as { meta?: Record<string, unknown> }),
        meta: { ...((rec as { meta?: Record<string, unknown> }).meta ?? {}), layers: next },
      }))
    },
    [editor],
  )

  const persistMap = useCallback(
    (next: MapConfig | null) => {
      setMap(next)
      if (!editor) return
      editor.store.update("document:document" as never, (rec) => {
        const r = rec as { meta?: Record<string, unknown> }
        const meta = { ...(r.meta ?? {}) }
        if (next) meta.map = next
        else delete meta.map
        return { ...r, meta }
      })
    },
    [editor],
  )

  const handleAddLayer = useCallback(
    (parentId: string | null) => persistLayers(addLayer(layers, "New layer", parentId)),
    [layers, persistLayers],
  )
  const handleRename = useCallback(
    (id: string, name: string) => persistLayers(renameLayer(layers, id, name)),
    [layers, persistLayers],
  )
  const handleSetFlag = useCallback(
    (id: string, key: "defaultVisible" | "dmOnly", value: boolean) =>
      persistLayers(setLayerFlag(layers, id, key, value)),
    [layers, persistLayers],
  )
  const handleReparent = useCallback(
    (id: string, newParentId: string | null) =>
      persistLayers(reparentLayer(layers, id, newParentId)),
    [layers, persistLayers],
  )
  const handleReorder = useCallback(
    (id: string, delta: number) => persistLayers(reorderLayer(layers, id, delta)),
    [layers, persistLayers],
  )
  const handleDeleteLayer = useCallback(
    (id: string) => {
      const { layers: next, removed } = deleteLayer(layers, id)
      persistLayers(next)
      if (!editor) return
      const updates: Array<{ id: string; type: string; meta: Record<string, unknown> }> = []
      for (const shape of editor.getCurrentPageShapes()) {
        const meta = (shape.meta ?? {}) as ShapeLinkMeta
        if (meta.layerId && removed.has(meta.layerId)) {
          const { layerId: _drop, ...rest } = meta
          updates.push({ id: shape.id, type: shape.type, meta: rest })
        }
      }
      if (updates.length > 0) editor.updateShapes(updates as never)
    },
    [layers, persistLayers, editor],
  )

  const handleSetShapeLink = useCallback(
    (id: string, wikilink: string | null) => {
      if (!editor) return
      const shape = editor.getShape(id as never)
      if (!shape) return
      const meta = { ...((shape.meta ?? {}) as ShapeLinkMeta) }
      if (wikilink) meta.link = wikilink
      else delete meta.link
      // Clear server-resolved fields — they'll be re-derived on next build.
      delete meta.linkHref
      delete meta.linkExternal
      delete meta.linkBroken
      editor.updateShape({ id: shape.id, type: shape.type, meta } as never)
    },
    [editor],
  )
  const handleSetShapeLayer = useCallback(
    (id: string, layerId: string | null) => {
      if (!editor) return
      const shape = editor.getShape(id as never)
      if (!shape) return
      const meta = { ...((shape.meta ?? {}) as ShapeLinkMeta) }
      if (layerId) meta.layerId = layerId
      else delete meta.layerId
      editor.updateShape({ id: shape.id, type: shape.type, meta } as never)
    },
    [editor],
  )

  async function connectVault() {
    try {
      const handle = await pickVault()
      vaultHandleRef.current = handle
      setVaultConnected(true)
      setStatusMessage("Vault connected")
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      // user-cancelled DOMException isn't an error worth showing
      if (!/aborted|user activation|denied/i.test(message)) {
        setStatusMessage(`Connect failed: ${message}`)
      }
    }
  }

  async function save() {
    if (!editor) return
    setSaving(true)
    setStatusMessage(null)
    try {
      const handle = await getVaultHandle()
      if (!handle) {
        setStatusMessage("Connect a vault first")
        return
      }
      const perm = await ensurePermission(handle, "readwrite")
      if (perm !== "granted") {
        setStatusMessage("Vault permission denied")
        return
      }
      vaultHandleRef.current = handle
      const sourcePath = readSourcePath()
      if (!sourcePath) {
        setStatusMessage("No source-path on this page; can't determine target file")
        return
      }
      const json = await serializeTldrawJson(editor)
      await writeFile(handle, sourcePath, json)
      setDirty(false)
      // Best-effort orphan asset cleanup. Failures don't block the save.
      let gcSuffix = ""
      try {
        const { deleted } = await gcOrphanAssets(editor, handle, sourcePath)
        if (deleted.length > 0)
          gcSuffix = ` (gc: ${deleted.length} asset${deleted.length === 1 ? "" : "s"})`
      } catch (err) {
        console.warn("[canvas] asset gc failed", err)
      }
      setStatusMessage(`Saved ${sourcePath}${gcSuffix}`)
    } catch (err) {
      setStatusMessage(`Save failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setSaving(false)
    }
  }

  // Track the latest `save` in a ref so the Ctrl/Cmd+S hotkey can call it
  // without re-binding the keydown listener on every render.
  const saveRef = useRef<() => Promise<void>>(() => Promise.resolve())
  saveRef.current = save

  useEffect(() => {
    if (!isEdit) return
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault()
        saveRef.current()
      }
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [isEdit])

  // Read shape meta for the selection panel. We use editorTick to invalidate
  // the memo whenever the store changes.
  const selectedShapeMeta = useMemo<ShapeLinkMeta | null>(() => {
    if (!editor || !selectedShapeId) return null
    const shape = editor.getShape(selectedShapeId as never)
    if (!shape) return null
    return (shape.meta ?? {}) as ShapeLinkMeta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, selectedShapeId, editorTick])

  return (
    <div className="board-app" style={{ position: "absolute", inset: 0 }}>
      <Tldraw snapshot={snapshot} onMount={handleMount} hideUi={!isEdit} />

      {map && <MapBackground editor={editor} map={map} />}
      {map?.scale && <MapScale editor={editor} map={map} />}

      {isEdit && (
        <div className="canvas-toolbar">
          <button type="button" onClick={connectVault}>
            {vaultConnected ? "✓ Vault" : "Connect vault"}
          </button>
          <button
            type="button"
            className="primary"
            onClick={save}
            disabled={saving || !vaultConnected}
          >
            {saving ? "Saving…" : dirty ? "Save *" : "Save"}
          </button>
          {dirty && <span className="canvas-toolbar-dirty">Unsaved</span>}
          {statusMessage && <span className="canvas-toolbar-status">{statusMessage}</span>}
        </div>
      )}

      <LayerPanel
        mode={mode}
        tree={tree}
        flags={flags}
        effective={effective}
        onToggle={handleToggle}
        onAddLayer={handleAddLayer}
        onRename={handleRename}
        onDelete={handleDeleteLayer}
        onSetFlag={handleSetFlag}
        onReparent={handleReparent}
        onReorder={handleReorder}
      />

      {isEdit && <MapPanel map={map} onChange={persistMap} />}

      {isEdit && (
        <SelectionPanel
          selectedShapeId={selectedShapeId}
          shapeLink={selectedShapeMeta?.link ?? null}
          shapeLayerId={selectedShapeMeta?.layerId ?? null}
          layers={layers}
          onSetLink={handleSetShapeLink}
          onSetLayer={handleSetShapeLayer}
        />
      )}
    </div>
  )
}
