import { useState } from "react"
import type { LayerNode, VisibilityFlags } from "./layers"

export interface LayerPanelProps {
  tree: LayerNode[]
  flags: VisibilityFlags
  effective: VisibilityFlags
  onToggle: (id: string) => void
}

interface RowProps {
  node: LayerNode
  flags: VisibilityFlags
  effective: VisibilityFlags
  onToggle: (id: string) => void
  depth: number
}

function LayerRow({ node, flags, effective, onToggle, depth }: RowProps) {
  const [collapsed, setCollapsed] = useState(false)
  const hasChildren = node.children.length > 0
  const isOn = !!flags[node.layer.id]
  const isEffective = !!effective[node.layer.id]

  return (
    <li className="canvas-layer-row">
      <div
        className={`canvas-layer-row-inner${isEffective ? "" : " is-hidden"}`}
        style={{ paddingLeft: `${depth * 1}rem` }}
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
        <label className="canvas-layer-label">
          <input type="checkbox" checked={isOn} onChange={() => onToggle(node.layer.id)} />
          <span className="canvas-layer-name">{node.layer.name}</span>
          {node.layer.dmOnly && <span className="canvas-layer-dm">DM</span>}
        </label>
      </div>
      {hasChildren && !collapsed && (
        <ul className="canvas-layer-children">
          {node.children.map((c) => (
            <LayerRow
              key={c.layer.id}
              node={c}
              flags={flags}
              effective={effective}
              onToggle={onToggle}
              depth={depth + 1}
            />
          ))}
        </ul>
      )}
    </li>
  )
}

export function LayerPanel({ tree, flags, effective, onToggle }: LayerPanelProps) {
  const [open, setOpen] = useState(true)
  if (tree.length === 0) return null
  return (
    <aside className="canvas-layer-panel" data-open={open}>
      <button
        type="button"
        className="canvas-layer-panel-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? "Hide layers" : "Show layers"}
      >
        {open ? "Layers ▾" : "Layers ▸"}
      </button>
      {open && (
        <ul className="canvas-layer-tree">
          {tree.map((node) => (
            <LayerRow
              key={node.layer.id}
              node={node}
              flags={flags}
              effective={effective}
              onToggle={onToggle}
              depth={0}
            />
          ))}
        </ul>
      )}
    </aside>
  )
}
