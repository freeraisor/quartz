import { createRoot, Root } from "react-dom/client"
import { TLEditorSnapshot } from "tldraw"
import { BoardApp } from "./BoardApp"

declare global {
  interface Window {
    __quartzCanvas?: {
      mount(): void
      unmount(): void
    }
  }
}

let activeRoot: Root | null = null
let activeContainer: HTMLElement | null = null

function readSnapshot(): TLEditorSnapshot | undefined {
  const node = document.getElementById("canvas-data")
  if (!node || !node.textContent) return undefined
  try {
    return JSON.parse(node.textContent) as TLEditorSnapshot
  } catch (err) {
    console.error("[canvas] failed to parse snapshot JSON", err)
    return undefined
  }
}

function mount() {
  const container = document.getElementById("canvas-root") as HTMLElement | null
  if (!container) return
  if (activeContainer === container && activeRoot) return

  unmount()

  const snapshot = readSnapshot()
  const mode = (container.dataset.mode === "edit" ? "edit" : "view") as "view" | "edit"
  activeContainer = container
  activeRoot = createRoot(container)
  activeRoot.render(<BoardApp snapshot={snapshot} mode={mode} />)
}

function unmount() {
  if (activeRoot) {
    activeRoot.unmount()
    activeRoot = null
  }
  activeContainer = null
}

// Quartz dispatches `nav` on initial load and on SPA transitions. We re-mount
// on every nav so that navigating between canvas pages picks up new data.
document.addEventListener("nav", () => {
  mount()
})

// If the script is loaded after `nav` already fired (defer + slow parse), still
// boot once on first execution.
if (document.readyState !== "loading") {
  mount()
}

window.__quartzCanvas = { mount, unmount }
