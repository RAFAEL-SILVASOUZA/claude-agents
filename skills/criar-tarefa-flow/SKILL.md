---
name: criar-tarefa-flow
description: Use quando o usuário quiser criar o arquivo de tarefa (.md) que aciona o fluxo claude-agents — a partir de um item do Monday.com ou texto livre. Gera tarefas/<slug>.md com objetivo/escopo/critérios e imprime o comando do flow.mjs. Gatilhos em pt: "criar tarefa do flow", "gerar o .md da tarefa", "acionar os agentes com essa tarefa".
---

# Criar tarefa .md para o flow

O flow consome a tarefa via `flow.mjs start <caminho.md>` — ele lê o conteúdo
do arquivo e usa como instrução. Esta skill transforma um item do Monday (ou
texto livre) num `.md` bem estruturado e imprime o comando pronto.

## Configuração (só na primeira execução)

Leia `<flowRepo>/flow.local.json`. Se não existir, pergunte ao usuário:

- **flowRepo**: caminho do repo claude-agents no trabalho (não é
  necessariamente o caminho desta máquina);
- **projectsRoot**: pasta local com os projetos clonados.

Grave ambos em `flow.local.json` e garanta que `.gitignore` do repo ignore
`tarefas/` e `flow.local.json` (tarefa de trabalho e caminhos da máquina não
vão para o git).

## Procedimento

1. **Obter a fonte**: peça para colar o item do Monday (título, descrição,
   critérios de aceite, link) ou texto livre. Se `MONDAY_API_TOKEN` estiver
   definido no ambiente e o usuário passar um link do Monday, pode buscar o
   item pela API (`GET https://api.monday.com/v2` com PAT no header
   `Authorization`); sem token, confie no colado.
2. **Projeto**: pergunte qual projeto dentro de `projectsRoot` (ou infira do
   texto e confirme). Valide que o caminho existe.
3. **Gere `tarefas/<slug>.md`** em `flowRepo` (slug = título em minúsculas,
   palavras separadas por hífen) com o template abaixo.
4. **Imprima o comando** e pergunte se roda agora ou só gera:
   `cd <flowRepo> && node flow.mjs start --project <projectsRoot>/<proj> --fresh tarefas/<slug>.md`
   — sem `--fresh` para retomar os mesmos agentes. O `start` já abre o
   dashboard no browser.

## Template

```md
# <título>
Monday: <link ou "n/a"> · Projeto: <proj> · <data>

## Objetivo
<o que o flow deve entregar, numa frase>

## Contexto
<contexto relevante: stack, módulos, estado atual>

## Escopo
- Dentro: <...>
- Fora: <...>

## Critérios de aceite
- [ ] <critério verificável>

## Evidências esperadas
<números, relatórios, caminhos que o flow deve produzir>

## Restrições
- Não alterar código do projeto salvo se a tarefa pedir explicitamente
- Artefatos de apoio do fluxo (scripts, logs, relatórios brutos) em
  state/relatorios/
```

## Regras

- Não invente critérios de aceite que o usuário não deu; se faltarem, pergunte.
- Mantenha o `.md` enxuto — o orquestrador lê o conteúdo como está.
- Nunca rode o flow sem confirmação do usuário.