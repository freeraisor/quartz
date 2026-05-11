import { useEffect, useRef, useState } from "react"
import type { LayerNode, VisibilityFlags } from "./layers"

export interface LayerPanelProps {
  mode: "view" | "edit"
  tree: LayerNode[]
  flags: VisibilityFlags
  effective: VisibilityFlags
  onToggle: (id: string) => void
  // edit-mode only
  onAddLayer?: (parentId: string | null) => void
  onRename?: (id: string, name: string) => void
  onDelete?: (id: string) => void
  onSetFlag?: (id: string, key: "defaultVisible" | "dmOnly", value: boolean) => void
  onReparent?: (id: string, newParentId: string | null) => void
  onReorder?: (id: string, delta: number) => void
}

interface RowProps extends LayerPanelProps {
  node: LayerNode
  depth: number
  dragState: DragState | null
  setDragState: (s: DragState | null) => void
}

interface DragState {
  draggingId: string
  hoverId: string | null
}

function LayerRow(props: RowProps) {
  const { node, flags, effective, mode, onToggle, depth, dragState, setDragState } = props
  const [collapsed, setCollapsed] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const renameRef = useRef<HTMLInputElement | null>(null)
  const hasChildren = node.children.length > 0
  const isOn = !!flags[node.layer.id]
  const isEffective = !!effective[node.layer.id]
  const isEdit = mode === "edit"
  const isDragHover = dragState?.hoverId === node.layer.id && dragState.draggingId !== node.layer.id

  useEffect(() => {
    if (renaming) renameRef.current?.select()
  }, [renaming])

  function commitRename() {
    if (!renameRef.current) return
    const v = renameRef.current.value.trim()
    if (v && v !== node.layer.name) props.onRename?.(node.layer.id, v)
    setRenaming(false)
  }

  function onDragStart(e: React.DragEvent) {
    if (!isEdit) return
    e.dataTransfer.effectAllowed = "move"
    e.dataTransfer.setData("text/x-canvas-layer", node.layer.id)
    setDragState({ draggingId: node.layer.id, hoverId: null })
  }

  function onDragOver(e: React.DragEvent) {
    if (!isEdit || !dragState) return
    if (dragState.draggingId === node.layer.id) return
    e.preventDefault()
    e.dataTransfer.dropEffect = "move"
    if (dragState.hoverId !== node.layer.id) {
      setDragState({ ...dragState, hoverId: node.layer.id })
    }
  }

  function onDrop(e: React.DragEvent) {
    if (!isEdit || !dragState) return
    e.preventDefault()
    e.stopPropagation()
    const draggedId = dragState.draggingId
    setDragState(null)
    if (draggedId !== node.layer.id) {
      props.onReparent?.(draggedId, node.layer.id)
    }
  }

  function onDragEnd() {
    setDragState(null)
  }

  return (
    <li className="canvas-layer-row">
      <div
        className={[
          "canvas-layer-row-inner",
          !isEffective ? "is-hidden" : "",
          isDragHover ? "is-drop-target" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        style={{ paddingLeft: `${depth * 0.9}rem` }}
        draggable={isEdit}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onDragEnd={onDragEnd}
      >
        {hasChildren ? (
          <button
            type="button"
            className="canvas-layer-toggle"
            aria-label={collapsed ? "Expand" : "Collapse"}
            onClick={() => setCollapsed((v) => !v)}
          >
            {collapsed ? "▸" : "▾"}
          </button>
        ) : (
          <span className="canvas-layer-toggle-spacer" />
        )}
        <input
          type="checkbox"
          className="canvas-layer-checkbox"
          checked={isOn}
          onChange={() => onToggle(node.layer.id)}
          title="Show this layer"
        />
        {renaming ? (
          <input
            ref={renameRef}
            className="canvas-layer-rename"
            defaultValue={node.layer.name}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                commitRename()
              } else if (e.key === "Escape") {
                e.preventDefault()
                setRenaming(false)
              }
            }}
          />
        ) : (
          <span
            className="canvas-layer-name"
            onDoubleClick={isEdit ? () => setRenaming(true) : undefined}
            title={isEdit ? "Double-click to rename" : node.layer.name}
          >
            {node.layer.name}
          </span>
        )}
        {node.layer.dmOnly && <span className="canvas-layer-dm">DM</span>}
        {isEdit && (
          <span className="canvas-layer-actions">
            <button
              type="button"
              className="canvas-layer-action"
              title="Move up"
              onClick={() => props.onReorder?.(node.layer.id, -1)}
            >
              ↑
            </button>
            <button
              type="button"
              className="canvas-layer-action"
              title="Move down"
              onClick={() => props.onReorder?.(node.layer.id, 1)}
            >
              ↓
            </button>
            <button
              type="button"
              className="canvas-layer-action"
              title="Layer settings"
              onClick={() => setSettingsOpen((v) => !v)}
            >
              ⚙
            </button>
            <button
              type="button"
              className="canvas-layer-action danger"
              title="Delete layer"
              onClick={() => {
                if (confirm(`Delete layer "${node.layer.name}" and all its children?`)) {
                  props.onDelete?.(node.layer.id)
                }
              }}
            >
              ✕
            </button>
          </span>
        )}
      </div>
      {isEdit && settingsOpen && (
        <div className="canvas-layer-settings" style={{ paddingLeft: `${depth * 0.9 + 1.5}rem` }}>
          <label>
            <input
              type="checkbox"
              checked={node.layer.defaultVisible}
              onChange={(e) => props.onSetFlag?.(node.layer.id, "defaultVisible", e.target.checked)}
            />
            Visible by default
          </label>
          <label>
            <input
              type="checkbox"
              checked={node.layer.dmOnly}
              onChange={(e) => props.onSetFlag?.(node.layer.id, "dmOnly", e.target.checked)}
            />
            DM only
          </label>
          <button
            type="button"
            className="canvas-layer-action"
            title="Move to root"
            onClick={() => props.onReparent?.(node.layer.id, null)}
          >
            Unparent
          </button>
          {isEdit && (
            <button
              type="button"
              className="canvas-layer-action"
              title="Add child layer"
              onClick={() => props.onAddLayer?.(node.layer.id)}
            >
              + Child
            </button>
          )}
        </div>
      )}
      {hasChildren && !collapsed && (
        <ul className="canvas-layer-children">
          {node.children.map((c) => (
            <LayerRow {...props} node={c} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  )
}

export function LayerPanel(props: LayerPanelProps) {
  const { tree, mode } = props
  const [open, setOpen] = useState(true)
  const [dragState, setDragState] = useState<DragState | null>(null)
  const isEdit = mode === "edit"
  if (tree.length === 0 && !isEdit) return null

  function onRootDragOver(e: React.DragEvent) {
    if (!isEdit || !dragState) return
    e.preventDefault()
    e.dataTransfer.dropEffect = "move"
    if (dragState.hoverId !== null) setDragState({ ...dragState, hoverId: null })
  }
  function onRootDrop(e: React.DragEvent) {
    if (!isEdit || !dragState) return
    e.preventDefault()
    const draggedId = dragState.draggingId
    setDragState(null)
    props.onReparent?.(draggedId, null)
  }

  return (
    <aside className="canvas-layer-panel" data-open={open} data-mode={mode}>
      <button
        type="button"
        className="canvas-layer-panel-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? "Hide layers" : "Show layers"}
      >
        {open ? "Layers ▾" : "Layers ▸"}
      </button>
      {open && (
        <>
          {tree.length === 0 ? (
            <p className="canvas-layer-empty">No layers yet.</p>
          ) : (
            <ul className="canvas-layer-tree" onDragOver={onRootDragOver} onDrop={onRootDrop}>
              {tree.map((node) => (
                <LayerRow
                  {...props}
                  node={node}
                  depth={0}
                  dragState={dragState}
                  setDragState={setDragState}
                />
              ))}
            </ul>
          )}
          {isEdit && (
            <button
              type="button"
              className="canvas-layer-add"
              onClick={() => props.onAddLayer?.(null)}
            >
              + Layer
            </button>
          )}
        </>
      )}
    </aside>
  )
}
