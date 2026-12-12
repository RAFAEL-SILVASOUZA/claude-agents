#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { runClaude } from './lib/claude.mjs';
import { startServer } from './lib/server.mjs';
import { makeStore } from './lib/registry.mjs';
import { makeEvents } from './lib/events.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const FLOW = JSON.parse(fs.readFileSync(path.join(ROOT, 'flow.json'), 'utf8'));

/* ------------------------------------------------------------- CLI args */

const argv = process.argv.slice(2);
const flags = { fresh: false, project: null, noDash: false, noBrowser: false };
const rest = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--fresh') flags.fresh = true;
  else if (argv[i] === '--project') flags.project = argv[++i];
  else if (argv[i] === '--no-dash') flags.noDash = true;
  else if (argv[i] === '--no-browser') flags.noBrowser = true;
  else rest.push(argv[i]);
}
const cmd = rest[0];
const args = rest.slice(1);

// sem --project, o fluxo roda no diretório do scaffold (demo); com --project,
// os nós nascem com cwd no projeto alvo (Read/Write/Bash operam lá) e o
// estado fica isolado em state/projetos/<nome>/
let projectDir = ROOT;
if (flags.project) {
  projectDir = path.resolve(flags.project);
  if (!fs.existsSync(projectDir) || !fs.statSync(projectDir).isDirectory()) {
    console.error(`projeto inexistente: ${projectDir}`);
    process.exit(1);
  }
}

const store = makeStore(ROOT, projectDir === ROOT ? '' : path.join('projetos', path.basename(projectDir)));
const sysDir = path.join(store.stateDir, 'sys');
fs.mkdirSync(sysDir, { recursive: true });
const events = makeEvents(store.stateDir);

/* interrupção ("interromper tudo" no dashboard): mata a árvore do claude atual */
let abortRequested = false;
let currentHolder = null;
const killTree = (pid) => {
  try {
    execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
  } catch {}
};
const abort = () => {
  abortRequested = true;
  if (currentHolder?.child?.pid) killTree(currentHolder.child.pid);
};

/* ---------------------------------------------------------------- helpers */

function nodeMapText() {
  return Object.entries(FLOW.nodes)
    .map(
      ([name, n]) =>
        `- ${name} [${n.branch}]: ${n.role}${n.reviewer ? ` (revisor automático: ${n.reviewer})` : ''}`
    )
    .join('\n');
}

function systemPromptFor(node) {
  const cfg = FLOW.nodes[node];
  const parts = [
    fs.readFileSync(path.join(ROOT, 'prompts', `${cfg.prompt || node}.md`), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'prompts', '_protocol.md'), 'utf8'),
    `## Nós conhecidos (todas as ramificações)\n${nodeMapText()}`,
  ];
  return parts.join('\n\n');
}

/* Se a tarefa for o caminho de um .md existente, lê o arquivo — às vezes o
   usuário já tem as instruções em markdown. */
function expandTask(arg) {
  const a = arg.trim();
  if (!/\.md$/i.test(a)) return a;
  const p = path.resolve(a);
  if (!fs.existsSync(p)) throw new Error(`arquivo de tarefa não encontrado: ${p}`);
  return fs.readFileSync(p, 'utf8');
}

