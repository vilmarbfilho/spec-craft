import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowLeftIcon,
  BookMarkedIcon,
  CopyIcon,
  CopyPlusIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  Loader2Icon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SettingsIcon,
  Trash2Icon,
  TriangleAlertIcon,
  XIcon
} from 'lucide-react'
import { collectTags, searchPrompts } from '@shared/prompt-library'
import type { PromptEntry, PromptLocationStatus } from '@shared/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { api, describeError } from '@/lib/api'
import { cn, formatRelative } from '@/lib/utils'
import { useAppStore } from '@/store/app-store'

const PREVIEW_CHARS = 160

export function PromptLibrary() {
  const { t } = useTranslation()
  const project = useAppStore((s) => s.project)
  const settings = useAppStore((s) => s.settings)
  const appInfo = useAppStore((s) => s.appInfo)
  const status = useAppStore((s) => s.promptsStatus)
  const error = useAppStore((s) => s.promptsError)
  const location = useAppStore((s) => s.promptLocation)
  const prompts = useAppStore((s) => s.prompts)
  const skipped = useAppStore((s) => s.promptsSkipped)
  const { loadPrompts, setView, setPromptEditor, toast } = useAppStore.getState()
  const libraryMode = settings?.promptLibrary.location
  const customDir = settings?.promptLibrary.customDir

  // Reload whenever the resolved location may have changed.
  useEffect(() => {
    void loadPrompts()
  }, [loadPrompts, project?.root, project?.specsExists, libraryMode, customDir])

  // Pick up external edits (git pull, another editor, a re-mounted drive) when the window regains focus.
  useEffect(() => {
    const onFocus = (): void => void loadPrompts({ silent: true })
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [loadPrompts])

  const reveal = (): void => void api.prompts.reveal().catch((e) => toast(describeError(e), 'error'))
  const available = location?.status === 'ok'
  const showSpacer = !project && appInfo?.platform === 'darwin'

  let content: React.ReactNode
  if (status === 'error') content = <LoadError message={error ?? ''} />
  else if (!location || (status === 'loading' && prompts.length === 0)) content = <Loading />
  else if (location.status !== 'ok') content = <Unavailable status={location.status} path={location.dir} />
  else if (prompts.length === 0) content = <EmptyLibrary />
  else content = <LibraryBrowser />

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <header className={cn('app-drag flex shrink-0 items-start gap-4 border-b px-6 pb-3', showSpacer ? 'pt-11' : 'pt-4')}>
        {!project && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="app-no-drag mt-0.5"
            aria-label={t('library.back')}
            title={t('library.back')}
            onClick={() => setView('specs')}
          >
            <ArrowLeftIcon />
          </Button>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 truncate text-xl font-semibold tracking-tight">
            <BookMarkedIcon className="size-5 text-primary" /> {t('library.title')}
          </h1>
          {location?.dir && (
            <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground" title={location.dir}>
              {t('library.storedIn', { path: location.dir })}
            </p>
          )}
        </div>
        <div className="app-no-drag flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon-sm"
            title={t('library.refresh')}
            aria-label={t('library.refresh')}
            onClick={() => void loadPrompts()}
          >
            <RefreshCwIcon className={cn(status === 'loading' && 'animate-spin')} />
          </Button>
          {available && (
            <Button variant="ghost" size="icon-sm" title={t('library.reveal')} aria-label={t('library.reveal')} onClick={reveal}>
              <FolderOpenIcon />
            </Button>
          )}
          <Button size="sm" disabled={!available} onClick={() => setPromptEditor({ mode: 'create' })}>
            <PlusIcon /> {t('library.newPrompt')}
          </Button>
        </div>
      </header>
      {available && skipped > 0 && (
        <p className="flex items-center gap-2 border-b border-warning/40 bg-warning/10 px-6 py-1.5 text-xs">
          <TriangleAlertIcon className="size-3.5 text-warning" /> {t('library.skipped', { count: skipped })}
        </p>
      )}
      <div className="flex min-h-0 flex-1">{content}</div>
    </div>
  )
}

// ------------------------------------------------------------------ states

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 items-center justify-center p-8">{children}</div>
}

function Loading() {
  const { t } = useTranslation()
  return (
    <Centered>
      <Loader2Icon className="size-5 animate-spin text-muted-foreground" aria-label={t('common.loading')} />
    </Centered>
  )
}

function LoadError({ message }: { message: string }) {
  const { t } = useTranslation()
  const loadPrompts = useAppStore((s) => s.loadPrompts)
  return (
    <Centered>
      <div role="alert" className="flex max-w-md flex-col items-center gap-4 text-center">
        <TriangleAlertIcon className="size-10 text-destructive" />
        <p className="text-sm text-muted-foreground">{t('library.loadError', { message })}</p>
        <Button onClick={() => void loadPrompts()}>
          <RefreshCwIcon /> {t('common.retry')}
        </Button>
      </div>
    </Centered>
  )
}

