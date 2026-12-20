/**
 * Types shared between the main process, the preload bridge and the renderer.
 * Everything here must be serializable through Electron's structured clone.
 */

export const SPEC_STATUSES = ['draft', 'in-progress', 'completed'] as const
export type SpecStatus = (typeof SPEC_STATUSES)[number]

export const SPEC_FILE_KINDS = ['requirements', 'design', 'tasks'] as const
export type SpecFileKind = (typeof SPEC_FILE_KINDS)[number]

export const SUPPORTED_LANGUAGES = ['pt-BR', 'en', 'es'] as const
export type Language = (typeof SUPPORTED_LANGUAGES)[number]
export type LanguagePreference = Language | 'system'
export type ThemePreference = 'system' | 'light' | 'dark'

/** Name of the specs root folder inside a project. */
export const SPECS_DIR = 'specs'
/** Name of the project-local templates folder inside `specs/`. */
export const TEMPLATES_DIR = '.templates'
/** Name of the project-local prompt library folder inside `specs/`. */
export const PROMPTS_DIR = '.prompts'
/** Name of the project-local folder holding guided-wizard drafts inside `specs/`. */
export const DRAFTS_DIR = '.drafts'

export interface SpecFrontmatter {
  module: string
  title: string
  status: SpecStatus
  version: string
  updated_at: string
  [key: string]: unknown
}

export interface TaskProgress {
  done: number
  total: number
}

/** Lightweight description of a spec module, used by the sidebar. */
export interface SpecSummary {
  slug: string
  title: string
  status: SpecStatus
  version: string
  updatedAt: string | null
  files: Record<SpecFileKind, boolean>
  progress: TaskProgress
}

export interface ProjectState {
  root: string
  name: string
  specsDir: string
  specsExists: boolean
  specs: SpecSummary[]
}

export interface SpecFile {
  slug: string
  kind: SpecFileKind
  exists: boolean
  /** Parsed frontmatter, or null when the file has none / is missing. */
  frontmatter: Partial<SpecFrontmatter> | null
  /** Markdown body without the frontmatter block. */
  body: string
  /** Number of lines occupied by the frontmatter (to map body lines to file lines). */
  bodyLineOffset: number
  /** Modification time used for optimistic concurrency control. */
  mtimeMs: number | null
}

export interface WriteSpecFileInput {
  slug: string
  kind: SpecFileKind
  body: string
  /** mtime observed when the file was last read; null means "file did not exist". */
  expectedMtimeMs: number | null
  /** Overwrite even if the file changed on disk since it was read. */
  force?: boolean
}

export interface WriteResult {
  mtimeMs: number
}

export type TemplateSource = 'builtin' | 'local'

export interface TemplateInfo {
  /** `builtin:<name>` or `local:<folder>` */
  id: string
  name: string
  source: TemplateSource
  description: string
  /** Which of the three template files are present (built-ins always have all). */
  files: Record<SpecFileKind, boolean>
}

export interface CreateSpecInput {
  slug: string
  title: string
  templateId: string
  requirements: string[]
  /** Language used to pick localized built-in templates. */
  language: Language
}

// ------------------------------------------------------- guided wizard (SDD)

/** `when` → "WHEN … THEN … SHALL", `if` → "IF … THEN … SHALL". */
export type CriterionKind = 'when' | 'if'

export interface GuidedCriterion {
  /** Local id, only used as a React key. */
  id: string
  kind: CriterionKind
  condition: string
  behavior: string
}

export interface GuidedStory {
  id: string
  role: string
  want: string
  benefit: string
  criteria: GuidedCriterion[]
}

export interface GuidedTask {
  id: string
  text: string
}

export interface GuidedPhase {
  id: string
  title: string
  tasks: GuidedTask[]
}

export interface GuidedNonFunctional {
  performance: string
  security: string
  accessibility: string
}

