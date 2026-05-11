import { useState } from "react"
import { DEFAULT_BOUNDS, DEFAULT_SCALE, MapConfig } from "./map"

export interface MapPanelProps {
  map: MapConfig | null
  onChange: (next: MapConfig | null) => void
}

/**
 * Edit-mode panel for the map configuration that lives in
 * `document.meta.map`. Toggle on to promote the board into a map; toggle off
 * to drop the metadata and revert to plain board behaviour.
 */
export function MapPanel({ map, onChange }: MapPanelProps) {
  const [open, setOpen] = useState(false)
  const isMap = map !== null

  function enable() {
    onChange({
      background: map?.background ?? "",
      bounds: map?.bounds ?? { ...DEFAULT_BOUNDS },
      scale: map?.scale ?? { ...DEFAULT_SCALE },
    })
  }

  function disable() {
    if (!confirm("Drop map metadata? Background + bounds + scale will be cleared.")) return
    onChange(null)
  }

  function patch(patch: Partial<MapConfig>) {
    onChange({ ...(map ?? {}), ...patch })
  }

  return (
    <aside className="canvas-map-panel" data-open={open}>
      <button type="button" className="canvas-map-panel-toggle" onClick={() => setOpen((v) => !v)}>
        Map {isMap ? "●" : "○"} {open ? "▾" : "▸"}
      </button>
      {open && (
        <div className="canvas-map-panel-body">
          <label className="canvas-map-row">
            <input
              type="checkbox"
              checked={isMap}
              onChange={(e) => (e.target.checked ? enable() : disable())}
            />
            Treat board as map
          </label>
          {isMap && (
            <>
              <label className="canvas-map-row">
                <span>Background</span>
                <input
                  type="text"
                  placeholder="./myboard.assets/world.jpg"
                  value={map?.background ?? ""}
                  onChange={(e) => patch({ background: e.target.value })}
                />
              </label>
              <label className="canvas-map-row">
                <span>Bounds width</span>
                <input
                  type="number"
                  min={1}
                  value={map?.bounds?.width ?? DEFAULT_BOUNDS.width}
                  onChange={(e) =>
                    patch({
                      bounds: {
                        width: Number(e.target.value) || DEFAULT_BOUNDS.width,
                        height: map?.bounds?.height ?? DEFAULT_BOUNDS.height,
                      },
                    })
                  }
                />
              </label>
              <label className="canvas-map-row">
                <span>Bounds height</span>
                <input
                  type="number"
                  min={1}
                  value={map?.bounds?.height ?? DEFAULT_BOUNDS.height}
                  onChange={(e) =>
                    patch({
                      bounds: {
                        width: map?.bounds?.width ?? DEFAULT_BOUNDS.width,
                        height: Number(e.target.value) || DEFAULT_BOUNDS.height,
                      },
                    })
                  }
                />
              </label>
              <label className="canvas-map-row">
                <span>Scale units</span>
                <input
                  type="text"
                  value={map?.scale?.units ?? DEFAULT_SCALE.units}
                  onChange={(e) =>
                    patch({
                      scale: {
                        units: e.target.value,
                        pxPerUnit: map?.scale?.pxPerUnit ?? DEFAULT_SCALE.pxPerUnit,
                      },
                    })
                  }
                />
              </label>
              <label className="canvas-map-row">
                <span>Px per unit</span>
                <input
                  type="number"
                  min={0.0001}
                  step="any"
                  value={map?.scale?.pxPerUnit ?? DEFAULT_SCALE.pxPerUnit}
                  onChange={(e) =>
                    patch({
                      scale: {
                        units: map?.scale?.units ?? DEFAULT_SCALE.units,
                        pxPerUnit: Number(e.target.value) || DEFAULT_SCALE.pxPerUnit,
                      },
                    })
                  }
                />
              </label>
            </>
          )}
        </div>
      )}
    </aside>
  )
}
