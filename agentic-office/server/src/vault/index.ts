/**
 * Bandeja de acciones en .md (fase M del puente).
 *
 * Lee vault/acciones, vault/sesiones, vault/decisiones y vault/perfil/objetivos.md, calcula el
 * estado que muestra el HUD y publica los cambios en el EventBus (mismo SSE /api/events).
 * Los archivos son la fuente de verdad; el indice en memoria y la tabla md_actions se reconstruyen
 * al arrancar. El unico archivo que escribe este modulo es vault/decisiones/<id>.md, y solo cuando
 * la API recibe la decision del dueño.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  MD_ACTION_ID_PATTERN,
  MD_SESSION_ID_PATTERN,
  type MdActionView,
  type MdDecision,
  type MdSessionView,
  type VaultPerfil,
  type VaultSnapshot,
} from '@agentic-office/shared';
import type { EventBus } from '../contracts';
import { deriveView, deriveVista, type ActionFile, type DeriveOptions } from './derive';
import { FrontmatterError, parseDoc, stringifyFlat } from './frontmatter';
import { VaultFormatError, toAction, toDecision, toPerfil, toSession } from './schemas';

export type VaultErrorCode = 'not_found' | 'conflict' | 'invalid' | 'disabled';

export class VaultError extends Error {
  constructor(public readonly code: VaultErrorCode, message: string) {
    super(message);
    this.name = 'VaultError';
  }
}

export interface VaultOptions {
  dir: string;
  bus: EventBus;
  tenantId: string;
  timeZone: string;
  sinNoticiasHoras: number | null;
  /** Id del dueño de la bandeja (VAULT_OWNER): firma las decisiones y es el responsable de "Te toca". */
  owner?: string;
  /**
   * SQLite de la tabla indice md_actions. Por defecto en memoria: se rehace al arrancar y asi no
   * compite con la base del Store por el mismo archivo (SQLITE_BUSY).
   */
  dbPath?: string;
  /** Espera para agrupar eventos del watcher (spec: 300 ms). */
  debounceMs?: number;
  /** Barrido completo por si se pierde un evento (spec: 30 s). */
  sweepMs?: number;
  /** Reintento al leer un archivo a medio escribir (spec: 300 ms). */
  retryMs?: number;
  /** Si es false no se usa fs.watch (solo barrido); util en pruebas deterministas. */
  watch?: boolean;
  now?: () => Date;
}

export interface Vault {
  readonly dir: string;
  enabled(): boolean;
  start(): Promise<void>;
  stop(): void;
  /** Relee todo el vault y publica lo que cambio. */
  rescan(): Promise<void>;
  snapshot(): VaultSnapshot;
  getView(id: string): MdActionView | null;
  decide(id: string, decision: string, nota?: string): Promise<MdActionView>;
  marcarHecha(id: string, nota?: string): Promise<MdActionView>;
}

type Kind = 'accion' | 'decision' | 'sesion' | 'perfil';

interface Target {
  kind: Kind;
  id: string;
  ruta: string;
}

const PERFIL_RUTA = 'perfil/objetivos.md';
const FOLDERS: Array<[string, Kind]> = [
  ['acciones', 'accion'],
  ['decisiones', 'decision'],
  ['sesiones', 'sesion'],
];

