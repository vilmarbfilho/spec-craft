import { isMap, parseDocument } from 'yaml'
import { composeDocument, parseFrontmatter } from './frontmatter'
import {
  PROMPTS_DIR,
  SPECS_DIR,
  type PromptEntry,
  type PromptInput,
  type PromptLibrarySettings,
  type PromptLocationStatus
} from './types'

/**
 * Pure domain logic of the prompt library: validation, tag normalization,
 * (de)serialization, directory resolution and search. Shared by main and renderer.
 */

export const PROMPT_LIMITS = {
  title: 200,
  description: 1000,
  /** Body limit in characters (~200 KB of text). */
  body: 200_000,
  tag: 40,
  tags: 20
} as const

/** Ids are random lowercase hex strings; they double as file names. */
export const PROMPT_ID_RE = /^[a-f0-9]{16,32}$/

export const DEFAULT_PROMPT_LIBRARY: PromptLibrarySettings = { location: 'specs', customDir: null }

export function isValidPromptId(id: unknown): id is string {
  return typeof id === 'string' && PROMPT_ID_RE.test(id)
}

// ------------------------------------------------------------------- tags

/** `" QA Tests, "` → `"qa-tests"`. Returns an empty string when nothing usable is left. */
export function normalizeTag(raw: string): string {
  return raw
    .normalize('NFC')
    .toLowerCase()
    .replace(/[,#]/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, PROMPT_LIMITS.tag)
    .replace(/-+$/, '')
}

/** Normalizes, drops empties, de-duplicates (keeping first occurrence order) and caps the count. */
export function normalizeTags(raw: readonly unknown[]): string[] {
  const out: string[] = []
  for (const value of raw) {
    if (typeof value !== 'string') continue
    const tag = normalizeTag(value)
    if (tag && !out.includes(tag)) out.push(tag)
    if (out.length >= PROMPT_LIMITS.tags) break
  }
  return out
}

/** Splits free text typed in a tag field (`"qa, review  docs"` → three tags). */
export function parseTagInput(text: string): string[] {
  return normalizeTags(text.split(','))
}

// ------------------------------------------------------------- validation

export type PromptValidationError =
  | 'titleRequired'
  | 'titleTooLong'
  | 'bodyRequired'
  | 'bodyTooLong'
  | 'descriptionTooLong'

/** The body exactly as it will be stored (matches `composeDocument`'s normalization). */
export function normalizeBody(body: string): string {
  return body.replace(/\r\n?/g, '\n').replace(/^\s*\n/, '').trimEnd()
}

export function validatePromptInput(
  input: PromptInput
): { ok: true; value: PromptInput } | { ok: false; error: PromptValidationError } {
  const title = typeof input?.title === 'string' ? input.title.trim().replace(/\s+/g, ' ') : ''
  const body = typeof input?.body === 'string' ? normalizeBody(input.body) : ''
  const description =
    typeof input?.description === 'string' ? input.description.trim().replace(/\s+/g, ' ') : ''
  if (!title) return { ok: false, error: 'titleRequired' }
  if (title.length > PROMPT_LIMITS.title) return { ok: false, error: 'titleTooLong' }
  if (!body.trim()) return { ok: false, error: 'bodyRequired' }
  if (body.length > PROMPT_LIMITS.body) return { ok: false, error: 'bodyTooLong' }
  if (description.length > PROMPT_LIMITS.description) return { ok: false, error: 'descriptionTooLong' }
  return {
    ok: true,
    value: {
      title,
      body,
      tags: normalizeTags(Array.isArray(input.tags) ? input.tags : []),
      ...(description ? { description } : {})
    }
  }
}

// ---------------------------------------------------------- serialization

interface PromptMeta {
  id: string
  title: string
  tags: string[]
  description?: string
  createdAt: string
  updatedAt: string
}

/**
 * Serializes a prompt to Markdown with YAML frontmatter. When `originalYaml` is
 * given, unknown keys and comments added by hand are preserved.
 */
export function serializePrompt(meta: PromptMeta, body: string, originalYaml: string | null = null): string {
  const patch: Record<string, unknown> = {
    id: meta.id,
    title: meta.title,
    tags: meta.tags,
    ...(meta.description ? { description: meta.description } : {}),
    created_at: meta.createdAt,
    updated_at: meta.updatedAt
  }
  let yaml = originalYaml
  if (yaml !== null && !meta.description) {
    // Drop a description left over from a previous version.
    const doc = parseDocument(yaml)
    if (doc.errors.length === 0 && isMap(doc.contents) && doc.has('description')) {
      doc.delete('description')
      yaml = doc.toString({ lineWidth: 0 })
    }
  }
  return composeDocument(yaml, patch, body)
}

const asString = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)
const asDate = (v: unknown): string | null =>
  v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString().replace(/\.\d{3}Z$/, 'Z') : asString(v)

/**
 * Parses a prompt file. Returns null when it is not a usable prompt (no or
 * broken frontmatter, missing title, id mismatch with the file name).
 */
export function parsePromptFile(id: string, raw: string, mtimeMs: number): PromptEntry | null {
  const { data, body } = parseFrontmatter(raw)
  if (!data) return null
  const title = asString(data.title)
  if (!title) return null
  if (data.id !== undefined && data.id !== id) return null
  const fallbackDate = new Date(mtimeMs).toISOString().replace(/\.\d{3}Z$/, 'Z')
  const updatedAt = asDate(data.updated_at) ?? fallbackDate
  const description = asString(data.description)
  return {
    id,
    title: title.trim(),
    body: normalizeBody(body),
    tags: normalizeTags(Array.isArray(data.tags) ? data.tags : typeof data.tags === 'string' ? data.tags.split(',') : []),
    ...(description ? { description: description.trim() } : {}),
    createdAt: asDate(data.created_at) ?? updatedAt,
    updatedAt,
    mtimeMs
  }
}

// ------------------------------------------------------------ settings

const ABSOLUTE_PATH_RE = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/

export function isAbsolutePath(p: string): boolean {
  return ABSOLUTE_PATH_RE.test(p)
}

/** Validates the persisted `promptLibrary` settings, falling back to safe defaults. */
export function sanitizePromptLibrarySettings(raw: unknown): PromptLibrarySettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PROMPT_LIBRARY }
  const value = raw as Partial<PromptLibrarySettings>
  const location = value.location === 'custom' ? 'custom' : 'specs'
  const customDir =
    typeof value.customDir === 'string' && value.customDir.trim() !== '' && isAbsolutePath(value.customDir.trim())
      ? value.customDir.trim()
      : null
  return { location, customDir }
}

