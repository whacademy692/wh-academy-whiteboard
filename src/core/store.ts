import type { Board, BoardKind, BoardSummary } from './types'
import { summarize } from './types'

// Boards live only in this browser (IndexedDB). Nothing is sent to any server.

const DB_NAME = 'wh-board'
const DB_VERSION = 1
const BOARDS = 'boards'
const META = 'meta'

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(BOARDS)) db.createObjectStore(BOARDS, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => {
      dbPromise = null
      reject(req.error)
    }
  })
  return dbPromise
}

function run<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode)
        const req = fn(tx.objectStore(store))
        tx.oncomplete = () => resolve(req.result)
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)
      }),
  )
}

export async function listBoards(): Promise<BoardSummary[]> {
  const all = await run<Board[]>(BOARDS, 'readonly', (s) => s.getAll() as IDBRequest<Board[]>)
  return all.map(summarize).sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function getBoard(id: string): Promise<Board | undefined> {
  return run<Board | undefined>(
    BOARDS,
    'readonly',
    (s) => s.get(id) as IDBRequest<Board | undefined>,
  )
}

export async function putBoard(board: Board): Promise<void> {
  await run(BOARDS, 'readwrite', (s) => s.put(board))
}

export async function deleteBoard(id: string): Promise<void> {
  await run(BOARDS, 'readwrite', (s) => s.delete(id))
}

export async function getLastBoardId(kind: BoardKind): Promise<string | undefined> {
  return run<string | undefined>(
    META,
    'readonly',
    (s) => s.get(`last-${kind}`) as IDBRequest<string | undefined>,
  )
}

export async function setLastBoardId(kind: BoardKind, id: string): Promise<void> {
  await run(META, 'readwrite', (s) => s.put(id, `last-${kind}`))
}

/** Ask the browser not to evict our data when disk space is low. */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true
      return await navigator.storage.persist()
    }
  } catch {
    /* not supported */
  }
  return false
}

/** Debounced saver: call schedule() after every change. */
export class AutoSaver {
  private timer: ReturnType<typeof setTimeout> | null = null
  private pending: Board | null = null
  private inflight: Promise<void> = Promise.resolve()

  constructor(
    private readonly onState: (state: 'saving' | 'saved' | 'error') => void,
    private readonly delay = 500,
  ) {}

  schedule(board: Board): void {
    this.pending = board
    this.onState('saving')
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), this.delay)
  }

  /** Write now (also used when the page is hidden or closed). */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    const b = this.pending
    if (!b) return this.inflight
    this.pending = null
    this.inflight = this.inflight
      .then(() => putBoard(b))
      .then(() => this.onState(this.pending ? 'saving' : 'saved'))
      .catch(() => this.onState('error'))
    return this.inflight
  }

  /** Forget a pending write (the board was deleted). */
  cancel(id: string): void {
    if (this.pending && this.pending.id === id) {
      this.pending = null
      if (this.timer) clearTimeout(this.timer)
      this.timer = null
    }
  }
}
