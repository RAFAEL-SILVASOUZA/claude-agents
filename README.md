# claude-agents — fluxo agêntico autônomo via `claude -p` + resume de sessão

Cada **nó** do fluxo é um agente Claude Code especializado, com memória própria
de conversa. O identificador de cada nó é o `session_id` que o CLI devolve no
JSON de saída; o coordenador salva tudo em `state/agents.json` e a retomada é
`claude -p --resume <session_id>`.

```
                        ┌────────────────────────────────────────────┐
                        │  orquestrador (conhece todos os nós)       │
                        └───────┬────────────────────────────▲───────┘
                                │ delegate                   │ resumo/vereditos
                                ▼                            │
   usuário ──▶  analista ──▶ backend ──▶ tester              │
                     │           ▲           │               │
                     ▼           └───✗ reprova└──▶ revisor ──┘
                 revisor_*              (feedback = seta vermelha)
                                │
                                ▼ approve → próximo nó ou finish → entrega
```

- **Sem humanops**: o `flow.mjs` é um carteiro determinístico; quem decide é o
  orquestrador (e os nós entre si via `ask`).
- **Identificação**: toda mensagem chega com `[DE: x | PARA: y]`; o nó-alvo
  sabe para quem responder.
- **Ramificações**: todos os nós conhecem todos os nós (mapa injetado no
  prompt de sistema). Ramos diferentes podem conversar; o fluxo exemplo inclui
  um ramo `secundario` (frontend).
- **Revisores**: cada trabalhador tem revisor automático (`reviewer` no
  flow.json); `reject` devolve o trabalho para correção (laço de feedback).
- **Tools ligadas**: trabalhadores rodam com `Read/Write/Edit/Bash/Glob/Grep`
  e `permissionMode: bypassPermissions` (em `-p` não há ninguém para responder
  prompts de permissão). Orquestrador fica sem tools (só coordena); revisores
  são somente-leitura. O protocolo manda os artefatos para `workspace/` e
  proíbe mexer nos arquivos do fluxo.

## Uso

```bash
node flow.mjs start "<tarefa>"            # o usuário chama o orquestrador
node flow.mjs start ./instrucoes.md       # a tarefa pode ser um .md com as instruções
node flow.mjs start --fresh "<tarefa>"    # idem, archivando o state anterior
node flow.mjs reset                       # arquiva state/ (limpa o fluxo)
node flow.mjs say <no> "<msg>"            # fala com um nó específico
node flow.mjs status                      # sessões + histórico roteado
claude -p --resume <session_id> "..."     # retomar um nó manualmente
```

## Usar num projeto real (ex.: D:\projetos\<proj>)

```bash
node flow.mjs start --project D:/projetos/<proj> --fresh "<tarefa>"
```

- `--project` faz os nós nascerem com **cwd no projeto**: Read/Write/Edit/
  Bash operam diretamente no código do projeto.
- Estado isolado por projeto em `state/projetos/<nome>/` (registry, log,
  entrega, archives). `say`, `status` e `reset` aceitam `--project` também.
- Sem `--project`, o fluxo roda no diretório do scaffold (modo demo).
- Os nós herdam automaticamente o `CLAUDE.md` e os custom agents
  (`.claude/agents/`) do projeto, pois a sessão nasce com cwd nele — use isso
  para dar conhecimento do projeto aos agentes.

### Criar agentes especializados por projeto

1. **Papéis**: edite `prompts/<no>.md` (orquestrador, analista, backend,
   tester, revisor).
2. **Nó novo** (ex. `database`): adicione a entrada em `flow.json`
   (`role`, `branch`, `reviewer`, `tools`, `permissionMode`, `model`) e crie
   `prompts/database.md` (ou reuse `revisor.md` via `"prompt"`).
3. O mapa de nós é injetado no prompt de sistema de todos os nós no primeiro
   turno de cada um — o orquestrador e os pares passam a conhecer o nó novo
   sem mais nada.

## Devo limpar as pastas entre fluxos?

Não precisa apagar nada na mão. O que importa é o `state/`:

- `state/agents.json` — sessão de cada nó. Sem reset, o `start` seguinte
  **retoma os mesmos agentes com a memória do fluxo anterior** (útil para
  iterar sobre a mesma tarefa; ruim para tarefa nova e não relacionada).
- `node flow.mjs reset` (ou `start --fresh`) move `state/` para
  `state/archive-<timestamp>/` e começa limpo — os agentes novos são criados
  com os prompts/snapshots atuais.
