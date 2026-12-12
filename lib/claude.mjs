import { spawn } from 'node:child_process';

const trunc = (s, n) => {
  s = String(s ?? '');
  return s.length > n ? s.slice(0, n) + '…' : s;
};

/**
 * Executa um turno de agente via `claude -p` em stream-json (com --verbose,
 * exigido em modo print) e resolve com o objeto JSON de resultado.
 *
 * - prompt do sistema via arquivo (--append-system-prompt-file);
 * - tarefa via stdin;
 * - onEvent(type, data) recebe os eventos ao vivo (tool, text, tool_result)
 *   enquanto o turno roda, para o dashboard;
 * - linhas que não são JSON (avisos) são ignoradas.
 */
export function runClaude({ model, sysFile, resume, name, tools = [], permissionMode, cwd, stdin = '', onEvent, childHolder }) {
  return new Promise((resolve, reject) => {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--model', model];
    if (sysFile) args.push('--append-system-prompt-file', sysFile);
    if (resume) args.push('--resume', resume);
    if (name) args.push('--name', name);
    // com shell:true os args são só concatenados; o "" literal preserva o
    // argumento vazio (--tools "" = nenhuma ferramenta)
    args.push('--tools', tools.length ? tools.join(',') : '""');
    if (tools.length && permissionMode) args.push('--permission-mode', permissionMode);

    const child = spawn('claude', args, { cwd, shell: true });
    if (childHolder) childHolder.child = child; // p/ "interromper tudo" matar a árvore
    let out = '';
    let err = '';
    let result = null;
    let buf = '';

    const handleLine = (line) => {
      line = line.trim();
      if (!line) return;
      let j;
      try {
        j = JSON.parse(line);
      } catch {
        return;
      }
      if (j.type === 'assistant') {
        for (const b of j.message?.content || []) {
          if (b.type === 'tool_use') onEvent?.('tool', { name: b.name, input: trunc(JSON.stringify(b.input ?? {}), 600) });
          else if (b.type === 'text' && b.text?.trim()) onEvent?.('text', { text: trunc(b.text, 1200) });
        }
      } else if (j.type === 'user') {
        for (const b of j.message?.content || []) {
          if (b.type === 'tool_result') {
            onEvent?.('tool_result', {
              content: trunc(typeof b.content === 'string' ? b.content : JSON.stringify(b.content), 400),
            });
          }
        }
      } else if (j.type === 'result') {
        result = j;
      }
    };

    child.stdout.on('data', (d) => {
      out += d;
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        handleLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    });
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (buf.trim()) handleLine(buf);
      if (code !== 0 && !result) {
        return reject(new Error(`claude saiu com código ${code}: ${err.slice(0, 800)}`));
      }
      if (!result) return reject(new Error('nenhum resultado no stream: ' + out.slice(0, 800)));
      if (result.is_error) return reject(new Error('turno com erro: ' + String(result.result).slice(0, 800)));
      resolve(result);
    });
    child.stdin.write(stdin);
    child.stdin.end();
  });
}