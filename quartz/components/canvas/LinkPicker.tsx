import { useEffect, useMemo, useRef, useState } from "react"

export interface LinkPickerEntry {
  slug: string
  title: string
}

export interface LinkPickerProps {
  initial?: string
  onCommit: (wikilink: string | null) => void
  onCancel: () => void
}

function contentIndexUrl(): string {
  const slug = document.body.dataset.slug ?? ""
  const segments = slug.split("/").filter((s) => s.length > 0 && s !== "index")
  const upCount = Math.max(0, segments.length - 1)
  return "../".repeat(upCount) + "static/contentIndex.json"
}

let cachedEntries: Promise<LinkPickerEntry[]> | null = null

function loadEntries(): Promise<LinkPickerEntry[]> {
  if (cachedEntries) return cachedEntries
  cachedEntries = fetch(contentIndexUrl())
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((data: Record<string, { title?: string }>) => {
      const out: LinkPickerEntry[] = []
      for (const [slug, value] of Object.entries(data)) {
        out.push({ slug, title: value?.title ?? slug })
      }
      out.sort((a, b) => a.title.localeCompare(b.title))
      return out
    })
    .catch((err) => {
      console.error("[canvas] failed to load contentIndex.json", err)
      cachedEntries = null
      return []
    })
  return cachedEntries
}

// Cheap fuzzy: lowercase substring across title and slug, plus initial-letters
// match. Good enough for note picking and beats pulling in a full fuzzy lib.
function score(entry: LinkPickerEntry, queryLower: string): number {
  if (!queryLower) return 0
  const title = entry.title.toLowerCase()
  const slug = entry.slug.toLowerCase()
  if (title === queryLower || slug === queryLower) return 1000
  if (title.startsWith(queryLower)) return 800
  if (slug.startsWith(queryLower)) return 700
  const ti = title.indexOf(queryLower)
  if (ti !== -1) return 500 - ti
  const si = slug.indexOf(queryLower)
  if (si !== -1) return 400 - si
  return -1
}

function parseInitial(initial: string | undefined): { target: string; alias: string } {
  if (!initial) return { target: "", alias: "" }
  const m = initial.trim().match(/^\[\[([^\[\]\|\#]+)?(#+[^\[\]\|\#]+)?(\|[^\[\]\#]*)?\]\]$/)
  if (!m) return { target: "", alias: initial }
  return {
    target: ((m[1] ?? "") + (m[2] ?? "")).trim(),
    alias: m[3]?.slice(1).trim() ?? "",
  }
}

export function LinkPicker({ initial, onCommit, onCancel }: LinkPickerProps) {
  const initialParsed = useMemo(() => parseInitial(initial), [initial])
  const [query, setQuery] = useState(initialParsed.target)
  const [alias, setAlias] = useState(initialParsed.alias)
  const [entries, setEntries] = useState<LinkPickerEntry[]>([])
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    loadEntries().then(setEntries)
  }, [])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return entries.slice(0, 30)
    return entries
      .map((e) => ({ e, s: score(e, q) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 30)
      .map((x) => x.e)
  }, [entries, query])

  useEffect(() => {
    setActive(0)
  }, [query])

  function commit(entry?: LinkPickerEntry) {
    const chosen = entry ?? results[active]
    if (!chosen) {
      // Fallback: commit raw query if user typed something but no match — useful
      // for authoring a link to a note that doesn't exist yet.
      const target = query.trim()
      if (!target) {
        onCommit(null)
        return
      }
      const a = alias.trim()
      onCommit(a ? `[[${target}|${a}]]` : `[[${target}]]`)
      return
    }
    const a = alias.trim()
    const useAlias = a && a !== chosen.title
    onCommit(useAlias ? `[[${chosen.slug}|${a}]]` : `[[${chosen.slug}]]`)
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setActive((i) => Math.min(results.length - 1, i + 1))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setActive((i) => Math.max(0, i - 1))
    } else if (e.key === "Enter") {
      e.preventDefault()
      commit()
    } else if (e.key === "Escape") {
      e.preventDefault()
      onCancel()
    }
  }

  return (
    <div className="canvas-linkpicker-backdrop" onClick={onCancel}>
      <div className="canvas-linkpicker" onClick={(e) => e.stopPropagation()}>
        <div className="canvas-linkpicker-row">
          <label>
            Note
            <input
              ref={inputRef}
              type="text"
              value={query}
              placeholder="Search notes…"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKeyDown}
            />
          </label>
          <label>
            Alias <span className="canvas-linkpicker-hint">(optional)</span>
            <input
              type="text"
              value={alias}
              placeholder="Display text"
              onChange={(e) => setAlias(e.target.value)}
              onKeyDown={onKeyDown}
            />
          </label>
        </div>
        <ul className="canvas-linkpicker-results">
          {results.length === 0 && (
            <li className="canvas-linkpicker-empty">
              {query ? `No match — Enter to use raw target "${query}"` : "Start typing to search…"}
            </li>
          )}
          {results.map((e, i) => (
            <li
              key={e.slug}
              className={i === active ? "is-active" : ""}
              onMouseEnter={() => setActive(i)}
              onClick={() => commit(e)}
            >
              <span className="canvas-linkpicker-title">{e.title}</span>
              <span className="canvas-linkpicker-slug">{e.slug}</span>
            </li>
          ))}
        </ul>
        <div className="canvas-linkpicker-actions">
          {initial && (
            <button type="button" className="canvas-linkpicker-clear" onClick={() => onCommit("")}>
              Clear link
            </button>
          )}
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={() => commit()}>
            Apply
          </button>
        </div>
      </div>
    </div>
  )
}
