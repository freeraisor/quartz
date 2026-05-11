import { useCallback, useEffect, useMemo, useState } from "react"
import { Tldraw, Editor, TLEditorSnapshot } from "tldraw"
import "tldraw/tldraw.css"
import { LayerPanel } from "./LayerPanel"
import {
  Layer,
  VisibilityFlags,
  buildLayerTree,
  defaultVisibility,
  effectiveVisibility,
  hiddenShapeIds,
  readLayers,
  readVisibilityFromUrl,
  writeVisibilityToUrl,
} from "./layers"

declare global {
  interface Window {
    spaNavigate?: (url: URL, isBack?: boolean) => Promise<unknown> | void
  }
}

interface ShapeLinkMeta {
  linkHref?: string
  linkExternal?: boolean
  linkBroken?: boolean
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

export function BoardApp({ snapshot, mode }: BoardAppProps) {
  const [editor, setEditor] = useState<Editor | null>(null)

  const layers = useMemo(() => (snapshot ? readLayers(snapshot as never) : []), [snapshot])
  const tree = useMemo(() => buildLayerTree(layers), [layers])
  const [flags, setFlags] = useState<VisibilityFlags>(() => initialVisibility(snapshot, layers))

  // Re-seed flags if the snapshot's layer set changes (e.g. SPA nav between
  // canvas pages remounts this component with new props).
  useEffect(() => {
    setFlags(initialVisibility(snapshot, layers))
  }, [snapshot, layers])

  const effective = useMemo(() => effectiveVisibility(layers, flags), [layers, flags])
  const hiddenIds = useMemo(
    () => (snapshot ? hiddenShapeIds(snapshot as never, effective) : []),
    [snapshot, effective],
  )

  const handleMount = useCallback(
    (instance: Editor) => {
      if (mode === "view") {
        instance.updateInstanceState({ isReadonly: true })
      }
      instance.zoomToFit({ animation: { duration: 0 } })
      setEditor(instance)
    },
    [mode],
  )

  // Click-to-navigate on shapes with resolved meta.linkHref.
  useEffect(() => {
    if (!editor) return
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
      if (mode !== "view") return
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
  }, [editor, mode])

  // Hide invisible-layer shapes via a scoped <style> injected into the tldraw
  // container. tldraw renders each shape inside an SVG group carrying
  // `data-shape-id="<shape:id>"`. Driving visibility from CSS keeps the store
  // intact (cheap toggles, no destructive mutation, no risk to bindings).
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

  // Sync the URL hash so the current visibility can be shared.
  useEffect(() => {
    if (mode !== "view") return
    if (layers.length === 0) return
    const newHash = writeVisibilityToUrl(layers, flags)
    const current = window.location.hash
    if (current !== newHash && !(current === "" && newHash === "")) {
      const url = window.location.pathname + window.location.search + newHash
      window.history.replaceState(null, "", url)
    }
  }, [layers, flags, mode])

  const handleToggle = useCallback((id: string) => {
    setFlags((prev) => ({ ...prev, [id]: !prev[id] }))
  }, [])

  return (
    <div className="board-app" style={{ position: "absolute", inset: 0 }}>
      <Tldraw snapshot={snapshot} onMount={handleMount} hideUi={mode === "view"} />
      <LayerPanel tree={tree} flags={flags} effective={effective} onToggle={handleToggle} />
    </div>
  )
}
