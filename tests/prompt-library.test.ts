import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import {
  collectTags,
  normalizeTag,
  normalizeTags,
  parsePromptFile,
  parseTagInput,
  resolvePromptDir,
  sanitizePromptLibrarySettings,
  searchPrompts,
  serializePrompt,
  validatePromptInput
} from '@shared/prompt-library'
import type { PromptEntry } from '@shared/types'

const ID = '0123456789abcdef'

describe('tags', () => {
  it('normalizes variants to one canonical tag', () => {
    expect(normalizeTag(' QA ')).toBe('qa')
    expect(normalizeTag('qa,')).toBe('qa')
    expect(normalizeTag('#Code  Review')).toBe('code-review')
    expect(normalizeTag('--a--b--')).toBe('a-b')
    expect(normalizeTag('   ')).toBe('')
    expect(normalizeTag('Café'.normalize('NFD'))).toBe('café'.normalize('NFC'))
    expect(normalizeTag('x'.repeat(80))).toHaveLength(40)
  })

  it('dedupes preserving order and caps the count', () => {
    expect(normalizeTags(['QA', ' qa ', 'qa,', 'Docs', 3, ''])).toEqual(['qa', 'docs'])
    expect(normalizeTags(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(20)
    expect(parseTagInput('qa, review docs,,QA')).toEqual(['qa', 'review-docs'])
  })
})

describe('validatePromptInput', () => {
  it('trims and normalizes the input', () => {
    const r = validatePromptInput({ title: '  My   prompt ', body: '\n\nHello\r\nworld  \n\n', tags: ['A', 'a'], description: '  ' })
    expect(r).toEqual({ ok: true, value: { title: 'My prompt', body: 'Hello\nworld', tags: ['a'] } })
  })

  it('rejects missing or oversized fields', () => {
    expect(validatePromptInput({ title: ' ', body: 'x', tags: [] })).toEqual({ ok: false, error: 'titleRequired' })
    expect(validatePromptInput({ title: 't', body: ' \n ', tags: [] })).toEqual({ ok: false, error: 'bodyRequired' })
    expect(validatePromptInput({ title: 'x'.repeat(201), body: 'b', tags: [] })).toMatchObject({ error: 'titleTooLong' })
    expect(validatePromptInput({ title: 't', body: 'b'.repeat(200_001), tags: [] })).toMatchObject({ error: 'bodyTooLong' })
  })
})

describe('serialization', () => {
  it('round-trips special characters, emoji and YAML-looking content', () => {
    const meta = {
      id: ID,
      title: 'Review: "PR" #1 — 🚀',
      tags: ['qa', 'código'],
      description: 'key: value # not a comment',
      createdAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-02T10:00:00Z'
    }
    const body = 'Line with: colon\n\n---\n\n# Heading\n\n```yaml\na: 1\n```'
    const raw = serializePrompt(meta, body)
    const parsed = parsePromptFile(ID, raw, 1000)
    expect(parsed).toEqual({ ...meta, body, mtimeMs: 1000 })
  })

  it('preserves unknown keys and removes a cleared description', () => {
    const original = 'id: 0123456789abcdef\ntitle: Old\n# custom comment\nauthor: me\ndescription: old'
    const raw = serializePrompt(
      { id: ID, title: 'New', tags: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z' },
      'Body',
      original
    )
    expect(raw).toContain('author: me')
    expect(raw).toContain('# custom comment')
    expect(raw).not.toContain('description')
    expect(parsePromptFile(ID, raw, 1)?.title).toBe('New')
  })

  it('ignores broken or foreign files', () => {
    expect(parsePromptFile(ID, 'no frontmatter', 1)).toBeNull()
    expect(parsePromptFile(ID, '---\ntitle: [unclosed\n---\nbody', 1)).toBeNull()
    expect(parsePromptFile(ID, '---\ntags: [a]\n---\nbody', 1)).toBeNull()
    expect(parsePromptFile(ID, '---\nid: ffffffffffffffff\ntitle: x\n---\nbody', 1)).toBeNull()
  })

  it('accepts hand-written files with minimal metadata', () => {
    const entry = parsePromptFile(ID, '---\ntitle: Hand made\ntags: QA, Docs\n---\nHi\n', Date.UTC(2026, 0, 1))
    expect(entry).toMatchObject({ title: 'Hand made', tags: ['qa', 'docs'], body: 'Hi', updatedAt: '2026-01-01T00:00:00Z' })
  })
})

describe('settings and directory resolution', () => {
  it('sanitizes persisted settings', () => {
    expect(sanitizePromptLibrarySettings(undefined)).toEqual({ location: 'specs', customDir: null })
    expect(sanitizePromptLibrarySettings({ location: 'weird', customDir: 'relative/dir' })).toEqual({ location: 'specs', customDir: null })
    expect(sanitizePromptLibrarySettings({ location: 'custom', customDir: '/abs/dir' })).toEqual({ location: 'custom', customDir: '/abs/dir' })
    expect(sanitizePromptLibrarySettings({ location: 'custom', customDir: 'C:\\Prompts' }).customDir).toBe('C:\\Prompts')
  })

  it('resolves the folder for each mode', () => {
    const ctx = { projectRoot: '/repo', specsExists: true, join }
    expect(resolvePromptDir({ location: 'specs', customDir: '/x' }, ctx)).toEqual({ dir: join('/repo', 'specs', '.prompts') })
    expect(resolvePromptDir({ location: 'specs', customDir: null }, { ...ctx, projectRoot: null })).toEqual({ error: 'NO_PROJECT' })
    expect(resolvePromptDir({ location: 'specs', customDir: null }, { ...ctx, specsExists: false })).toEqual({ error: 'SPECS_MISSING' })
    expect(resolvePromptDir({ location: 'custom', customDir: null }, ctx)).toEqual({ error: 'NO_CUSTOM_DIR' })
    expect(resolvePromptDir({ location: 'custom', customDir: '/lib' }, { ...ctx, projectRoot: null })).toEqual({ dir: '/lib' })
  })
})

describe('search', () => {
  const p = (title: string, body: string, tags: string[], description?: string): PromptEntry => ({
    id: ID, title, body, tags, description, createdAt: '', updatedAt: '', mtimeMs: 0
  })
  const list = [
    p('Refatorar código', 'Melhore a legibilidade', ['refactor', 'qa']),
    p('Write tests', 'Cover the edge cases of the função', ['qa']),
    p('Commit message', 'Summarize the diff', ['git'], 'Conventional commits')
  ]

  it('matches case- and accent-insensitively across fields', () => {
    expect(searchPrompts(list, { query: 'CODIGO' }).map((x) => x.title)).toEqual(['Refatorar código'])
    expect(searchPrompts(list, { query: 'funcao' }).map((x) => x.title)).toEqual(['Write tests'])
    expect(searchPrompts(list, { query: 'conventional' })).toHaveLength(1)
    expect(searchPrompts(list, { query: 'git' })).toHaveLength(1)
    expect(searchPrompts(list, { query: '' })).toHaveLength(3)
  })

  it('requires every term and ranks title matches first', () => {
    expect(searchPrompts(list, { query: 'tests edge' })).toHaveLength(1)
    expect(searchPrompts(list, { query: 'tests nothing' })).toHaveLength(0)
    const ranked = [p('Other', 'about commit', []), p('Commit helper', 'x', [])]
    expect(searchPrompts(ranked, { query: 'commit' }).map((x) => x.title)).toEqual(['Commit helper', 'Other'])
  })

  it('filters by tags with AND logic', () => {
    expect(searchPrompts(list, { tags: ['qa'] })).toHaveLength(2)
    expect(searchPrompts(list, { tags: ['qa', 'refactor'] })).toHaveLength(1)
    expect(searchPrompts(list, { tags: ['QA '], query: 'tests' })).toHaveLength(1)
  })

  it('counts tags', () => {
    expect(collectTags(list)).toEqual([
      { tag: 'qa', count: 2 },
      { tag: 'git', count: 1 },
      { tag: 'refactor', count: 1 }
    ])
  })
})
