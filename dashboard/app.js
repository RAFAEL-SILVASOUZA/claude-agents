/* control room do agent flow — snapshot + SSE + zoom/pan + interrupção */
const $ = (s) => document.querySelector(s);
const svg = $('#graph');
const S = { flow: null, registry: {}, events: [], selected: null, project: '', lay: null };
const view = { k: 1, tx: 0, ty: 0 };
const MIN_K = 0.35;
const MAX_K = 4;

const COLW = 264;
const NODEW = 216;
const NODEH = 78;
const ROWH = 104;

let world = null;

const trunc = (s, n) => {
  s = String(s ?? '');
  return s.length > n ? s.slice(0, n) + '…' : s;
};
const time = (ts) => new Date(ts).toLocaleTimeString('pt-BR', { hour12: false });
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function roleClass(name, cfg) {
  if (name === 'orquestrador') return 'n-orch';
  if (cfg.prompt === 'revisor' || name.startsWith('revisor_')) return 'n-rev';
  return 'n-work';
}

function statusOf(node) {
  const st = { active: false, act: '' };
  for (const e of S.events) {
    if (e.node !== node) continue;
    if (e.type === 'turn_start') {
      st.active = true;
      st.act = 'pensando…';
    } else if (e.type === 'turn_end') {
      st.active = false;
      st.act = '→ ' + (e.data.kind || 'fim');
    } else if (e.type === 'tool') st.act = e.data.name;
    else if (e.type === 'text') st.act = trunc(e.data.text.split('\n')[0], 30);
    else if (e.type === 'tool_result') st.act = '← resultado';
  }
  return st;
}

function layout() {
  const entries = Object.entries(S.flow.nodes);
  const lanes = [];
  for (const [name, cfg] of entries) {
    if (name === 'orquestrador') continue;
    let lane = lanes.find((l) => l.branch === cfg.branch);
    if (!lane) {
      lane = { branch: cfg.branch, nodes: [] };
      lanes.push(lane);
    }
    lane.nodes.push([name, cfg]);
  }
  const W = 48 + lanes.length * COLW;
  const H = 140 + Math.max(1, ...lanes.map((l) => l.nodes.length)) * ROWH + 24;
  const pos = {};
  pos['orquestrador'] = { x: W / 2 - NODEW / 2, y: 20 };
  lanes.forEach((lane, li) => {
    lane.nodes.forEach(([name], ni) => {
      pos[name] = { x: 24 + li * COLW + (COLW - NODEW) / 2, y: 140 + ni * ROWH };
    });
  });
  S.lay = { pos, lanes, W, H };
  return S.lay;
}

function applyView() {
  world.setAttribute('transform', `translate(${view.tx} ${view.ty}) scale(${view.k})`);
}