- **Mudança de config é automática por nó**: o CLI **ignora `--tools` no
  resume** (e reenvia o snapshot do prompt) — tools ficam fixas na criação da
  sessão. Por isso cada nó grava um `sig` (hash de prompt+tools) no registro;
  se `flow.json` ou os prompts mudarem, o nó nasce de sessão nova no próximo
  turno e o log registra `sessao-nova` com o id anterior. Na prática, trocar
  tools/prompt não exige limpar nada.
- `workspace/` — artefatos das tarefas (ex. código escrito pelos nós). Sobrevive
  ao reset; limpe por tarefa se quiser isolar (ou apague `workspace/<tarefa>`).
- `state/log.jsonl` e `state/entrega.md` — histórico/entrega do fluxo; via de
  regra o reset arquiva junto.

## Dashboard (sala de controle)

```bash
node dashboard.mjs --project D:/projetos/<proj>   # ou sem --project (scaffold)
node dashboard.mjs --port 5000                    # porta padrão: 4173
```

Na prática o comando standalone é opcional: **`flow.mjs start` sobe o
dashboard do fluxo automaticamente** (porta 4173, avança se ocupada), **abre o
browser** sozinho e o mantém no ar após `finish`/abort para auditoria —
`Ctrl+C` encerra, `--no-dash` desliga, `--no-browser` não abre o browser.

Abra `http://localhost:4173`. Tema escuro, tempo real (SSE sobre
`state/events.jsonl`):

- **Grafo** por branch: orquestrador no topo; arestas tracejadas = delegação
  (animam quando o nó está ativo), sólidas = trabalhador→revisor; nó pulsa com
  glow na cor do papel e mostra a atividade atual (tool, texto…).
- **Clique no nó** (mouse ou Enter): inspetor com session_id, modelo, turnos e
  o feed ao vivo do nó — tool calls, textos, tool results, vereditos
  (approve = lima, reject = âmbar).
- **Ticker** no rodapé com as rotas recentes; header com badge AO VIVO,
  passos e relógio; botão **entrega** abre o relatório final.
- **Zoom/pan**: roda do mouse = zoom no cursor, arrastar = pan, botões
  `+ − ⤾`, duplo clique no nó = focar.
- **Interromper tudo**: botão no header (aparece com fluxo rodando) mata a
  árvore do turno atual (`taskkill /T`) e emite `flow_abort`.
- Funciona também como replay: carrega os últimos 400 eventos do state
  escolhido; rode antes ou durante o fluxo, sem configurar nada no flow.mjs.

O `flow.mjs` emite os eventos automaticamente (turn_start/tool/text/
tool_result/turn_end/route/flow_*). O servidor só lê arquivos — dá para abrir
vários dashboards (uma porta por projeto).

## Estado

- `state/agents.json` — nó → `{session_id, model, turns, last_run}` (o JSON de
  retomada).
- `state/log.jsonl` — trilha de cada mensagem roteada.
- `state/entrega.md` — entrega final.
- `state/sys/<no>.md` — prompt de sistema efetivo de cada nó (auditoria).
- `state/archive-*/` — states de fluxos anteriores (reset não apaga, arquiva).

## Extensão

1. Adicione o nó em `flow.json` (`role`, `branch`, `reviewer` opcional,
   `prompt` opcional para compartilhar um prompt, ex. `revisor`, `tools`,
   `permissionMode`, `model`).
2. Crie `prompts/<no>.md` (ou reaproveite `revisor.md` via `"prompt"`).
3. Pronto: o orquestrador e todos os nós passam a conhecê-lo (o mapa é gerado
   do flow.json no primeiro turno de cada nó — nó novo sempre nasce com o
   prompt atual).

## Segurança / custo

- `bypassPermissions` num nó com `Bash` significa execução irrestrita dentro
  da máquina: é o preço do "sem humanops". O protocolo restringe escopo
  (`workspace/`, nunca tocar em `flow.*`/`lib/`/`prompts/`/`state/`), mas a
  garantia forte só existe rodando em ambiente que você tolera arriscar.
- Tools são por nó no flow.json: tire `tools`/`permissionMode` de um nó para
  torná-lo conversa pura.
- `defaultModel` no flow.json controla o custo (ex. `haiku` para demo,
  `sonnet`/`opus` para trabalho pesado; pode definir `model` por nó).
- Sessões persistem em `~/.claude` keyed pelo diretório do projeto: rode tudo a
  partir da raiz deste projeto.