import { readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { nowIso } from '@shared/frontmatter'
import { isValidDraftId, parseGuidedDraft } from '@shared/guided-spec'
import {
  DRAFTS_DIR,
  SPECS_DIR,
  type DraftFile,
  type DraftListResult,
  type DraftSummary,
  type GuidedDraft,
  type SaveDraftInput
} from '@shared/types'
import { AppError } from './errors'
import { atomicWrite, isDirectory, safeJoin } from './fs-utils'

/**
 * Stores guided-wizard drafts as `specs/.drafts/<id>.json`. Unreadable or
 * corrupted files are skipped when listing and never deleted implicitly.
 */
export class DraftService {
  constructor(private readonly getRoot: () => string | null) {}

  async list(): Promise<DraftListResult> {
    const dir = await this.dir()
    if (!(await isDirectory(dir))) return { drafts: [], skipped: 0 }
    const names = (await readdir(dir, { withFileTypes: true }))
      .filter((e) => e.isFile() && e.name.endsWith('.json'))
      .map((e) => e.name)
    const drafts: DraftSummary[] = []
    let skipped = 0
    for (const name of names) {
      const id = name.slice(0, -'.json'.length)
      if (!isValidDraftId(id)) {
        skipped++
        continue
      }
      const file = await this.read(id).catch(() => null)
      if (!file) {
        skipped++
        continue
      }
      const { draft, mtimeMs } = file
      drafts.push({ id, title: draft.title, slug: draft.slug, step: draft.step, updatedAt: draft.updatedAt, mtimeMs })
    }
    drafts.sort((a, b) => b.mtimeMs - a.mtimeMs)
    return { drafts, skipped }
  }

  async get(id: string): Promise<DraftFile> {
    const file = await this.read(id)
    if (!file) throw new AppError('NOT_FOUND', `Draft not found: ${id}`)
    return file
  }

  async save(input: SaveDraftInput): Promise<DraftFile> {
    const parsed = parseGuidedDraft(input?.draft)
    if (!parsed.ok) throw new AppError('INVALID_DRAFT', parsed.error)
    const path = await this.filePath(parsed.draft.id)
    const currentMtime = await stat(path).then((s) => s.mtimeMs, () => null)

    if (!input.force) {
      const changed =
        input.expectedMtimeMs === null
          ? currentMtime !== null
          : currentMtime === null || Math.trunc(currentMtime) !== Math.trunc(input.expectedMtimeMs)
      if (changed) throw new AppError('CONFLICT', `Draft ${parsed.draft.id} changed on disk`)
    }

    const draft: GuidedDraft = { ...parsed.draft, updatedAt: nowIso() }
    await atomicWrite(path, `${JSON.stringify(draft, null, 2)}\n`)
    return { draft, mtimeMs: (await stat(path)).mtimeMs }
  }

  async delete(id: string): Promise<void> {
    await rm(await this.filePath(id), { force: true })
  }

  /** Best-effort removal used after a spec is generated; never throws. */
  async deleteQuietly(id: unknown): Promise<void> {
    if (!isValidDraftId(id)) return
    await this.delete(id).catch(() => undefined)
  }

  // --------------------------------------------------------------- helpers

  private async read(id: string): Promise<DraftFile | null> {
    const path = await this.filePath(id)
    let raw: string
    try {
      raw = await readFile(path, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
    const { mtimeMs } = await stat(path)
    let json: unknown
    try {
      json = JSON.parse(raw)
    } catch {
      throw new AppError('INVALID_DRAFT', 'invalid')
    }
    const parsed = parseGuidedDraft(json)
    if (!parsed.ok) throw new AppError('INVALID_DRAFT', parsed.error)
    if (parsed.draft.id !== id) throw new AppError('INVALID_DRAFT', 'invalid')
    return { draft: parsed.draft, mtimeMs }
  }

  private async dir(): Promise<string> {
    const root = this.getRoot()
    if (!root) throw new AppError('NO_PROJECT', 'No project is open')
    const specsDir = join(root, SPECS_DIR)
    if (!(await isDirectory(specsDir))) throw new AppError('SPECS_MISSING', 'specs/ folder does not exist')
    return join(specsDir, DRAFTS_DIR)
  }

  private async filePath(id: string): Promise<string> {
    if (!isValidDraftId(id)) throw new AppError('INVALID_DRAFT', `Invalid draft id: ${String(id)}`)
    return safeJoin(await this.dir(), `${id}.json`)
  }
}
