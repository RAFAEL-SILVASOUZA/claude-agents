import fs from 'node:fs';
import path from 'node:path';

/**
 * Trilha de eventos ao vivo do fluxo (state/events.jsonl), consumida pelo
 * dashboard via SSE. Cada evento: { ts, seq, node, type, data }.
 * Tipos: turn_start, tool, text, tool_result, turn_end, route,
 * flow_start, flow_finish, sessao-nova, error.
 */
export function makeEvents(stateDir) {
  const file = path.join(stateDir, 'events.jsonl');
  let seq = 0;
  return {
    file,
    emit(node, type, data = {}) {
      seq += 1;
      fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), seq, node, type, data }) + '\n');
    },
    tail(n = 400) {
      try {
        return fs
          .readFileSync(file, 'utf8')
          .trim()
          .split('\n')
          .slice(-n)
          .map((l) => {
            try {
              return JSON.parse(l);
            } catch {
              return null;
            }
          })
          .filter(Boolean);
      } catch {
        return [];
      }
    },
  };
}