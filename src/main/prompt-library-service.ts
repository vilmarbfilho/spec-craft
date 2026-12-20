import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { access, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { splitFrontmatter, nowIso } from '@shared/frontmatter'
import {
  isValidPromptId,
  parsePromptFile,
  resolvePromptDir,
  serializePrompt,
  validatePromptInput
} from '@shared/prompt-library'
import {
  SPECS_DIR,
  type PromptEntry,
  type PromptInput,
  type PromptLibrarySettings,
  type PromptListResult,
  type PromptLocation,
  type UpdatePromptInput
} from '@shared/types'
import { AppError } from './errors'
import { atomicWrite, isDirectory, safeJoin } from './fs-utils'

export interface PromptLibraryContext {
  settings: PromptLibrarySettings
  projectRoot: string | null
}

interface CacheEntry {
  mtimeMs: number
  entry: PromptEntry | null
}

async function isWritable(dir: string): Promise<boolean> {
  try {
    await access(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Stores prompts as `<id>.md` files (YAML frontmatter + Markdown body) in the
 * folder resolved from the settings. Inputs coming from the renderer are
 * re-validated here; the custom folder is never created implicitly.
 */
export class PromptLibraryService {
  /** Parsed files per absolute path, reused while their mtime is unchanged. */
  private cache = new Map<string, CacheEntry>()
  private cacheDir: string | null = null

  constructor(private readonly getContext: () => PromptLibraryContext) {}

  async location(): Promise<PromptLocation> {
    const { settings, projectRoot } = this.getContext()
    const specsExists = projectRoot ? await isDirectory(join(projectRoot, SPECS_DIR)) : false
    const resolved = resolvePromptDir(settings, { projectRoot, specsExists, join })
    if ('error' in resolved) return { mode: settings.location, dir: null, status: resolved.error }
    const { dir } = resolved

    if (settings.location === 'custom') {
      if (!(await isDirectory(dir))) return { mode: 'custom', dir, status: 'PROMPT_DIR_MISSING' }
      if (!(await isWritable(dir))) return { mode: 'custom', dir, status: 'PROMPT_DIR_UNWRITABLE' }
      return { mode: 'custom', dir, status: 'ok' }
    }
    // specs mode: `.prompts` is created on demand, so check whatever exists.
    const probe = (await isDirectory(dir)) ? dir : join(projectRoot!, SPECS_DIR)
    if (!(await isWritable(probe))) return { mode: 'specs', dir, status: 'PROMPT_DIR_UNWRITABLE' }
    return { mode: 'specs', dir, status: 'ok' }
  }

  async list(): Promise<PromptListResult> {
    const location = await this.location()
    if (location.status !== 'ok' || !location.dir) return { location, prompts: [], skipped: 0 }
    const dir = location.dir
    if (this.cacheDir !== dir) {
      this.cache.clear()
      this.cacheDir = dir
    }
    if (!(await isDirectory(dir))) return { location, prompts: [], skipped: 0 }

    const names = (await readdir(dir, { withFileTypes: true }))
      .filter((e) => e.isFile() && e.name.endsWith('.md'))
      .map((e) => e.name)
    const seen = new Set<string>()
    let skipped = 0
    const prompts: PromptEntry[] = []
    for (const name of names) {
      const id = name.slice(0, -3)
      const path = join(dir, name)
      seen.add(path)
      if (!isValidPromptId(id)) {
        skipped++
        continue
      }
      const entry = await this.readCached(id, path).catch(() => null)
      if (entry) prompts.push(entry)
      else skipped++
    }
    for (const key of this.cache.keys()) if (!seen.has(key)) this.cache.delete(key)
    prompts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title))
    return { location, prompts, skipped }
  }

  async get(id: string): Promise<PromptEntry> {
    const path = await this.filePath(id)
    const entry = await this.readCached(id, path)
    if (!entry) throw new AppError('INVALID_PROMPT', `Not a valid prompt file: ${id}.md`)
    return entry
  }

  async create(input: PromptInput): Promise<PromptEntry> {
    const value = this.validate(input)
    const dir = await this.requireDir({ create: true })
    let id = randomBytes(8).toString('hex')
    while (await this.exists(join(dir, `${id}.md`))) {
      id = randomBytes(8).toString('hex')
    }
    const now = nowIso()
    const path = safeJoin(dir, `${id}.md`)
    await atomicWrite(path, serializePrompt({ id, ...value, createdAt: now, updatedAt: now }, value.body))
    return this.readFresh(id, path)
  }

  async update(input: UpdatePromptInput): Promise<PromptEntry> {
    const value = this.validate(input)
    const path = await this.filePath(input.id)
    const current = await this.readRaw(path)
    if (current === null) throw new AppError('NOT_FOUND', `Prompt not found: ${input.id}`)
    const currentMtime = (await stat(path)).mtimeMs
    const previous = parsePromptFile(input.id, current, currentMtime)

    if (!input.force && Math.trunc(currentMtime) !== Math.trunc(input.expectedMtimeMs)) {
      // A changed mtime alone is not a conflict if the content is identical (e.g. `touch`).
      const same =
        previous !== null &&
        previous.body === value.body &&
        previous.title === value.title &&
        (previous.description ?? '') === (value.description ?? '') &&
        previous.tags.join(',') === value.tags.join(',')
      if (!same) throw new AppError('CONFLICT', `${input.id}.md changed on disk`)
    }

    const { yaml } = splitFrontmatter(current)
    const now = nowIso()
    const content = serializePrompt(
      { id: input.id, ...value, createdAt: previous?.createdAt ?? now, updatedAt: now },
      value.body,
      yaml
    )
    await atomicWrite(path, content)
    return this.readFresh(input.id, path)
  }

  async delete(id: string): Promise<void> {
    const path = await this.filePath(id)
    if (!(await this.exists(path))) throw new AppError('NOT_FOUND', `Prompt not found: ${id}`)
    await rm(path)
    this.cache.delete(path)
  }

  /** Folder to open in the OS file manager (created in specs mode so it can be shown). */
  async revealPath(): Promise<string> {
    return this.requireDir({ create: true })
  }

  // --------------------------------------------------------------- helpers

  private validate(input: PromptInput): PromptInput {
    const result = validatePromptInput(input)
    if (!result.ok) throw new AppError('INVALID_PROMPT', result.error)
    return result.value
  }

  private async requireDir({ create }: { create: boolean }): Promise<string> {
    const location = await this.location()
    switch (location.status) {
      case 'ok':
        break
      case 'NO_PROJECT':
        throw new AppError('NO_PROJECT', 'No project is open')
      case 'SPECS_MISSING':
        throw new AppError('SPECS_MISSING', 'The specs/ folder does not exist')
      case 'NO_CUSTOM_DIR':
      case 'PROMPT_DIR_MISSING':
        throw new AppError('PROMPT_DIR_MISSING', `Prompt folder not found: ${location.dir ?? '(none)'}`)
      case 'PROMPT_DIR_UNWRITABLE':
        throw new AppError('PROMPT_DIR_UNWRITABLE', `Prompt folder is not writable: ${location.dir}`)
    }
    const dir = location.dir!
    // Only the project-local `.prompts` folder is ever created; a custom dir must already exist.
    if (create && location.mode === 'specs') await mkdir(dir, { recursive: true })
    return dir
  }

  private async filePath(id: string): Promise<string> {
    if (!isValidPromptId(id)) throw new AppError('INVALID_PROMPT', `Invalid prompt id: ${String(id)}`)
    const dir = await this.requireDir({ create: false })
    return safeJoin(dir, `${id}.md`)
  }

  private async readRaw(path: string): Promise<string | null> {
    try {
      return await readFile(path, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }

  private async exists(path: string): Promise<boolean> {
    try {
      await stat(path)
      return true
    } catch {
      return false
    }
  }

  private async readCached(id: string, path: string): Promise<PromptEntry | null> {
    const { mtimeMs } = await stat(path)
    const cached = this.cache.get(path)
    if (cached && cached.mtimeMs === mtimeMs) return cached.entry
    const raw = await readFile(path, 'utf8')
    const entry = parsePromptFile(id, raw, mtimeMs)
    this.cache.set(path, { mtimeMs, entry })
    return entry
  }

  private async readFresh(id: string, path: string): Promise<PromptEntry> {
    this.cache.delete(path)
    const entry = await this.readCached(id, path)
    if (!entry) throw new AppError('IO', `Could not read back ${id}.md`)
    return entry
  }
}
