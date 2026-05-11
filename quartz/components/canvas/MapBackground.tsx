import { useEffect, useState } from "react"
import type { Editor } from "tldraw"
import type { MapConfig } from "./map"

export interface MapBackgroundProps {
  editor: Editor | null
  map: MapConfig
}

interface CameraState {
  x: number
  y: number
  z: number
}

/**
 * Renders the map background image as a DOM layer underneath tldraw, kept
 * aligned to page (0,0) by mirroring the editor's camera transform.
 *
 * The background lives outside the tldraw store, so it never pollutes the
 * snapshot file. Toggling map mode adds/removes this overlay only.
 */
export function MapBackground({ editor, map }: MapBackgroundProps) {
  const [camera, setCamera] = useState<CameraState>(() =>
    editor ? readCamera(editor) : { x: 0, y: 0, z: 1 },
  )

  useEffect(() => {
    if (!editor) return
    setCamera(readCamera(editor))
    return editor.store.listen(
      () => {
        const next = readCamera(editor)
        setCamera((prev) =>
          prev.x === next.x && prev.y === next.y && prev.z === next.z ? prev : next,
        )
      },
      { scope: "session" },
    )
  }, [editor])

  if (!map.background) return null

  const bounds = map.bounds
  const width = bounds?.width ?? 4000
  const height = bounds?.height ?? 3000

  const style: React.CSSProperties = {
    position: "absolute",
    left: 0,
    top: 0,
    width: `${width}px`,
    height: `${height}px`,
    pointerEvents: "none",
    transformOrigin: "0 0",
    transform: `translate(${camera.x * camera.z}px, ${camera.y * camera.z}px) scale(${camera.z})`,
    backgroundImage: `url(${JSON.stringify(map.background).slice(1, -1)})`,
    backgroundSize: "100% 100%",
    backgroundRepeat: "no-repeat",
  }

  return <div className="canvas-map-background" style={style} aria-hidden />
}

function readCamera(editor: Editor): CameraState {
  const c = editor.getCamera()
  return { x: c.x, y: c.y, z: c.z }
}

export interface MapScaleIndicatorProps {
  map: MapConfig
  zoom: number
}

/**
 * Bottom-right scale bar that always reflects a nicely-rounded distance for the
 * current zoom level. Uses the 1/2/5 sequence to pick the unit count.
 */
export function MapScaleIndicator({ map, zoom }: MapScaleIndicatorProps) {
  if (!map.scale) return null
  const { units, pxPerUnit } = map.scale
  // We want a bar somewhere around 100 screen px. Convert that to page units:
  const targetScreenPx = 120
  const targetPageUnits = targetScreenPx / (zoom * pxPerUnit)
  const niceUnits = nice125(targetPageUnits)
  const widthPx = niceUnits * pxPerUnit * zoom

  return (
    <div className="canvas-map-scale" aria-label="Scale">
      <div className="canvas-map-scale-bar" style={{ width: `${widthPx}px` }} />
      <div className="canvas-map-scale-label">
        {formatNumber(niceUnits)} {units}
      </div>
    </div>
  )
}

function nice125(value: number): number {
  if (value <= 0 || !isFinite(value)) return 1
  const exp = Math.floor(Math.log10(value))
  const fraction = value / Math.pow(10, exp)
  let nice = 1
  if (fraction >= 5) nice = 5
  else if (fraction >= 2) nice = 2
  else nice = 1
  return nice * Math.pow(10, exp)
}

function formatNumber(n: number): string {
  if (n >= 1) return Math.round(n).toString()
  return n.toFixed(2).replace(/\.?0+$/, "")
}

export interface MapScaleProps {
  editor: Editor | null
  map: MapConfig
}

/** Thin wrapper that subscribes to camera-zoom changes for the scale bar. */
export function MapScale({ editor, map }: MapScaleProps) {
  const [zoom, setZoom] = useState(() => (editor ? editor.getCamera().z : 1))
  useEffect(() => {
    if (!editor) return
    setZoom(editor.getCamera().z)
    return editor.store.listen(
      () => {
        const z = editor.getCamera().z
        setZoom((prev) => (prev === z ? prev : z))
      },
      { scope: "session" },
    )
  }, [editor])
  return <MapScaleIndicator map={map} zoom={zoom} />
}
