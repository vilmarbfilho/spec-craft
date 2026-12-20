# Plano: SDD assistido (wizard guiado) no SpecCraft

## 1. Diagnóstico (lido no código, nada alterado)
- Stack: Electron + React 19 + TS estrito, zustand, i18next (pt-BR/en/es), Vitest só em ambiente node. App 100% offline, sem LLM: "evitar alucinação" aqui significa geração determinística apenas a partir do que o usuário escreveu.
- Specs ficam em `specs/<slug>/{requirements,design,tasks}.md` com frontmatter (`module`, `title`, `status`, `version`, `updated_at`); pastas com ponto (`.templates`, `.prompts`) são reservadas.
- O wizard atual (`src/renderer/src/components/NewSpecWizard.tsx`) coleta só título, slug, template e uma lista de requisitos, e chama `spec:create`.
- `SpecService.createSpec` (`src/main/spec-service.ts`) valida o slug, carrega o template e renderiza com `renderTemplate` (`src/main/builtin-templates.ts`), que só conhece `{{module}} {{title}} {{date}} {{requirements}}`. O resto do template fica com placeholders genéricos (`<role>`, `-`).
- Templates locais (`specs/.templates/<nome>/*.template.md`) usam os mesmos placeholders: qualquer placeholder novo precisa continuar opcional para não quebrar os templates que já existem.
- Pontos de atenção: `renderTemplate` deixa intactas as chaves que não conhece (bom para compatibilidade); o parser de `tasks.ts` define o formato de checklist aceito; o renderer não tem testes, então a lógica deve ficar em `src/shared`.
- Padrão a seguir: mesmo fluxo da biblioteca de prompts (`docs/plans/biblioteca-de-prompts.md`), ou seja, lógica pura em shared, disco só no main, IPC tipado, erros como `AppErrorCode` e i18n nos 3 locales.

## 2. Desenho da feature
- Ponto de entrada: o diálogo "Nova spec" passa a oferecer "Rápido" (o wizard atual) ou "Guiado (SDD assistido)". Mesma `DialogName`, só com outro modo.
- Etapas em ordem, cada uma com pergunta, exemplo curto e um "Por que isso importa?" recolhível:
  1. Nome e slug (obrigatório): reaproveita `slugify`/`validateSlug`.
  2. Problema e objetivo (obrigatório): "Que dor existe hoje? Como saberemos que resolvemos?" Ensina que a spec começa pelo problema, não pela solução.
  3. Escopo: listas "Dentro" e "Fora" (Fora é opcional). Ensina a evitar o scope creep.
  4. Requisitos / histórias (obrigatório, pelo menos 1): campos estruturados "Como / quero / para que".
  5. Critérios de aceite (obrigatório, pelo menos 1 por história): editor QUANDO/SE … ENTÃO … DEVE, vinculado a cada história. Ensina critérios testáveis.
  6. Não funcionais (opcional): desempenho, segurança e acessibilidade.
  7. Arquitetura e contratos (opcional): componentes, interfaces/API e regras arquiteturais. Ensina por que o `design.md` vem antes do código.
  8. Tarefas (obrigatório, pelo menos 1): sugere esqueleto por fase com uma tarefa "testar critério X" para cada critério. O usuário confirma ou edita.
  9. Revisão: preview dos 3 arquivos em Markdown, com "Editar etapa N" em cada seção.
- Respostas vagas: heurísticas puras e não bloqueantes (texto curto demais, termos como "melhorar"/"etc."/"rápido" sem métrica, critério sem ENTÃO/DEVE) mostram uma dica com reescrita sugerida. Só os campos obrigatórios bloqueiam o avanço.
- Pular: etapas opcionais têm "Pular". A seção sai com um marcador explícito `> [!NOTE] A definir` em vez de texto inventado.
- Rascunho: autosave com debounce em `specs/.drafts/<slug-ou-id>.json` (versionado com `schemaVersion`). Na abertura, "Continuar rascunho" lista os pendentes. O rascunho é apagado ao gerar a spec.
- Geração: um builder puro `buildGuidedSpec(draft, lang)` monta o corpo dos 3 arquivos só com as respostas do usuário e com títulos de seção iguais aos do template `standard`. Nenhum conteúdo é inventado: campo vazio vira o marcador "A definir".
- Validação: schema do rascunho em shared (`validateGuidedDraft`). Depois de gerar, o `tasks.md` precisa ter progresso > 0 no `parseTasks` e o frontmatter precisa ser válido.

## 3. Plano incremental
- Fase 1, domínio em shared: tipos `GuidedDraft`, `validateGuidedDraft`, heurísticas de vagueza e `buildGuidedSpec` nos 3 idiomas. Aceite: testes verdes.
- Fase 2, main/IPC: `spec:createGuided` (reusa validação de slug, `mkdir` atômico e rollback de `createSpec`) e `drafts:list|get|save|delete` com `safeJoin` + mtime. Watcher e listagem ignoram `.drafts`. Aceite: testes do SpecService com `mkdtemp`.
- Fase 3, UI esqueleto: `GuidedSpecWizard.tsx` com stepper, navegação, obrigatórios e `Progress`. Aceite: dá para criar uma spec só com os campos obrigatórios.
- Fase 4, conteúdo didático: textos "por quê", exemplos e dicas de vagueza em `wizard.guided.*` nos 3 locales.
- Fase 5, rascunhos: autosave, retomar, descartar e conflito de rascunho editado fora do app.
- Fase 6, revisão e preview: preview Markdown, "editar etapa" e geração final, que abre a aba requirements.
- Fase 7: README, screenshot e verificação manual em dev (temas, idiomas, Windows via CI).

## 4. Estratégia de testes
- Fluxo feliz: rascunho completo gera os 3 arquivos esperados (snapshot por idioma), o frontmatter é válido e `parseTasks` conta as tarefas.
- Mínimo: só obrigatórios preenchidos geram os marcadores "A definir" e nenhum placeholder genérico (`<role>`, `<evento>`).
- Retomada: salvar, recarregar o service e ler devolve rascunho idêntico; `schemaVersion` antigo é migrado ou rejeitado com erro claro; JSON corrompido é ignorado, nunca apagado.
- Validação: obrigatórios ausentes, slug existente ou reservado e caracteres especiais/YAML nas respostas (`:`, `---`, `#`).
- Round-trip: o Markdown gerado passa pelo `markdown-roundtrip` do editor sem perda (callouts e checklists).
- Regressão: `createSpec` com templates builtin e local continua idêntico e os testes atuais seguem verdes.

## 5. Decisões em aberto / trade-offs
- Stateful (rascunho em disco no projeto, versionável) vs. só em memória/userData: proponho `specs/.drafts`, porque assim sobrevive a crash e vai junto com o repo. Alternativa: userData, para não sujar o git.
- Rigidez dos gates: proponho bloquear só nos obrigatórios e deixar as dicas de vagueza como avisos. Um "modo estrito" pode virar configuração depois.
- Compatibilidade com templates: o modo guiado gera a estrutura `standard` e ignora template local, ou mapeia as respostas para novos placeholders opcionais (`{{problem}}`, `{{stories}}`, …) nos templates? Proponho começar com o builder próprio e expor placeholders numa fase 2.
- Vínculo critério↔tarefa: IDs explícitos (ex.: `AC-1`) no Markdown ajudam a rastrear e exportar prompts, mas adicionam ruído visual.
- Substituir o wizard atual ou manter os dois modos: proponho manter os dois, com o guiado como padrão para projetos sem specs.