/** Answers of the guided wizard, persisted as JSON in `specs/.drafts/<id>.json`. */
export interface GuidedDraft {
  schemaVersion: number
  /** Random hex id, also the file name. */
  id: string
  createdAt: string
  updatedAt: string
  /** Index of the step the user was on (to resume). */
  step: number
  title: string
  slug: string
  slugTouched: boolean
  problem: string
  goal: string
  scopeIn: string[]
  scopeOut: string[]
  stories: GuidedStory[]
  nonFunctional: GuidedNonFunctional
  components: string
  interfaces: string
  rules: string[]
  phases: GuidedPhase[]
}

export interface DraftSummary {
  id: string
  title: string
  slug: string
  step: number
  updatedAt: string
  mtimeMs: number
}

export interface DraftListResult {
  drafts: DraftSummary[]
  /** Files in `.drafts` that could not be read (ignored, never deleted). */
  skipped: number
}

export interface DraftFile {
  draft: GuidedDraft
  mtimeMs: number
}

export interface SaveDraftInput {
  draft: GuidedDraft
  /** mtime observed at the last read/save; null means "not saved yet". */
  expectedMtimeMs: number | null
  /** Overwrite even if the file changed on disk since it was read. */
  force?: boolean
}

export interface CreateGuidedSpecInput {
  draft: GuidedDraft
  language: Language
}

export interface Settings {
  language: LanguagePreference
  theme: ThemePreference
  recentProjects: string[]
  lastProject: string | null
  promptLibrary: PromptLibrarySettings
}

// ------------------------------------------------------------ prompt library

/** Where the prompt library lives: inside `<project>/specs/.prompts` or a user-chosen folder. */
export type PromptLocationMode = 'specs' | 'custom'

export interface PromptLibrarySettings {
  location: PromptLocationMode
  /** Absolute path used when `location` is `custom` (global, valid for every project). */
  customDir: string | null
}

export interface PromptEntry {
  /** Random hex id, also the file name (`<id>.md`). */
  id: string
  title: string
  body: string
  tags: string[]
  description?: string
  createdAt: string
  updatedAt: string
  /** Modification time used for optimistic concurrency control. */
  mtimeMs: number
}

export interface PromptInput {
  title: string
  body: string
  tags: string[]
  description?: string
}

export interface UpdatePromptInput extends PromptInput {
  id: string
  /** mtime observed when the prompt was last read. */
  expectedMtimeMs: number
  /** Overwrite even if the file changed on disk since it was read. */
  force?: boolean
}

export type PromptLocationStatus =
  | 'ok'
  | 'NO_PROJECT'
  | 'SPECS_MISSING'
  | 'NO_CUSTOM_DIR'
  | 'PROMPT_DIR_MISSING'
  | 'PROMPT_DIR_UNWRITABLE'

export interface PromptLocation {
  mode: PromptLocationMode
  /** Resolved folder, or null when it cannot be determined (no project / no custom dir). */
  dir: string | null
  status: PromptLocationStatus
}

export interface PromptListResult {
  location: PromptLocation
  prompts: PromptEntry[]
  /** Number of `.md` files that could not be read as prompts (ignored, never deleted). */
  skipped: number
}

export interface AppInfo {
  version: string
  platform: string
  systemLocale: string
}

/** File-system notifications pushed from main to renderer. */
export type FsEvent =
  | { type: 'specs-changed' }
  | { type: 'file-changed'; slug: string; kind: SpecFileKind }
  | { type: 'file-removed'; slug: string; kind: SpecFileKind }

export type AppErrorCode =
  | 'NO_PROJECT'
  | 'SPECS_MISSING'
  | 'INVALID_SLUG'
  | 'MODULE_EXISTS'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'INVALID_TEMPLATE'
  | 'INVALID_PATH'
  | 'INVALID_PROMPT'
  | 'PROMPT_DIR_MISSING'
  | 'PROMPT_DIR_UNWRITABLE'
  | 'INVALID_DRAFT'
  | 'IO'

export interface AppErrorShape {
  code: AppErrorCode
  message: string
}

/** Envelope used by every IPC handler so errors keep their code across the bridge. */
export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: AppErrorShape }
