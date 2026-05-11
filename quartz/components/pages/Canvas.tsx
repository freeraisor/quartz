import { QuartzComponent, QuartzComponentConstructor, QuartzComponentProps } from "../types"
import canvasStyle from "../styles/canvas.scss"

const Canvas: QuartzComponent = ({ fileData, ctx }: QuartzComponentProps) => {
  const canvas = fileData.canvas
  if (!canvas) {
    return <article class="canvas-missing">No canvas data for this page.</article>
  }

  // Embed the raw tldraw snapshot as a JSON script tag. The browser bundle
  // (static/canvas.bundle.js) reads this and hydrates tldraw into #canvas-root.
  const snapshotJson = JSON.stringify(canvas.snapshot)

  // `quartz build --serve` flips the page into editor mode so the dev server
  // doubles as the canvas authoring tool. Production builds never see this.
  const mode = ctx.argv.serve ? "edit" : "view"
  const sourcePath = fileData.relativePath ?? ""

  return (
    <article class="canvas-page">
      <div
        id="canvas-root"
        data-mode={mode}
        data-title={canvas.title}
        data-source-path={sourcePath}
      ></div>
      <script
        type="application/json"
        id="canvas-data"
        dangerouslySetInnerHTML={{ __html: snapshotJson }}
      />
    </article>
  )
}

Canvas.css = canvasStyle

export default (() => Canvas) satisfies QuartzComponentConstructor
