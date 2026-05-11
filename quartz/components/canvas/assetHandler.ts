// Tldraw external-file asset handler that round-trips images and videos
// through the vault instead of base64-embedding them in the .tldr snapshot.

import { AssetRecordType, Editor, MediaHelpers, TLAsset } from "tldraw"
import { assetDirFor, deleteFile, listFiles, writeBinaryFile } from "./persistence"

type FSDirectoryHandle = FileSystemDirectoryHandle

// MIME → extension fallback when File.name has no usable extension.
const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
}

function extensionFor(file: File): string {
  const m = file.name.match(/\.([A-Za-z0-9]+)$/)
  if (m) return m[1].toLowerCase()
  return MIME_EXT[file.type] ?? "bin"
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

function basename(sourcePath: string): string {
  const parts = sourcePath.split("/")
  return parts[parts.length - 1].replace(/\.tldr$/i, "")
}

/**
 * Register the file-asset handler on the editor. Returns a cleanup that
 * de-registers it. Safe to re-register: the editor only keeps one handler per
 * `type`.
 */
export function registerVaultAssetHandler(
  editor: Editor,
  getVault: () => FSDirectoryHandle | null,
  sourcePath: string,
): () => void {
  const assetSubdir = `${basename(sourcePath)}.assets`
  const vaultAssetDir = assetDirFor(sourcePath)

  editor.registerExternalAssetHandler("file", async ({ file }) => {
    const vault = getVault()
    if (!vault) {
      // Fall back to tldraw's data-URL embedding when there's no vault.
      // Users can still draw and explore; nothing leaks to disk.
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(file)
      })
      return makeAsset(file, dataUrl)
    }

    const buffer = await file.arrayBuffer()
    const hash = (await sha256Hex(buffer)).slice(0, 16)
    const ext = extensionFor(file)
    const fileName = `${hash}.${ext}`
    const vaultPath = `${vaultAssetDir}/${fileName}`
    // Use the original buffer, not the Blob — some browsers' Blob.slice()
    // proxies don't write reliably across the FSA boundary.
    await writeBinaryFile(vault, vaultPath, new Blob([buffer], { type: file.type }))
    // The src is a page-relative URL: from /<slug>.html the browser resolves
    // ./<basename>.assets/<file> to /<slug-dir>/<basename>.assets/<file>, which
    // matches where the Assets emitter copies them.
    const src = `./${assetSubdir}/${fileName}`
    return makeAsset(file, src)
  })

  return () => editor.registerExternalAssetHandler("file", null)
}

async function makeAsset(file: File, src: string): Promise<TLAsset> {
  const isVideo = file.type.startsWith("video/")
  let w = 0
  let h = 0
  let isAnimated = false
  try {
    const size = isVideo
      ? await MediaHelpers.getVideoSize(file)
      : await MediaHelpers.getImageSize(file)
    w = size.w
    h = size.h
    isAnimated = (await MediaHelpers.isAnimated(file).catch(() => false)) || isVideo
  } catch {
    // Unknown media type — leave dimensions at 0 so tldraw can show a
    // placeholder. The asset record is still valid.
  }
  return AssetRecordType.create({
    type: isVideo ? "video" : "image",
    typeName: "asset",
    props: {
      name: file.name,
      src,
      w,
      h,
      mimeType: file.type,
      fileSize: file.size,
      isAnimated,
    },
    meta: {},
  })
}

/**
 * Walk the editor's asset records, collect the file names referenced from
 * `./<basename>.assets/`, and delete every other file in the vault asset
 * directory. Called after each successful save.
 */
export async function gcOrphanAssets(
  editor: Editor,
  vault: FSDirectoryHandle,
  sourcePath: string,
): Promise<{ deleted: string[] }> {
  const assetSubdir = `${basename(sourcePath)}.assets`
  const vaultAssetDir = assetDirFor(sourcePath)
  const referenced = new Set<string>()
  const prefix = `./${assetSubdir}/`
  for (const record of editor.store.allRecords()) {
    if (record.typeName !== "asset") continue
    const src = (record as { props?: { src?: unknown } }).props?.src
    if (typeof src !== "string") continue
    if (src.startsWith(prefix)) {
      referenced.add(src.slice(prefix.length))
    }
  }
  const present = await listFiles(vault, vaultAssetDir)
  const deleted: string[] = []
  for (const name of present) {
    if (!referenced.has(name)) {
      await deleteFile(vault, `${vaultAssetDir}/${name}`)
      deleted.push(name)
    }
  }
  return { deleted }
}
