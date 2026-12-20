import { validateSlug, type SlugError } from './slug'
import {
  type CriterionKind,
  type GuidedCriterion,
  type GuidedDraft,
  type GuidedPhase,
  type GuidedStory,
  type GuidedTask,
  type Language,
  type SpecFileKind
} from './types'
import { GUIDED_SPEC_STRINGS } from './guided-spec-strings'

/**
 * Pure domain logic of the guided ("assisted SDD") wizard: draft schema,
 * validation, vagueness hints and the deterministic Markdown builder.
 * Nothing here invents content: every sentence of a generated spec comes
 * from the user's answers, from fixed section headings, or is the explicit
 * "to be defined" marker.
 */

export const GUIDED_DRAFT_SCHEMA_VERSION = 1

export const GUIDED_STEPS = [
  'identity',
  'problem',
  'scope',
  'stories',
  'criteria',
  'nonFunctional',
  'architecture',
  'tasks',
  'review'
] as const
export type GuidedStepId = (typeof GUIDED_STEPS)[number]

/** Steps that can be skipped; their sections are generated with the "to be defined" marker. */
export const OPTIONAL_STEPS: readonly GuidedStepId[] = ['nonFunctional', 'architecture']

export const GUIDED_LIMITS = {
  title: 200,
  /** Multi-line answers (problem, goal, components…). */
  text: 5000,
  /** Single-line answers (list items, story parts, criteria, tasks). */
  line: 500,
  items: 100
} as const

/** Draft ids are random lowercase hex strings; they double as file names. */
export const DRAFT_ID_RE = /^[a-f0-9]{16,32}$/
const ITEM_ID_RE = /^[a-z0-9]{1,32}$/

export function isValidDraftId(id: unknown): id is string {
  return typeof id === 'string' && DRAFT_ID_RE.test(id)
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes)
  globalThis.crypto.getRandomValues(buf)
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function createDraftId(): string {
  return randomHex(8)
}

/** Short id for list items (React keys only). */
export function createItemId(): string {
  return randomHex(4)
}

// ----------------------------------------------------------------- factories

export function createCriterion(kind: CriterionKind = 'when'): GuidedCriterion {
  return { id: createItemId(), kind, condition: '', behavior: '' }
}

export function createStory(): GuidedStory {
  return { id: createItemId(), role: '', want: '', benefit: '', criteria: [createCriterion()] }
}

export function createTask(text = ''): GuidedTask {
  return { id: createItemId(), text }
}

export function createPhase(title = '', tasks: GuidedTask[] = [createTask()]): GuidedPhase {
  return { id: createItemId(), title, tasks }
}

export function createGuidedDraft(now: string): GuidedDraft {
  return {
    schemaVersion: GUIDED_DRAFT_SCHEMA_VERSION,
    id: createDraftId(),
    createdAt: now,
    updatedAt: now,
    step: 0,
    title: '',
    slug: '',
    slugTouched: false,
    problem: '',
    goal: '',
    scopeIn: [''],
    scopeOut: [''],
    stories: [createStory()],
    nonFunctional: { performance: '', security: '', accessibility: '' },
    components: '',
    interfaces: '',
    rules: [''],
    phases: []
  }
}

// ------------------------------------------------------------ normalization

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')
const itemId = (v: unknown): string => (typeof v === 'string' && ITEM_ID_RE.test(v) ? v : createItemId())
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, GUIDED_LIMITS.items) : [])
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
const lines = (v: unknown): string[] => arr(v).map((x) => str(x, GUIDED_LIMITS.line))

function normalizeCriterion(raw: unknown): GuidedCriterion {
  const c = obj(raw)
  return {
    id: itemId(c.id),
    kind: c.kind === 'if' ? 'if' : 'when',
    condition: str(c.condition, GUIDED_LIMITS.line),
    behavior: str(c.behavior, GUIDED_LIMITS.line)
  }
}

