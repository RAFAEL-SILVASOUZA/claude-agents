#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeStore } from './lib/registry.mjs';
import { startServer } from './lib/server.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const FLOW = JSON.parse(fs.readFileSync(path.join(ROOT, 'flow.json'), 'utf8'));

const argv = process.argv.slice(2);
let project = null;
let port = 4173;
let openBrowser = true;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--project') project = path.resolve(argv[++i]);
  else if (argv[i] === '--port') port = Number(argv[++i]);
  else if (argv[i] === '--no-browser') openBrowser = false;
}

const store = makeStore(ROOT, project ? path.join('projetos', path.basename(project)) : '');

startServer({ root: ROOT, store, flow: FLOW, projectDir: project || ROOT, port, openBrowser }).then((d) =>
  console.log(`dashboard (somente visualização): http://localhost:${d.port}  (projeto: ${project || 'scaffold'})`)
);