// Auditoría en navegador real (RNF-U-1 y RNF-C-1).
//
// 1. Levanta el servidor con una base temporal cargada desde data/seed.json.
// 2. Abre Chrome y Edge en modo headless y los controla por el protocolo DevTools (CDP),
//    sin dependencias de automatización: solo WebSocket nativo de Node.
// 3. Recorre el flujo principal por la interfaz: ingreso del analista, generación y envío
//    de una consolidación, ingreso del aprobador y aprobación.
// 4. En cada vista ejecuta axe-core con las reglas WCAG 2.0/2.1 A y AA.
//
// Resultado: docs/a11y.json y docs/a11y.md. Uso: npm run audit:a11y
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../src/db.js';
import { seedDatabase } from '../src/seed.js';
import { createApp } from '../src/server.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const AXE_VERSION = JSON.parse(readFileSync(require.resolve('axe-core/package.json'), 'utf8')).version;
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const BROWSERS = [
  {
    name: 'Chrome',
    paths: [
      process.env.CHROME_PATH,
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium'
    ]
  },
  {
    name: 'Edge',
    paths: [
      process.env.EDGE_PATH,
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
      '/usr/bin/microsoft-edge'
    ]
  }
];

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function startServer() {
  const dir = mkdtempSync(join(tmpdir(), 'svdm-a11y-'));
  const db = openDb(join(dir, 'svdm.db'));
  seedDatabase(db, JSON.parse(readFileSync(join(ROOT, 'data', 'seed.json'), 'utf8')));
  const server = createApp(db);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    close: async () => {
      await new Promise((done) => server.close(done));
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

async function launchBrowser(executable) {
  const profile = mkdtempSync(join(tmpdir(), 'svdm-browser-'));
  const child = spawn(executable, [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--window-size=1366,900',
    'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  const wsUrl = await new Promise((done, fail) => {
    let buffer = '';
    const timer = setTimeout(() => fail(new Error('El navegador no expuso DevTools en 20 s')), 20000);
    child.stderr.on('data', (chunk) => {
      buffer += chunk.toString();
      const match = buffer.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        done(match[1]);
      }
    });
    child.on('exit', (code) => fail(new Error(`El navegador terminó con código ${code}`)));
  });

  const { port } = new URL(wsUrl);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((target) => target.type === 'page');
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const cdp = await connect(page.webSocketDebuggerUrl);

  return {
    cdp,
    version: version.Browser,
    close: async () => {
      cdp.close();
      child.kill();
      await sleep(500);
      try {
        rmSync(profile, { recursive: true, force: true });
      } catch {
        // El perfil puede quedar bloqueado unos instantes en Windows; no afecta el resultado.
      }
    }
  };
}

function connect(url) {
  return new Promise((done, fail) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    const consoleErrors = [];
    let nextId = 1;
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        const { resolve: ok, reject: ko } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) ko(new Error(message.error.message));
        else ok(message.result);
      } else if (message.method === 'Page.javascriptDialogOpening') {
        // El flujo de aprobación pide confirmación: se acepta como lo haría el usuario.
        ws.send(JSON.stringify({ id: nextId++, method: 'Page.handleJavaScriptDialog', params: { accept: true } }));
      } else if (message.method === 'Runtime.exceptionThrown') {
        consoleErrors.push(message.params.exceptionDetails.exception?.description ?? 'excepción');
      } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        consoleErrors.push(message.params.args.map((arg) => arg.value ?? arg.description).join(' '));
      }
    });
    ws.addEventListener('error', () => fail(new Error('No se pudo conectar a DevTools')));
    ws.addEventListener('open', () => done({
      consoleErrors,
      send(method, params = {}) {
        const id = nextId++;
        ws.send(JSON.stringify({ id, method, params }));
        return new Promise((ok, ko) => pending.set(id, { resolve: ok, reject: ko }));
      },
      close: () => ws.close()
    }));
  });
}

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  }
  return result.result.value;
}

async function waitFor(cdp, expression, what, timeout = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(cdp, `Boolean(${expression})`)) return;
    await sleep(100);
  }
  throw new Error(`Tiempo agotado esperando: ${what}`);
}

async function navigate(cdp, url) {
  await cdp.send('Page.navigate', { url });
  await waitFor(cdp, `document.readyState === 'complete' && document.getElementById('login-form')`, 'carga de la página');
}

async function login(cdp, username) {
  await evaluate(cdp, `(() => {
    document.getElementById('login-username').value = ${JSON.stringify(username)};
    document.getElementById('login-password').value = 'demo';
    document.getElementById('login-form').requestSubmit();
  })()`);
  await waitFor(cdp, `!document.getElementById('app').classList.contains('hidden')`, `ingreso de ${username}`);
  await sleep(400);
}

