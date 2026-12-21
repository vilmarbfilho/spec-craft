import type {
  AppInfo,
  CreateGuidedSpecInput,
  CreateSpecInput,
  DraftFile,
  DraftListResult,
  Language,
  PromptEntry,
  PromptInput,
  PromptListResult,
  PromptLocation,
  ProjectState,
  SaveDraftInput,
  Settings,
  SpecFile,
  SpecFileKind,
  SpecStatus,
  SpecSummary,
  TemplateInfo,
  UpdatePromptInput,
  WriteResult,
  WriteSpecFileInput
} from './types'

/**
 * Single source of truth for every IPC channel: name → [args, result].
 * Both `ipcMain.handle` registrations and the preload bridge are typed from it.
 */
export interface IpcContract {
  'app:info': [[], AppInfo]
  'settings:get': [[], Settings]
  'settings:update': [[patch: Partial<Settings>], Settings]
  'recents:remove': [[path: string], Settings]
  'project:pick': [[], string | null]
  'project:open': [[path: string], ProjectState]
  'project:close': [[], void]
  'project:state': [[], ProjectState]
  'project:initSpecs': [[], ProjectState]
  'project:reveal': [[target: { slug?: string; templates?: boolean }], void]
  'spec:read': [[slug: string, kind: SpecFileKind], SpecFile]
  'spec:write': [[input: WriteSpecFileInput], WriteResult]
  'spec:setStatus': [[slug: string, status: SpecStatus], void]
  'spec:create': [[input: CreateSpecInput], SpecSummary]
  'spec:createGuided': [[input: CreateGuidedSpecInput], SpecSummary]
  'drafts:list': [[], DraftListResult]
  'drafts:get': [[id: string], DraftFile]
  'drafts:save': [[input: SaveDraftInput], DraftFile]
  'drafts:delete': [[id: string], void]
  'templates:list': [[language: Language], TemplateInfo[]]
  'templates:eject': [[builtinId: string, name: string, language: Language], void]
  'templates:delete': [[templateId: string], void]
  'clipboard:write': [[text: string], void]
  'prompts:location': [[], PromptLocation]
  'prompts:pickDir': [[], string | null]
  'prompts:list': [[], PromptListResult]
  'prompts:get': [[id: string], PromptEntry]
  'prompts:create': [[input: PromptInput], PromptEntry]
  'prompts:update': [[input: UpdatePromptInput], PromptEntry]
  'prompts:delete': [[id: string], void]
  'prompts:reveal': [[], void]
}

export type IpcChannel = keyof IpcContract
export type IpcArgs<C extends IpcChannel> = IpcContract[C][0]
export type IpcReturn<C extends IpcChannel> = IpcContract[C][1]

/** Channel used for main → renderer file-system notifications. */
export const FS_EVENT_CHANNEL = 'fs:event'
