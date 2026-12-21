import { describe, expect, it } from 'vitest'
import {
  GUIDED_DRAFT_SCHEMA_VERSION,
  buildGuidedSpec,
  createGuidedDraft,
  effectiveStories,
  findVagueness,
  firstBlockingStep,
  GUIDED_STEPS,
  parseGuidedDraft,
  suggestGuidedPhases,
  validateGuidedDraft
} from '@shared/guided-spec'
import { parseTasks } from '@shared/tasks'
import { SUPPORTED_LANGUAGES } from '@shared/types'
import { fullDraft, minimalDraft } from './fixtures/guided-drafts'

const NOW = '2026-12-20T12:00:00Z'

describe('validateGuidedDraft', () => {
  it('accepts a draft with only the required answers', () => {
    expect(validateGuidedDraft(minimalDraft())).toEqual([])
  })

  it('reports every missing required answer on its step', () => {
    const issues = validateGuidedDraft(createGuidedDraft(NOW))
    expect(issues.map((i) => `${i.step}:${i.code}`)).toEqual([
      'identity:titleRequired',
      'identity:slugInvalid',
      'problem:problemRequired',
      'problem:goalRequired',
      'scope:scopeInRequired',
      'stories:storyRequired',
      'tasks:taskRequired'
    ])
    expect(firstBlockingStep(issues)).toBe(0)
  })

  it('flags incomplete stories and criteria but ignores blank rows', () => {
    const draft = minimalDraft({
      stories: [
        { id: 'a', role: 'user', want: '', benefit: 'x', criteria: [] },
        { id: 'b', role: '', want: '', benefit: '', criteria: [{ id: 'c', kind: 'when', condition: '', behavior: '' }] },
        { id: 'd', role: 'r', want: 'w', benefit: 'b', criteria: [{ id: 'e', kind: 'if', condition: 'c', behavior: '' }] }
      ]
    })
    expect(validateGuidedDraft(draft)).toEqual([
      { step: 'stories', code: 'storyIncomplete', story: 0 },
      { step: 'criteria', code: 'criterionRequired', story: 0 },
      { step: 'criteria', code: 'criterionIncomplete', story: 1, criterion: 0 }
    ])
    expect(GUIDED_STEPS[firstBlockingStep(validateGuidedDraft(draft))]).toBe('stories')
  })

  it('checks the slug against existing and reserved names', () => {
    expect(validateGuidedDraft(minimalDraft(), ['Password-Reset'])).toEqual([
      { step: 'identity', code: 'slugInvalid', slugError: 'exists' }
    ])
    expect(validateGuidedDraft(minimalDraft({ slug: 'con' }))[0].slugError).toBe('reserved')
    expect(validateGuidedDraft(minimalDraft({ slug: 'Bad Slug' }))[0].slugError).toBe('invalidChars')
  })

  it('returns the review step as first blocking step when nothing blocks', () => {
    expect(GUIDED_STEPS[firstBlockingStep([])]).toBe('review')
  })
})

describe('parseGuidedDraft', () => {
  it('round-trips a valid draft unchanged', () => {
    const draft = fullDraft()
    const parsed = parseGuidedDraft(JSON.parse(JSON.stringify(draft)))
    expect(parsed).toEqual({ ok: true, draft })
  })

  it('coerces wrong types and caps sizes', () => {
    const parsed = parseGuidedDraft({
      schemaVersion: GUIDED_DRAFT_SCHEMA_VERSION,
      id: 'abcdef0123456789',
      title: 'x'.repeat(500),
      step: 99,
      scopeIn: 'not-an-array',
      stories: [{ role: 3, criteria: [{ kind: 'weird', condition: 'c' }] }],
      phases: null
    })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.draft.title).toHaveLength(200)
    expect(parsed.draft.step).toBe(GUIDED_STEPS.length - 1)
    expect(parsed.draft.scopeIn).toEqual([])
    expect(parsed.draft.stories[0].role).toBe('')
    expect(parsed.draft.stories[0].criteria[0]).toMatchObject({ kind: 'when', condition: 'c', behavior: '' })
    expect(parsed.draft.stories[0].id).toMatch(/^[a-z0-9]+$/)
    expect(parsed.draft.phases).toEqual([])
  })

  it('rejects garbage, bad ids and unknown schema versions with a clear error', () => {
    expect(parseGuidedDraft(null)).toEqual({ ok: false, error: 'invalid' })
    expect(parseGuidedDraft([])).toEqual({ ok: false, error: 'invalid' })
    expect(parseGuidedDraft({ schemaVersion: 1, id: '../etc' })).toEqual({ ok: false, error: 'invalid' })
    expect(parseGuidedDraft({ id: 'abcdef0123456789' })).toEqual({ ok: false, error: 'invalid' })
    expect(parseGuidedDraft({ schemaVersion: 0, id: 'abcdef0123456789' })).toEqual({ ok: false, error: 'unsupportedVersion' })
    expect(parseGuidedDraft({ schemaVersion: 99, id: 'abcdef0123456789' })).toEqual({ ok: false, error: 'unsupportedVersion' })
  })
})