function tryParse(text) {
  if (!text) return null;
  const cleaned = String(text).trim().replace(/^```(json)?/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    /* tenta achar objeto dentro do texto */
  }
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      return JSON.parse(m[0]);
    } catch {}
  }
  return null;
}

/* ------------------------------------------------------------ run um nó */

async function runNode(node, prompt, from) {
  const cfg = FLOW.nodes[node];
  if (!cfg) throw new Error(`nó desconhecido: ${node}. Nós: ${Object.keys(FLOW.nodes).join(', ')}`);

  const reg = store.registry();
  const model = cfg.model || FLOW.defaultModel;

  // tools e prompt de sistema são FIXADOS na criação da sessão (o resume
  // ignora --tools e reenvia o snapshot). Se a config do nó mudou, o nó
  // nasce de novo sessão nova e a memória anterior fica só no log.
  const sysText = systemPromptFor(node);
  const sig = createHash('sha1')
    .update(JSON.stringify({ sys: sysText, tools: cfg.tools || [], pm: cfg.permissionMode || null }))
    .digest('hex')
    .slice(0, 12);
  const entry = reg[node] || {};
  const continued = entry.sig === sig && !!entry.session_id;
  let currentSid = continued ? entry.session_id : undefined;

  if (entry.session_id && !continued) {
    store.log({ node, from: 'coordenador', kind: 'sessao-nova', motivo: 'config do nó mudou', prev: entry.session_id });
  }

  // prompt de sistema só na criação; no resume o CLI reenvia o snapshot
  let sysFile;
  if (!currentSid) {
    sysFile = path.join(sysDir, `${node}.md`);
    fs.writeFileSync(sysFile, sysText);
  }

  const envelope = from ? `[DE: ${from} | PARA: ${node}]\n${prompt}` : prompt;
  const holder = { child: null };
  currentHolder = holder;
  const doRun = (p) =>
    runClaude({
      model,
      sysFile: currentSid ? undefined : sysFile,
      resume: currentSid,
      name: node,
      tools: cfg.tools || [],
      permissionMode: cfg.permissionMode,
      cwd: projectDir,
      stdin: p,
      onEvent: (type, data) => events.emit(node, type, data),
      childHolder: holder,
    });

  events.emit(node, 'turn_start', { from: from || 'fluxo' });
  let res = await doRun(envelope);
  currentSid = res.session_id;
  let parsed = tryParse(res.result);
  if (!parsed) {
    // um retry educado para voltar ao formato de protocolo
    res = await doRun(
      `[PROTOCOLO] Sua resposta não era JSON válido. Responda SOMENTE com o objeto JSON exigido pelo protocolo.\nSua última resposta: ${String(res.result).slice(0, 400)}`
    );
    currentSid = res.session_id;
    parsed = tryParse(res.result);
  }
  if (!parsed) parsed = { kind: 'reply', to: from || 'orquestrador', content: String(res.result || '') };

  reg[node] = {
    ...entry,
    session_id: currentSid,
    sig,
    model,
    turns: continued ? (entry.turns || 0) + 1 : 1,
    last_run: new Date().toISOString(),
  };
  store.saveRegistry(reg);
  store.log({ node, from: from || 'fluxo', kind: parsed.kind, to: parsed.to || null });
  events.emit(node, 'turn_end', { kind: parsed.kind, to: parsed.to || null, result: String(res.result || '').slice(0, 1200) });
  events.emit(node, 'route', { from: from || 'fluxo', kind: parsed.kind, to: parsed.to || null });
  return parsed;
}

/* ------------------------------------------------- loop do orquestrador */

async function handleAsks(node, msg, max = 4) {
  // se o nó perguntou a outro nó, o coordenador entrega e devolve a resposta
  let guard = 0;
  while (msg.kind === 'ask' && guard++ < max) {
    if (!FLOW.nodes[msg.to]) break;
    const ans = await runNode(msg.to, msg.question, node);
    msg = await runNode(node, `RESPOSTA DE ${msg.to}: ${ans.content ?? ans.question ?? JSON.stringify(ans)}`, msg.to);
  }
  return msg;
}

async function start(task) {
  console.log(`▶ fluxo iniciado: ${task}\n`);
  events.emit('fluxo', 'flow_start', { task });

  let dash = null;
  if (!flags.noDash) {
    dash = await startServer({ root: ROOT, store, flow: FLOW, projectDir, onStop: abort, openBrowser: !flags.noBrowser });
    dash.state.running = true;
    console.log(`dashboard para este fluxo: http://localhost:${dash.port}  (Ctrl+C encerra)`);
  }

  let ctx = `NOVA TAREFA: ${task}`;
  let from;
  let finished = false;

  try {
    for (let step = 1; step <= (FLOW.maxSteps || 24); step++) {
      if (abortRequested) break;
      const d = await runNode('orquestrador', ctx, from);
      console.log(`[step ${step}] orquestrador → ${d.kind}${d.to ? ` para ${d.to}` : ''}`);

      if (d.kind === 'finish') {
        const entrega = d.deliverable || d.content || '';
        fs.writeFileSync(path.join(store.stateDir, 'entrega.md'), `# Entrega\n\n${entrega}\n`);
        events.emit('fluxo', 'flow_finish', { deliverable: entrega.slice(0, 400) });
        console.log('\n✅ Entrega gravada em state/entrega.md');
        finished = true;
        break;
      }

      if (d.kind !== 'delegate') {
        ctx = `[PROTOCOLO] Use kind "delegate" ou "finish". Recebi: ${JSON.stringify(d).slice(0, 300)}`;
        continue;
      }

      const target = d.to;
      if (!FLOW.nodes[target]) {
        ctx = `[PROTOCOLO] O nó "${target}" não existe. Nós válidos: ${Object.keys(FLOW.nodes).join(', ')}`;
        continue;
      }

      let w = await runNode(target, d.task, 'orquestrador');
      w = await handleAsks(target, w);

      // revisão automática: todo trabalhador tem revisor
      let verdict = null;
      const rev = FLOW.nodes[target].reviewer;
      if (rev) {
        verdict = await runNode(rev, `Revise o trabalho do nó ${target} e emita seu veredito:\n\n${w.content}`, 'orquestrador');
        if (verdict.decision === 'reject' && !abortRequested) {
          console.log(`       ↩ ${rev} reprovou ${target}; devolvendo para correção`);
          w = await runNode(target, `SEU REVISOR (${rev}) REPROVOU. Corrija e entregue novamente:\n${verdict.feedback}`, rev);
          w = await handleAsks(target, w, 2);
          verdict = await runNode(rev, `Re-revisão do trabalho corrigido de ${target}:\n\n${w.content}`, 'orquestrador');
        }
      }

      ctx =
        `O nó ${target} concluiu a etapa.\nResultado: ${w.content}\n` +
        (verdict ? `Veredito de ${rev}: ${verdict.decision}${verdict.feedback ? ` — ${verdict.feedback}` : ''}\n` : '');
      from = target;
    }
    if (!finished && !abortRequested) console.log('\n⚠️ limite de passos atingido sem finish');
  } catch (e) {
    if (!abortRequested) {
      console.error('erro no fluxo:', e.message);
      if (dash) dash.state.running = false;
      return;
    }
  }

  if (abortRequested) {
    events.emit('fluxo', 'flow_abort', {});
    console.log('\n■ fluxo interrompido');
  }

  if (dash) {
    dash.state.running = false;
    console.log(`dashboard continua ativo em http://localhost:${dash.port} — Ctrl+C encerra`);
    await new Promise(() => {}); // mantém o dash no ar para entrega/auditoria
  }
}

