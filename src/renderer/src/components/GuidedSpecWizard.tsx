import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertTriangleIcon,
  CheckIcon,
  FileTextIcon,
  LightbulbIcon,
  Loader2Icon,
  PencilIcon,
  PlusIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon
} from 'lucide-react'
import { nowIso } from '@shared/frontmatter'
import {
  GUIDED_LIMITS,
  GUIDED_STEPS,
  OPTIONAL_STEPS,
  buildGuidedSpec,
  createCriterion,
  createGuidedDraft,
  createPhase,
  createStory,
  createTask,
  findVagueness,
  firstBlockingStep,
  isCriterionEmpty,
  isStoryEmpty,
  suggestGuidedPhases,
  validateGuidedDraft,
  type GuidedIssue,
  type GuidedStepId
} from '@shared/guided-spec'
import { slugify } from '@shared/slug'
import {
  SPEC_FILE_KINDS,
  type DraftListResult,
  type GuidedCriterion,
  type GuidedDraft,
  type GuidedStory,
  type Language
} from '@shared/types'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { api, describeError, parseAppError } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/app-store'

const AUTOSAVE_MS = 800
const LAST_STEP = GUIDED_STEPS.length - 1

type Session = { draft: GuidedDraft; mtimeMs: number | null }

/** Guided ("assisted SDD") mode of the "New spec" dialog. */
export function GuidedSpecWizard() {
  const [session, setSession] = useState<Session | null>(null)
  if (!session) return <StartScreen onStart={setSession} />
  return <GuidedEditor initial={session} />
}

// ------------------------------------------------------------- start screen

function StartScreen({ onStart }: { onStart: (session: Session) => void }) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const toast = useAppStore((s) => s.toast)
  const [list, setList] = useState<DraftListResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(() => {
    api.drafts
      .list()
      .then(setList)
      .catch((err) => {
        setList({ drafts: [], skipped: 0 })
        setError(describeError(err))
      })
  }, [])
  useEffect(load, [load])

  const resume = async (id: string): Promise<void> => {
    setBusy(id)
    setError(null)
    try {
      onStart(await api.drafts.get(id))
    } catch (err) {
      setError(t('wizard.guided.start.loadError', { message: describeError(err) }))
      setBusy(null)
    }
  }

  const discard = async (id: string): Promise<void> => {
    setBusy(id)
    try {
      await api.drafts.remove(id)
      toast(t('wizard.guided.start.discarded'), 'success')
    } catch (err) {
      toast(describeError(err), 'error')
    } finally {
      setBusy(null)
      load()
    }
  }

  const points = t('wizard.guided.start.points', { returnObjects: true }) as string[]

  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{t('wizard.guided.title')}</DialogTitle>
        <DialogDescription>{t('wizard.guided.description')}</DialogDescription>
      </DialogHeader>

      <div className="rounded-lg border bg-muted/40 p-4">
        <p className="flex items-center gap-2 font-medium">
          <SparklesIcon className="size-4 text-primary" /> {t('wizard.guided.start.heading')}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">{t('wizard.guided.start.intro')}</p>
        <ul className="mt-3 grid gap-1.5 text-sm">
          {points.map((p) => (
            <li key={p} className="flex gap-2">
              <CheckIcon className="mt-0.5 size-4 shrink-0 text-primary" /> {p}
            </li>
          ))}
        </ul>
        <ol className="mt-4 flex flex-wrap gap-1.5 text-xs text-muted-foreground">
          {GUIDED_STEPS.map((step, i) => (
            <li key={step} className="rounded-full border bg-background px-2 py-0.5">
              {i + 1}. {t(`wizard.guided.steps.${step}.title`)}
            </li>
          ))}
        </ol>
      </div>

      {list === null ? (
        <Loader2Icon className="mx-auto size-5 animate-spin text-muted-foreground" />
      ) : (
        list.drafts.length > 0 && (
          <div className="grid gap-2">
            <Label>{t('wizard.guided.start.drafts')}</Label>
            <ul className="grid max-h-48 gap-1.5 overflow-y-auto pr-1">
              {list.drafts.map((d) => (
                <li key={d.id} className="flex items-center gap-2 rounded-md border px-3 py-2">
                  <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{d.title.trim() || t('wizard.guided.start.untitled')}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {d.slug && <span className="font-mono">specs/{d.slug}/ · </span>}
                      {t('wizard.guided.start.draftMeta', {
                        step: d.step + 1,
                        total: GUIDED_STEPS.length,
                        date: formatDate(d.updatedAt, language)
                      })}
                    </p>
                  </div>
                  <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void discard(d.id)}>
                    {t('wizard.guided.start.discard')}
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void resume(d.id)}>
                    {busy === d.id && <Loader2Icon className="animate-spin" />}
                    {t('wizard.guided.start.resume')}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )
      )}
      {list && list.skipped > 0 && (
        <p className="text-xs text-muted-foreground">{t('wizard.guided.start.skipped', { count: list.skipped })}</p>
      )}
      {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

      <DialogFooter>
        <Button onClick={() => onStart({ draft: createGuidedDraft(nowIso()), mtimeMs: null })}>
          {t('wizard.guided.start.begin')}
        </Button>
      </DialogFooter>
    </div>
  )
}