function normalizeStory(raw: unknown): GuidedStory {
  const s = obj(raw)
  return {
    id: itemId(s.id),
    role: str(s.role, GUIDED_LIMITS.line),
    want: str(s.want, GUIDED_LIMITS.line),
    benefit: str(s.benefit, GUIDED_LIMITS.line),
    criteria: arr(s.criteria).map(normalizeCriterion)
  }
}

function normalizePhase(raw: unknown): GuidedPhase {
  const p = obj(raw)
  return {
    id: itemId(p.id),
    title: str(p.title, GUIDED_LIMITS.line),
    tasks: arr(p.tasks).map((t) => {
      const task = obj(t)
      return { id: itemId(task.id), text: str(task.text, GUIDED_LIMITS.line) }
    })
  }
}

export type DraftParseError = 'invalid' | 'unsupportedVersion'

/**
 * Migrations from older schema versions, keyed by the version they upgrade
 * from. Version 1 is the first one, so the table is empty for now.
 */
const MIGRATIONS: Record<number, (raw: Record<string, unknown>) => Record<string, unknown>> = {}

/**
 * Turns untrusted data (a JSON file or an IPC payload) into a well-formed
 * draft: wrong types are coerced, lengths are capped, older schema versions
 * are migrated. Unknown or future versions are rejected, never guessed.
 */
export function parseGuidedDraft(raw: unknown): { ok: true; draft: GuidedDraft } | { ok: false; error: DraftParseError } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'invalid' }
  let data = raw as Record<string, unknown>
  let version = data.schemaVersion
  if (typeof version !== 'number' || !Number.isInteger(version)) return { ok: false, error: 'invalid' }
  if (version > GUIDED_DRAFT_SCHEMA_VERSION || version < 1) return { ok: false, error: 'unsupportedVersion' }
  while (version < GUIDED_DRAFT_SCHEMA_VERSION) {
    const migrate = MIGRATIONS[version]
    if (!migrate) return { ok: false, error: 'unsupportedVersion' }
    data = migrate(data)
    version++
  }
  if (!isValidDraftId(data.id)) return { ok: false, error: 'invalid' }

  const nf = obj(data.nonFunctional)
  const step = typeof data.step === 'number' && Number.isInteger(data.step) ? data.step : 0
  const createdAt = str(data.createdAt, 40)
  return {
    ok: true,
    draft: {
      schemaVersion: GUIDED_DRAFT_SCHEMA_VERSION,
      id: data.id,
      createdAt,
      updatedAt: str(data.updatedAt, 40) || createdAt,
      step: Math.min(Math.max(step, 0), GUIDED_STEPS.length - 1),
      title: str(data.title, GUIDED_LIMITS.title),
      slug: str(data.slug, 64),
      slugTouched: data.slugTouched === true,
      problem: str(data.problem, GUIDED_LIMITS.text),
      goal: str(data.goal, GUIDED_LIMITS.text),
      scopeIn: lines(data.scopeIn),
      scopeOut: lines(data.scopeOut),
      stories: arr(data.stories).map(normalizeStory),
      nonFunctional: {
        performance: str(nf.performance, GUIDED_LIMITS.text),
        security: str(nf.security, GUIDED_LIMITS.text),
        accessibility: str(nf.accessibility, GUIDED_LIMITS.text)
      },
      components: str(data.components, GUIDED_LIMITS.text),
      interfaces: str(data.interfaces, GUIDED_LIMITS.text),
      rules: lines(data.rules),
      phases: arr(data.phases).map(normalizePhase)
    }
  }
}

// --------------------------------------------------------- effective content

const filled = (s: string): boolean => s.trim() !== ''

/** Non-empty list items, trimmed. */
export function effectiveItems(items: readonly string[]): string[] {
  return items.map((i) => i.trim()).filter(Boolean)
}