async function logout(cdp) {
  await evaluate(cdp, `document.getElementById('logout').click()`);
  await waitFor(cdp, `!document.getElementById('login-screen').classList.contains('hidden')`, 'cierre de sesión');
}

async function showView(cdp, view) {
  await evaluate(cdp, `document.querySelector('.menu-item[data-view="${view}"]').click()`);
  await waitFor(cdp, `document.getElementById('view-${view}') && !document.getElementById('view-${view}').classList.contains('hidden')`, `vista ${view}`);
  await sleep(400);
}

async function runAxe(cdp) {
  const loaded = await evaluate(cdp, 'typeof window.axe !== "undefined"');
  if (!loaded) await evaluate(cdp, AXE_SOURCE);
  return evaluate(cdp, `axe.run(document, { runOnly: { type: 'tag', values: ${JSON.stringify(WCAG_TAGS)} } })
    .then((r) => ({
      passes: r.passes.length,
      incomplete: r.incomplete.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })),
      violations: r.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        tags: v.tags.filter((t) => t.startsWith('wcag')),
        nodes: v.nodes.length,
        targets: v.nodes.slice(0, 5).map((n) => n.target.join(' '))
      }))
    }))`);
}

async function clickButton(cdp, selector, what) {
  await waitFor(cdp, `document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`, what);
  await evaluate(cdp, `document.querySelector(${JSON.stringify(selector)}).click()`);
}

async function auditBrowser(browser, executable) {
  const server = await startServer();
  const instance = await launchBrowser(executable);
  const { cdp } = instance;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  const pages = [];
  const flow = [];
  const step = async (name, action) => {
    const started = Date.now();
    try {
      await action();
      flow.push({ step: name, ok: true, ms: Date.now() - started });
    } catch (error) {
      flow.push({ step: name, ok: false, error: error.message });
      throw error;
    }
  };
  const audit = async (name) => pages.push({ page: name, ...(await runAxe(cdp)) });

  try {
    await step('Abrir la aplicación', () => navigate(cdp, server.base));
    await audit('Ingreso');

    await step('Ingresar como analista', () => login(cdp, 'u-analista'));
    for (const view of ['resumen', 'consolidacion', 'clientes', 'alertas', 'auditoria']) {
      await showView(cdp, view);
      await audit(`Vista ${view} (analista)`);
    }

    // Flujo principal: cliente sin alertas críticas abiertas.
    const clientId = await evaluate(cdp, `(async () => {
      const [clients, alerts] = await Promise.all([
        fetch('/api/clients').then((r) => r.json()),
        fetch('/api/alerts').then((r) => r.json())
      ]);
      const list = clients.clients ?? clients;
      const open = (alerts.alerts ?? alerts).filter((a) => a.status === 'open' && a.severity === 'critical');
      return list.find((c) => !open.some((a) => a.client_id === c.id))?.id ?? null;
    })()`);
    if (!clientId) throw new Error('No hay cliente sin alertas críticas para el flujo');

    await step(`Generar consolidación (${clientId})`, async () => {
      await showView(cdp, 'consolidacion');
      await evaluate(cdp, `(() => {
        const s = document.getElementById('consolidacion-client');
        s.value = ${JSON.stringify(clientId)};
        s.dispatchEvent(new Event('change'));
      })()`);
      await sleep(400);
      await clickButton(cdp, '#btn-generate', 'botón Generar');
      await waitFor(cdp, `document.querySelector('[data-action="submit"]')`, 'consolidación en borrador');
    });
    await audit('Detalle de consolidación en borrador');

    await step('Enviar a revisión', async () => {
      await clickButton(cdp, '[data-action="submit"]', 'botón Enviar a revisión');
      await waitFor(cdp, `!document.querySelector('[data-action="submit"]')`, 'estado revisión');
    });

    await step('Cerrar sesión del analista', () => logout(cdp));
    await step('Ingresar como aprobador', () => login(cdp, 'u-aprobador'));
    await step('Aprobar la consolidación', async () => {
      await showView(cdp, 'consolidacion');
      await evaluate(cdp, `(() => {
        const s = document.getElementById('consolidacion-client');
        s.value = ${JSON.stringify(clientId)};
        s.dispatchEvent(new Event('change'));
      })()`);
      await clickButton(cdp, '[data-action="approve"]', 'botón Aprobar');
      await waitFor(cdp, `document.querySelector('#consolidacion-detail .badge-ok')`, 'consolidación aprobada');
    });
    await audit('Detalle de consolidación aprobada');

    // Persistencia: se relee desde la API (el administrador TI no tiene permiso de lectura operativa, ADR-6).
    const persisted = await evaluate(cdp, `fetch('/api/consolidations').then((r) => r.json())
      .then((d) => (d.consolidations ?? d).some((c) => c.client_id === ${JSON.stringify(clientId)} && c.status === 'aprobada'))`);
    flow.push({ step: 'Persistencia: la consolidación aprobada se lee desde la API', ok: Boolean(persisted) });

    await step('Cerrar sesión del aprobador', () => logout(cdp));
    await step('Ingresar como administrador TI', () => login(cdp, 'u-admin'));
    await showView(cdp, 'admin');
    await audit('Vista administración');

  } finally {
    await instance.close();
    await server.close();
  }

  return { browser, version: instance.version, flow, consoleErrors: cdp.consoleErrors, pages };
}