function formatDate(iso: string, language: Language): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(language, { dateStyle: 'short', timeStyle: 'short' })
}

// ------------------------------------------------------------------- editor

type SaveState = 'idle' | 'saving' | 'saved' | 'conflict' | 'error'

function GuidedEditor({ initial }: { initial: Session }) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const project = useAppStore((s) => s.project)
  const { setDialog, select, setTab, refreshProject, toast } = useAppStore.getState()

  const [draft, setDraft] = useState(initial.draft)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [saveError, setSaveError] = useState('')
  const [attempted, setAttempted] = useState<ReadonlySet<number>>(new Set())
  const [suggested, setSuggested] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)

  const draftRef = useRef(draft)
  const mtimeRef = useRef(initial.mtimeMs)
  const dirtyRef = useRef(false)
  const conflictRef = useRef(false)
  const closedRef = useRef(false)
  const queueRef = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    draftRef.current = draft
  }, [draft])

  const update = useCallback((fn: (d: GuidedDraft) => GuidedDraft) => {
    dirtyRef.current = true
    setDraft(fn)
  }, [])

  // Saves are serialized so each one sends the mtime returned by the previous one.
  const save = useCallback((force = false): Promise<void> => {
    queueRef.current = queueRef.current.then(async () => {
      if (closedRef.current || (conflictRef.current && !force)) return
      dirtyRef.current = false
      setSaveState('saving')
      try {
        const result = await api.drafts.save({ draft: draftRef.current, expectedMtimeMs: mtimeRef.current, force })
        mtimeRef.current = result.mtimeMs
        conflictRef.current = false
        setSaveState('saved')
      } catch (err) {
        dirtyRef.current = true
        if (parseAppError(err).code === 'CONFLICT') {
          conflictRef.current = true
          setSaveState('conflict')
        } else {
          setSaveError(describeError(err))
          setSaveState('error')
        }
      }
    })
    return queueRef.current
  }, [])

  // Debounced autosave after every change made by the user.
  useEffect(() => {
    if (!dirtyRef.current || conflictRef.current) return
    const timer = setTimeout(() => void save(), AUTOSAVE_MS)
    return () => clearTimeout(timer)
  }, [draft, save])

  // Flush pending changes when the dialog closes.
  useEffect(
    () => () => {
      if (dirtyRef.current && !conflictRef.current && !closedRef.current) void save()
    },
    [save]
  )

  const keepMine = (): void => {
    conflictRef.current = false
    void save(true)
  }

  const loadFromDisk = async (): Promise<void> => {
    try {
      const file = await api.drafts.get(draft.id)
      conflictRef.current = false
      dirtyRef.current = false
      mtimeRef.current = file.mtimeMs
      setDraft(file.draft)
      setSaveState('saved')
    } catch (err) {
      if (parseAppError(err).code === 'NOT_FOUND') {
        // Deleted outside the app: recreate it from what is on screen.
        mtimeRef.current = null
        keepMine()
      } else {
        setSaveError(describeError(err))
        setSaveState('error')
      }
    }
  }

  // ---------------------------------------------------------- navigation

  const existing = useMemo(() => project?.specs.map((s) => s.slug) ?? [], [project])
  const issues = useMemo(() => validateGuidedDraft(draft, existing), [draft, existing])
  const blocking = firstBlockingStep(issues)
  const step = draft.step
  const stepId = GUIDED_STEPS[step]
  const stepIssues = issues.filter((i) => i.step === stepId)
  const showIssues = attempted.has(step)

  const goTo = (target: number): void => {
    if (target < 0 || target > LAST_STEP) return
    if (target > step && target > blocking) return
    // Entering the tasks step for the first time pre-fills the suggested skeleton.
    const phases = GUIDED_STEPS[target] === 'tasks' && draft.phases.length === 0 ? suggestGuidedPhases(draft, language) : null
    if (phases) setSuggested(phases.length > 0)
    update((d) => ({ ...d, step: target, ...(phases && d.phases.length === 0 ? { phases } : {}) }))
  }

  const next = (): void => {
    if (stepIssues.length > 0) {
      setAttempted((s) => new Set(s).add(step))
      return
    }
    goTo(step + 1)
  }

  const generate = async (): Promise<void> => {
    if (issues.length > 0) {
      setAttempted((s) => new Set(s).add(blocking))
      goTo(blocking)
      return
    }
    setGenerating(true)
    setServerError(null)
    // No autosave may land after the draft is deleted by the main process.
    closedRef.current = true
    await queueRef.current
    try {
      const created = await api.spec.createGuided({ draft: draftRef.current, language })
      await refreshProject()
      select(created.slug)
      setTab('requirements')
      setDialog(null)
      toast(t('wizard.created', { title: created.title }), 'success')
    } catch (err) {
      closedRef.current = false
      dirtyRef.current = true
      const { code } = parseAppError(err)
      setServerError(code === 'MODULE_EXISTS' ? t('wizard.errors.exists') : describeError(err))
      if (code === 'MODULE_EXISTS') await refreshProject()
      setGenerating(false)
    }
  }

  const isOptional = OPTIONAL_STEPS.includes(stepId)
  const stepEmpty =
    (stepId === 'nonFunctional' && !Object.values(draft.nonFunctional).some((v) => v.trim())) ||
    (stepId === 'architecture' && !draft.components.trim() && !draft.interfaces.trim() && !draft.rules.some((r) => r.trim()))

  return (
    <div className="grid min-w-0 gap-4">
      <DialogHeader className="pr-8">
        <div className="flex items-center justify-between gap-3">
          <DialogTitle>{t(`wizard.guided.steps.${stepId}.title`)}</DialogTitle>
          <SaveIndicator state={saveState} error={saveError} />
        </div>
        <DialogDescription>
          {t('wizard.guided.stepOf', { current: step + 1, total: GUIDED_STEPS.length })}
          {isOptional && <> · {t('wizard.guided.optionalStep')}</>}
        </DialogDescription>
      </DialogHeader>

      <Stepper step={step} blocking={blocking} onSelect={goTo} />

      {saveState === 'conflict' && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          <AlertTriangleIcon className="size-4 text-amber-600 dark:text-amber-400" />
          <span className="flex-1">{t('wizard.guided.save.conflict')}</span>
          <Button size="sm" variant="outline" onClick={() => void loadFromDisk()}>
            {t('wizard.guided.save.loadDisk')}
          </Button>
          <Button size="sm" onClick={keepMine}>
            {t('wizard.guided.save.keepMine')}
          </Button>
        </div>
      )}

      <div className="-mx-1 max-h-[55vh] min-h-64 overflow-y-auto px-1">
        <p className="mb-3 text-base font-medium">{t(`wizard.guided.steps.${stepId}.question`)}</p>
        <WhyBox step={stepId} />
        <div className="mt-4 grid gap-4">
          <StepBody
            stepId={stepId}
            draft={draft}
            update={update}
            language={language}
            issues={showIssues ? stepIssues : []}
            suggested={suggested}
            onSuggest={() => {
              const phases = suggestGuidedPhases(draft, language)
              update((d) => ({ ...d, phases: phases.length > 0 ? phases : [createPhase()] }))
              setSuggested(phases.length > 0)
            }}
            onEditStep={goTo}
          />
          {showIssues && stepIssues.length > 0 && <IssueList issues={stepIssues} draft={draft} />}
        </div>
      </div>

      {serverError && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{serverError}</p>}

      <DialogFooter className="items-center sm:justify-between">
        <Progress value={(step / LAST_STEP) * 100} className="hidden w-32 sm:block" />
        <div className="flex gap-2">
          <Button variant="outline" disabled={step === 0 || generating} onClick={() => goTo(step - 1)}>
            {t('wizard.guided.nav.back')}
          </Button>
          {step < LAST_STEP ? (
            <Button onClick={next}>
              {isOptional && stepEmpty ? t('wizard.guided.nav.skip') : t('wizard.guided.nav.next')}
            </Button>
          ) : (
            <Button disabled={generating} onClick={() => void generate()}>
              {generating && <Loader2Icon className="animate-spin" />}
              {generating ? t('wizard.guided.nav.generating') : t('wizard.guided.nav.generate')}
            </Button>
          )}
        </div>
      </DialogFooter>
    </div>
  )
}

