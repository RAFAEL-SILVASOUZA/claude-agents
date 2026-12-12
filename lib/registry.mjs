import fs from 'node:fs';
import path from 'node:path';

/**
 * Registro persistente do fluxo:
 * - state/agents.json : nó -> { session_id, model, turns, last_run }
 *   (é o "código da sessão" salvo em JSON para retomar cada agente depois)
 * - state/log.jsonl   : trilha de todas as mensagens roteadas
 */
export function makeStore(root, sub = '') {
  const stateDir = path.join(root, 'state', sub);
  const regFile = path.join(stateDir, 'agents.json');
  const logFile = path.join(stateDir, 'log.jsonl');
  fs.mkdirSync(stateDir, { recursive: true });

  return {
    stateDir,
    registry() {
      try {
        return JSON.parse(fs.readFileSync(regFile, 'utf8'));
      } catch {
        return {};
      }
    },
    saveRegistry(reg) {
      fs.writeFileSync(regFile, JSON.stringify(reg, null, 2));
    },
    log(entry) {
      fs.appendFileSync(logFile, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
    },
    logTail(n = 30) {
      try {
        return fs.readFileSync(logFile, 'utf8').trim().split('\n').slice(-n);
      } catch {
        return [];
      }
    },
  };
}