function summarize(result) {
  const byRule = new Map();
  for (const page of result.pages) {
    for (const violation of page.violations) {
      const entry = byRule.get(violation.id) ?? { ...violation, pages: [], nodes: 0 };
      entry.pages.push(page.page);
      entry.nodes += violation.nodes;
      byRule.set(violation.id, entry);
    }
  }
  return [...byRule.values()];
}

function buildMarkdown(results) {
  const lines = [
    '# Auditoría en navegador: accesibilidad (RNF-U-1) y compatibilidad (RNF-C-1)',
    '',
    `Generado: \`${new Date().toISOString()}\` · axe-core ${AXE_VERSION} · reglas ${WCAG_TAGS.join(', ')}`,
    '',
    'Reproducir con `npm run audit:a11y`. El script levanta el servidor con una base temporal,',
    'abre cada navegador en modo headless, recorre el flujo principal por la interfaz y ejecuta axe-core en cada vista.',
    ''
  ];
  for (const result of results) {
    lines.push(`## ${result.browser}`, '');
    if (result.error) {
      lines.push(`No ejecutado: ${result.error}`, '');
      continue;
    }
    lines.push(`Versión: \`${result.version}\``, '', '### Flujo principal', '', '| Paso | Resultado |', '|---|---|');
    for (const s of result.flow) lines.push(`| ${s.step} | ${s.ok ? 'OK' : `Falla: ${s.error}`}${s.ms != null ? ` (${s.ms} ms)` : ''} |`);
    lines.push('', `Errores de consola: ${result.consoleErrors.length}`, '');
    lines.push('### Accesibilidad por vista', '', '| Vista | Reglas aprobadas | Violaciones | Por revisar |', '|---|---|---|---|');
    for (const page of result.pages) {
      lines.push(`| ${page.page} | ${page.passes} | ${page.violations.map((v) => `${v.id} (${v.impact}, ${v.nodes})`).join(', ') || '0'} | ${page.incomplete.map((v) => v.id).join(', ') || '—'} |`);
    }
    const rules = summarize(result);
    lines.push('', '### Violaciones agregadas', '');
    if (!rules.length) lines.push('Ninguna.');
    else {
      lines.push('| Regla | Impacto | Criterio WCAG | Nodos | Descripción | Ejemplos |', '|---|---|---|---|---|---|');
      for (const r of rules) lines.push(`| ${r.id} | ${r.impact} | ${r.tags.join(' ')} | ${r.nodes} | ${r.help} | \`${r.targets.slice(0, 3).join('`, `')}\` |`);
    }
    lines.push('');
  }
  lines.push('## Alcance', '', 'axe-core detecta automáticamente alrededor de un tercio a la mitad de los problemas WCAG.',
    'No reemplaza la revisión manual con teclado y lector de pantalla; las reglas «por revisar» requieren juicio humano.', '');
  return lines.join('\n');
}

const results = [];
for (const browser of BROWSERS) {
  const executable = browser.paths.find((path) => path && existsSync(path));
  if (!executable) {
    results.push({ browser: browser.name, error: 'navegador no instalado' });
    continue;
  }
  try {
    results.push(await auditBrowser(browser.name, executable));
  } catch (error) {
    results.push({ browser: browser.name, error: error.message });
  }
}

writeFileSync(join(ROOT, 'docs', 'a11y.json'), JSON.stringify({ generated_at: new Date().toISOString(), axe: AXE_VERSION, tags: WCAG_TAGS, results }, null, 2));
writeFileSync(join(ROOT, 'docs', 'a11y.md'), buildMarkdown(results));
for (const result of results) {
  if (result.error) {
    console.log(`${result.browser}: ERROR ${result.error}`);
    continue;
  }
  const rules = summarize(result);
  console.log(`${result.browser} ${result.version}: flujo ${result.flow.every((s) => s.ok) ? 'OK' : 'FALLA'}; ` +
    `violaciones WCAG: ${rules.length} reglas (${rules.map((r) => `${r.id}:${r.impact}:${r.nodes}`).join(', ') || 'ninguna'})`);
}