function SaveIndicator({ state, error }: { state: SaveState; error: string }) {
  const { t } = useTranslation()
  if (state === 'idle' || state === 'conflict') return null
  return (
    <span
      className={cn('flex shrink-0 items-center gap-1 text-xs text-muted-foreground', state === 'error' && 'text-destructive')}
      title={state === 'error' ? error : undefined}
    >
      {state === 'saving' && <Loader2Icon className="size-3 animate-spin" />}
      {state === 'saved' && <CheckIcon className="size-3" />}
      {state === 'error' && <AlertTriangleIcon className="size-3" />}
      {state === 'error' ? t('wizard.guided.save.error', { message: error }) : t(`wizard.guided.save.${state}`)}
    </span>
  )
}

function Stepper({ step, blocking, onSelect }: { step: number; blocking: number; onSelect: (i: number) => void }) {
  const { t } = useTranslation()
  return (
    <ol className="flex items-center gap-1" aria-label={t('wizard.guided.stepOf', { current: step + 1, total: GUIDED_STEPS.length })}>
      {GUIDED_STEPS.map((id, i) => {
        const reachable = i <= step || i <= blocking
        const done = i < step && i < blocking
        return (
          <li key={id} className="flex flex-1 items-center gap-1">
            <button
              type="button"
              disabled={!reachable}
              title={t(`wizard.guided.steps.${id}.title`)}
              aria-current={i === step ? 'step' : undefined}
              onClick={() => onSelect(i)}
              className={cn(
                'flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                i === step && 'border-primary bg-primary text-primary-foreground',
                i !== step && done && 'border-primary/50 text-primary',
                i !== step && !done && 'text-muted-foreground',
                reachable ? 'hover:bg-accent' : 'opacity-40'
              )}
            >
              {done ? <CheckIcon className="size-3.5" /> : i + 1}
            </button>
            {i < LAST_STEP && <span className={cn('h-px flex-1 bg-border', done && 'bg-primary/50')} />}
          </li>
        )
      })}
    </ol>
  )
}

