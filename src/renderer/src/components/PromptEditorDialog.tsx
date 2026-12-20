import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2Icon, TriangleAlertIcon, XIcon } from 'lucide-react'
import {
  PROMPT_LIMITS,
  collectTags,
  normalizeTags,
  parseTagInput,
  validatePromptInput,
  type PromptValidationError
} from '@shared/prompt-library'
import type { PromptInput } from '@shared/types'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { describeError, parseAppError } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useAppStore, type PromptEditorState } from '@/store/app-store'

export function PromptEditorDialog() {
  const editor = useAppStore((s) => s.promptEditor)
  const setPromptEditor = useAppStore((s) => s.setPromptEditor)
  return (
    <Dialog open={editor !== null} onOpenChange={(o) => !o && setPromptEditor(null)}>
      <DialogContent className="sm:max-w-2xl">
        {editor && (
          <EditorBody key={editor.mode === 'edit' ? editor.prompt.id : 'new'} editor={editor} />
        )}
      </DialogContent>
    </Dialog>
  )
}

const FIELD_OF: Record<PromptValidationError, 'title' | 'body' | 'description'> = {
  titleRequired: 'title',
  titleTooLong: 'title',
  bodyRequired: 'body',
  bodyTooLong: 'body',
  descriptionTooLong: 'description'
}