/** Clasifica una ruta relativa del vault. Devuelve null para todo lo que el HUD no lee. */
export function classify(rel: string): Target | null {
  const ruta = rel.replace(/\\/g, '/').replace(/^\.\//, '');
  if (ruta === PERFIL_RUTA) return { kind: 'perfil', id: 'perfil', ruta };
  const m = /^(acciones|decisiones|sesiones)\/([^/]+)\.md$/.exec(ruta);
  if (!m) return null;
  const name = m[2] as string;
  // Temporales del servidor, archivos ocultos y de Obsidian.
  if (name.startsWith('.')) return null;
  const kind = FOLDERS.find(([f]) => f === m[1])?.[1] as Kind;
  return { kind, id: name, ruta };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function errorText(e: unknown): string {
  if (e instanceof FrontmatterError || e instanceof VaultFormatError) return e.message;
  // Los errores del sistema de archivos traen la ruta absoluta: el HUD muestra solo el codigo.
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === 'string') return `No se pudo leer el archivo (${code}).`;
  if (e instanceof Error) return e.message;
  return String(e);
}

/** Pista para nombres que no siguen el patron (copias en conflicto de OneDrive, duplicados). */
function nameHint(kind: Kind, name: string): string | null {
  const pattern = kind === 'sesion' ? MD_SESSION_ID_PATTERN : MD_ACTION_ID_PATTERN;
  if (pattern.test(name)) return null;
  return `El nombre del archivo (${name}.md) no es un id válido; si es una copia en conflicto (OneDrive, "(1)", nombre del PC), bórrala.`;
}

export function createVault(opts: VaultOptions): Vault {
  const { dir, bus, tenantId } = opts;
  const debounceMs = opts.debounceMs ?? 300;
  const sweepMs = opts.sweepMs ?? 30_000;
  const retryMs = opts.retryMs ?? 300;
  const now = opts.now ?? (() => new Date());
  const owner = opts.owner ?? 'dueno';
  const deriveOpts = (): DeriveOptions => ({ now: now(), timeZone: opts.timeZone, sinNoticiasHoras: opts.sinNoticiasHoras, owner });

  const actions = new Map<string, ActionFile>();
  const decisions = new Map<string, { decision: MdDecision | null; error: string | null; ruta: string }>();
  const sessions = new Map<string, MdSessionView>();
  let perfil: VaultPerfil | null = null;
  let perfilError: string | null = null;
  /** ruta -> "mtimeMs:size" para que el barrido detecte cambios. */
  const seen = new Map<string, string>();
  /** Ultima vista publicada por id, para no repetir eventos sin cambios. */
  const published = new Map<string, string>();

  let isEnabled = false;
  let watcher: FSWatcher | null = null;
  let sweepTimer: ReturnType<typeof setInterval> | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  const pending = new Set<string>();
  let pendingAll = false;
  let queue: Promise<void> = Promise.resolve();
  let stopped = false;

  const db = new DatabaseSync(opts.dbPath ?? ':memory:');
  db.exec(`CREATE TABLE IF NOT EXISTS md_actions (
    id TEXT PRIMARY KEY,
    agente TEXT,
    estado TEXT,
    hud TEXT NOT NULL,
    rev INTEGER,
    ruta TEXT NOT NULL,
    mtime TEXT NOT NULL
  )`);
  const upsertIndex = db.prepare(
    `INSERT INTO md_actions (id, agente, estado, hud, rev, ruta, mtime) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET agente = excluded.agente, estado = excluded.estado, hud = excluded.hud,
       rev = excluded.rev, ruta = excluded.ruta, mtime = excluded.mtime`,
  );
  const deleteIndex = db.prepare('DELETE FROM md_actions WHERE id = ?');
  /** El indice es auxiliar: si falla (base ocupada o cerrada), la bandeja sigue con lo que hay en memoria. */
  const indexRun = (fn: () => unknown) => {
    try {
      fn();
    } catch {
      // Se rehace en el proximo arranque.
    }
  };

  /** Serializa lecturas y escrituras para que no se crucen. */
  function serial<T>(fn: () => Promise<T>): Promise<T> {
    const guarded = () => (stopped ? Promise.reject(new VaultError('disabled', 'La bandeja se está apagando.')) : fn());
    const run = queue.then(guarded, guarded);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  const viewOf = (id: string): MdActionView | null => {
    const file = actions.get(id);
    if (!file) return null;
    const d = decisions.get(id);
    const view = deriveView(file, d?.decision ?? null, deriveOpts());
    if (d?.error) view.avisos.push(`El archivo de decisión no vale: ${d.error}`);
    return view;
  };

  function publishAction(id: string) {
    const view = viewOf(id);
    if (!view) {
      if (published.delete(id)) {
        indexRun(() => deleteIndex.run(id));
        bus.publish(tenantId, { type: 'md_action.removed', id });
      }
      return;
    }
    const key = JSON.stringify(view);
    if (published.get(id) === key) return;
    published.set(id, key);
    indexRun(() => upsertIndex.run(view.id, view.accion?.agente ?? null, view.accion?.estado ?? null, view.hud, view.accion?.rev ?? null, view.ruta, view.mtime));
    bus.publish(tenantId, { type: 'md_action.updated', view });
  }

  /** Lee y valida un archivo. Si falla, reintenta una vez: puede estar a medio escribir. */
  async function load(t: Target): Promise<{ gone: true } | { gone: false; mtime: string; sig: string; parsed: unknown; error: string | null }> {
    const abs = join(dir, t.ruta);
    for (let attempt = 0; ; attempt++) {
      let raw: string;
      let sig: string;
      let mtime: string;
      try {
        const st = statSync(abs);
        if (!st.isFile()) return { gone: true };
        sig = `${st.mtimeMs}:${st.size}`;
        mtime = st.mtime.toISOString();
        raw = await readFile(abs, 'utf8');
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { gone: true };
        if (attempt === 0) {
          await sleep(retryMs);
          continue;
        }
        return { gone: false, mtime: new Date().toISOString(), sig: 'error', parsed: null, error: `No se pudo leer: ${errorText(e)}` };
      }
      try {
        const doc = parseDoc(raw);
        const parsed =
          t.kind === 'accion'
            ? toAction(doc.data, doc.body)
            : t.kind === 'sesion'
              ? toSession(doc.data, doc.body)
              : t.kind === 'decision'
                ? toDecision(doc.data)
                : toPerfil(doc.data);
        return { gone: false, mtime, sig, parsed, error: null };
      } catch (e) {
        if (attempt === 0) {
          await sleep(retryMs);
          continue;
        }
        return { gone: false, mtime, sig, parsed: null, error: errorText(e) };
      }
    }
  }

  /** Relee las rutas indicadas y publica los cambios. */
  async function refresh(rutas: Iterable<string>): Promise<void> {
    let other = false;
    const touched = new Set<string>();
    for (const rel of rutas) {
      const t = classify(rel);
      if (!t) continue;
      const r = await load(t);
      if (r.gone) seen.delete(t.ruta);
      else seen.set(t.ruta, r.sig);

      if (t.kind === 'accion') {
        if (r.gone) actions.delete(t.id);
        else {
          const ok = r.parsed as ReturnType<typeof toAction> | null;
          let error = r.error;
          if (ok && ok.accion.id !== t.id) {
            error = `El id del frontmatter (${ok.accion.id}) no coincide con el nombre del archivo (${t.id}.md).`;
          }
          const hint = nameHint('accion', t.id);
          if (hint) error = error ? `${hint} ${error}` : hint;
          actions.set(t.id, {
            id: t.id,
            ruta: t.ruta,
            mtime: r.mtime,
            accion: error ? null : (ok?.accion ?? null),
            error,
            avisos: error ? [] : (ok?.avisos ?? []),
          });
        }
        touched.add(t.id);
      } else if (t.kind === 'decision') {
        if (r.gone) decisions.delete(t.id);
        else {
          let decision = r.parsed as MdDecision | null;
          let error = r.error;
          if (decision && decision.id !== t.id) {
            error = `El id de la decisión (${decision.id}) no coincide con el archivo (${t.id}.md).`;
            decision = null;
          }
          decisions.set(t.id, { decision, error, ruta: t.ruta });
        }
        touched.add(t.id);
      } else if (t.kind === 'sesion') {
        if (r.gone) sessions.delete(t.id);
        else {
          const s = r.parsed as MdSessionView['sesion'];
          let error = r.error;
          if (s && s.id !== t.id) error = `El id del frontmatter (${s.id}) no coincide con el nombre del archivo (${t.id}.md).`;
          const hint = nameHint('sesion', t.id);
          if (hint) error = error ? `${hint} ${error}` : hint;
          sessions.set(t.id, { id: t.id, ruta: t.ruta, mtime: r.mtime, sesion: error ? null : s, error });
        }
        other = true;
      } else {
        if (r.gone) {
          perfil = null;
          perfilError = null;
        } else {
          perfil = (r.parsed as VaultPerfil | null) ?? null;
          perfilError = r.error;
        }
        other = true;
      }
    }
    for (const id of touched) publishAction(id);
    if (other) bus.publish(tenantId, { type: 'vault.changed' });
  }

  /** Todas las rutas que lee el HUD, con su firma actual. */
  function listFiles(): Map<string, string> {
    const out = new Map<string, string>();
    for (const [folder] of FOLDERS) {
      const abs = join(dir, folder);
      let names: string[] = [];
      try {
        names = readdirSync(abs);
      } catch {
        continue;
      }
      for (const name of names) {
        const ruta = `${folder}/${name}`;
        if (!classify(ruta)) continue;
        try {
          const st = statSync(join(abs, name));
          if (st.isFile()) out.set(ruta, `${st.mtimeMs}:${st.size}`);
        } catch {
          // Borrado entre readdir y stat: lo trata el proximo barrido.
        }
      }
    }
    try {
      const st = statSync(join(dir, PERFIL_RUTA));
      if (st.isFile()) out.set(PERFIL_RUTA, `${st.mtimeMs}:${st.size}`);
    } catch {
      // Sin perfil: la vista personal lo indica.
    }
    return out;
  }

  /** Barrido: relee lo nuevo, lo cambiado y lo borrado, y recalcula estados que dependen del reloj. */
  async function sweep(): Promise<void> {
    if (stopped || !existsSync(dir)) return;
    if (!isEnabled) await enable();
    // Si el watcher murio por un error, se vuelve a intentar en cada barrido.
    startWatcher();
    const files = listFiles();
    const changed: string[] = [];
    for (const [ruta, sig] of files) if (seen.get(ruta) !== sig) changed.push(ruta);
    for (const ruta of seen.keys()) if (!files.has(ruta)) changed.push(ruta);
    await refresh(changed);
    // Vencida y Sin noticias cambian con el tiempo, sin tocar el archivo.
    for (const id of actions.keys()) publishAction(id);
  }

  function schedule(rel: string | null) {
    if (rel === null) pendingAll = true;
    else pending.add(rel);
    if (debounceTimer) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      const all = pendingAll;
      const batch = [...pending];
      pending.clear();
      pendingAll = false;
      void serial(() => (all ? sweep() : refresh(batch)));
    }, debounceMs);
  }

  function startWatcher() {
    if (opts.watch === false || watcher || stopped) return;
    try {
      // Node 22 soporta recursive en Windows, macOS y Linux.
      watcher = watch(dir, { recursive: true }, (_event, filename) => schedule(filename ? String(filename) : null));
      watcher.on('error', () => {
        watcher?.close();
        watcher = null;
        // El barrido sigue funcionando; se reintenta vigilar en el proximo.
      });
    } catch {
      watcher = null;
    }
  }

  async function enable() {
    isEnabled = true;
    indexRun(() => db.exec('DELETE FROM md_actions'));
    published.clear();
    startWatcher();
  }

  function snapshot(): VaultSnapshot {
    const o = deriveOpts();
    const views = [...actions.keys()]
      .map((id) => viewOf(id))
      .filter((v): v is MdActionView => v !== null)
      .sort((a, b) => b.mtime.localeCompare(a.mtime));
    const sess = [...sessions.values()].sort((a, b) => b.mtime.localeCompare(a.mtime));
    return {
      habilitado: isEnabled,
      dueno: owner,
      generadoEn: o.now.toISOString(),
      sinNoticiasHoras: opts.sinNoticiasHoras,
      acciones: views,
      sesiones: sess,
      perfil,
      perfilError,
      vista: deriveVista(views, sess, perfil, o),
    };
  }

  /** Escritura atomica: temporal en la misma carpeta y renombre. Reintenta si Windows lo bloquea. */
  async function writeAtomic(ruta: string, content: string) {
    const abs = join(dir, ruta);
    const folder = join(abs, '..');
    mkdirSync(folder, { recursive: true });
    const tmp = join(folder, `.${randomUUID()}.tmp`);
    writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx' });
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(tmp, abs);
        return;
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (attempt < 5 && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {
          await sleep(60 * (attempt + 1));
          continue;
        }
        try {
          unlinkSync(tmp);
        } catch {
          // Nada que limpiar.
        }
        throw e;
      }
    }
  }

  /** Lee la accion desde disco (no desde el indice) para decidir sobre su rev real. */
  async function freshAction(id: string) {
    if (!isEnabled) throw new VaultError('disabled', 'El vault no está configurado (VAULT_DIR).');
    if (!MD_ACTION_ID_PATTERN.test(id)) throw new VaultError('not_found', 'Acción no encontrada');
    await refresh([`acciones/${id}.md`, `decisiones/${id}.md`]);
    const file = actions.get(id);
    if (!file) throw new VaultError('not_found', 'Acción no encontrada');
    if (!file.accion) throw new VaultError('conflict', `El archivo de la acción tiene errores: ${file.error ?? ''}`.trim());
    const current = decisions.get(id)?.decision ?? null;
    if (current && current.revAccion === file.accion.rev) {
      throw new VaultError('conflict', 'Ya decidiste esta versión de la acción; espera a que el agente la tome.');
    }
    return file.accion;
  }

  async function writeDecision(id: string, decision: string, nota: string | null, revAccion: number) {
    const content =
      stringifyFlat({
        id,
        decision,
        nota,
        decidido_por: owner,
        decidido_en: now().toISOString(),
        rev_accion: revAccion,
      }) + '\nEscrito por el servidor de Agentic Office tras la decisión del dueño en el HUD. Los agentes no editan este archivo.\n';
    await writeAtomic(`decisiones/${id}.md`, content);
    await refresh([`decisiones/${id}.md`]);
  }

  const cleanNote = (nota?: string) => {
    const n = (nota ?? '').trim();
    if (n.length > 2000) throw new VaultError('invalid', 'La nota no puede superar 2000 caracteres.');
    return n === '' ? null : n;
  };

  return {
    dir,
    enabled: () => isEnabled,

    async start() {
      stopped = false;
      await serial(sweep);
      sweepTimer = setInterval(() => void serial(sweep), sweepMs);
      sweepTimer.unref?.();
    },

    stop() {
      stopped = true;
      if (sweepTimer) clearInterval(sweepTimer);
      if (debounceTimer) clearTimeout(debounceTimer);
      sweepTimer = null;
      debounceTimer = null;
      watcher?.close();
      watcher = null;
      // Cierra la base cuando termine lo que ya estaba en la cola; lo nuevo se rechaza.
      void queue.finally(() => {
        try {
          db.close();
        } catch {
          // Ya cerrada.
        }
      });
    },

    rescan: () => serial(sweep),
    snapshot,
    getView: viewOf,

    decide(id, decision, nota) {
      return serial(async () => {
        const accion = await freshAction(id);
        if (accion.estado !== 'pendiente_decision') {
          throw new VaultError('conflict', `La acción no espera tu decisión (estado: ${accion.estado}).`);
        }
        if (!accion.opciones.includes(decision)) {
          throw new VaultError('invalid', `Opción no válida. Opciones: ${accion.opciones.join(', ')}.`);
        }
        const n = cleanNote(nota);
        if (accion.requiereNota && !n) throw new VaultError('invalid', 'Esta acción pide una nota con tu decisión.');
        await writeDecision(id, decision, n, accion.rev);
        return viewOf(id) as MdActionView;
      });
    },

    marcarHecha(id, nota) {
      return serial(async () => {
        const accion = await freshAction(id);
        if (accion.estado !== 'te_toca' || accion.responsable !== owner) {
          throw new VaultError('conflict', 'Solo se marcan como hechas las acciones manuales tuyas (Te toca).');
        }
        await writeDecision(id, 'hecha', cleanNote(nota), accion.rev);
        return viewOf(id) as MdActionView;
      });
    },
  };
}