/* ---------------------------------------------------------------- reset */

function reset() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  // move o CONTEUDO para archive-*/ (rename do dir em si mesmo daria EINVAL)
  const archive = path.join(store.stateDir, `archive-${stamp}`);
  fs.mkdirSync(archive, { recursive: true });
  for (const e of fs.readdirSync(store.stateDir)) {
    if (e.startsWith('archive-')) continue;
    fs.renameSync(path.join(store.stateDir, e), path.join(archive, e));
  }
  fs.mkdirSync(sysDir, { recursive: true });
  return archive;
}

/* ------------------------------------------------------------------ CLI */

async function say(node, msg) {
  let out = await runNode(node, msg);
  out = await handleAsks(node, out);
  console.log(JSON.stringify(out, null, 2));
}

function status() {
  console.log('— registro de sessões (state/agents.json) —');
  console.log(JSON.stringify(store.registry(), null, 2));
  console.log('\n— últimas mensagens (state/log.jsonl) —');
  for (const l of store.logTail(30)) console.log(l);
}

if (cmd === 'start') {
  if (flags.fresh) {
    const a = reset();
    console.log(`state arquivado em ${path.relative(ROOT, a)} — fluxo limpo`);
  }
  let task;
  try {
    task = args.length === 1 ? expandTask(args.join(' ')) : args.join(' ');
  } catch (e) {
    console.error('erro:', e.message);
    process.exit(1);
  }
  start(task).catch((e) => {
    console.error('erro:', e.message);
    process.exit(1);
  });
} else if (cmd === 'reset') {
  const a = reset();
  console.log(`state arquivado em ${path.relative(ROOT, a)} — fluxo limpo`);
} else if (cmd === 'say') {
  let msg;
  try {
    msg = args.length === 2 ? expandTask(args[1]) : args.slice(1).join(' ');
  } catch (e) {
    console.error('erro:', e.message);
    process.exit(1);
  }
  say(args[0], msg).catch((e) => {
    console.error('erro:', e.message);
    process.exit(1);
  });
} else if (cmd === 'status') {
  status();
} else {
  console.log(
    'uso:\n' +
      '  node flow.mjs start "<tarefa>"                     inicia o fluxo pelo orquestrador (ou caminho de um .md com as instruções)\n' +
      '  node flow.mjs start --project D:/projetos/<proj> "<tarefa>"   fluxo num projeto real\n' +
      '  node flow.mjs start --fresh "<tarefa>"             inicia archivando o state anterior\n' +
      '  node flow.mjs reset [--project <dir>]              arquiva o state (limpa o fluxo)\n' +
      '  node flow.mjs say <no> "<msg>" [--project <dir>]   envia mensagem direta a um nó\n' +
      '  node flow.mjs status [--project <dir>]             mostra sessões e histórico'
  );
}