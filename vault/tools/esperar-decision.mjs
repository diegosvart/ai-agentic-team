#!/usr/bin/env node
// Espera la decision del dueño sobre una accion de la bandeja .md, sin gastar tokens.
//
//   node vault/tools/esperar-decision.mjs <id> [--max 9m] [--vault <ruta>] [--cada 5s]
//
// Revisa vault/decisiones/<id>.md cada 5 s. Cuando hay una decision para la rev actual de la
// accion, la imprime en JSON por stdout y sale con 0. Si se acaba el tiempo sale con 2: deja la
// accion en pendiente_decision, termina el turno y dilo. Errores de uso o de archivos: sale con 1.
// El tope es 9 minutos para caber en el limite de 10 minutos de un comando de Claude Code.
//
// El vault es --vault, si no VAULT_DIR, si no la carpeta que contiene tools/. En un worktree, usa
// la ruta absoluta del vault del checkout principal (ver PROTOCOLO.md).

import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ID = /^A-\d{8}-[a-z][a-z0-9-]*-\d{2,3}$/;
const MAX_MS = 9 * 60 * 1000;

function usage(msg) {
  process.stderr.write(`${msg}\nUso: node vault/tools/esperar-decision.mjs <id> [--max 9m] [--vault <ruta>] [--cada 5s]\n`);
  process.exit(1);
}

/** "9m", "90s", "500ms" o un numero de segundos. */
export function parseDuration(text) {
  const m = /^(\d+(?:\.\d+)?)(ms|s|m)?$/.exec(String(text).trim());
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] ?? 's';
  return Math.round(unit === 'ms' ? n : unit === 's' ? n * 1000 : n * 60_000);
}

/** Claves de primer nivel del frontmatter, como texto o numero. Ignora listas y mapas. */
export function topLevel(text) {
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  if (!src.startsWith('---\n')) return null;
  const end = src.indexOf('\n---', 4);
  if (end < 0) return null;
  const out = {};
  for (const line of src.slice(4, end).split('\n')) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*):(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if (v.startsWith('"')) {
      try {
        out[m[1]] = JSON.parse(v.slice(0, v.lastIndexOf('"') + 1));
      } catch {
        out[m[1]] = v;
      }
      continue;
    }
    v = v.replace(/\s+#.*$/, '').trim();
    if (v === '' || v === '~' || v === 'null') out[m[1]] = null;
    else if (/^-?\d+$/.test(v)) out[m[1]] = Number(v);
    else out[m[1]] = v;
  }
  return out;
}