/** A criterion row the user left completely blank (ignored everywhere). */
export const isCriterionEmpty = (c: GuidedCriterion): boolean => !filled(c.condition) && !filled(c.behavior)
/** A story card the user left completely blank (ignored everywhere). */
export const isStoryEmpty = (s: GuidedStory): boolean =>
  !filled(s.role) && !filled(s.want) && !filled(s.benefit) && s.criteria.every(isCriterionEmpty)

/** Stories and criteria the user actually wrote something in (blank rows are ignored). */
export function effectiveStories(draft: Pick<GuidedDraft, 'stories'>): GuidedStory[] {
  return draft.stories
    .filter((s) => !isStoryEmpty(s))
    .map((s) => ({ ...s, criteria: s.criteria.filter((c) => !isCriterionEmpty(c)) }))
}

export function effectivePhases(draft: Pick<GuidedDraft, 'phases'>): GuidedPhase[] {
  return draft.phases
    .map((p) => ({ ...p, tasks: p.tasks.filter((t) => filled(t.text)) }))
    .filter((p) => p.tasks.length > 0)
}

// --------------------------------------------------------------- validation

export type GuidedIssueCode =
  | 'titleRequired'
  | 'slugInvalid'
  | 'problemRequired'
  | 'goalRequired'
  | 'scopeInRequired'
  | 'storyRequired'
  | 'storyIncomplete'
  | 'criterionRequired'
  | 'criterionIncomplete'
  | 'taskRequired'

export interface GuidedIssue {
  step: GuidedStepId
  code: GuidedIssueCode
  /** Index of the story (among effective stories) the issue refers to. */
  story?: number
  /** Index of the criterion inside that story. */
  criterion?: number
  slugError?: SlugError
}

/**
 * Blocking problems only (missing required answers). Vague wording is never
 * an issue here — see `findVagueness` for non-blocking hints.
 */
export function validateGuidedDraft(draft: GuidedDraft, existingSlugs: readonly string[] = []): GuidedIssue[] {
  const issues: GuidedIssue[] = []
  if (!filled(draft.title)) issues.push({ step: 'identity', code: 'titleRequired' })
  const slugError = validateSlug(draft.slug, existingSlugs)
  if (slugError) issues.push({ step: 'identity', code: 'slugInvalid', slugError })

  if (!filled(draft.problem)) issues.push({ step: 'problem', code: 'problemRequired' })
  if (!filled(draft.goal)) issues.push({ step: 'problem', code: 'goalRequired' })

  if (effectiveItems(draft.scopeIn).length === 0) issues.push({ step: 'scope', code: 'scopeInRequired' })

  const stories = effectiveStories(draft)
  if (stories.length === 0) issues.push({ step: 'stories', code: 'storyRequired' })
  stories.forEach((s, i) => {
    if (!filled(s.role) || !filled(s.want) || !filled(s.benefit)) {
      issues.push({ step: 'stories', code: 'storyIncomplete', story: i })
    }
  })
  stories.forEach((s, i) => {
    if (s.criteria.length === 0) issues.push({ step: 'criteria', code: 'criterionRequired', story: i })
    s.criteria.forEach((c, j) => {
      if (!filled(c.condition) || !filled(c.behavior)) {
        issues.push({ step: 'criteria', code: 'criterionIncomplete', story: i, criterion: j })
      }
    })
  })

  if (effectivePhases(draft).length === 0) issues.push({ step: 'tasks', code: 'taskRequired' })
  return issues
}

/** Index of the first step that still has blocking issues (or the review step when none). */
export function firstBlockingStep(issues: readonly GuidedIssue[]): number {
  const indexes = issues.map((i) => GUIDED_STEPS.indexOf(i.step))
  return indexes.length === 0 ? GUIDED_STEPS.length - 1 : Math.min(...indexes)
}

// ----------------------------------------------------------- vagueness hints

export type VagueCategory = 'speed' | 'ease' | 'improve' | 'quality' | 'open'

/** `term` is the word as the user typed it. */
export type VaguenessHint = { code: 'tooShort'; min: number } | { code: 'vague'; term: string; category: VagueCategory }

