import { useCallback, useEffect, useState } from "react"
import { Tldraw, Editor, TLEditorSnapshot } from "tldraw"
import "tldraw/tldraw.css"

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

export function BoardApp({ snapshot, mode }: BoardAppProps) {
  const [editor, setEditor] = useState<Editor | null>(null)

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
      // Ignore non-primary buttons; tldraw uses pointer-up to commit interactions.
      if (e.button !== 0) return
      const link = getLinkForPoint(e.clientX, e.clientY)
      if (!link?.linkHref) return
      e.preventDefault()
      e.stopPropagation()
      navigate(link.linkHref, Boolean(link.linkExternal))
    }

    function onPointerMove(e: PointerEvent) {
      const link = getLinkForPoint(e.clientX, e.clientY)
      // Use a data attribute so we can style the cursor from CSS without
      // racing tldraw's own cursor management.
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

  return (
    <div className="board-app" style={{ position: "absolute", inset: 0 }}>
      <Tldraw snapshot={snapshot} onMount={handleMount} hideUi={mode === "view"} />
    </div>
  )
}