function Unavailable({ status, path }: { status: Exclude<PromptLocationStatus, 'ok'>; path: string | null }) {
  const { t } = useTranslation()
  const projectLoading = useAppStore((s) => s.projectLoading)
  const { setDialog, openProject, initSpecs } = useAppStore.getState()
  return (
    <Centered>
      <div className="flex max-w-md flex-col items-center gap-4 rounded-xl border border-dashed p-10 text-center">
        <BookMarkedIcon className="size-10 text-muted-foreground" />
        <h2 className="text-lg font-semibold">{t(`library.unavailable.${status}`)}</h2>
        <p className="text-sm break-words text-muted-foreground">
          {t(`library.unavailable.${status}Description`, { path: path ?? '' })}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          {status === 'NO_PROJECT' && (
            <Button onClick={() => void openProject()} disabled={projectLoading}>
              <FolderOpenIcon /> {t('library.openProject')}
            </Button>
          )}
          {status === 'SPECS_MISSING' && (
            <Button onClick={() => void initSpecs()}>
              <FolderPlusIcon /> {t('library.initSpecs')}
            </Button>
          )}
          <Button variant={status === 'NO_PROJECT' || status === 'SPECS_MISSING' ? 'outline' : 'default'} onClick={() => setDialog('settings')}>
            <SettingsIcon /> {t('library.configure')}
          </Button>
        </div>
      </div>
    </Centered>
  )
}

function EmptyLibrary() {
  const { t } = useTranslation()
  const setPromptEditor = useAppStore((s) => s.setPromptEditor)
  return (
    <Centered>
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        <BookMarkedIcon className="size-10 text-muted-foreground/60" />
        <h2 className="text-lg font-semibold">{t('library.noPrompts')}</h2>
        <p className="text-sm text-muted-foreground">{t('library.noPromptsDescription')}</p>
        <Button onClick={() => setPromptEditor({ mode: 'create' })}>
          <PlusIcon /> {t('library.newPrompt')}
        </Button>
      </div>
    </Centered>
  )
}

// ----------------------------------------------------------------- browser

