import path from "path"
import { readFile, stat } from "fs/promises"
import { VFile } from "vfile"
import { Element as HastElement, Properties as HastProperties, Root as HtmlRoot } from "hast"
import isAbsoluteUrl from "is-absolute-url"
import {
  FilePath,
  FullSlug,
  SimpleSlug,
  simplifySlug,
  slugifyFilePath,
  splitAnchor,
  stripSlashes,
  transformLink,
} from "../util/path"
import { ProcessedContent } from "../plugins/vfile"
import { BuildCtx } from "../util/ctx"
import { PerfTimer } from "../util/perf"
import { trace } from "../util/trace"

/**
 * Raw tldraw store snapshot. The exact structure is owned by tldraw; we only
 * peek at the records array to extract text, metadata, and shape links.
 */
export interface TldrSnapshot {
  tldrawFileFormatVersion?: number
  schema?: unknown
  records?: TldrRecord[]
}

interface TldrRecordMeta {
  title?: string
  link?: string
  /** Resolved relative URL for client-side click navigation. Set by parseCanvas. */
  linkHref?: string
  /** True if the resolved link points to an external URL. Set by parseCanvas. */
  linkExternal?: boolean
  /** True if the wikilink target was not found in the vault. Set by parseCanvas. */
  linkBroken?: boolean
  layerId?: string
  [key: string]: unknown
}

interface TldrRecord {
  id?: string
  typeName?: string
  type?: string
  props?: Record<string, unknown> & { text?: string; name?: string }
  meta?: TldrRecordMeta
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

// `[[target(#anchor)?(|alias)?]]` — same flavor as Obsidian / ofm.
const wikilinkRegex = /^!?\[\[([^\[\]\|\#]+)?(#+[^\[\]\|\#]+)?(\|[^\[\]\#]*)?\]\]$/

interface ResolvedLink {
  /** Final href written into the hast `<a>` and the shape meta. */
  href: string
  /** Full slug of the target page, when internal and known. */
  fullSlug: FullSlug | null
  /** Simplified slug, used for backlinks and graph edges. */
  simpleSlug: SimpleSlug | null
  /** Display text — alias if provided, otherwise the raw target. */
  alias: string
  isExternal: boolean
  /** True for internal links whose target slug isn't in the build context. */
  isBroken: boolean
}

function resolveLink(
  rawLink: string,
  canvasSlug: FullSlug,
  allSlugs: FullSlug[],
): ResolvedLink | null {
  if (!rawLink) return null

  const m = rawLink.trim().match(wikilinkRegex)
  if (m) {
    const fp = (m[1] ?? "").trim()
    const anchor = (m[2] ?? "").trim()
    const alias = m[3]?.slice(1).trim() ?? fp
    if (!fp) return null

    // Mirror what CrawlLinks would do after ObsidianFlavoredMarkdown rewrote the
    // wikilink into a regular link.
    const targetWithAnchor = fp + anchor
    const href = transformLink(canvasSlug, targetWithAnchor, {
      strategy: "shortest",
      allSlugs,
    })

    // Reconstruct full slug from the resolved relative href — same trick
    // CrawlLinks uses (see quartz/plugins/transformers/links.ts).
    const url = new URL(href, "https://base.com/" + stripSlashes(canvasSlug, true))
    let canonicalDest = url.pathname
    const [withoutAnchorRaw] = splitAnchor(canonicalDest)
    let destCanonical = withoutAnchorRaw
    if (destCanonical.endsWith("/")) destCanonical += "index"
    const fullSlug = decodeURIComponent(stripSlashes(destCanonical, true)) as FullSlug
    const simpleSlug = simplifySlug(fullSlug)
    const isBroken = !allSlugs.includes(fullSlug)

    return { href, fullSlug, simpleSlug, alias, isExternal: false, isBroken }
  }

  if (isAbsoluteUrl(rawLink)) {
    return {
      href: rawLink,
      fullSlug: null,
      simpleSlug: null,
      alias: rawLink,
      isExternal: true,
      isBroken: false,
    }
  }

  return null
}

function resolveSnapshotLinks(
  snapshot: TldrSnapshot,
  canvasSlug: FullSlug,
  allSlugs: FullSlug[],
): { outgoing: SimpleSlug[]; anchors: HastElement[] } {
  const outgoing = new Set<SimpleSlug>()
  const anchors: HastElement[] = []

  for (const record of snapshot.records ?? []) {
    const raw = record.meta?.link
    if (typeof raw !== "string" || !raw.trim()) continue

    const resolved = resolveLink(raw, canvasSlug, allSlugs)
    // Reset any stale resolution metadata, even if we can't resolve this time.
    record.meta!.linkHref = undefined
    record.meta!.linkExternal = undefined
    record.meta!.linkBroken = undefined
    if (!resolved) continue

    record.meta!.linkHref = resolved.href
    if (resolved.isExternal) record.meta!.linkExternal = true
    if (resolved.isBroken) record.meta!.linkBroken = true

    if (resolved.simpleSlug && !resolved.isBroken) {
      outgoing.add(resolved.simpleSlug)
    }

    const classes = resolved.isExternal
      ? ["external"]
      : resolved.isBroken
        ? ["internal", "broken"]
        : ["internal"]
    const properties: HastProperties = {
      href: resolved.href,
      className: classes,
    }
    if (resolved.fullSlug && !resolved.isBroken) {
      properties["data-slug"] = resolved.fullSlug
    }
    anchors.push({
      type: "element",
      tagName: "a",
      properties,
      children: [{ type: "text", value: resolved.alias }],
    })
  }

  return { outgoing: [...outgoing], anchors }
}

async function readSnapshot(fp: FilePath): Promise<TldrSnapshot> {
  const raw = await readFile(fp, "utf8")
  const parsed = JSON.parse(raw) as TldrSnapshot
  return parsed
}

function buildHastTree(title: string, text: string, anchors: HastElement[]): HtmlRoot {
  const children: HtmlRoot["children"] = [
    {
      type: "element",
      tagName: "h1",
      properties: {},
      children: [{ type: "text", value: title }],
    },
  ]
  if (text) {
    children.push({
      type: "element",
      tagName: "p",
      properties: { className: ["canvas-text-index"] },
      children: [{ type: "text", value: text }],
    })
  }
  if (anchors.length > 0) {
    children.push({
      type: "element",
      tagName: "ul",
      properties: { className: ["canvas-outgoing-links"] },
      children: anchors.map((a) => ({
        type: "element",
        tagName: "li",
        properties: {},
        children: [a],
      })),
    })
  }
  return { type: "root", children }
}

/**
 * Parse a single `.tldr` file into a synthetic ProcessedContent that satisfies
 * the contract used by Quartz emitters (ContentIndex, Backlinks, Graph, Popover).
 *
 * Wikilinks placed on shape `meta.link` are resolved against `ctx.allSlugs`
 * here, populating `file.data.links` and rewriting each shape's `meta.linkHref`
 * to the relative URL used at click time.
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
    const { outgoing, anchors } = resolveSnapshotLinks(snapshot, slug, ctx.allSlugs)
    const stats = await stat(fp).catch(() => null)

    file.data.filePath = fp
    file.data.relativePath = relativePath
    file.data.slug = slug
    file.data.frontmatter = { title, tags: [] }
    file.data.text = text
    file.data.links = outgoing
    file.data.canvas = { snapshot, title }
    if (stats) {
      file.data.dates = {
        created: stats.birthtime,
        modified: stats.mtime,
        published: stats.mtime,
      }
    }

    return [buildHastTree(title, text, anchors), file]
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
