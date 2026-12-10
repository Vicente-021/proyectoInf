#!/usr/bin/env node
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_URL = 'http://localhost:3000/api/health';
const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_LOG = 'logs/health-alerts.log';

function timestamp() {
  return new Date().toISOString();
}

function logAlert(entry) {
  const file = resolve(process.env.HEALTH_LOG ?? DEFAULT_LOG);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8');
  console.error(`[${entry.at}] ALERTA: ${entry.message}`);
}

async function checkHealth({ url = process.env.HEALTH_URL ?? DEFAULT_URL } = {}) {
  const started = Date.now();
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    const text = await response.text();
    if (!response.ok) {
      const entry = {
        at: timestamp(),
        url,
        ok: false,
        status: response.status,
        message: `health respondió ${response.status}`,
        body: text.slice(0, 500)
      };
      logAlert(entry);
      return { ok: false, ...entry };
    }
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text.slice(0, 500) };
    }
    console.log(
      `[${timestamp()}] OK ${url} en ${Date.now() - started} ms ${JSON.stringify(body.counts ?? {})}`
    );
    return { ok: true, url, body };
  } catch (error) {
    const entry = {
      at: timestamp(),
      url,
      ok: false,
      status: null,
      message: `no se pudo consultar /api/health: ${error.message}`
    };
    logAlert(entry);
    return { ok: false, ...entry };
  }
}

async function main() {
  const once = process.argv.includes('--once');
  const intervalArg = process.argv.find((arg) => arg.startsWith('--interval='));
  const intervalMs = intervalArg
    ? Number(intervalArg.split('=')[1])
    : Number(process.env.HEALTH_INTERVAL_MS ?? DEFAULT_INTERVAL_MS);

  const first = await checkHealth();
  if (once) {
    process.exitCode = first.ok ? 0 : 1;
    return;
  }
  if (!Number.isFinite(intervalMs) || intervalMs < 1000) {
    console.error('El intervalo debe ser de al menos 1000 ms.');
    process.exitCode = 2;
    return;
  }
  console.log(`Monitoreo cada ${intervalMs} ms. Ctrl+C para detener.`);
  setInterval(() => {
    checkHealth();
  }, intervalMs);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

export { checkHealth };