function LibraryBrowser() {
  const { t } = useTranslation()
  const prompts = useAppStore((s) => s.prompts)
  const selectedId = useAppStore((s) => s.selectedPromptId)
  const platform = useAppStore((s) => s.appInfo?.platform)
  const { selectPrompt, setPromptEditor, copyPrompt } = useAppStore.getState()
  const [query, setQuery] = useState('')
  const [activeTags, setActiveTags] = useState<string[]>([])
  const deferredQuery = useDeferredValue(query)
  const listRef = useRef<HTMLUListElement>(null)

  const tags = useMemo(() => collectTags(prompts), [prompts])
  const results = useMemo(
    () => searchPrompts(prompts, { query: deferredQuery, tags: activeTags }),
    [prompts, deferredQuery, activeTags]
  )
  // Drop tag filters that no longer exist (e.g. after deleting the last prompt with a tag).
  useEffect(() => {
    setActiveTags((current) => {
      const next = current.filter((tag) => tags.some((x) => x.tag === tag))
      return next.length === current.length ? current : next
    })
  }, [tags])

  const selected = results.find((p) => p.id === selectedId) ?? null
  const filtered = query.trim() !== '' || activeTags.length > 0
  const toggleTag = (tag: string): void =>
    setActiveTags((cur) => (cur.includes(tag) ? cur.filter((x) => x !== tag) : [...cur, tag]))
  const clearFilters = (): void => {
    setQuery('')
    setActiveTags([])
  }

  const focusItem = (id: string): void => {
    selectPrompt(id)
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-id="${id}"]`)?.focus())
  }

  const onListKeyDown = (e: React.KeyboardEvent<HTMLUListElement>): void => {
    if (results.length === 0) return
    const index = results.findIndex((p) => p.id === selectedId)
    const move = (to: number): void => {
      e.preventDefault()
      focusItem(results[Math.max(0, Math.min(results.length - 1, to))].id)
    }
    if (e.key === 'ArrowDown') move(index + 1)
    else if (e.key === 'ArrowUp') move(index - 1)
    else if (e.key === 'Home') move(0)
    else if (e.key === 'End') move(results.length - 1)
    else if (e.key === 'Enter' && selected) {
      e.preventDefault()
      setPromptEditor({ mode: 'edit', prompt: selected })
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && selected) {
      if (window.getSelection()?.toString()) return
      e.preventDefault()
      void copyPrompt(selected)
    }
  }

  return (
    <>
      <section className="flex w-80 shrink-0 flex-col border-r" aria-label={t('library.title')}>
        <div className="flex flex-col gap-2 border-b p-3">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' && results[0]) {
                  e.preventDefault()
                  focusItem((selected ?? results[0]).id)
                } else if (e.key === 'Escape' && query) {
                  e.preventDefault()
                  setQuery('')
                }
              }}
              placeholder={t('library.search')}
              aria-label={t('library.searchLabel')}
              className="h-8 pl-8 text-xs"
            />
          </div>
          {tags.length > 0 && (
            <div role="group" aria-label={t('library.tagsLabel')} className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
              {tags.map(({ tag, count }) => {
                const active = activeTags.includes(tag)
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleTag(tag)}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition-colors hover:bg-accent',
                      active && 'border-primary bg-primary/10 text-primary hover:bg-primary/15'
                    )}
                  >
                    #{tag}
                    <span className="tabular-nums text-muted-foreground">{count}</span>
                  </button>
                )
              })}
            </div>
          )}
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span aria-live="polite">{t('library.resultsCount', { count: results.length, total: prompts.length })}</span>
            {filtered && (
              <button type="button" className="hover:text-foreground hover:underline" onClick={clearFilters}>
                {t('library.clearFilters')}
              </button>
            )}
          </div>
        </div>

        {results.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground">
            <p>{t('library.noResults')}</p>
            <Button size="sm" variant="outline" onClick={clearFilters}>
              <XIcon /> {t('library.clearFilters')}
            </Button>
          </div>
        ) : (
          <ul
            ref={listRef}
            role="listbox"
            aria-label={t('library.title')}
            className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-2"
            onKeyDown={onListKeyDown}
          >
            {results.map((prompt) => (
              <PromptItem
                key={prompt.id}
                prompt={prompt}
                selected={prompt.id === selected?.id}
                focusable={prompt.id === (selected ?? results[0]).id}
                onSelect={() => selectPrompt(prompt.id)}
                onOpen={() => setPromptEditor({ mode: 'edit', prompt })}
              />
            ))}
          </ul>
        )}
        <p className="border-t px-3 py-1.5 text-[10px] text-muted-foreground">
          {t('library.keyboardHint', { mod: platform === 'darwin' ? '⌘' : 'Ctrl' })}
        </p>
      </section>

      <div className="min-w-0 flex-1 overflow-y-auto">
        {selected ? (
          <PromptDetail prompt={selected} />
        ) : (
          <Centered>
            <p className="text-sm text-muted-foreground">{t('library.selectPrompt')}</p>
          </Centered>
        )}
      </div>
    </>
  )
}

function PromptItem({
  prompt,
  selected,
  focusable,
  onSelect,
  onOpen
}: {
  prompt: PromptEntry
  selected: boolean
  focusable: boolean
  onSelect: () => void
  onOpen: () => void
}) {
  const preview = prompt.body.length > PREVIEW_CHARS ? `${prompt.body.slice(0, PREVIEW_CHARS)}…` : prompt.body
  return (
    <li
      role="option"
      aria-selected={selected}
      tabIndex={focusable ? 0 : -1}
      data-id={prompt.id}
      onClick={onSelect}
      onFocus={onSelect}
      onDoubleClick={onOpen}
      className={cn(
        'flex cursor-default flex-col gap-1 rounded-md px-3 py-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
        selected ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60'
      )}
    >
      <span className="truncate text-sm font-medium">{prompt.title}</span>
      <span className="line-clamp-2 text-xs break-words text-muted-foreground">{prompt.description ?? preview}</span>
      {prompt.tags.length > 0 && (
        <span className="flex flex-wrap gap-1">
          {prompt.tags.slice(0, 4).map((tag) => (
            <span key={tag} className="text-[10px] text-muted-foreground">
              #{tag}
            </span>
          ))}
          {prompt.tags.length > 4 && <span className="text-[10px] text-muted-foreground">+{prompt.tags.length - 4}</span>}
        </span>
      )}
    </li>
  )
}

function PromptDetail({ prompt }: { prompt: PromptEntry }) {
  const { t, i18n } = useTranslation()
  const { setPromptEditor, copyPrompt, duplicatePrompt, deletePrompt } = useAppStore.getState()
  const [confirmDelete, setConfirmDelete] = useState(false)

  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold break-words">{prompt.title}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('library.updated', { date: formatRelative(prompt.updatedAt, i18n.language) })}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button size="sm" onClick={() => void copyPrompt(prompt)}>
            <CopyIcon /> {t('library.copy')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setPromptEditor({ mode: 'edit', prompt })}>
            <PencilIcon /> {t('library.edit')}
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            title={t('library.duplicate')}
            aria-label={t('library.duplicate')}
            onClick={() => void duplicatePrompt(prompt)}
          >
            <CopyPlusIcon />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            className="text-destructive"
            title={t('common.delete')}
            aria-label={t('common.delete')}
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2Icon />
          </Button>
        </div>
      </div>

      {prompt.description && <p className="text-sm text-muted-foreground">{prompt.description}</p>}
      {prompt.tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {prompt.tags.map((tag) => (
            <Badge key={tag} variant="secondary">
              #{tag}
            </Badge>
          ))}
        </div>
      )}

      <pre className="rounded-lg border bg-muted/40 p-4 font-mono text-[13px] leading-relaxed break-words whitespace-pre-wrap select-text">
        {prompt.body}
      </pre>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('library.deleteConfirm', { title: prompt.title })}</AlertDialogTitle>
          <AlertDialogDescription>{t('library.deleteDescription', { file: `${prompt.id}.md` })}</AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void deletePrompt(prompt.id)}>{t('common.delete')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  )
}
