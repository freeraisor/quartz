import { useState } from "react"
import type { Layer } from "./layers"
import { LinkPicker } from "./LinkPicker"

export interface SelectionPanelProps {
  selectedShapeId: string | null
  shapeLink: string | null
  shapeLayerId: string | null
  layers: Layer[]
  onSetLink: (id: string, wikilink: string | null) => void
  onSetLayer: (id: string, layerId: string | null) => void
}

export function SelectionPanel(props: SelectionPanelProps) {
  const [showPicker, setShowPicker] = useState(false)
  if (!props.selectedShapeId) return null
  const shapeId = props.selectedShapeId

  return (
    <>
      <aside className="canvas-selection-panel">
        <div className="canvas-selection-header">Selected shape</div>
        <div className="canvas-selection-row">
          <span className="canvas-selection-label">Link</span>
          <span className="canvas-selection-value">{props.shapeLink ?? <em>none</em>}</span>
          <button type="button" onClick={() => setShowPicker(true)}>
            {props.shapeLink ? "Edit" : "Set"}
          </button>
          {props.shapeLink && (
            <button type="button" onClick={() => props.onSetLink(shapeId, null)}>
              Clear
            </button>
          )}
        </div>
        <div className="canvas-selection-row">
          <span className="canvas-selection-label">Layer</span>
          <select
            value={props.shapeLayerId ?? ""}
            onChange={(e) => props.onSetLayer(shapeId, e.target.value || null)}
          >
            <option value="">— none —</option>
            {props.layers.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      </aside>
      {showPicker && (
        <LinkPicker
          initial={props.shapeLink ?? undefined}
          onCommit={(value) => {
            setShowPicker(false)
            if (value === null) return // cancel
            props.onSetLink(shapeId, value || null)
          }}
          onCancel={() => setShowPicker(false)}
        />
      )}
    </>
  )
}