/** Accent-insensitive, lowercase form used for matching. */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

/** Folded vague terms per language. "open" terms are flagged even when a number is present. */
const VAGUE_TERMS: Record<Language, Record<VagueCategory, string[]>> = {
  'pt-BR': {
    speed: ['rapido', 'rapida', 'rapidamente', 'agil', 'lento', 'performatico', 'instantaneo'],
    ease: ['facil', 'facilmente', 'simples', 'intuitivo', 'intuitiva', 'amigavel', 'pratico'],
    improve: ['melhorar', 'melhoria', 'otimizar', 'otimizado', 'aprimorar', 'agilizar'],
    quality: ['adequado', 'adequada', 'eficiente', 'robusto', 'robusta', 'flexivel', 'escalavel', 'seguro', 'moderno', 'bom', 'boa'],
    open: ['etc', 'e outros', 'entre outros', 'coisas', 'algumas', 'alguns']
  },
  en: {
    speed: ['fast', 'quick', 'quickly', 'slow', 'instant', 'responsive', 'performant'],
    ease: ['easy', 'easily', 'simple', 'intuitive', 'user-friendly', 'friendly', 'seamless'],
    improve: ['improve', 'improved', 'optimize', 'optimized', 'enhance', 'better'],
    quality: ['appropriate', 'adequate', 'efficient', 'robust', 'flexible', 'scalable', 'secure', 'modern', 'good'],
    open: ['etc', 'and so on', 'and more', 'things', 'some', 'stuff']
  },
  es: {
    speed: ['rapido', 'rapida', 'rapidamente', 'agil', 'lento', 'instantaneo'],
    ease: ['facil', 'facilmente', 'sencillo', 'simple', 'intuitivo', 'intuitiva', 'amigable'],
    improve: ['mejorar', 'mejora', 'optimizar', 'optimizado', 'agilizar'],
    quality: ['adecuado', 'adecuada', 'eficiente', 'robusto', 'robusta', 'flexible', 'escalable', 'seguro', 'moderno', 'bueno', 'buena'],
    open: ['etc', 'entre otros', 'y otros', 'cosas', 'algunos', 'algunas']
  }
}

function containsTerm(haystack: string, term: string): boolean {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')
  return new RegExp(`(^|[^a-z0-9-])${escaped}($|[^a-z0-9-])`).test(haystack)
}

/** The word as the user typed it (accents kept), for display; falls back to the folded term. */
function originalWord(text: string, term: string): string {
  if (term.includes(' ')) return term
  for (const word of text.match(/[\p{L}\p{N}-]+/gu) ?? []) {
    if (fold(word) === term) return word
  }
  return term
}

/**
 * Non-blocking hints about vague wording: answers that are too short, or
 * that use terms like "fast"/"improve" without any measurable number, or
 * that leave the list open ("etc."). Pure and deterministic.
 */
export function findVagueness(text: string, language: Language, minLength = 0): VaguenessHint[] {
  const trimmed = text.trim()
  if (!trimmed) return []
  const hints: VaguenessHint[] = []
  if (minLength > 0 && trimmed.length < minLength) hints.push({ code: 'tooShort', min: minLength })
  const folded = fold(trimmed)
  const hasNumber = /\d/.test(folded)
  const terms = VAGUE_TERMS[language] ?? VAGUE_TERMS.en
  for (const category of Object.keys(terms) as VagueCategory[]) {
    if (hasNumber && category !== 'open') continue
    for (const term of terms[category]) {
      if (containsTerm(folded, term)) {
        hints.push({ code: 'vague', term: originalWord(trimmed, term), category })
        break
      }
    }
  }
  return hints
}

// ------------------------------------------------------------------ builder

export type GuidedSpecBodies = Record<SpecFileKind, string>

/** Collapses an answer to one line (list items, story parts, task text). */
function inline(text: string): string {
  return escapeLineStart(text.replace(/\s+/g, ' ').trim())
}

