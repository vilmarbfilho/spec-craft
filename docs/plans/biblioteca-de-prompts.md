# Plano: Biblioteca de Prompts no SpecCraft

## 1. Diagnóstico (verificado no código)
- Stack: Electron 45 + electron-vite, React 19, TS estrito, Tailwind 4 + shadcn/Radix, zustand, i18next (pt-BR/en/es), Vitest (só ambiente node).
- Camadas: `src/shared` (lógica pura testada) → `src/main` (único que toca disco) → `src/preload` (`window.api`) → `src/renderer`.
- Contrato IPC tipado em `src/shared/ipc.ts`; `handle()` em `src/main/ipc.ts` devolve erros como dados (`IpcResult`) com `AppErrorCode`; o renderer usa `describeError` + chaves i18n `errors.*`.
- Persistência existente: Markdown com frontmatter dentro do projeto (`spec-service.ts`, `frontmatter.ts`, `atomicWrite`, `safeJoin`) e JSON global em `userData` (`settings-store.ts`, com `sanitize`).
- A pasta das specs é `<projeto>/specs` (`SPECS_DIR`); subpastas com ponto (`.templates`) já são reservadas e ignoradas pela listagem e pelo `parseSpecFile` do watcher.
- O seletor de pasta já existe (`project:pick` → `dialog.showOpenDialog` com `openDirectory`).
- Não há roteador: `App.tsx` escolhe a tela pelo estado; os diálogos ficam em `dialog` no store; a Sidebar só aparece com projeto aberto.
- A cópia já existe: canal `clipboard:write` (usado em `ExportPromptDialog`). O feedback vem dos toasts do store.
- Limitações: não há testes de renderer; `settingsStore` chama `app.getPath` no import (não roda fora do Electron); o watcher observa apenas `specs/`; o app é single instance e offline.

## 2. Modelo de dados e persistência
- `PromptEntry { id; title; body; tags: string[]; description?; createdAt; updatedAt; mtimeMs }` em `src/shared/types.ts`.
- Formato: um `.md` por prompt (`<id>.md`), com frontmatter YAML (id, title, tags, description, created_at, updated_at) e o corpo em Markdown. Reaproveita `composeDocument`, `parseFrontmatter` e `atomicWrite`, e fica legível e versionável no git.
- `id` = hex aleatório (crypto) usado como nome do arquivo: evita colisão, caracteres especiais e nomes reservados do Windows; é validado por regex antes do `safeJoin`.
- Tags normalizadas em `src/shared/prompt-library.ts`: trim, lowercase, NFC, espaços viram `-`, limites de tamanho e de quantidade, dedupe preservando a ordem.
- Índice em memória no main (cache invalidado a cada escrita ou troca de diretório). O volume esperado é de centenas de prompts, então não é preciso banco.
- Concorrência: `expectedMtimeMs` + `CONFLICT`, igual a `writeSpecFile`.

## 3. Resolução do diretório de destino
- Em `Settings`: `promptLibrary: { location: 'specs' | 'custom'; customDir: string | null }`, com padrão `'specs'` e validação no `sanitize`.
- `'specs'` resolve para `<projeto>/specs/.prompts/`: a pasta segue o padrão `.templates`, as specs não a veem e ela vai junto com o repositório.
- `'custom'` resolve para um caminho absoluto escolhido pelo usuário, válido em qualquer projeto e também sem projeto aberto.
- Função pura `resolvePromptDir(settings, projectRoot)` que retorna `{ dir } | { error: 'NO_PROJECT' | 'SPECS_MISSING' | 'NO_CUSTOM_DIR' }` (testável).
- Validação no main: a pasta existe, é diretório e aceita escrita (`fs.access W_OK`). A pasta `.prompts` é criada sob demanda, mas nunca um diretório customizado inexistente.
- Troca de local: nada é movido automaticamente. A UI avisa que a biblioteca anterior continua no lugar antigo; "Mover prompts" fica como evolução opcional.

