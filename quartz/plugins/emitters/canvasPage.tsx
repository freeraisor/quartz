import path from "path"
import esbuild from "esbuild"
import { Node } from "unist"
import { QuartzEmitterPlugin } from "../types"
import { QuartzComponentProps } from "../../components/types"
import { QuartzPluginData } from "../vfile"
import { sharedPageComponents, defaultContentPageLayout } from "../../../quartz.layout"
import HeaderConstructor from "../../components/Header"
import BodyConstructor from "../../components/Body"
import Canvas from "../../components/pages/Canvas"
import { pageResources, renderPage } from "../../components/renderPage"
import { FullPageLayout } from "../../cfg"
import { FilePath, FullSlug, joinSegments, pathToRoot } from "../../util/path"
import { StaticResources } from "../../util/resources"
import { write } from "./helpers"
import { BuildCtx } from "../../util/ctx"

const BUNDLE_SLUG = "static/canvas.bundle"

async function buildCanvasBundle(ctx: BuildCtx): Promise<FilePath[]> {
  const entry = path.join(process.cwd(), "quartz", "components", "canvas", "index.tsx")
  const outBase = path.join(ctx.argv.output, BUNDLE_SLUG)

  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: ["es2020"],
    outfile: `${outBase}.js`,
    jsx: "automatic",
    loader: {
      ".png": "dataurl",
      ".woff": "dataurl",
      ".woff2": "dataurl",
      ".eot": "dataurl",
      ".ttf": "dataurl",
      ".svg": "dataurl",
    },
    minify: !ctx.argv.serve,
    sourcemap: ctx.argv.serve ? "inline" : false,
    define: {
      "process.env.NODE_ENV": ctx.argv.serve ? '"development"' : '"production"',
    },
    logLevel: "silent",
  })

  return [
    joinSegments(ctx.argv.output, `${BUNDLE_SLUG}.js`) as FilePath,
    joinSegments(ctx.argv.output, `${BUNDLE_SLUG}.css`) as FilePath,
  ]
}

async function renderCanvasPage(
  ctx: BuildCtx,
  tree: Node,
  fileData: QuartzPluginData,
  allFiles: QuartzPluginData[],
  opts: FullPageLayout,
  resources: StaticResources,
): Promise<FilePath> {
  const slug = fileData.slug! as FullSlug
  const externalResources = pageResources(pathToRoot(slug), resources)
  const componentData: QuartzComponentProps = {
    ctx,
    fileData,
    externalResources,
    cfg: ctx.cfg.configuration,
    children: [],
    tree,
    allFiles,
  }
  const html = renderPage(ctx.cfg.configuration, slug, componentData, opts, externalResources)
  return write({ ctx, content: html, slug, ext: ".html" })
}

export const CanvasPage: QuartzEmitterPlugin<Partial<FullPageLayout>> = (userOpts) => {
  const opts: FullPageLayout = {
    ...sharedPageComponents,
    ...defaultContentPageLayout,
    pageBody: Canvas(),
    ...userOpts,
  }

  const { head: Head, header, beforeBody, pageBody, afterBody, left, right, footer: Footer } = opts
  const Header = HeaderConstructor()
  const Body = BodyConstructor()

  return {
    name: "CanvasPage",
    getQuartzComponents() {
      return [
        Head,
        Header,
        Body,
        ...header,
        ...beforeBody,
        pageBody,
        ...afterBody,
        ...left,
        ...right,
        Footer,
      ]
    },
    externalResources() {
      // Per-page <head> injection: only canvas pages get the bundle script + css.
      return {
        additionalHead: [
          (fileData) => {
            if (!fileData.canvas) return <></>
            const baseDir = pathToRoot(fileData.slug!)
            return (
              <>
                <link rel="stylesheet" href={joinSegments(baseDir, `${BUNDLE_SLUG}.css`)} />
                <script defer src={joinSegments(baseDir, `${BUNDLE_SLUG}.js`)} />
              </>
            )
          },
        ],
      }
    },
    async emit(ctx, content, resources) {
      const canvasContent = content.filter(([_, file]) => file.data.canvas)
      if (canvasContent.length === 0) return []

      const fps: FilePath[] = []
      const bundleFps = await buildCanvasBundle(ctx)
      fps.push(...bundleFps)

      const allFiles = content.map((c) => c[1].data)
      for (const [tree, file] of canvasContent) {
        fps.push(await renderCanvasPage(ctx, tree, file.data, allFiles, opts, resources))
      }
      return fps
    },
    async partialEmit(ctx, content, resources, changeEvents) {
      const canvasContent = content.filter(([_, file]) => file.data.canvas)
      if (canvasContent.length === 0) return []

      const changedSlugs = new Set<string>()
      for (const ev of changeEvents) {
        if ((ev.type === "add" || ev.type === "change") && ev.file?.data.slug) {
          changedSlugs.add(ev.file.data.slug)
        }
      }
      if (changedSlugs.size === 0) return []

      const fps: FilePath[] = []
      const bundleFps = await buildCanvasBundle(ctx)
      fps.push(...bundleFps)

      const allFiles = content.map((c) => c[1].data)
      for (const [tree, file] of canvasContent) {
        if (!changedSlugs.has(file.data.slug!)) continue
        fps.push(await renderCanvasPage(ctx, tree, file.data, allFiles, opts, resources))
      }
      return fps
    },
  }
}
