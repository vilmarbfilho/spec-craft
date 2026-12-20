import { create } from 'zustand'
import type {
  AppInfo,
  Language,
  ProjectState,
  PromptEntry,
  PromptInput,
  PromptLocation,
  UpdatePromptInput,
  Settings,
  SpecFileKind,
  SpecSummary
} from '@shared/types'
import { api, describeError } from '@/lib/api'
import i18n, { resolveLanguage } from '@/i18n'

export interface Toast {
  id: number
  message: string
  variant: 'default' | 'success' | 'error'
}

type DialogName = 'wizard' | 'export' | 'settings' | 'templates'

export type MainView = 'specs' | 'library'
export type PromptsStatus = 'idle' | 'loading' | 'ready' | 'error'
export type PromptEditorState = { mode: 'create' } | { mode: 'edit'; prompt: PromptEntry } | null

interface AppState {
  ready: boolean
  appInfo: AppInfo | null
  settings: Settings | null
  language: Language
  project: ProjectState | null
  projectLoading: boolean
  selectedSlug: string | null
  activeTab: SpecFileKind
  /** Slug of the selected module when it vanished from disk (shows a notice). */
  removedSlug: string | null
  dialog: DialogName | null
  toasts: Toast[]

  view: MainView
  prompts: PromptEntry[]
  promptsStatus: PromptsStatus
  promptsError: string | null
  promptLocation: PromptLocation | null
  promptsSkipped: number
  selectedPromptId: string | null
  promptEditor: PromptEditorState

  init: () => Promise<void>
  openProject: (path?: string) => Promise<void>
  closeProject: () => Promise<void>
  refreshProject: () => Promise<void>
  initSpecs: () => Promise<void>
  select: (slug: string | null) => void
  setTab: (tab: SpecFileKind) => void
  setDialog: (dialog: DialogName | null) => void
  updateSettings: (patch: Partial<Settings>) => Promise<void>
  removeRecent: (path: string) => Promise<void>
  toast: (message: string, variant?: Toast['variant']) => void
  dismissToast: (id: number) => void
  selectedSpec: () => SpecSummary | null

  setView: (view: MainView) => void
  loadPrompts: (opts?: { silent?: boolean }) => Promise<void>
  selectPrompt: (id: string | null) => void
  setPromptEditor: (state: PromptEditorState) => void
  /** Throws on failure so the editor can show validation/conflict errors. */
  createPrompt: (input: PromptInput) => Promise<PromptEntry>
  updatePrompt: (input: UpdatePromptInput) => Promise<PromptEntry>
  deletePrompt: (id: string) => Promise<void>
  duplicatePrompt: (prompt: PromptEntry) => Promise<void>
  copyPrompt: (prompt: PromptEntry) => Promise<void>
}

let promptsRequest = 0

const sortPrompts = (list: PromptEntry[]): PromptEntry[] =>
  [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title))