## 4. Contratos e camadas
- Novos canais IPC: `prompts:location` (diretório resolvido + status), `prompts:pickDir`, `prompts:list`, `prompts:get`, `prompts:create`, `prompts:update`, `prompts:delete`, `prompts:reveal`; no preload, `api.prompts.*`.
- `AppErrorCode`: incluir `INVALID_PROMPT`, `PROMPT_DIR_MISSING` e `PROMPT_DIR_UNWRITABLE`, com chaves i18n nos 3 locales.
- `PromptLibraryService` (`src/main/prompt-library-service.ts`) recebe um resolvedor de diretório injetado e pode ser testado com `mkdtemp`. O `ipc.ts` o liga ao `SpecService.projectRoot` e ao `settingsStore`.
- Busca pura: `searchPrompts(list, { query, tags })`, sem diferenciar maiúsculas nem acentos, sobre título, corpo e tags; filtro de tags com lógica AND; `collectTags` devolve a contagem por tag.
- Store: `view: 'specs' | 'library'`, `prompts`, `promptsStatus` (loading/ok/erro/sem-local), ações de CRUD, `copyPrompt` e recarga ao trocar de projeto ou de configuração.
- UI: `PromptLibrary.tsx` (busca, chips de tags, lista e detalhe), `PromptEditorDialog.tsx` (título, descrição, corpo em textarea mono, tags em chips), AlertDialog para excluir.
- Seleção de pasta: nova seção no `SettingsDialog` com um RadioGroup ("Pasta das specs" ou "Diretório personalizado"), botão "Escolher pasta…", caminho atual, aviso de status e "Abrir no gerenciador".
- Acesso: botão "Prompts" no rodapé da Sidebar e na WelcomeScreen (no modo custom funciona sem projeto aberto).
- Uso rápido: "Copiar" (via `clipboard:write` + toast) e "Duplicar"; Cmd/Ctrl+C no item focado.
- A11y/UX: navegação por teclado na lista, `aria-invalid` e labels nos campos, `aria-live` na contagem de resultados. Estados vazios para "sem prompts", "sem resultados" (com "limpar filtros") e "local indisponível" (com CTA para configurar ou abrir projeto); erro com "Tentar novamente".

## 5. Plano incremental
- Fase 1, config de diretório: tipo e `sanitize` em Settings, `resolvePromptDir`, códigos de erro e testes. Aceite: testes verdes e typecheck ok.
- Fase 2, persistência: `PromptLibraryService` (CRUD, conflito, ids inválidos, frontmatter quebrado ignorado, diretório inexistente ou sem permissão), testado nos dois modos com diretórios temporários.
- Fase 3, domínio de busca: normalização de tags, `searchPrompts`, `collectTags` e round-trip de serialização em `tests/prompt-library.test.ts`.
- Fase 4, IPC/preload: novos canais e registro no `ipc.ts`. Aceite: typecheck dos dois tsconfigs.
- Fase 5, configurações: seção de local no `SettingsDialog` com o seletor de pasta, i18n e status.
- Fase 6, tela da biblioteca: lista, busca e filtro com os estados vazio, erro e sem-local.
- Fase 7, CRUD na UI: editor, exclusão confirmada, copiar e duplicar com toasts.
- Fase 8: README, verificação manual em dev (temas claro e escuro, os dois modos de local) e CI nas 3 plataformas.

## 6. Riscos e edge cases
- Tags duplicadas ou variantes ("QA", " qa ", "qa,"): normalizar no shared e de novo no main, que não confia no renderer.
- Textos longos: limite de corpo (ex.: 200 KB), preview truncado na lista e busca com debounce.
- Caracteres especiais, emoji e YAML no conteúdo (`:`, `#`, `---`): serializar com a lib `yaml` e testar o round-trip.
- Diretório customizado removido, desmontado ou sem permissão: status claro, sem crash e sem criação silenciosa.
- Modo specs sem projeto aberto ou sem `specs/`: estado orientando a abrir o projeto ou mudar para custom.
- Watcher: escritas em `specs/.prompts` disparam `specs-changed` (refresh extra e inofensivo da sidebar). Avaliar ignorar essa pasta em `watcher.ts`.
- Diretório customizado dentro de `specs/` de um projeto: permitir, mas evitar que os arquivos sejam lidos como módulo (`id.md` na raiz não forma módulo).
- Arquivo corrompido ou editado fora do app: ignorar com aviso, nunca apagar.
- Pergunta em aberto: o `customDir` deve ser global (proposto) ou guardado por projeto?
