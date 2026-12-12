---
name: criar-agentes-flow
description: Use quando o usuário quiser criar, adicionar ou ajustar agentes especializados (nós) para o fluxo agêntico de D:\projetos\claude-agents — trabalhadores, revisores, ramificações — a partir de uma tarefa ou projeto. Gatilhos em pt: "criar agentes", "montar o fluxo para a tarefa", "preparar o flow", "preciso de agentes para ...".
---

# Criar agentes para o flow

O flow vive em `D:\projetos\claude-agents`: pipeline multi-agente autônomo em
que cada nó é uma sessão Claude Code própria (identificada pelo `session_id`
salvo em `state/agents.json`), roteada pelo carteiro `flow.mjs`. Se o caminho
não existir, pergunte ao usuário onde está o flow antes de prosseguir.

## Entradas (pergunte o que faltar)

1. **Tarefa** que o flow deve executar.
2. **Projeto alvo** (`--project`, ex. `D:\projetos\<proj>`); se a tarefa não
   depende de projeto externo, o scaffold mesmo serve.
3. Especialidades: verifique `flow.json` antes de perguntar; reutilize o que
   já existir.

## Procedimento

1. **Leia o estado atual**: `flow.json` e a lista de `prompts/`. Não crie nó
   com papel já coberto — estenda ou reutilize.
2. **Desenhe o conjunto mínimo**: uma especialidade = um trabalhador; **todo
   trabalhador tem seu próprio revisor** (campo `reviewer`). O
   `orquestrador` já existe e conhece todos os nós. Use `branch` para agrupar
   (ex. nome do projeto/domínio da tarefa).
3. **Escreva `prompts/<no>.md`** de cada nó novo (regras abaixo). Não toque em
   `prompts/_protocol.md` — ele vale para todos os nós — salvo se o protocolo
   em si estiver errado.
4. **Atualize `flow.json`** (referência abaixo) e valide o JSON:
   `node -e "JSON.parse(require('fs').readFileSync('D:/projetos/claude-agents/flow.json','utf8'))"`
5. **Informe ao usuário** o que foi criado: nó, papel, branch, revisor.
   Nós existentes (inclusive o orquestrador) entram em sessão nova
   automaticamente no próximo turno, porque o mapa de nós mudou (o coordenador
   compara o `sig` do prompt) — não é preciso limpar nada.
6. **Pergunte se deve executar agora** (custa chamadas e altera o projeto
   alvo): `node flow.mjs start --project <proj> --fresh "<tarefa>"`. A
   instrução também pode ser um `.md` com as instruções (`start ./tarefa.md`
   lê o arquivo e usa o conteúdo como tarefa). O `start` sobe e **abre o
   dashboard do fluxo no browser** automaticamente (monitoramento ao vivo,
   zoom no grafo, botão de interromper); `--no-dash`/`--no-browser` desligam.
   Sem confirmação do usuário, não rode o flow.

## Escrevendo prompts

- Um nó, uma especialidade; 5–20 linhas; imperativo; em português.
- NÃO repita o contrato JSON: `prompts/_protocol.md` já define os kinds
  (`reply`, `ask`, `verdict`, `delegate`, `finish`), o envelope
  `[DE: x | PARA: y]` e as regras de espaço de trabalho.
- Diga o que o nó **entrega** e **quando usar `ask`** (ex. a quem perguntar).
- Revisores: reutilize `revisor.md` com `"prompt": "revisor"` no flow.json;
  crie arquivo próprio (`revisor_<especialidade>.md`) só se os critérios de
  revisão forem específicos da especialidade.

## Referência flow.json

```json
"<no>": {
  "role": "linha única — entra no mapa injetado em todos os agentes",
  "branch": "principal | secundario | <nome>",
  "reviewer": "<no do revisor>",
  "prompt": "<arquivo em prompts/, sem .md; default = nome do nó>",
  "tools": ["Read", "Write", "Edit", "Bash", "Glob", "Grep"],
  "permissionMode": "bypassPermissions",
  "model": "opcional; default = defaultModel"
}
```

- `orquestrador`: sem tools (só coordena).
- `revisor_*`: `["Read", "Glob", "Grep"]`, sem `permissionMode`.
- Trabalhadores que mexem no projeto: tools acima + `bypassPermissions`
  (em `-p` ninguém responde prompt de permissão).
- Tools/prompt são fixados na criação da sessão; mudar config depois = o nó
  nasce de sessão nova sozinho (via `sig` no registro).

## Anti-padrões

- Não dar `Bash`/bypass a revisor ou orquestrador.
- Não reaproveitar nome de nó existente para papel diferente.
- Não criar trabalhador sem revisor.
- Não editar prompts de um nó para "consertar" outro nó.
- Não executar o flow sem confirmação do usuário.