function EditorBody({ editor }: { editor: NonNullable<PromptEditorState> }) {
  const { t } = useTranslation()
  const ids = useId()
  const prompts = useAppStore((s) => s.prompts)
  const { createPrompt, updatePrompt, setPromptEditor, toast } = useAppStore.getState()
  const initial = editor.mode === 'edit' ? editor.prompt : null

  const [title, setTitle] = useState(initial?.title ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [body, setBody] = useState(initial?.body ?? '')
  const [tags, setTags] = useState<string[]>(initial?.tags ?? [])
  const [tagDraft, setTagDraft] = useState('')
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState(false)

  const knownTags = useMemo(() => collectTags(prompts).map((x) => x.tag).filter((x) => !tags.includes(x)), [prompts, tags])

  const commitTagDraft = (text = tagDraft): string[] => {
    const next = normalizeTags([...tags, ...parseTagInput(text)])
    setTags(next)
    setTagDraft('')
    return next
  }

  const input = (withTags = tags): PromptInput => ({ title, body, description, tags: withTags })
  const validation = validatePromptInput(input())
  const fieldError = (field: 'title' | 'body' | 'description'): string | null =>
    touched && !validation.ok && FIELD_OF[validation.error] === field ? t(`promptEditor.errors.${validation.error}`) : null

  const save = async (force = false): Promise<void> => {
    setTouched(true)
    const finalTags = tagDraft.trim() ? commitTagDraft() : tags
    const result = validatePromptInput(input(finalTags))
    if (!result.ok) return
    setSaving(true)
    try {
      if (initial) {
        await updatePrompt({ ...result.value, id: initial.id, expectedMtimeMs: initial.mtimeMs, force })
        toast(t('library.saved'), 'success')
      } else {
        const created = await createPrompt(result.value)
        toast(t('library.created', { title: created.title }), 'success')
      }
      setPromptEditor(null)
    } catch (err) {
      if (parseAppError(err).code === 'CONFLICT') setConflict(true)
      else toast(describeError(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  const titleError = fieldError('title')
  const bodyError = fieldError('body')
  const descriptionError = fieldError('description')

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault()
          void save()
        }
      }}
    >
      <DialogHeader>
        <DialogTitle>{t(initial ? 'promptEditor.editTitle' : 'promptEditor.createTitle')}</DialogTitle>
        <DialogDescription>{t('promptEditor.description')}</DialogDescription>
      </DialogHeader>

      <div className="grid gap-1.5">
        <Label htmlFor={`${ids}-title`}>{t('promptEditor.titleLabel')}</Label>
        <Input
          id={`${ids}-title`}
          autoFocus
          value={title}
          maxLength={PROMPT_LIMITS.title}
          placeholder={t('promptEditor.titlePlaceholder')}
          aria-invalid={titleError !== null}
          aria-describedby={titleError ? `${ids}-title-error` : undefined}
          onChange={(e) => setTitle(e.target.value)}
        />
        {titleError && (
          <p id={`${ids}-title-error`} className="text-xs text-destructive">
            {titleError}
          </p>
        )}
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={`${ids}-description`}>
          {t('promptEditor.descriptionLabel')}{' '}
          <span className="font-normal text-muted-foreground">({t('common.optional')})</span>
        </Label>
        <Input
          id={`${ids}-description`}
          value={description}
          maxLength={PROMPT_LIMITS.description}
          placeholder={t('promptEditor.descriptionPlaceholder')}
          aria-invalid={descriptionError !== null}
          onChange={(e) => setDescription(e.target.value)}
        />
        {descriptionError && <p className="text-xs text-destructive">{descriptionError}</p>}
      </div>

      <div className="grid gap-1.5">
        <div className="flex items-baseline justify-between">
          <Label htmlFor={`${ids}-body`}>{t('promptEditor.bodyLabel')}</Label>
          <span className={cn('text-[11px] tabular-nums text-muted-foreground', body.length > PROMPT_LIMITS.body && 'text-destructive')}>
            {t('promptEditor.chars', { count: body.length, max: PROMPT_LIMITS.body })}
          </span>
        </div>
        <textarea
          id={`${ids}-body`}
          value={body}
          rows={14}
          spellCheck={false}
          placeholder={t('promptEditor.bodyPlaceholder')}
          aria-invalid={bodyError !== null}
          aria-describedby={bodyError ? `${ids}-body-error` : undefined}
          onChange={(e) => setBody(e.target.value)}
          className={cn(
            'max-h-[45vh] min-h-40 w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 font-mono text-[13px] leading-relaxed shadow-xs outline-none placeholder:text-muted-foreground dark:bg-input/30',
            'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50',
            'aria-invalid:border-destructive aria-invalid:ring-destructive/20'
          )}
        />
        {bodyError && (
          <p id={`${ids}-body-error`} className="text-xs text-destructive">
            {bodyError}
          </p>
        )}
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={`${ids}-tags`}>
          {t('promptEditor.tagsLabel')}{' '}
          <span className="font-normal text-muted-foreground">({t('common.optional')})</span>
        </Label>
        <div
          className="flex min-h-9 flex-wrap items-center gap-1 rounded-md border border-input px-2 py-1 shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 dark:bg-input/30"
          onClick={() => document.getElementById(`${ids}-tags`)?.focus()}
        >
          {tags.map((tag) => (
            <span key={tag} className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs">
              #{tag}
              <button
                type="button"
                aria-label={t('promptEditor.removeTag', { tag })}
                className="opacity-60 hover:opacity-100"
                onClick={() => setTags(tags.filter((x) => x !== tag))}
              >
                <XIcon className="size-3" />
              </button>
            </span>
          ))}
          <input
            id={`${ids}-tags`}
            list={`${ids}-known-tags`}
            value={tagDraft}
            disabled={tags.length >= PROMPT_LIMITS.tags}
            placeholder={tags.length === 0 ? t('promptEditor.tagsPlaceholder') : ''}
            aria-describedby={`${ids}-tags-hint`}
            className="h-7 min-w-32 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            onChange={(e) => {
              const value = e.target.value
              if (value.includes(',')) commitTagDraft(value)
              else setTagDraft(value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && tagDraft.trim()) {
                e.preventDefault()
                e.stopPropagation()
                commitTagDraft()
              } else if (e.key === 'Backspace' && tagDraft === '' && tags.length > 0) {
                setTags(tags.slice(0, -1))
              }
            }}
            onBlur={() => tagDraft.trim() && commitTagDraft()}
          />
          <datalist id={`${ids}-known-tags`}>
            {knownTags.map((tag) => (
              <option key={tag} value={tag} />
            ))}
          </datalist>
        </div>
        <p id={`${ids}-tags-hint`} className="text-[11px] text-muted-foreground">
          {t('promptEditor.tagsHint')}
        </p>
      </div>

      {conflict && (
        <div role="alert" className="flex items-center gap-3 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          <TriangleAlertIcon className="size-4 shrink-0 text-warning" />
          <span className="flex-1">{t('promptEditor.conflict')}</span>
          <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void save(true)}>
            {t('promptEditor.overwrite')}
          </Button>
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => setPromptEditor(null)}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving}>
          {saving && <Loader2Icon className="animate-spin" />}
          {t(initial ? 'common.save' : 'common.create')}
        </Button>
      </DialogFooter>
    </form>
  )
}