/** Drops trailing sentence punctuation so the builder can add its own. */
function clause(text: string): string {
  return inline(text).replace(/[.;!]+$/, '')
}

/**
 * Escapes the first character of a line that Markdown would otherwise read
 * as structure (heading, rule, fence, quote/callout, list or task item),
 * so answers can never break the generated document's outline.
 */
function escapeLineStart(line: string): string {
  return line.replace(/^(\s*)(#{1,6}(?=\s|$)|-{3,}|={3,}|`{3,}|~{3,}|>|[-*+](?=\s)|\d+[.)](?=\s))/, (_m, ws: string, tok: string) => {
    if (/^\d/.test(tok)) return `${ws}${tok.replace(/([.)])$/, '\\$1')}`
    return `${ws}\\${tok}`
  })
}

const LIST_ITEM_RE = /^\s*(?:[-*+]|\d+[.)])\s+\S/

/**
 * Multi-line answer as Markdown blocks. Every line becomes its own paragraph
 * (a single newline would be merged into one line by the editor), except
 * consecutive list items, which stay one list. Headings, rules, fences and
 * quotes are escaped so they cannot alter the document outline.
 */
function paragraph(text: string): string {
  const rows = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== '')
  let out = ''
  rows.forEach((row, i) => {
    const isItem = LIST_ITEM_RE.test(row)
    const line = isItem ? row.trimStart() : escapeLineStart(row.trim())
    if (i > 0) out += isItem && LIST_ITEM_RE.test(rows[i - 1]) ? '\n' : '\n\n'
    out += line
  })
  return out
}

/** Numbering used both in the spec and in the suggested tasks (US-1, AC-1…). */
export interface NumberedStory {
  id: string
  story: GuidedStory
  criteria: { id: string; criterion: GuidedCriterion }[]
}

export function numberStories(draft: Pick<GuidedDraft, 'stories'>): NumberedStory[] {
  let ac = 0
  return effectiveStories(draft).map((story, i) => ({
    id: `US-${i + 1}`,
    story,
    criteria: story.criteria.map((criterion) => ({ id: `AC-${++ac}`, criterion }))
  }))
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? values[key] : whole))
}

export function formatCriterion(criterion: GuidedCriterion, language: Language): string {
  const s = GUIDED_SPEC_STRINGS[language]
  return fill(criterion.kind === 'if' ? s.criterionIf : s.criterionWhen, {
    condition: clause(criterion.condition),
    behavior: clause(criterion.behavior)
  })
}

/**
 * Deterministic task skeleton derived only from the answers: one
 * "implement" task per story and one "test" task per acceptance criterion.
 */
export function suggestGuidedPhases(draft: GuidedDraft, language: Language): GuidedPhase[] {
  const s = GUIDED_SPEC_STRINGS[language]
  const numbered = numberStories(draft)
  if (numbered.length === 0) return []
  const implement = numbered.map((n) => createTask(fill(s.taskImplement, { id: n.id, want: clause(n.story.want) })))
  const tests = numbered.flatMap((n) =>
    n.criteria.map((c) => createTask(fill(s.taskTest, { id: c.id, criterion: formatCriterion(c.criterion, language) })))
  )
  const phases = [createPhase(s.phaseImplementation, implement)]
  if (tests.length > 0) phases.push(createPhase(s.phaseQuality, tests))
  return phases
}

function todo(language: Language): string {
  return `> [!NOTE]\n> ${GUIDED_SPEC_STRINGS[language].toBeDefined}`
}

/**
 * Builds the bodies (no frontmatter) of requirements.md, design.md and
 * tasks.md from the draft. Section headings match the built-in `standard`
 * template; empty answers become the explicit "to be defined" marker.
 */