function WhyBox({ step }: { step: GuidedStepId }) {
  const { t } = useTranslation()
  const example = t(`wizard.guided.steps.${step}.example`)
  return (
    <details className="group rounded-md border bg-muted/30 px-3 py-2 text-sm">
      <summary className="cursor-default font-medium text-muted-foreground select-none group-open:text-foreground">
        {t('wizard.guided.why')}
      </summary>
      <p className="mt-2">{t(`wizard.guided.steps.${step}.why`)}</p>
      {example && (
        <p className="mt-2 text-muted-foreground">
          <span className="font-medium">{t('wizard.guided.example')}:</span> {example}
        </p>
      )}
    </details>
  )
}

/** Maps an index among non-blank stories back to its position on screen. */
function displayStoryIndex(draft: GuidedDraft, effectiveIndex: number): number {
  const visible = draft.stories.map((s, i) => [s, i] as const).filter(([s]) => !isStoryEmpty(s))
  return (visible[effectiveIndex]?.[1] ?? effectiveIndex) + 1
}

function displayCriterionIndex(story: GuidedStory | undefined, effectiveIndex: number): number {
  if (!story) return effectiveIndex + 1
  const visible = story.criteria.map((c, i) => [c, i] as const).filter(([c]) => !isCriterionEmpty(c))
  return (visible[effectiveIndex]?.[1] ?? effectiveIndex) + 1
}

function IssueList({ issues, draft }: { issues: GuidedIssue[]; draft: GuidedDraft }) {
  const { t } = useTranslation()
  const visibleStories = draft.stories.filter((s) => !isStoryEmpty(s))
  return (
    <ul className="grid gap-1 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
      {issues.map((issue, i) => {
        const n = issue.story !== undefined ? displayStoryIndex(draft, issue.story) : 0
        const m =
          issue.criterion !== undefined && issue.story !== undefined
            ? displayCriterionIndex(visibleStories[issue.story], issue.criterion)
            : 0
        const message =
          issue.code === 'slugInvalid'
            ? t(`wizard.errors.${issue.slugError ?? 'invalidChars'}`)
            : t(`wizard.guided.issues.${issue.code}`, { n, m })
        return <li key={i}>{message}</li>
      })}
    </ul>
  )
}

// ---------------------------------------------------------------- steps

interface StepProps {
  draft: GuidedDraft
  update: (fn: (d: GuidedDraft) => GuidedDraft) => void
  language: Language
  issues: GuidedIssue[]
}

function StepBody({
  stepId,
  suggested,
  onSuggest,
  onEditStep,
  ...props
}: StepProps & { stepId: GuidedStepId; suggested: boolean; onSuggest: () => void; onEditStep: (i: number) => void }) {
  switch (stepId) {
    case 'identity':
      return <IdentityStep {...props} />
    case 'problem':
      return <ProblemStep {...props} />
    case 'scope':
      return <ScopeStep {...props} />
    case 'stories':
      return <StoriesStep {...props} />
    case 'criteria':
      return <CriteriaStep {...props} />
    case 'nonFunctional':
      return <NonFunctionalStep {...props} />
    case 'architecture':
      return <ArchitectureStep {...props} />
    case 'tasks':
      return <TasksStep {...props} suggested={suggested} onSuggest={onSuggest} />
    case 'review':
      return <ReviewStep {...props} onEditStep={onEditStep} />
  }
}

const has = (issues: GuidedIssue[], code: GuidedIssue['code']): boolean => issues.some((i) => i.code === code)

