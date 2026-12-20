import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseFrontmatter } from '@shared/frontmatter'
import { createGuidedDraft } from '@shared/guided-spec'
import { parseTasks } from '@shared/tasks'
import { DraftService } from '../src/main/draft-service'
import { SpecService } from '../src/main/spec-service'
import { fullDraft, minimalDraft, NOW } from './fixtures/guided-drafts'

let root: string
let service: SpecService
let drafts: DraftService

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'speccraft-guided-'))
  service = new SpecService()
  await service.open(root)
  drafts = new DraftService(() => service.projectRoot)
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const draftsDir = (): string => join(root, 'specs', '.drafts')

describe('DraftService', () => {
  it('requires an open project with a specs/ folder', async () => {
    await expect(new DraftService(() => null).list()).rejects.toMatchObject({ code: 'NO_PROJECT' })
    await expect(drafts.list()).rejects.toMatchObject({ code: 'SPECS_MISSING' })
  })

  it('saves, lists and reads back an identical draft (also from a fresh service)', async () => {
    await service.initSpecs()
    expect(await drafts.list()).toEqual({ drafts: [], skipped: 0 })
    const draft = fullDraft()
    const saved = await drafts.save({ draft, expectedMtimeMs: null })
    expect(saved.draft).toEqual({ ...draft, updatedAt: saved.draft.updatedAt })

    const fresh = new DraftService(() => root)
    const read = await fresh.get(draft.id)
    expect(read).toEqual(saved)
    const list = await fresh.list()
    expect(list.drafts).toEqual([
      { id: draft.id, title: draft.title, slug: draft.slug, step: draft.step, updatedAt: saved.draft.updatedAt, mtimeMs: saved.mtimeMs }
    ])
    // Drafts never show up as spec modules.
    expect((await service.getState()).specs).toEqual([])
  })

  it('detects drafts edited outside the app and lets the user force a save', async () => {
    await service.initSpecs()
    const draft = minimalDraft()
    const first = await drafts.save({ draft, expectedMtimeMs: null })
    await expect(drafts.save({ draft, expectedMtimeMs: null })).rejects.toMatchObject({ code: 'CONFLICT' })

    const path = join(draftsDir(), `${draft.id}.json`)
    const future = new Date(Date.now() + 60_000)
    await utimes(path, future, future)
    await expect(drafts.save({ draft, expectedMtimeMs: first.mtimeMs })).rejects.toMatchObject({ code: 'CONFLICT' })
    const forced = await drafts.save({ draft: { ...draft, title: 'Mine' }, expectedMtimeMs: first.mtimeMs, force: true })
    expect((await drafts.get(draft.id)).draft.title).toBe('Mine')
    await expect(drafts.save({ draft, expectedMtimeMs: forced.mtimeMs })).resolves.toBeTruthy()
  })

  it('skips corrupted or foreign files without deleting them', async () => {
    await service.initSpecs()
    await mkdir(draftsDir(), { recursive: true })
    await writeFile(join(draftsDir(), 'abcdef0123456789.json'), '{ not json')
    await writeFile(join(draftsDir(), '0123456789abcdef.json'), JSON.stringify({ schemaVersion: 99, id: '0123456789abcdef' }))
    await writeFile(join(draftsDir(), 'notes.json'), '{}')
    await writeFile(join(draftsDir(), 'readme.txt'), 'hi')
    await drafts.save({ draft: minimalDraft(), expectedMtimeMs: null })

    const list = await drafts.list()
    expect(list.drafts).toHaveLength(1)
    expect(list.skipped).toBe(3)
    await expect(drafts.get('abcdef0123456789')).rejects.toMatchObject({ code: 'INVALID_DRAFT', message: 'invalid' })
    await expect(drafts.get('0123456789abcdef')).rejects.toMatchObject({ code: 'INVALID_DRAFT', message: 'unsupportedVersion' })
    expect((await readdir(draftsDir())).sort()).toHaveLength(5)
  })

  it('rejects invalid ids and payloads (path traversal included)', async () => {
    await service.initSpecs()
    await expect(drafts.get('../../etc/passwd')).rejects.toMatchObject({ code: 'INVALID_DRAFT' })
    await expect(drafts.delete('..')).rejects.toMatchObject({ code: 'INVALID_DRAFT' })
    await expect(
      drafts.save({ draft: { ...minimalDraft(), id: '../x' }, expectedMtimeMs: null })
    ).rejects.toMatchObject({ code: 'INVALID_DRAFT' })
    await expect(drafts.get('abcdef0123456789')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('deletes drafts', async () => {
    await service.initSpecs()
    const { draft } = await drafts.save({ draft: minimalDraft(), expectedMtimeMs: null })
    await drafts.delete(draft.id)
    expect((await drafts.list()).drafts).toEqual([])
    await drafts.deleteQuietly('nope')
  })
})

describe('SpecService.createGuidedSpec', () => {
  it('creates the module from the answers with valid frontmatter and countable tasks', async () => {
    await service.initSpecs()
    const summary = await service.createGuidedSpec({ draft: fullDraft(), language: 'pt-BR' })
    expect(summary).toMatchObject({
      slug: 'password-reset',
      title: 'Password reset',
      status: 'draft',
      files: { requirements: true, design: true, tasks: true },
      progress: { done: 0, total: 2 }
    })
    for (const kind of ['requirements', 'design', 'tasks']) {
      const raw = await readFile(join(root, 'specs', 'password-reset', `${kind}.md`), 'utf8')
      const { data, body } = parseFrontmatter(raw)
      expect(data).toMatchObject({ module: 'password-reset', title: 'Password reset', status: 'draft', version: '1.0.0' })
      if (kind === 'tasks') expect(parseTasks(body).length).toBeGreaterThan(0)
      if (kind === 'requirements') expect(body).toContain('## Critérios de aceite')
    }
  })

  it('keeps YAML-sensitive titles safe in the frontmatter', async () => {
    await service.initSpecs()
    const title = 'Auth: login --- "quoted" # hash'
    await service.createGuidedSpec({ draft: minimalDraft({ title }), language: 'en' })
    const raw = await readFile(join(root, 'specs', 'password-reset', 'requirements.md'), 'utf8')
    expect(parseFrontmatter(raw).data?.title).toBe(title)
    expect((await service.getState()).specs[0].title).toBe(title)
  })

  it('refuses incomplete drafts, invalid or existing slugs and missing specs/', async () => {
    await expect(service.createGuidedSpec({ draft: minimalDraft(), language: 'en' })).rejects.toMatchObject({
      code: 'SPECS_MISSING'
    })
    await service.initSpecs()
    await expect(
      service.createGuidedSpec({ draft: createGuidedDraft(NOW), language: 'en' })
    ).rejects.toMatchObject({ code: 'INVALID_SLUG' })
    await expect(
      service.createGuidedSpec({ draft: minimalDraft({ problem: ' ', phases: [] }), language: 'en' })
    ).rejects.toMatchObject({ code: 'INVALID_DRAFT', message: 'problem:problemRequired, tasks:taskRequired' })
    await expect(
      service.createGuidedSpec({ draft: minimalDraft({ slug: '.drafts' }), language: 'en' })
    ).rejects.toMatchObject({ code: 'INVALID_SLUG' })
    await expect(
      service.createGuidedSpec({ draft: { schemaVersion: 7 } as never, language: 'en' })
    ).rejects.toMatchObject({ code: 'INVALID_DRAFT' })

    await service.createGuidedSpec({ draft: minimalDraft(), language: 'en' })
    await expect(service.createGuidedSpec({ draft: minimalDraft(), language: 'en' })).rejects.toMatchObject({
      code: 'MODULE_EXISTS'
    })
    expect((await service.getState()).specs).toHaveLength(1)
  })

  it('leaves the template-based creation untouched', async () => {
    await service.initSpecs()
    await service.createSpec({
      slug: 'auth',
      title: 'Auth',
      templateId: 'builtin:standard',
      requirements: ['Login'],
      language: 'en'
    })
    const body = parseFrontmatter(await readFile(join(root, 'specs', 'auth', 'requirements.md'), 'utf8')).body
    expect(body).toContain('## Initial requirements\n- Login')
    expect(body).toContain('**As a** <role>')
  })
})