// --------------------------------------------------------- dir resolution

export interface PromptDirContext {
  projectRoot: string | null
  specsExists: boolean
  /** Path joiner of the host platform (node's `path.join` in the main process). */
  join: (...parts: string[]) => string
}

/** Resolves which folder holds the library. Disk checks (exists/writable) are done by the caller. */
export function resolvePromptDir(
  settings: PromptLibrarySettings,
  ctx: PromptDirContext
): { dir: string } | { error: Exclude<PromptLocationStatus, 'ok' | 'PROMPT_DIR_MISSING' | 'PROMPT_DIR_UNWRITABLE'> } {
  if (settings.location === 'custom') {
    return settings.customDir ? { dir: settings.customDir } : { error: 'NO_CUSTOM_DIR' }
  }
  if (!ctx.projectRoot) return { error: 'NO_PROJECT' }
  if (!ctx.specsExists) return { error: 'SPECS_MISSING' }
  return { dir: ctx.join(ctx.projectRoot, SPECS_DIR, PROMPTS_DIR) }
}

// ----------------------------------------------------------------- search

/** Lowercase, accent-insensitive form used for matching. */
export function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

export interface PromptQuery {
  query?: string
  /** Every tag must be present (AND). */
  tags?: readonly string[]
}

/**
 * Filters prompts by free text (every term must match title, description,
 * body or tags) and by tags. Title matches are ranked first; order is otherwise stable.
 */
export function searchPrompts<T extends Pick<PromptEntry, 'title' | 'body' | 'tags' | 'description'>>(
  list: readonly T[],
  { query = '', tags = [] }: PromptQuery
): T[] {
  const terms = foldText(query).split(/\s+/).filter(Boolean)
  const required = normalizeTags(tags)
  const titleHits: T[] = []
  const otherHits: T[] = []
  for (const prompt of list) {
    if (!required.every((t) => prompt.tags.includes(t))) continue
    if (terms.length === 0) {
      titleHits.push(prompt)
      continue
    }
    const title = foldText(prompt.title)
    const haystack = `${title}\n${foldText(prompt.description ?? '')}\n${foldText(prompt.tags.join(' '))}\n${foldText(prompt.body)}`
    if (!terms.every((t) => haystack.includes(t))) continue
    if (terms.every((t) => title.includes(t))) titleHits.push(prompt)
    else otherHits.push(prompt)
  }
  return [...titleHits, ...otherHits]
}

/** Tag usage counts, most used first, then alphabetically. */
export function collectTags(list: readonly Pick<PromptEntry, 'tags'>[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const p of list) for (const t of p.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}