function IdentityStep({ draft, update, issues }: StepProps) {
  const { t } = useTranslation()
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="guided-title">{t('wizard.titleLabel')}</Label>
        <Input
          id="guided-title"
          autoFocus
          value={draft.title}
          maxLength={GUIDED_LIMITS.title}
          placeholder={t('wizard.titlePlaceholder')}
          aria-invalid={has(issues, 'titleRequired')}
          onChange={(e) => {
            const title = e.target.value
            update((d) => ({ ...d, title, slug: d.slugTouched ? d.slug : slugify(title) }))
          }}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="guided-slug">{t('wizard.moduleName')}</Label>
        <div
          className="flex items-center rounded-md border border-input font-mono text-sm shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30"
          aria-invalid={has(issues, 'slugInvalid')}
        >
          <span className="pl-3 text-muted-foreground select-none">specs/</span>
          <input
            id="guided-slug"
            value={draft.slug}
            spellCheck={false}
            maxLength={64}
            className="h-9 flex-1 bg-transparent pr-3 outline-none"
            onChange={(e) => {
              const slug = e.target.value.toLowerCase().replace(/[\s_]+/g, '-')
              update((d) => ({ ...d, slug, slugTouched: true }))
            }}
          />
          <span className="pr-3 text-muted-foreground select-none">/</span>
        </div>
        <p className="text-xs text-muted-foreground">{t('wizard.moduleHint')}</p>
      </div>
    </>
  )
}

function ProblemStep({ draft, update, language, issues }: StepProps) {
  const { t } = useTranslation()
  return (
    <>
      <TextField
        id="guided-problem"
        label={t('wizard.guided.fields.problem')}
        placeholder={t('wizard.guided.fields.problemPlaceholder')}
        value={draft.problem}
        invalid={has(issues, 'problemRequired')}
        language={language}
        minLength={40}
        autoFocus
        onChange={(problem) => update((d) => ({ ...d, problem }))}
      />
      <TextField
        id="guided-goal"
        label={t('wizard.guided.fields.goal')}
        placeholder={t('wizard.guided.fields.goalPlaceholder')}
        value={draft.goal}
        invalid={has(issues, 'goalRequired')}
        language={language}
        minLength={30}
        onChange={(goal) => update((d) => ({ ...d, goal }))}
      />
    </>
  )
}

function ScopeStep({ draft, update, language, issues }: StepProps) {
  const { t } = useTranslation()
  return (
    <>
      <div className="grid gap-2">
        <Label>{t('wizard.guided.fields.scopeIn')}</Label>
        <ListEditor
          items={draft.scopeIn}
          placeholder={t('wizard.guided.fields.scopeInPlaceholder')}
          invalid={has(issues, 'scopeInRequired')}
          language={language}
          autoFocus
          onChange={(scopeIn) => update((d) => ({ ...d, scopeIn }))}
        />
      </div>
      <div className="grid gap-2">
        <Label>
          {t('wizard.guided.fields.scopeOut')} <Optional />
        </Label>
        <ListEditor
          items={draft.scopeOut}
          placeholder={t('wizard.guided.fields.scopeOutPlaceholder')}
          language={language}
          onChange={(scopeOut) => update((d) => ({ ...d, scopeOut }))}
        />
      </div>
    </>
  )
}

function StoriesStep({ draft, update, language }: StepProps) {
  const { t } = useTranslation()
  const setStory = (id: string, patch: Partial<GuidedStory>): void =>
    update((d) => ({ ...d, stories: d.stories.map((s) => (s.id === id ? { ...s, ...patch } : s)) }))
  return (
    <>
      {draft.stories.map((story, i) => (
        <fieldset key={story.id} className="grid gap-2 rounded-lg border p-3">
          <div className="flex items-center justify-between">
            <legend className="text-sm font-medium">{t('wizard.guided.fields.story', { n: i + 1 })}</legend>
            {draft.stories.length > 1 && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('wizard.guided.fields.removeStory')}
                onClick={() => update((d) => ({ ...d, stories: d.stories.filter((s) => s.id !== story.id) }))}
              >
                <Trash2Icon />
              </Button>
            )}
          </div>
          <StoryPart
            label={t('wizard.guided.fields.role')}
            placeholder={t('wizard.guided.fields.rolePlaceholder')}
            value={story.role}
            language={language}
            autoFocus={i === draft.stories.length - 1 && !story.role}
            onChange={(role) => setStory(story.id, { role })}
          />
          <StoryPart
            label={t('wizard.guided.fields.want')}
            placeholder={t('wizard.guided.fields.wantPlaceholder')}
            value={story.want}
            language={language}
            onChange={(want) => setStory(story.id, { want })}
          />
          <StoryPart
            label={t('wizard.guided.fields.benefit')}
            placeholder={t('wizard.guided.fields.benefitPlaceholder')}
            value={story.benefit}
            language={language}
            onChange={(benefit) => setStory(story.id, { benefit })}
          />
        </fieldset>
      ))}
      {draft.stories.length < GUIDED_LIMITS.items && (
        <Button variant="ghost" size="sm" className="w-fit" onClick={() => update((d) => ({ ...d, stories: [...d.stories, createStory()] }))}>
          <PlusIcon /> {t('wizard.guided.fields.addStory')}
        </Button>
      )}
    </>
  )
}