export function buildGuidedSpec(draft: GuidedDraft, language: Language): GuidedSpecBodies {
  const s = GUIDED_SPEC_STRINGS[language] ?? GUIDED_SPEC_STRINGS.en
  const lang: Language = GUIDED_SPEC_STRINGS[language] ? language : 'en'
  const title = inline(draft.title).replace(/^\\/, '')
  const marker = todo(lang)
  const bullets = (items: string[]): string => (items.length > 0 ? items.map((i) => `- ${inline(i)}`).join('\n') : marker)
  const numbered = numberStories(draft)

  // requirements.md
  const req: string[] = [`# ${title} — ${s.requirementsTitle}`, '']
  req.push(`## ${s.overview}`, '')
  req.push(`**${s.problem}**`, '', filled(draft.problem) ? paragraph(draft.problem) : marker, '')
  req.push(`**${s.goal}**`, '', filled(draft.goal) ? paragraph(draft.goal) : marker, '')
  req.push(`## ${s.scope}`, '', bullets(effectiveItems(draft.scopeIn)), '')
  req.push(`## ${s.userStories}`, '')
  req.push(
    numbered.length > 0
      ? numbered
          .map((n) =>
            `- **${n.id}** — ${fill(s.story, {
              role: clause(n.story.role),
              want: clause(n.story.want),
              benefit: clause(n.story.benefit)
            })}`
          )
          .join('\n')
      : marker,
    ''
  )
  req.push(`## ${s.acceptanceCriteria}`, '')
  const criteria = numbered.flatMap((n) =>
    n.criteria.map((c) => `- **${c.id}** (${n.id}) ${formatCriterion(c.criterion, lang)}`)
  )
  req.push(criteria.length > 0 ? criteria.join('\n') : marker, '')
  req.push(`## ${s.nonFunctional}`, '')
  const nf = draft.nonFunctional
  const nfItems: [string, string][] = [
    [s.performance, nf.performance],
    [s.security, nf.security],
    [s.accessibility, nf.accessibility]
  ]
  req.push(
    nfItems.some(([, v]) => filled(v))
      ? nfItems.map(([label, v]) => `- **${label}:** ${filled(v) ? inline(v) : s.toBeDefined}`).join('\n')
      : marker,
    ''
  )
  req.push(`## ${s.outOfScope}`, '', bullets(effectiveItems(draft.scopeOut)), '')

  // design.md
  const des: string[] = [`# ${title} — ${s.designTitle}`, '']
  des.push(`## ${s.context}`, '', filled(draft.goal) ? paragraph(draft.goal) : marker, '')
  des.push(`## ${s.architecture}`, '', filled(draft.components) ? paragraph(draft.components) : marker, '')
  des.push(`## ${s.architecturalRules}`, '', `> [!IMPORTANT]\n> ${s.rulesCallout}`, '')
  des.push(bullets(effectiveItems(draft.rules)), '')
  des.push(`## ${s.dataModel}`, '', marker, '')
  des.push(`## ${s.interfaces}`, '', filled(draft.interfaces) ? paragraph(draft.interfaces) : marker, '')
  des.push(`## ${s.errorHandling}`, '', marker, '')
  des.push(`## ${s.testingStrategy}`, '')
  const acIds = numbered.flatMap((n) => n.criteria.map((c) => c.id))
  des.push(acIds.length > 0 ? `- ${fill(s.testingLine, { ids: acIds.join(', ') })}` : marker, '')

  // tasks.md
  const tasks: string[] = [`# ${title} — ${s.tasksTitle}`, '']
  const phases = effectivePhases(draft)
  if (phases.length === 0) tasks.push(marker, '')
  phases.forEach((p, i) => {
    const phaseTitle = filled(p.title) ? inline(p.title).replace(/^\\/, '') : fill(s.phaseFallback, { n: String(i + 1) })
    tasks.push(`## ${phaseTitle}`, '')
    tasks.push(...p.tasks.map((t) => `- [ ] ${inline(t.text)}`), '')
  })

  const join = (parts: string[]): string => parts.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
  return { requirements: join(req), design: join(des), tasks: join(tasks) }
}