describe('findVagueness', () => {
  it('flags vague terms without a metric, accent-insensitively', () => {
    expect(findVagueness('O sistema deve ser rápido e fácil de usar', 'pt-BR')).toEqual([
      { code: 'vague', term: 'rápido', category: 'speed' },
      { code: 'vague', term: 'fácil', category: 'ease' }
    ])
    expect(findVagueness('Improve the checkout', 'en')).toEqual([{ code: 'vague', term: 'Improve', category: 'improve' }])
    expect(findVagueness('Buscar produtos, preços e outros', 'pt-BR')).toEqual([{ code: 'vague', term: 'e outros', category: 'open' }])
  })

  it('accepts measurable wording but still flags open lists', () => {
    expect(findVagueness('Responder rápido: em menos de 200 ms', 'pt-BR')).toEqual([])
    expect(findVagueness('Exportar CSV, PDF, etc.', 'pt-BR')).toEqual([{ code: 'vague', term: 'etc', category: 'open' }])
  })

  it('reports answers that are too short and ignores empty ones', () => {
    expect(findVagueness('Bug', 'en', 20)).toEqual([{ code: 'tooShort', min: 20 }])
    expect(findVagueness('   ', 'en', 20)).toEqual([])
  })

  it('matches whole words only', () => {
    expect(findVagueness('Breakfast menu', 'en')).toEqual([])
    expect(findVagueness('Somewhere over there', 'en')).toEqual([])
  })
})

describe('buildGuidedSpec', () => {
  it.each(SUPPORTED_LANGUAGES)('generates the three files from a complete draft (%s)', (language) => {
    const bodies = buildGuidedSpec(fullDraft(), language)
    expect(bodies).toMatchSnapshot()
    const tasks = parseTasks(bodies.tasks)
    expect(tasks.map((t) => t.text)).toEqual(['Token service', 'Tests for AC-1 and AC-2'])
  })

  it('uses only the answers and numbers stories and criteria', () => {
    const { requirements, design, tasks } = buildGuidedSpec(fullDraft(), 'en')
    expect(requirements).toContain('- **US-2** — **As a** security officer, **I want** tokens to be single use, **so that** leaked links are useless.')
    expect(requirements).toContain('- **AC-2** (US-2) IF a token was already used THEN the system SHALL reject it with an error message.')
    expect(requirements).not.toContain('US-3')
    expect(requirements).not.toContain('AC-3')
    expect(requirements).toContain('- **Accessibility:** To be defined.')
    expect(design).toContain('POST /password-reset\n\nPOST /password-reset/confirm')
    expect(design).toContain('- Every acceptance criterion (AC-1, AC-2) is covered by at least one automated test.')
    expect(tasks).toContain('## Phase 2\n\n- [ ] Tests for AC-1 and AC-2')
    expect(tasks).not.toContain('Empty')
  })

  it.each(SUPPORTED_LANGUAGES)('marks skipped sections explicitly and never emits template placeholders (%s)', (language) => {
    const bodies = buildGuidedSpec(minimalDraft(), language)
    const all = Object.values(bodies).join('\n')
    expect(all).toContain('> [!NOTE]')
    expect(all).not.toMatch(/<(role|papel|rol|event|evento|capability|capacidade|capacidad|behavior|comportamento|comportamiento)>/)
    expect(all).not.toMatch(/\{\{?\w+\}?\}/)
    expect(all).not.toMatch(/^-\s*$/m)
    expect(parseTasks(bodies.tasks)).toHaveLength(1)
  })

  it('keeps Markdown structure intact for answers with special characters', () => {
    const draft = minimalDraft({
      title: 'Title: with "quotes" # and ---',
      problem: '# Not a heading\n---\n> not a quote\n- [ ] not a task\n```\nkey: value',
      scopeIn: ['# heading?', '---', '1. numbered'],
      phases: [{ id: 'p', title: '## Sneaky', tasks: [{ id: 't', text: '- [ ] nested?' }] }]
    })
    const { requirements, tasks } = buildGuidedSpec(draft, 'en')
    const headings = requirements.split('\n').filter((l) => /^#{1,6}\s/.test(l))
    expect(headings).toEqual([
      '# Title: with "quotes" # and --- — Requirements',
      '## Overview',
      '## Scope',
      '## User stories',
      '## Acceptance criteria',
      '## Non-functional requirements',
      '## Out of scope'
    ])
    expect(requirements).toContain('\\# Not a heading\n\n\\---\n\n\\> not a quote\n\n- [ ] not a task\n\n\\```\n\nkey: value')
    expect(requirements).toContain('- \\# heading?\n- \\---\n- 1\\. numbered')
    expect(parseTasks(tasks)).toHaveLength(1)
    expect(tasks).toContain('## Sneaky')
  })
})

describe('suggestGuidedPhases', () => {
  it('derives one implement task per story and one test task per criterion', () => {
    const phases = suggestGuidedPhases(fullDraft(), 'pt-BR')
    expect(phases.map((p) => p.title)).toEqual(['Fase 1 — Implementação', 'Fase 2 — Qualidade'])
    expect(phases[0].tasks.map((t) => t.text)).toEqual([
      'Implementar US-1: to reset my password by e-mail',
      'Implementar US-2: tokens to be single use'
    ])
    expect(phases[1].tasks.map((t) => t.text)).toEqual([
      'Testar AC-1: QUANDO the user requests a reset ENTÃO o sistema DEVE send a link valid for 30 minutes.',
      'Testar AC-2: SE a token was already used ENTÃO o sistema DEVE reject it with an error message.'
    ])
  })

  it('suggests nothing without stories', () => {
    expect(suggestGuidedPhases(createGuidedDraft(NOW), 'en')).toEqual([])
    expect(effectiveStories(createGuidedDraft(NOW))).toEqual([])
  })
})