function StoryPart(props: {
  label: string
  placeholder: string
  value: string
  language: Language
  autoFocus?: boolean
  onChange: (v: string) => void
}) {
  return (
    <div className="grid gap-1 sm:grid-cols-[6rem_1fr] sm:items-start sm:gap-2">
      <span className="pt-2 text-sm font-semibold">{props.label}</span>
      <div className="grid gap-1">
        <Input
          value={props.value}
          maxLength={GUIDED_LIMITS.line}
          placeholder={props.placeholder}
          autoFocus={props.autoFocus}
          onChange={(e) => props.onChange(e.target.value)}
        />
        <Hints text={props.value} language={props.language} />
      </div>
    </div>
  )
}

function CriteriaStep({ draft, update, language }: StepProps) {
  const { t } = useTranslation()
  const visible = draft.stories.filter((s) => !isStoryEmpty(s))
  if (visible.length === 0) return <p className="text-sm text-muted-foreground">{t('wizard.guided.fields.noStories')}</p>

  const setCriteria = (storyId: string, fn: (c: GuidedCriterion[]) => GuidedCriterion[]): void =>
    update((d) => ({ ...d, stories: d.stories.map((s) => (s.id === storyId ? { ...s, criteria: fn(s.criteria) } : s)) }))
  const setCriterion = (storyId: string, id: string, patch: Partial<GuidedCriterion>): void =>
    setCriteria(storyId, (list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)))

  return (
    <>
      {draft.stories.map((story, i) =>
        isStoryEmpty(story) ? null : (
          <section key={story.id} className="grid gap-2 rounded-lg border p-3">
            <p className="text-sm">
              <span className="font-medium">{t('wizard.guided.fields.story', { n: i + 1 })}:</span>{' '}
              <span className="text-muted-foreground">
                {t('wizard.guided.fields.role')} {story.role || '…'}, {t('wizard.guided.fields.want')} {story.want || '…'}
              </span>
            </p>
            {story.criteria.map((c, j) => (
              <div key={c.id} className="grid gap-1.5 rounded-md bg-muted/30 p-2">
                <div className="flex items-center gap-2">
                  <select
                    value={c.kind}
                    aria-label={`${t('wizard.guided.fields.when')} / ${t('wizard.guided.fields.if')}`}
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
                    onChange={(e) => setCriterion(story.id, c.id, { kind: e.target.value === 'if' ? 'if' : 'when' })}
                  >
                    <option value="when">{t('wizard.guided.fields.when')}</option>
                    <option value="if">{t('wizard.guided.fields.if')}</option>
                  </select>
                  <Input
                    className="h-8"
                    value={c.condition}
                    maxLength={GUIDED_LIMITS.line}
                    placeholder={t('wizard.guided.fields.conditionPlaceholder')}
                    autoFocus={i === 0 && j === 0 && !c.condition}
                    onChange={(e) => setCriterion(story.id, c.id, { condition: e.target.value })}
                  />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t('wizard.guided.fields.removeCriterion')}
                    onClick={() => setCriteria(story.id, (list) => (list.length === 1 ? [createCriterion()] : list.filter((x) => x.id !== c.id)))}
                  >
                    <XIcon />
                  </Button>
                </div>
                <div className="flex items-center gap-2 pr-9">
                  <span className="shrink-0 text-xs font-semibold">{t('wizard.guided.fields.then')}</span>
                  <Input
                    className="h-8"
                    value={c.behavior}
                    maxLength={GUIDED_LIMITS.line}
                    placeholder={t('wizard.guided.fields.behaviorPlaceholder')}
                    onChange={(e) => setCriterion(story.id, c.id, { behavior: e.target.value })}
                  />
                </div>
                <Hints text={c.behavior} language={language} />
              </div>
            ))}
            <Button variant="ghost" size="sm" className="w-fit" onClick={() => setCriteria(story.id, (list) => [...list, createCriterion()])}>
              <PlusIcon /> {t('wizard.guided.fields.addCriterion')}
            </Button>
          </section>
        )
      )}
    </>
  )
}

function NonFunctionalStep({ draft, update, language }: StepProps) {
  const { t } = useTranslation()
  const keys = ['performance', 'security', 'accessibility'] as const
  return (
    <>
      {keys.map((key, i) => (
        <TextField
          key={key}
          id={`guided-${key}`}
          label={t(`wizard.guided.fields.${key}`)}
          placeholder={t(`wizard.guided.fields.${key}Placeholder`)}
          value={draft.nonFunctional[key]}
          language={language}
          singleLine
          autoFocus={i === 0}
          onChange={(value) => update((d) => ({ ...d, nonFunctional: { ...d.nonFunctional, [key]: value } }))}
        />
      ))}
    </>
  )
}

