import { useCallback } from "react"
import { Tldraw, Editor, TLEditorSnapshot } from "tldraw"
import "tldraw/tldraw.css"

export interface BoardAppProps {
  snapshot: TLEditorSnapshot | undefined
  mode: "view" | "edit"
}

export function BoardApp({ snapshot, mode }: BoardAppProps) {
  const handleMount = useCallback(
    (editor: Editor) => {
      if (mode === "view") {
        editor.updateInstanceState({ isReadonly: true })
      }
      editor.zoomToFit({ animation: { duration: 0 } })
    },
    [mode],
  )

  return (
    <div className="board-app" style={{ position: "absolute", inset: 0 }}>
      <Tldraw snapshot={snapshot} onMount={handleMount} hideUi={mode === "view"} />
    </div>
  )
}