function renderGraph() {
  if (!S.flow || !world) return;
  const { pos, lanes, W, H } = layout();
  const orch = pos['orquestrador'];
  let out = '';

  lanes.forEach((l, li) => {
    out += `<rect class="lane-band" x="${24 + li * COLW + 6}" y="116" width="${COLW - 12}" height="${H - 136}" rx="10"/>`;
    out += `<text class="lane-label" x="${24 + li * COLW + 18}" y="104">${esc(String(l.branch).toUpperCase())}</text>`;
  });

  for (const [name, cfg] of Object.entries(S.flow.nodes)) {
    if (name === 'orquestrador' || roleClass(name, cfg) === 'n-rev' || !pos[name]) continue;
    const p = pos[name];
    const st = statusOf(name);
    out += `<path class="edge e-orch${st.active ? ' active' : ''}" d="M ${orch.x + NODEW / 2} ${orch.y + NODEH} C ${orch.x + NODEW / 2} ${orch.y + NODEH + 48}, ${p.x + NODEW / 2} ${p.y - 48}, ${p.x + NODEW / 2} ${p.y}"/>`;
  }
  for (const [name, cfg] of Object.entries(S.flow.nodes)) {
    if (!cfg.reviewer || !pos[name] || !pos[cfg.reviewer]) continue;
    const a = pos[name];
    const b = pos[cfg.reviewer];
    const st = statusOf(cfg.reviewer);
    out += `<path class="edge e-rev${st.active ? ' active' : ''}" d="M ${a.x + NODEW / 2} ${a.y + NODEH} L ${b.x + NODEW / 2} ${b.y}"/>`;
  }

  for (const [name, cfg] of Object.entries(S.flow.nodes)) {
    const p = pos[name];
    if (!p) continue;
    const st = statusOf(name);
    const reg = S.registry[name] || {};
    out += `<g class="node ${roleClass(name, cfg)}${st.active ? ' active' : ''}${S.selected === name ? ' selected' : ''}" data-node="${esc(name)}" tabindex="0" role="button" aria-label="${esc(name)}">
      <rect class="card" x="${p.x}" y="${p.y}" width="${NODEW}" height="${NODEH}" rx="10"/>
      <rect class="accent" x="${p.x}" y="${p.y + 10}" width="3" height="${NODEH - 20}"/>
      <circle class="dot" cx="${p.x + NODEW - 14}" cy="${p.y + 15}" r="4"/>
      <text class="name" x="${p.x + 14}" y="${p.y + 27}">${esc(name)}</text>
      <text class="sub" x="${p.x + 14}" y="${p.y + 46}">${reg.turns ? reg.turns + ' turnos · ' + (reg.model || '') : 'sem sessões ainda'}</text>
      <text class="act" x="${p.x + 14}" y="${p.y + 63}">${esc(st.act || trunc(cfg.role || '', 34))}</text>
    </g>`;
  }

  // o svg ocupa 100% da área central; tamanho/enquadramento vem do transform
  world.innerHTML = out;

  svg.querySelectorAll('.node').forEach((g) => {
    const name = g.dataset.node;
    const pick = () => {
      S.selected = name;
      render();
    };
    g.addEventListener('click', pick);
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        pick();
      }
    });
    g.addEventListener('dblclick', () => focusNode(name));
  });
}

function fitView() {
  if (!S.lay || !world) return;
  const r = svg.getBoundingClientRect();
  const { W, H } = S.lay;
  const k = Math.min(r.width / W, r.height / H) * 0.95;
  view.k = Math.max(MIN_K, Math.min(MAX_K, k));
  view.tx = (r.width - W * view.k) / 2;
  view.ty = (r.height - H * view.k) / 2;
  applyView();
}

function focusNode(name) {
  const p = S.lay?.pos[name];
  if (!p) return;
  view.k = 1.6;
  const r = svg.getBoundingClientRect();
  view.tx = r.width / 2 - view.k * (p.x + NODEW / 2);
  view.ty = r.height / 2 - view.k * (p.y + NODEH / 2);
  applyView();
}

function zoomAt(cx, cy, f) {
  const k2 = Math.min(MAX_K, Math.max(MIN_K, view.k * f));
  view.tx = cx - ((cx - view.tx) * k2) / view.k;
  view.ty = cy - ((cy - view.ty) * k2) / view.k;
  view.k = k2;
  applyView();
}

/* ------------------------------------------------------------- inspetor */

function evClass(e) {
  if (e.type === 'tool') return 'tool';
  if (e.type === 'text') return 'text';
  if (e.type === 'route' || e.type.startsWith('flow') || e.type === 'sessao-nova') return 'route';
  if (e.type === 'turn_end') {
    const r = e.data.result || '';
    if (/reject/i.test(r)) return 'no';
    if (/approve/i.test(r)) return 'ok';
  }
  return '';
}