function ArchitectureStep({ draft, update, language }: StepProps) {
  const { t } = useTranslation()
  return (
    <>
      <TextField
        id="guided-components"
        label={t('wizard.guided.fields.components')}
        placeholder={t('wizard.guided.fields.componentsPlaceholder')}
        value={draft.components}
        language={language}
        autoFocus
        onChange={(components) => update((d) => ({ ...d, components }))}
      />
      <TextField
        id="guided-interfaces"
        label={t('wizard.guided.fields.interfaces')}
        placeholder={t('wizard.guided.fields.interfacesPlaceholder')}
        value={draft.interfaces}
        language={language}
        mono
        onChange={(interfaces) => update((d) => ({ ...d, interfaces }))}
      />
      <div className="grid gap-2">
        <Label>{t('wizard.guided.fields.rules')}</Label>
        <ListEditor
          items={draft.rules}
          placeholder={t('wizard.guided.fields.rulesPlaceholder')}
          language={language}
          onChange={(rules) => update((d) => ({ ...d, rules }))}
        />
      </div>
    </>
  )
}

function TasksStep({ draft, update, issues, suggested, onSuggest }: StepProps & { suggested: boolean; onSuggest: () => void }) {
  const { t } = useTranslation()
  const setPhase = (id: string, fn: (p: GuidedDraft['phases'][number]) => GuidedDraft['phases'][number]): void =>
    update((d) => ({ ...d, phases: d.phases.map((p) => (p.id === id ? fn(p) : p)) }))
  const hasContent = draft.phases.some((p) => p.title.trim() || p.tasks.some((x) => x.text.trim()))

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            if (!hasContent || window.confirm(t('wizard.guided.fields.suggestConfirm'))) onSuggest()
          }}
        >
          <SparklesIcon /> {t('wizard.guided.fields.suggest')}
        </Button>
        {suggested && <span className="text-xs text-muted-foreground">{t('wizard.guided.fields.suggested')}</span>}
      </div>
      {draft.phases.map((phase, i) => (
        <fieldset key={phase.id} className="grid gap-2 rounded-lg border p-3" aria-invalid={has(issues, 'taskRequired')}>
          <div className="flex items-center gap-2">
            <Input
              className="h-8 font-medium"
              value={phase.title}
              maxLength={GUIDED_LIMITS.line}
              aria-label={t('wizard.guided.fields.phase')}
              placeholder={t('wizard.guided.fields.phasePlaceholder', { n: i + 1 })}
              onChange={(e) => setPhase(phase.id, (p) => ({ ...p, title: e.target.value }))}
            />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('wizard.guided.fields.removePhase')}
              onClick={() => update((d) => ({ ...d, phases: d.phases.filter((p) => p.id !== phase.id) }))}
            >
              <Trash2Icon />
            </Button>
          </div>
          {phase.tasks.map((task) => (
            <div key={task.id} className="flex items-center gap-2 pl-2">
              <span className="text-muted-foreground select-none">☐</span>
              <Input
                className="h-8"
                value={task.text}
                maxLength={GUIDED_LIMITS.line}
                aria-label={t('wizard.guided.fields.task')}
                onChange={(e) =>
                  setPhase(phase.id, (p) => ({ ...p, tasks: p.tasks.map((x) => (x.id === task.id ? { ...x, text: e.target.value } : x)) }))
                }
              />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('wizard.guided.fields.removeTask')}
                onClick={() =>
                  setPhase(phase.id, (p) => ({ ...p, tasks: p.tasks.length === 1 ? [createTask()] : p.tasks.filter((x) => x.id !== task.id) }))
                }
              >
                <XIcon />
              </Button>
            </div>
          ))}
          <Button variant="ghost" size="sm" className="w-fit" onClick={() => setPhase(phase.id, (p) => ({ ...p, tasks: [...p.tasks, createTask()] }))}>
            <PlusIcon /> {t('wizard.guided.fields.addTask')}
          </Button>
        </fieldset>
      ))}
      <Button variant="ghost" size="sm" className="w-fit" onClick={() => update((d) => ({ ...d, phases: [...d.phases, createPhase()] }))}>
        <PlusIcon /> {t('wizard.guided.fields.addPhase')}
      </Button>
    </>
  )
}

