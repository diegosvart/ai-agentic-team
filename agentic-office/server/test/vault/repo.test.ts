import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createVault, type Vault } from '../../src/vault/index';
import { actionMd, fakeBus, tempVault } from './helpers';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const SCRIPT = join(REPO, 'vault', 'tools', 'esperar-decision.mjs');
const ID = 'A-20261212-ventas-01';

function run(args: string[]): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRIPT, ...args], { env: { ...process.env, VAULT_DIR: '' } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

const decisionMd = (rev: number) =>
  `---\nid: ${ID}\ndecision: aprobar\nnota: "ok"\ndecidido_por: dueno\ndecidido_en: 2026-12-12T12:05:00-03:00\nrev_accion: ${rev}\n---\n`;

describe('lo que trae el repo', () => {
  it('trae protocolo, plantillas, regla deny y CLAUDE.md que apunta al protocolo', () => {
    for (const f of ['PROTOCOLO.md', 'plantillas/accion.md', 'plantillas/sesion.md', 'plantillas/objetivos.md', 'plantillas/agente.md']) {
      expect(existsSync(join(REPO, 'vault', f)), f).toBe(true);
    }
    expect(readFileSync(join(REPO, 'CLAUDE.md'), 'utf8')).toContain('vault/PROTOCOLO.md');
    const settings = JSON.parse(readFileSync(join(REPO, '.claude', 'settings.json'), 'utf8'));
    expect(settings.permissions.deny).toEqual(expect.arrayContaining(['Write(/vault/decisiones/**)', 'Edit(/vault/decisiones/**)', 'Write(vault/decisiones/**)', 'Edit(vault/decisiones/**)']));
  });

  it('deja fuera de git el estado vivo y lo personal', () => {
    const ignore = readFileSync(join(REPO, '.gitignore'), 'utf8');
    for (const d of ['acciones', 'decisiones', 'sesiones', 'perfil', 'agentes']) expect(ignore).toContain(`vault/${d}/*`);
  });
});

describe('esperar-decision.mjs', () => {
  let tv: ReturnType<typeof tempVault>;
  beforeEach(() => {
    tv = tempVault();
    tv.write(`acciones/${ID}.md`, actionMd({ rev: 2 }));
  });
  afterEach(() => tv.cleanup());

  it('sale con 0 y la decisión en JSON cuando ya está decidida', async () => {
    tv.write(`decisiones/${ID}.md`, decisionMd(2));
    const r = await run([ID, '--vault', tv.dir, '--max', '2s', '--cada', '200ms']);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toMatchObject({ estado: 'decidida', id: ID, decision: 'aprobar', rev_accion: 2 });
  });

  it('sigue esperando si la decisión es de otra rev y la toma cuando llega la buena', async () => {
    tv.write(`decisiones/${ID}.md`, decisionMd(1));
    const p = run([ID, '--vault', tv.dir, '--max', '5s', '--cada', '200ms']);
    await new Promise((r) => setTimeout(r, 700));
    tv.write(`decisiones/${ID}.md`, decisionMd(2));
    const r = await p;
    expect(r.code).toBe(0);
    expect(r.err).toMatch(/rev/i);
  });

  it('no toma una decisión con otro id ni con una rev mayor', async () => {
    tv.write(`decisiones/${ID}.md`, decisionMd(2).replace(`id: ${ID}`, 'id: A-20261212-ventas-07'));
    const otroId = await run([ID, '--vault', tv.dir, '--max', '1s', '--cada', '200ms']);
    expect(otroId.code).toBe(2);
    expect(otroId.err).toMatch(/no vale para esta accion/);
    tv.write(`decisiones/${ID}.md`, decisionMd(3));
    expect((await run([ID, '--vault', tv.dir, '--max', '1s', '--cada', '200ms'])).code).toBe(2);
  });

  it('busca el vault como el servidor: VAULT_DIR relativo a la raíz del repo y el .env de agentic-office', async () => {
    const { vaultDirFrom, vaultDirFromDotEnv } = await import(SCRIPT);
    const fakeRepo = tv.dir;
    expect(vaultDirFrom(null, { VAULT_DIR: 'otra/carpeta' }, fakeRepo)).toBe(join(fakeRepo, 'otra', 'carpeta'));
    expect(vaultDirFrom(null, {}, fakeRepo)).toBe(join(fakeRepo, 'vault'));
    mkdirSync(join(fakeRepo, 'agentic-office'));
    writeFileSync(join(fakeRepo, 'agentic-office', '.env'), 'PORT=1\nVAULT_DIR="desde-env" # comentario\n');
    expect(vaultDirFromDotEnv(fakeRepo)).toBe('desde-env');
    expect(vaultDirFrom(null, {}, fakeRepo)).toBe(join(fakeRepo, 'desde-env'));
    expect(vaultDirFrom(null, { VAULT_DIR: '/abs/v' }, fakeRepo)).toBe('/abs/v');
    // Un --vault relativo tambien va contra la raiz del repo, no contra la carpeta actual.
    expect(vaultDirFrom('otra/carpeta', {}, fakeRepo)).toBe(join(fakeRepo, 'otra', 'carpeta'));
    expect(vaultDirFrom('/abs/w', {}, fakeRepo)).toBe('/abs/w');
  });

  it('sale con 2 si se acaba el tiempo y con 1 si la acción no existe o el id es malo', async () => {
    expect((await run([ID, '--vault', tv.dir, '--max', '1s', '--cada', '200ms'])).code).toBe(2);
    expect((await run(['A-20261212-ventas-09', '--vault', tv.dir, '--max', '1s'])).code).toBe(1);
    expect((await run(['no-es-un-id', '--vault', tv.dir])).code).toBe(1);
  });
});

describe('vigilancia real de la carpeta', () => {
  let tv: ReturnType<typeof tempVault>;
  let vault: Vault;
  afterEach(() => {
    vault?.stop();
    tv.cleanup();
  });

  it('un archivo nuevo llega al índice y al bus en menos de 2 s', async () => {
    tv = tempVault();
    const ev = fakeBus();
    vault = createVault({ dir: tv.dir, bus: ev.bus, tenantId: 't1', timeZone: 'America/Santiago', sinNoticiasHoras: null, dbPath: ':memory:' });
    await vault.start();
    const t0 = Date.now();
    writeFileSync(join(tv.dir, 'acciones', `${ID}.md`), actionMd());
    while (!vault.getView(ID) && Date.now() - t0 < 2000) await new Promise((r) => setTimeout(r, 50));
    expect(vault.getView(ID)).not.toBeNull();
    expect(ev.events.some((e) => e.type === 'md_action.updated')).toBe(true);
  });
});