function evText(e) {
  switch (e.type) {
    case 'tool':
      return e.data.name + '  ' + e.data.input;
    case 'text':
      return e.data.text;
    case 'tool_result':
      return '↳ ' + e.data.content;
    case 'turn_start':
      return '▶ de ' + (e.data.from || '');
    case 'turn_end':
      return 'kind=' + e.data.kind + (e.data.to ? ' → ' + e.data.to : '') + '\n' + e.data.result;
    case 'flow_start':
      return '▶ ' + e.data.task;
    case 'flow_finish':
      return '✓ ' + (e.data.deliverable || '');
    case 'flow_abort':
      return '■ interrompido';
    default:
      return JSON.stringify(e.data);
  }
}

function renderInspector() {
  const head = $('#insp-head');
  const meta = $('#insp-meta');
  const feed = $('#feed');
  if (!S.selected) {
    head.textContent = 'clique em um nó do grafo';
    meta.innerHTML = '';
    feed.innerHTML = '';
    return;
  }
  const cfg = S.flow.nodes[S.selected] || {};
  const reg = S.registry[S.selected] || {};
  head.textContent = S.selected;
  meta.innerHTML = `<div>${esc(cfg.role || '')}</div><div>session: ${esc(reg.session_id || '—')}</div><div>model: ${esc(reg.model || '—')} · turnos: ${reg.turns || 0}</div>`;
  const evs = S.events.filter((e) => e.node === S.selected);
  feed.innerHTML = evs
    .map(
      (e) =>
        `<div class="ev"><span class="t">${time(e.ts)}</span><span class="k ${evClass(e)}">${esc(e.type)}</span><span class="v">${esc(evText(e))}</span></div>`
    )
    .join('');
  feed.scrollTop = feed.scrollHeight;
}

function renderTicker() {
  const items = S.events
    .filter((e) => e.type === 'route' || e.type === 'flow_start' || e.type === 'flow_finish' || e.type === 'flow_abort')
    .slice(-8);
  $('#ticker').innerHTML = items
    .map((e) => {
      if (e.type === 'flow_start') return `<span class="chip"><b>▶ fluxo</b> ${esc(trunc(e.data.task, 60))}</span>`;
      if (e.type === 'flow_finish') return `<span class="chip"><b>✓ entrega</b></span>`;
      if (e.type === 'flow_abort') return `<span class="chip"><b>■ abortado</b></span>`;
      return `<span class="chip">${esc(e.node)} ${e.data.kind === 'delegate' ? '→' : '·'} ${esc(e.data.to || e.data.kind || '')}</span>`;
    })
    .join('');
}

function fmtDur(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return (h ? h + 'h ' : '') + m + 'min';
}

function setStopBtn(visible) {
  const b = $('#btn-stop');
  if (b.dataset.enabled === '1') b.hidden = !visible;
}

function tick() {
  const now = Date.now();
  $('#clock').textContent = new Date().toLocaleTimeString('pt-BR', { hour12: false });
  const last = S.events[S.events.length - 1];
  const live = last && now - new Date(last.ts).getTime() < 6000;
  const b = $('#live');
  b.textContent = live ? 'AO VIVO' : 'sem sinal';
  b.className = 'badge ' + (live ? 'on' : 'off');
  const steps = S.events.filter((e) => e.type === 'route' && e.data.kind === 'delegate').length;
  $('#steps').textContent = steps ? `passos ${steps}` : '';
  const fs = [...S.events].reverse().find((e) => e.type === 'flow_start');
  $('#elapsed').textContent = fs ? `decorrre ${fmtDur(now - new Date(fs.ts).getTime())}` : '';
  $('#empty').hidden = S.events.length > 0;
}

function render() {
  renderGraph();
  renderInspector();
  renderTicker();
  tick();
}

/* ------------------------------------------------------------------ init */