let toastSeq = 0

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  appInfo: null,
  settings: null,
  language: 'en',
  project: null,
  projectLoading: false,
  selectedSlug: null,
  activeTab: 'requirements',
  removedSlug: null,
  dialog: null,
  toasts: [],

  view: 'specs',
  prompts: [],
  promptsStatus: 'idle',
  promptsError: null,
  promptLocation: null,
  promptsSkipped: 0,
  selectedPromptId: null,
  promptEditor: null,

  init: async () => {
    const [appInfo, settings] = await Promise.all([api.app.info(), api.settings.get()])
    const language = resolveLanguage(settings.language, appInfo.systemLocale)
    await i18n.changeLanguage(language)
    set({ appInfo, settings, language, ready: true })
    if (settings.lastProject) {
      await get().openProject(settings.lastProject)
    }
  },

  openProject: async (path) => {
    const target = path ?? (await api.project.pick())
    if (!target) return
    set({ projectLoading: true })
    try {
      const project = await api.project.open(target)
      const settings = await api.settings.get()
      set({ project, settings, selectedSlug: project.specs[0]?.slug ?? null, removedSlug: null })
    } catch (err) {
      get().toast(i18n.t('errors.openProject', { message: describeError(err) }), 'error')
      // A stale "last project" (moved/deleted folder) shouldn't be retried at every launch.
      if (get().settings?.lastProject === target) await get().updateSettings({ lastProject: null })
    } finally {
      set({ projectLoading: false })
    }
  },

  closeProject: async () => {
    await api.project.close()
    set({ project: null, selectedSlug: null, removedSlug: null, settings: await api.settings.get() })
  },

  refreshProject: async () => {
    if (!get().project) return
    try {
      const project = await api.project.state()
      const { selectedSlug } = get()
      const stillExists = selectedSlug ? project.specs.some((s) => s.slug === selectedSlug) : true
      set({
        project,
        ...(stillExists ? {} : { selectedSlug: null, removedSlug: selectedSlug })
      })
    } catch (err) {
      get().toast(describeError(err), 'error')
    }
  },

  initSpecs: async () => {
    try {
      set({ project: await api.project.initSpecs() })
    } catch (err) {
      get().toast(describeError(err), 'error')
    }
  },

  select: (slug) => set({ selectedSlug: slug, removedSlug: null, view: 'specs' }),
  setTab: (tab) => set({ activeTab: tab }),
  setDialog: (dialog) => set({ dialog }),

  updateSettings: async (patch) => {
    const settings = await api.settings.update(patch)
    const systemLocale = get().appInfo?.systemLocale ?? navigator.language
    const language = resolveLanguage(settings.language, systemLocale)
    if (language !== i18n.language) await i18n.changeLanguage(language)
    set({ settings, language })
  },

  removeRecent: async (path) => {
    set({ settings: await api.settings.removeRecent(path) })
  },

  toast: (message, variant = 'default') => {
    const id = ++toastSeq
    set((s) => ({ toasts: [...s.toasts, { id, message, variant }] }))
    setTimeout(() => get().dismissToast(id), variant === 'error' ? 6000 : 3000)
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  selectedSpec: () => {
    const { project, selectedSlug } = get()
    return project?.specs.find((s) => s.slug === selectedSlug) ?? null
  },

  // --------------------------------------------------------- prompt library

  setView: (view) => set({ view }),

  loadPrompts: async ({ silent = false } = {}) => {
    const request = ++promptsRequest
    if (!silent) set({ promptsStatus: 'loading', promptsError: null })
    try {
      const { location, prompts, skipped } = await api.prompts.list()
      // Ignore responses that were superseded (project or settings changed meanwhile).
      if (request !== promptsRequest) return
      const { selectedPromptId } = get()
      set({
        promptLocation: location,
        prompts,
        promptsSkipped: skipped,
        promptsStatus: 'ready',
        promptsError: null,
        selectedPromptId: prompts.some((p) => p.id === selectedPromptId) ? selectedPromptId : (prompts[0]?.id ?? null)
      })
    } catch (err) {
      if (request !== promptsRequest) return
      set({ promptsStatus: 'error', promptsError: describeError(err) })
    }
  },

  selectPrompt: (id) => set({ selectedPromptId: id }),
  setPromptEditor: (promptEditor) => set({ promptEditor }),

  createPrompt: async (input) => {
    const prompt = await api.prompts.create(input)
    set((s) => ({ prompts: sortPrompts([prompt, ...s.prompts]), selectedPromptId: prompt.id }))
    return prompt
  },

  updatePrompt: async (input) => {
    const prompt = await api.prompts.update(input)
    set((s) => ({ prompts: sortPrompts(s.prompts.map((p) => (p.id === prompt.id ? prompt : p))) }))
    return prompt
  },

  deletePrompt: async (id) => {
    try {
      await api.prompts.remove(id)
      set((s) => {
        const index = s.prompts.findIndex((p) => p.id === id)
        const prompts = s.prompts.filter((p) => p.id !== id)
        const next = prompts[Math.min(index, prompts.length - 1)]?.id ?? null
        return { prompts, selectedPromptId: s.selectedPromptId === id ? next : s.selectedPromptId }
      })
      get().toast(i18n.t('library.deleted'), 'success')
    } catch (err) {
      get().toast(describeError(err), 'error')
      void get().loadPrompts({ silent: true })
    }
  },

  duplicatePrompt: async (prompt) => {
    try {
      const title = i18n.t('library.duplicateTitle', { title: prompt.title }).slice(0, 200)
      await get().createPrompt({ title, body: prompt.body, tags: prompt.tags, description: prompt.description })
      get().toast(i18n.t('library.duplicated'), 'success')
    } catch (err) {
      get().toast(describeError(err), 'error')
    }
  },

  copyPrompt: async (prompt) => {
    try {
      await api.clipboard.write(prompt.body)
      get().toast(i18n.t('library.copied'), 'success')
    } catch (err) {
      get().toast(describeError(err), 'error')
    }
  }
}))

/** Reactive selector for the currently selected spec summary. */
export function useSelectedSpec(): SpecSummary | null {
  return useAppStore((s) => s.project?.specs.find((x) => x.slug === s.selectedSlug) ?? null)
}