function readFm(path) {
  try {
    return topLevel(readFileSync(path, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return undefined;
    return null; // a medio escribir o bloqueado: se reintenta en la siguiente vuelta
  }
}

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** VAULT_DIR de agentic-office/.env, igual que lo lee el servidor. null si no esta. */
export function vaultDirFromDotEnv(repoRoot = REPO_ROOT) {
  let text;
  try {
    text = readFileSync(join(repoRoot, 'agentic-office', '.env'), 'utf8');
  } catch {
    return null;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?VAULT_DIR\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[1].trim();
    const q = v[0];
    if (q === '"' || q === "'") {
      const end = v.indexOf(q, 1);
      v = end > 0 ? v.slice(1, end) : v.slice(1);
    } else v = v.replace(/\s+#.*$/, '');
    return v.trim() || null;
  }
  return null;
}

/**
 * Carpeta del vault, con la misma regla que el servidor: --vault, luego VAULT_DIR del entorno,
 * luego VAULT_DIR de agentic-office/.env y por ultimo <repo>/vault. Una ruta relativa de
 * --vault o de VAULT_DIR se resuelve contra la raiz del repo, como en config.ts.
 */
export function vaultDirFrom(argVault, env = process.env, repoRoot = REPO_ROOT) {
  // Relativa, --vault tambien va contra la raiz del repo: el comando da lo mismo desde cualquier carpeta.
  if (argVault) return isAbsolute(argVault) ? argVault : resolve(repoRoot, argVault);
  const d = (env.VAULT_DIR && env.VAULT_DIR.trim()) || vaultDirFromDotEnv(repoRoot);
  if (d) return isAbsolute(d) ? d : resolve(repoRoot, d);
  return resolve(repoRoot, 'vault');
}

/**
 * Una vuelta: devuelve { estado: 'decidida', ... }, { estado: 'obsoleta', ... } o { estado: 'esperando' }.
 * Lanza un Error si la accion no existe.
 */
export function check(vaultDir, id) {
  const accion = readFm(join(vaultDir, 'acciones', `${id}.md`));
  if (accion === undefined) throw new Error(`No existe acciones/${id}.md en ${vaultDir}.`);
  const decision = readFm(join(vaultDir, 'decisiones', `${id}.md`));
  if (!decision || !accion || typeof decision.decision !== 'string') return { estado: 'esperando' };
  const rev = typeof accion.rev === 'number' ? accion.rev : null;
  const revAccion = typeof decision.rev_accion === 'number' ? decision.rev_accion : null;
  // Solo vale una decision para esta accion y esta rev exacta, como en el servidor.
  if (decision.id !== id || rev === null || revAccion !== rev) {
    return { estado: 'obsoleta', rev, rev_accion: revAccion, id_decision: decision.id ?? null };
  }
  return {
    estado: 'decidida',
    id,
    decision: decision.decision,
    nota: typeof decision.nota === 'string' ? decision.nota : null,
    decidido_en: decision.decidido_en ?? null,
    rev_accion: revAccion,
  };
}

async function main(argv) {
  const args = argv.slice(2);
  let id = null;
  let max = MAX_MS;
  let every = 5000;
  let vaultArg = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--max' || a === '--cada' || a === '--vault') {
      const v = args[++i];
      if (v === undefined) usage(`Falta el valor de ${a}.`);
      if (a === '--vault') vaultArg = v;
      else {
        const ms = parseDuration(v);
        if (ms === null || ms <= 0) usage(`Duracion invalida para ${a}: ${v}`);
        if (a === '--max') max = Math.min(ms, MAX_MS);
        else every = Math.max(ms, 200);
      }
    } else if (!id) id = a;
    else usage(`Argumento de mas: ${a}`);
  }
  if (!id) usage('Falta el id de la accion.');
  if (!ID.test(id)) usage(`Id invalido: ${id} (formato A-AAAAMMDD-agente-NN).`);
  const vaultDir = vaultDirFrom(vaultArg);
  if (!existsSync(vaultDir)) usage(`No existe el vault: ${vaultDir}`);

  const deadline = Date.now() + max;
  let avisoObsoleta = false;
  for (;;) {
    let r;
    try {
      r = check(vaultDir, id);
    } catch (err) {
      process.stderr.write(`${err.message}\n`);
      process.exit(1);
    }
    if (r.estado === 'decidida') {
      process.stdout.write(`${JSON.stringify(r)}\n`);
      process.exit(0);
    }
    if (r.estado === 'obsoleta' && !avisoObsoleta) {
      avisoObsoleta = true;
      process.stderr.write(
        r.id_decision !== id
          ? `La decision dice id ${r.id_decision}, no ${id}: no vale para esta accion. Sigo esperando.\n`
          : `La decision es sobre la rev ${r.rev_accion} y la accion va en la rev ${r.rev}: el HUD la vuelve a pedir. Sigo esperando.\n`,
      );
    }
    const left = deadline - Date.now();
    if (left <= 0) {
      process.stderr.write(`Sin decision para ${id}. Deja la accion en pendiente_decision, termina el turno y dilo.\n`);
      process.exit(2);
    }
    await new Promise((r2) => setTimeout(r2, Math.min(every, left)));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main(process.argv);
}