async function init() {
  const snap = await fetch('/api/snapshot').then((r) => r.json());
  S.flow = snap.flow;
  S.registry = snap.registry;
  S.events = snap.events;
  S.project = snap.project;
  $('#proj').textContent = String(S.project).replace(/\\/g, '/').split('/').filter(Boolean).pop();

  if (snap.entrega) {
    $('#btn-entrega').hidden = false;
    $('#entrega-pre').textContent = snap.entrega;
  }
  $('#btn-entrega').addEventListener('click', () => ($('#entrega-modal').hidden = false));
  $('#entrega-close').addEventListener('click', () => ($('#entrega-modal').hidden = true));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $('#entrega-modal').hidden = true;
  });

  const stopBtn = $('#btn-stop');
  if (snap.canStop) {
    stopBtn.dataset.enabled = '1';
    stopBtn.hidden = !snap.running;
    stopBtn.addEventListener('click', async () => {
      if (!confirm('Interromper o fluxo em execução? O turno atual será morto.')) return;
      stopBtn.disabled = true;
      stopBtn.textContent = 'interrompendo…';
      try {
        await fetch('/api/stop', { method: 'POST' });
      } catch {}
    });
  }

  svg.innerHTML = '<g id="world"></g>';
  world = svg.querySelector('#world');

  svg.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.15 : 1 / 1.15);
    },
    { passive: false }
  );

  let pan = null;
  svg.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.node')) return;
    pan = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty };
    svg.classList.add('panning');
    svg.setPointerCapture(e.pointerId);
  });
  svg.addEventListener('pointermove', (e) => {
    if (!pan) return;
    view.tx = pan.tx + (e.clientX - pan.x);
    view.ty = pan.ty + (e.clientY - pan.y);
    applyView();
  });
  const endPan = () => {
    pan = null;
    svg.classList.remove('panning');
  };
  svg.addEventListener('pointerup', endPan);
  svg.addEventListener('pointercancel', endPan);

  $('#z-in').addEventListener('click', () => {
    const r = svg.getBoundingClientRect();
    zoomAt(r.width / 2, r.height / 2, 1.25);
  });
  $('#z-out').addEventListener('click', () => {
    const r = svg.getBoundingClientRect();
    zoomAt(r.width / 2, r.height / 2, 1 / 1.25);
  });
  $('#z-fit').addEventListener('click', fitView);
  window.addEventListener('resize', fitView);

  const es = new EventSource('/api/events');
  es.onmessage = (m) => {
    let e;
    try {
      e = JSON.parse(m.data);
    } catch {
      return;
    }
    S.events.push(e);
    if (S.events.length > 3000) S.events = S.events.slice(-3000);
    if (e.type === 'flow_start') setStopBtn(true);
    if (e.type === 'flow_finish' || e.type === 'flow_abort') {
      setStopBtn(false);
      stopBtn.disabled = false;
      stopBtn.textContent = 'interromper';
    }
    render();
  };

  // mantém o estado do botão/registry sincronizado mesmo sem eventos novos
  setInterval(async () => {
    try {
      const s2 = await fetch('/api/snapshot').then((r) => r.json());
      S.registry = s2.registry;
      if (s2.canStop) setStopBtn(s2.running);
      renderGraph();
    } catch {}
  }, 5000);

  /* barra lateral redimensionável (largura persistida) */
  const mainEl = document.querySelector('main');
  const saved = Number(localStorage.getItem('dashSidebar') || 0);
  let lastW = saved || 400;
  const applySidebar = (w) => {
    lastW = w;
    mainEl.style.gridTemplateColumns = `1fr 6px ${w}px`;
  };
  if (saved >= 280) applySidebar(saved);
  const resizer = $('#resizer');
  resizer.addEventListener('pointerdown', (e) => {
    try {
      resizer.setPointerCapture(e.pointerId);
    } catch {}
    resizer.classList.add('dragging');
    const move = (ev) => {
      const w = Math.max(280, Math.min(window.innerWidth - ev.clientX, window.innerWidth * 0.65));
      applySidebar(Math.round(w));
    };
    const up = () => {
      resizer.classList.remove('dragging');
      localStorage.setItem('dashSidebar', lastW);
      resizer.removeEventListener('pointermove', move);
      resizer.removeEventListener('pointerup', up);
    };
    resizer.addEventListener('pointermove', move);
    resizer.addEventListener('pointerup', up);
  });

  setInterval(tick, 1000);
  render();
  fitView();
}

init();