function ReviewStep({ draft, language, onEditStep }: StepProps & { onEditStep: (i: number) => void }) {
  const { t } = useTranslation()
  const bodies = useMemo(() => buildGuidedSpec(draft, language), [draft, language])
  return (
    <>
      <p className="text-sm text-muted-foreground">{t('wizard.guided.review.intro')}</p>
      <div className="flex flex-wrap gap-1.5">
        {GUIDED_STEPS.slice(0, LAST_STEP).map((id, i) => (
          <Button key={id} variant="outline" size="sm" onClick={() => onEditStep(i)}>
            <PencilIcon /> {i + 1}. {t(`wizard.guided.steps.${id}.title`)}
          </Button>
        ))}
      </div>
      <div className="grid gap-2">
        <Label>{t('wizard.guided.review.files')}</Label>
        <Tabs defaultValue="requirements">
          <TabsList>
            {SPEC_FILE_KINDS.map((kind) => (
              <TabsTrigger key={kind} value={kind}>
                {t(`files.${kind}`)}
              </TabsTrigger>
            ))}
          </TabsList>
          {SPEC_FILE_KINDS.map((kind) => (
            <TabsContent key={kind} value={kind} className="mt-2">
              <p className="mb-1 font-mono text-xs text-muted-foreground">
                specs/{draft.slug}/{kind}.md
              </p>
              <pre className="max-h-80 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">
                {bodies[kind]}
              </pre>
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </>
  )
}

// -------------------------------------------------------------- primitives

function Optional() {
  const { t } = useTranslation()
  return <span className="font-normal text-muted-foreground">({t('common.optional')})</span>
}

function TextField(props: {
  id: string
  label: string
  placeholder: string
  value: string
  language: Language
  onChange: (v: string) => void
  invalid?: boolean
  minLength?: number
  singleLine?: boolean
  autoFocus?: boolean
  mono?: boolean
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={props.id}>{props.label}</Label>
      {props.singleLine ? (
        <Input
          id={props.id}
          value={props.value}
          maxLength={GUIDED_LIMITS.line}
          placeholder={props.placeholder}
          aria-invalid={props.invalid}
          autoFocus={props.autoFocus}
          onChange={(e) => props.onChange(e.target.value)}
        />
      ) : (
        <Textarea
          id={props.id}
          value={props.value}
          maxLength={GUIDED_LIMITS.text}
          placeholder={props.placeholder}
          aria-invalid={props.invalid}
          autoFocus={props.autoFocus}
          className={cn(props.mono && 'font-mono text-xs')}
          onChange={(e) => props.onChange(e.target.value)}
        />
      )}
      <Hints text={props.value} language={props.language} minLength={props.minLength} />
    </div>
  )
}

/** Editable list of one-line items: Enter adds a row, Backspace on an empty row removes it. */
function ListEditor(props: {
  items: string[]
  placeholder: string
  language: Language
  onChange: (items: string[]) => void
  invalid?: boolean
  autoFocus?: boolean
}) {
  const { t } = useTranslation()
  const items = props.items.length > 0 ? props.items : ['']
  const refs = useRef<(HTMLInputElement | null)[]>([])
  const [focusIndex, setFocusIndex] = useState<number | null>(null)

  useEffect(() => {
    if (focusIndex === null) return
    refs.current[focusIndex]?.focus()
    setFocusIndex(null)
  }, [focusIndex, items.length])

  const add = (after: number): void => {
    if (items.length >= GUIDED_LIMITS.items) return
    props.onChange([...items.slice(0, after + 1), '', ...items.slice(after + 1)])
    setFocusIndex(after + 1)
  }
  const remove = (i: number): void => {
    props.onChange(items.length === 1 ? [''] : items.filter((_, j) => j !== i))
    setFocusIndex(Math.max(0, i - 1))
  }

  return (
    <div className="grid gap-1.5">
      {items.map((item, i) => (
        <div key={i} className="grid gap-1">
          <div className="flex items-center gap-1.5">
            <span className="w-4 text-center text-muted-foreground">•</span>
            <Input
              ref={(el) => {
                refs.current[i] = el
              }}
              className="h-8"
              value={item}
              maxLength={GUIDED_LIMITS.line}
              placeholder={i === 0 ? props.placeholder : ''}
              aria-invalid={props.invalid && i === 0}
              autoFocus={props.autoFocus && i === 0}
              onChange={(e) => props.onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (item.trim()) add(i)
                } else if (e.key === 'Backspace' && item === '' && items.length > 1) {
                  e.preventDefault()
                  remove(i)
                }
              }}
            />
            <Button variant="ghost" size="icon-sm" aria-label={t('wizard.guided.fields.removeItem')} onClick={() => remove(i)}>
              <XIcon />
            </Button>
          </div>
          <div className="pl-6">
            <Hints text={item} language={props.language} />
          </div>
        </div>
      ))}
      <Button variant="ghost" size="sm" className="w-fit" onClick={() => add(items.length - 1)}>
        <PlusIcon /> {t('wizard.guided.fields.addItem')}
      </Button>
    </div>
  )
}

/** Non-blocking hints about vague wording, with a suggested rewrite. */
function Hints({ text, language, minLength = 0 }: { text: string; language: Language; minLength?: number }) {
  const { t } = useTranslation()
  const hints = useMemo(() => findVagueness(text, language, minLength), [text, language, minLength])
  if (hints.length === 0) return null
  const lines: ReactNode[] = hints.map((h) =>
    h.code === 'tooShort'
      ? t('wizard.guided.hints.tooShort', { min: h.min })
      : `${t('wizard.guided.hints.vague', { term: h.term })} ${t(`wizard.guided.hints.${h.category}`, { term: h.term })}`
  )
  return (
    <ul className="grid gap-0.5 text-xs text-amber-700 dark:text-amber-400">
      {lines.map((line, i) => (
        <li key={i} className="flex gap-1.5">
          <LightbulbIcon className="mt-px size-3.5 shrink-0" /> {line}
        </li>
      ))}
    </ul>
  )
}
