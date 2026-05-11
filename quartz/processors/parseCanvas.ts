import path from "path"
import { readFile, stat } from "fs/promises"
import { VFile } from "vfile"
import { Root as HtmlRoot } from "hast"
import { FilePath, slugifyFilePath } from "../util/path"
import { ProcessedContent } from "../plugins/vfile"
import { BuildCtx } from "../util/ctx"
import { PerfTimer } from "../util/perf"
import { trace } from "../util/trace"

/**
 * Raw tldraw store snapshot. The exact structure is owned by tldraw; we only
 * peek at the records array to extract text and metadata.
 */
export interface TldrSnapshot {
  tldrawFileFormatVersion?: number
  schema?: unknown
  records?: TldrRecord[]
}

interface TldrRecord {
  id?: string
  typeName?: string
  type?: string
  props?: Record<string, unknown> & { text?: string; name?: string }
  meta?: Record<string, unknown> & { title?: string; link?: string; layerId?: string }
  [key: string]: unknown
}

export interface CanvasFileData {
  snapshot: TldrSnapshot
  title: string
}

declare module "vfile" {
  interface DataMap {
    canvas: CanvasFileData
  }
}

function extractTitle(snapshot: TldrSnapshot, fallback: string): string {
  const documentRecord = snapshot.records?.find(
    (r) => r.typeName === "document" || r.id === "document:document",
  )
  const metaTitle = documentRecord?.meta?.title
  if (typeof metaTitle === "string" && metaTitle.trim().length > 0) {
    return metaTitle.trim()
  }
  // tldraw stores the document name on the record itself
  const docName = (documentRecord as { name?: unknown } | undefined)?.name
  if (typeof docName === "string" && docName.trim().length > 0) {
    return docName.trim()
  }
  return fallback
}

function extractText(snapshot: TldrSnapshot): string {
  if (!snapshot.records) return ""
  const parts: string[] = []
  for (const record of snapshot.records) {
    const props = record.props
    if (!props) continue
    if (typeof props.text === "string" && props.text.trim().length > 0) {
      parts.push(props.text.trim())
    }
    if (typeof props.name === "string" && props.name.trim().length > 0) {
      parts.push(props.name.trim())
    }
  }
  return parts.join("\n")
}

async function readSnapshot(fp: FilePath): Promise<TldrSnapshot> {
  const raw = await readFile(fp, "utf8")
  const parsed = JSON.parse(raw) as TldrSnapshot
  return parsed
}

function buildHastTree(title: string, text: string): HtmlRoot {
  return {
    type: "root",
    children: [
      {
        type: "element",
        tagName: "h1",
        properties: {},
        children: [{ type: "text", value: title }],
      },
      ...(text
        ? [
            {
              type: "element" as const,
              tagName: "p",
              properties: { className: ["canvas-text-index"] },
              children: [{ type: "text" as const, value: text }],
            },
          ]
        : []),
    ],
  }
}

/**
 * Parse a single `.tldr` file into a synthetic ProcessedContent that satisfies
 * the contract used by Quartz emitters (ContentIndex, Backlinks, Graph, Popover).
 *
 * The hast tree is intentionally minimal at this phase — wikilink resolution
 * lands in Phase 2.
 */
export async function parseCanvasFile(
  ctx: BuildCtx,
  fp: FilePath,
): Promise<ProcessedContent | null> {
  try {
    const snapshot = await readSnapshot(fp)
    const file = new VFile({ path: fp })
    const relativePath = path.posix.relative(ctx.argv.directory, fp) as FilePath
    const slug = slugifyFilePath(relativePath)
    const fallbackTitle = path.basename(fp).replace(/\.tldr$/i, "")
    const title = extractTitle(snapshot, fallbackTitle)
    const text = extractText(snapshot)
    const stats = await stat(fp).catch(() => null)

    file.data.filePath = fp
    file.data.relativePath = relativePath
    file.data.slug = slug
    file.data.frontmatter = { title, tags: [] }
    file.data.text = text
    file.data.links = []
    file.data.canvas = { snapshot, title }
    if (stats) {
      file.data.dates = {
        created: stats.birthtime,
        modified: stats.mtime,
        published: stats.mtime,
      }
    }

    return [buildHastTree(title, text), file]
  } catch (err) {
    trace(`\nFailed to parse canvas file \`${fp}\``, err as Error)
    return null
  }
}

export async function parseCanvas(ctx: BuildCtx, fps: FilePath[]): Promise<ProcessedContent[]> {
  if (fps.length === 0) return []
  const perf = new PerfTimer()
  const results: ProcessedContent[] = []
  for (const fp of fps) {
    const parsed = await parseCanvasFile(ctx, fp)
    if (parsed) results.push(parsed)
  }
  if (ctx.argv.verbose) {
    console.log(`[canvas] parsed ${results.length}/${fps.length} files in ${perf.timeSince()}`)
  }
  return results
}
