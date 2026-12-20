import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CheckCircle2Icon,
  FolderIcon,
  FolderOpenIcon,
  FolderSearchIcon,
  InfoIcon,
  MonitorIcon,
  MoonIcon,
  SunIcon,
  TriangleAlertIcon
} from 'lucide-react'
import type { LanguagePreference, PromptLocation, PromptLocationMode, ThemePreference } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, describeError } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/app-store'

const LANGUAGES: { value: LanguagePreference; label?: string }[] = [
  { value: 'system' },
  { value: 'pt-BR', label: 'Português (Brasil)' },
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Español' }
]

export function SettingsDialog() {
  const { t } = useTranslation()
  const open = useAppStore((s) => s.dialog === 'settings')
  const settings = useAppStore((s) => s.settings)
  const appInfo = useAppStore((s) => s.appInfo)
  const { setDialog, updateSettings } = useAppStore.getState()

  const themes: { value: ThemePreference; icon: typeof SunIcon; label: string }[] = [
    { value: 'system', icon: MonitorIcon, label: t('settings.themeSystem') },
    { value: 'light', icon: SunIcon, label: t('settings.themeLight') },
    { value: 'dark', icon: MoonIcon, label: t('settings.themeDark') }
  ]

  return (
    <Dialog open={open} onOpenChange={(o) => setDialog(o ? 'settings' : null)}>
      <DialogContent className="max-h-[90vh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('settings.title')}</DialogTitle>
          <DialogDescription>{t('settings.about', { version: appInfo?.version ?? '' })}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <Label>{t('settings.language')}</Label>
          <Select
            value={settings?.language ?? 'system'}
            onValueChange={(v) => void updateSettings({ language: v as LanguagePreference })}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGES.map((l) => (
                <SelectItem key={l.value} value={l.value}>
                  {l.label ?? t('settings.languageSystem')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="grid gap-2">
          <Label>{t('settings.theme')}</Label>
          <div className="grid grid-cols-3 gap-2" role="radiogroup">
            {themes.map(({ value, icon: Icon, label }) => {
              const active = (settings?.theme ?? 'system') === value
              return (
                <button
                  key={value}
                  role="radio"
                  aria-checked={active}
                  onClick={() => void updateSettings({ theme: value })}
                  className={cn(
                    'flex flex-col items-center gap-1.5 rounded-lg border p-3 text-xs transition-colors hover:bg-accent',
                    active && 'border-primary bg-primary/5 text-primary'
                  )}
                >
                  <Icon className="size-5" />
                  {label}
                </button>
              )
            })}
          </div>
        </div>

        {open && <PromptLocationSection />}
      </DialogContent>
    </Dialog>
  )
}

function PromptLocationSection() {
  const { t } = useTranslation()
  const settings = useAppStore((s) => s.settings)
  const projectRoot = useAppStore((s) => s.project?.root)
  const specsExists = useAppStore((s) => s.project?.specsExists)
  const { updateSettings, toast } = useAppStore.getState()
  const [location, setLocation] = useState<PromptLocation | null>(null)
  const [changed, setChanged] = useState(false)
  const config = settings?.promptLibrary ?? { location: 'specs', customDir: null }

  useEffect(() => {
    let alive = true
    api.prompts
      .location()
      .then((l) => alive && setLocation(l))
      .catch(() => alive && setLocation(null))
    return () => {
      alive = false
    }
  }, [config.location, config.customDir, projectRoot, specsExists])

  const apply = async (patch: Partial<typeof config>): Promise<void> => {
    const next = { ...config, ...patch }
    if (next.location === config.location && next.customDir === config.customDir) return
    await updateSettings({ promptLibrary: next })
    setChanged(true)
  }

  const pick = async (): Promise<void> => {
    try {
      const dir = await api.prompts.pickDir()
      if (dir) await apply({ location: 'custom', customDir: dir })
    } catch (err) {
      toast(describeError(err), 'error')
    }
  }

  const modes: { value: PromptLocationMode; label: string; hint: string }[] = [
    { value: 'specs', label: t('settings.promptLocationSpecs'), hint: t('settings.promptLocationSpecsHint') },
    { value: 'custom', label: t('settings.promptLocationCustom'), hint: t('settings.promptLocationCustomHint') }
  ]

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2 border-t pt-4">
      <Label id="prompt-location-label">{t('settings.promptLibrary')}</Label>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2" role="radiogroup" aria-labelledby="prompt-location-label">
        {modes.map(({ value, label, hint }) => {
          const active = config.location === value
          return (
            <button
              key={value}
              role="radio"
              aria-checked={active}
              onClick={() => void apply({ location: value })}
              className={cn(
                'flex items-start gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-accent',
                active && 'border-primary bg-primary/5'
              )}
            >
              <span
                className={cn(
                  'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
                  active && 'border-primary'
                )}
              >
                {active && <span className="size-2 rounded-full bg-primary" />}
              </span>
              <span className="grid gap-0.5">
                <span className={cn('text-sm font-medium', active && 'text-primary')}>{label}</span>
                <span className="text-xs text-muted-foreground">{hint}</span>
              </span>
            </button>
          )
        })}
      </div>

      {config.location === 'custom' && (
        <div className="flex items-center gap-2 rounded-md bg-muted/50 p-2">
          <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate font-mono text-xs" title={config.customDir ?? undefined}>
            {config.customDir ?? <span className="font-sans text-muted-foreground">{t('settings.noFolder')}</span>}
          </span>
          <Button size="sm" variant="outline" onClick={() => void pick()}>
            <FolderSearchIcon /> {t('settings.chooseFolder')}
          </Button>
        </div>
      )}

      {location && (
        <div className="flex items-start gap-2 text-xs" aria-live="polite">
          {location.status === 'ok' ? (
            <>
              <CheckCircle2Icon className="mt-px size-3.5 shrink-0 text-success" />
              <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground" title={location.dir ?? undefined}>
                {t('settings.locationOk')} · {location.dir}
              </span>
              <button
                type="button"
                className="flex shrink-0 items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
                onClick={() => void api.prompts.reveal().catch((e) => toast(describeError(e), 'error'))}
              >
                <FolderOpenIcon className="size-3.5" /> {t('settings.revealFolder')}
              </button>
            </>
          ) : (
            <>
              <TriangleAlertIcon className="mt-px size-3.5 shrink-0 text-warning" />
              <span className="text-muted-foreground">{t(`library.unavailable.${location.status}`)}</span>
            </>
          )}
        </div>
      )}

      {changed && (
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <InfoIcon className="mt-px size-3.5 shrink-0" /> {t('settings.moveNotice')}
        </p>
      )}
    </div>
  )
}
