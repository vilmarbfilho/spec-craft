import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PromptLibraryService, type PromptLibraryContext } from '../src/main/prompt-library-service'

let root: string
let ctx: PromptLibraryContext
let service: PromptLibraryService

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'speccraft-prompts-'))
  ctx = { settings: { location: 'specs', customDir: null }, projectRoot: null }
  service = new PromptLibraryService(() => ctx)
})
afterEach(async () => {
  await chmod(root, 0o755).catch(() => undefined)
  await rm(root, { recursive: true, force: true })
})

const input = { title: 'Review PR', body: 'Review this diff: ---\n# x', tags: ['QA', 'qa', 'Code Review'] }

describe('PromptLibraryService — specs mode', () => {
  it('reports why the library is unavailable', async () => {
    expect((await service.location()).status).toBe('NO_PROJECT')
    await expect(service.create(input)).rejects.toMatchObject({ code: 'NO_PROJECT' })
    ctx.projectRoot = root
    expect((await service.location()).status).toBe('SPECS_MISSING')
    expect((await service.list()).prompts).toEqual([])
    await expect(service.create(input)).rejects.toMatchObject({ code: 'SPECS_MISSING' })
  })

  it('creates specs/.prompts on demand and runs the CRUD cycle', async () => {
    ctx.projectRoot = root
    await mkdir(join(root, 'specs'))
    expect(await service.list()).toMatchObject({ location: { status: 'ok' }, prompts: [] })

    const created = await service.create(input)
    expect(created.id).toMatch(/^[a-f0-9]{16}$/)
    expect(created.tags).toEqual(['qa', 'code-review'])
    const file = join(root, 'specs/.prompts', `${created.id}.md`)
    expect(await readFile(file, 'utf8')).toContain('title: Review PR')

    const { prompts } = await service.list()
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toEqual(created)
    expect(await service.get(created.id)).toEqual(created)

    await new Promise((r) => setTimeout(r, 15))
    const updated = await service.update({ ...input, id: created.id, title: 'Review PR v2', expectedMtimeMs: created.mtimeMs })
    expect(updated.title).toBe('Review PR v2')
    expect(updated.createdAt).toBe(created.createdAt)

    await service.delete(created.id)
    expect((await service.list()).prompts).toEqual([])
    await expect(service.delete(created.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('detects conflicts with external edits and allows forcing', async () => {
    ctx.projectRoot = root
    await mkdir(join(root, 'specs'))
    const created = await service.create(input)
    await new Promise((r) => setTimeout(r, 20))
    const file = join(root, 'specs/.prompts', `${created.id}.md`)
    await writeFile(file, (await readFile(file, 'utf8')).replace('# x', '# edited elsewhere'))

    await expect(
      service.update({ ...input, id: created.id, body: 'mine', expectedMtimeMs: created.mtimeMs })
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    const forced = await service.update({ ...input, id: created.id, body: 'mine', expectedMtimeMs: created.mtimeMs, force: true })
    expect(forced.body).toBe('mine')
    // Unchanged content with a stale mtime is not a conflict.
    await service.update({ ...input, id: created.id, body: 'mine', expectedMtimeMs: 1 })
  })

  it('rejects invalid ids and input', async () => {
    ctx.projectRoot = root
    await mkdir(join(root, 'specs'))
    await expect(service.get('../../etc/passwd')).rejects.toMatchObject({ code: 'INVALID_PROMPT' })
    await expect(service.delete('ABC')).rejects.toMatchObject({ code: 'INVALID_PROMPT' })
    await expect(service.create({ title: '', body: 'x', tags: [] })).rejects.toMatchObject({ code: 'INVALID_PROMPT' })
    await expect(
      service.update({ ...input, id: '0123456789abcdef', expectedMtimeMs: 0 })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('skips broken and foreign files without deleting them', async () => {
    ctx.projectRoot = root
    const dir = join(root, 'specs/.prompts')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, '0123456789abcdef.md'), '---\ntitle: [broken\n---\nbody')
    await writeFile(join(dir, 'README.md'), '# notes')
    await writeFile(join(dir, 'aaaaaaaaaaaaaaaa.md'), '---\ntitle: Hand made\n---\nHello')
    const { prompts, skipped } = await service.list()
    expect(prompts.map((p) => p.title)).toEqual(['Hand made'])
    expect(skipped).toBe(2)
    expect(await readdir(dir)).toHaveLength(3)
  })
})

describe('PromptLibraryService — custom mode', () => {
  it('requires a configured, existing folder and never creates it', async () => {
    ctx.settings = { location: 'custom', customDir: null }
    expect((await service.location()).status).toBe('NO_CUSTOM_DIR')
    await expect(service.create(input)).rejects.toMatchObject({ code: 'PROMPT_DIR_MISSING' })

    const missing = join(root, 'missing')
    ctx.settings = { location: 'custom', customDir: missing }
    expect(await service.location()).toEqual({ mode: 'custom', dir: missing, status: 'PROMPT_DIR_MISSING' })
    await expect(service.create(input)).rejects.toMatchObject({ code: 'PROMPT_DIR_MISSING' })
    await expect(readdir(missing)).rejects.toBeTruthy()
  })

  it('works without an open project and switches folders cleanly', async () => {
    const a = join(root, 'a')
    const b = join(root, 'b')
    await mkdir(a)
    await mkdir(b)
    ctx.settings = { location: 'custom', customDir: a }
    const created = await service.create(input)
    expect((await service.list()).prompts).toHaveLength(1)

    ctx.settings = { location: 'custom', customDir: b }
    expect((await service.list()).prompts).toHaveLength(0)
    await expect(service.get(created.id)).rejects.toBeTruthy()

    ctx.settings = { location: 'custom', customDir: a }
    expect((await service.list()).prompts[0].id).toBe(created.id)
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('reports an unwritable folder', async () => {
    const dir = join(root, 'ro')
    await mkdir(dir)
    await chmod(dir, 0o555)
    ctx.settings = { location: 'custom', customDir: dir }
    expect((await service.location()).status).toBe('PROMPT_DIR_UNWRITABLE')
    await expect(service.create(input)).rejects.toMatchObject({ code: 'PROMPT_DIR_UNWRITABLE' })
    await chmod(dir, 0o755)
  })
})
