// File System Access bridge between the in-browser editor and the on-disk
// vault. The user picks the `content/` directory once; the handle is kept in
// IndexedDB across reloads, and every Save writes <relPath>.tldr through it.

const DB_NAME = "quartz-canvas"
const DB_STORE = "handles"
const VAULT_KEY = "vault-root"

type FSDirectoryHandle = FileSystemDirectoryHandle
type FSFileHandle = FileSystemFileHandle

export type PermissionState = "granted" | "denied" | "prompt"

interface PermissionRequestable {
  queryPermission?(opts?: { mode?: "read" | "readwrite" }): Promise<PermissionState>
  requestPermission?(opts?: { mode?: "read" | "readwrite" }): Promise<PermissionState>
}

export class FileSystemAccessUnsupportedError extends Error {
  constructor() {
    super("File System Access API is unavailable in this browser")
    this.name = "FileSystemAccessUnsupportedError"
  }
}

export function isFileSystemAccessSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.showDirectoryPicker === "function" &&
    typeof indexedDB !== "undefined"
  )
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function withStore<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(DB_STORE, mode)
      const store = tx.objectStore(DB_STORE)
      const req = fn(store)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  } finally {
    db.close()
  }
}

async function readVaultHandle(): Promise<FSDirectoryHandle | null> {
  if (!isFileSystemAccessSupported()) return null
  const stored = await withStore("readonly", (s) => s.get(VAULT_KEY))
  return (stored as FSDirectoryHandle | undefined) ?? null
}

async function writeVaultHandle(handle: FSDirectoryHandle): Promise<void> {
  await withStore("readwrite", (s) => s.put(handle, VAULT_KEY))
}

async function clearVaultHandle(): Promise<void> {
  await withStore("readwrite", (s) => s.delete(VAULT_KEY))
}

/** Pop the native directory picker and remember the chosen handle. */
export async function pickVault(): Promise<FSDirectoryHandle> {
  if (!isFileSystemAccessSupported()) throw new FileSystemAccessUnsupportedError()
  const handle = await window.showDirectoryPicker({ mode: "readwrite" })
  await writeVaultHandle(handle)
  return handle
}

/** Return the stored handle or null. Does not request permission. */
export async function getVaultHandle(): Promise<FSDirectoryHandle | null> {
  return readVaultHandle()
}

export async function forgetVault(): Promise<void> {
  await clearVaultHandle()
}

/**
 * Ensure we still have readwrite permission. Browsers may downgrade this
 * across sessions; the caller must invoke this within a user gesture for
 * `requestPermission` to succeed.
 */
export async function ensurePermission(
  handle: FSDirectoryHandle,
  mode: "read" | "readwrite" = "readwrite",
): Promise<PermissionState> {
  const target = handle as unknown as PermissionRequestable
  if (typeof target.queryPermission === "function") {
    const current = await target.queryPermission({ mode })
    if (current === "granted") return "granted"
  }
  if (typeof target.requestPermission === "function") {
    return await target.requestPermission({ mode })
  }
  return "denied"
}

async function resolveDirectory(
  root: FSDirectoryHandle,
  segments: string[],
  create: boolean,
): Promise<FSDirectoryHandle> {
  let dir = root
  for (const segment of segments) {
    if (!segment || segment === ".") continue
    dir = await dir.getDirectoryHandle(segment, { create })
  }
  return dir
}

/** Resolve a vault-relative path to a writable file handle. */
export async function resolveFile(
  vault: FSDirectoryHandle,
  relPath: string,
  create = false,
): Promise<FSFileHandle> {
  const parts = relPath.split("/").filter(Boolean)
  if (parts.length === 0) throw new Error(`empty path: ${relPath}`)
  const fileName = parts.pop()!
  const dir = await resolveDirectory(vault, parts, create)
  return dir.getFileHandle(fileName, { create })
}

/** Atomically replace the contents of a vault-relative file. */
export async function writeFile(
  vault: FSDirectoryHandle,
  relPath: string,
  content: string,
): Promise<void> {
  const file = await resolveFile(vault, relPath, false)
  const writable = await file.createWritable()
  try {
    await writable.write(content)
  } finally {
    await writable.close()
  }
}

/** Write a binary Blob to a vault-relative path, creating directories as needed. */
export async function writeBinaryFile(
  vault: FSDirectoryHandle,
  relPath: string,
  blob: Blob,
): Promise<void> {
  const file = await resolveFile(vault, relPath, true)
  const writable = await file.createWritable()
  try {
    await writable.write(blob)
  } finally {
    await writable.close()
  }
}

/** List file names directly inside a vault-relative directory. Missing dir → []. */
export async function listFiles(vault: FSDirectoryHandle, relDir: string): Promise<string[]> {
  const segments = relDir.split("/").filter(Boolean)
  let dir = vault
  for (const segment of segments) {
    try {
      dir = await dir.getDirectoryHandle(segment, { create: false })
    } catch {
      return []
    }
  }
  const names: string[] = []
  const iterable = (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()
  for await (const entry of iterable) {
    if (entry.kind === "file") names.push(entry.name)
  }
  return names
}

/** Delete a vault-relative file. Missing file → no-op. */
export async function deleteFile(vault: FSDirectoryHandle, relPath: string): Promise<void> {
  const segments = relPath.split("/").filter(Boolean)
  if (segments.length === 0) return
  const fileName = segments.pop()!
  let dir = vault
  for (const segment of segments) {
    try {
      dir = await dir.getDirectoryHandle(segment, { create: false })
    } catch {
      return
    }
  }
  try {
    await dir.removeEntry(fileName)
  } catch {
    // ignore missing file
  }
}

/**
 * For a canvas source path like `maps/krynn.tldr`, return the matching assets
 * directory `maps/krynn.assets`. Used both at write time (where to put new
 * assets) and at GC time (where to scan for orphans).
 */
export function assetDirFor(sourcePath: string): string {
  return sourcePath.replace(/\.tldr$/i, ".assets")
}
