import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/api/index';
import { createVault, type Vault } from '../../src/vault/index';
import { actionMd, fakeBus, NOW, tempVault } from './helpers';

const ID = 'A-20261212-ventas-01';

function app(vault: Vault, allowRemote = false): FastifyInstance {
  return buildApp({
    store: { getDefaultTenant: () => ({ id: 't1' }) } as never,
    bus: fakeBus().bus,
    engine: {} as never,
    connectors: { list: () => [], get: () => null } as never,
    llm: { mode: 'mock' } as never,
    config: {
      port: 0, dbPath: ':memory:', llmMode: 'mock', models: { opus: 'o', sonnet: 's' }, mockStepDelayMs: 0,
      vaultAllowRemote: allowRemote,
    } as never,
    vault,
  });
}

describe('API de la bandeja .md', () => {
  let tv: ReturnType<typeof tempVault>;
  let vault: Vault;
  let api: FastifyInstance;

  beforeEach(async () => {
    tv = tempVault();
    tv.write(`acciones/${ID}.md`, actionMd({ requiereNota: false }));
    tv.write('acciones/A-20261212-ventas-02.md', actionMd({ id: 'A-20261212-ventas-02', requiereNota: true }));
    tv.write('acciones/A-20261212-ventas-03.md', actionMd({ id: 'A-20261212-ventas-03', estado: 'en_curso' }));
    tv.write('acciones/A-20261212-ventas-04.md', actionMd({ id: 'A-20261212-ventas-04', estado: 'te_toca', tipo: 'tarea', responsable: 'dueno' }));
    vault = createVault({ dir: tv.dir, bus: fakeBus().bus, tenantId: 't1', timeZone: 'America/Santiago', sinNoticiasHoras: null, dbPath: ':memory:', watch: false, now: () => NOW });
    await vault.start();
    api = app(vault);
  });
  afterEach(async () => {
    await api.close();
    vault.stop();
    tv.cleanup();
  });

  const post = (url: string, payload: unknown, extra: Record<string, unknown> = {}) =>
    api.inject({ method: 'POST', url, payload: payload as never, ...extra });

  it('entrega la foto del vault y una acción por id', async () => {
    const s = (await api.inject({ method: 'GET', url: '/api/vault' })).json();
    expect(s.habilitado).toBe(true);
    expect(s.acciones).toHaveLength(4);
    expect((await api.inject({ method: 'GET', url: `/api/vault/acciones/${ID}` })).json().id).toBe(ID);
    expect((await api.inject({ method: 'GET', url: '/api/vault/acciones/A-20261212-ventas-99' })).statusCode).toBe(404);
  });

  it('registra una decisión válida', async () => {
    const r = await post(`/api/vault/acciones/${ID}/decision`, { decision: 'aprobar' });
    expect(r.statusCode).toBe(200);
    expect(vault.getView(ID)!.decision!.decision).toBe('aprobar');
  });

  it('rechaza lo que no es una opción, la nota faltante y lo que no espera decisión', async () => {
    expect((await post(`/api/vault/acciones/${ID}/decision`, { decision: 'otra-cosa' })).statusCode).toBe(400);
    expect((await post('/api/vault/acciones/A-20261212-ventas-02/decision', { decision: 'aprobar' })).statusCode).toBe(400);
    expect((await post('/api/vault/acciones/A-20261212-ventas-02/decision', { decision: 'aprobar', nota: 'ok' })).statusCode).toBe(200);
    expect((await post('/api/vault/acciones/A-20261212-ventas-03/decision', { decision: 'aprobar' })).statusCode).toBe(409);
    expect((await post('/api/vault/acciones/A-20261212-ventas-99/decision', { decision: 'aprobar' })).statusCode).toBe(404);
    expect((await post(`/api/vault/acciones/${ID}/decision`, {})).statusCode).toBe(400);
  });

  it('marca hecha una tarea que te toca', async () => {
    expect((await post('/api/vault/acciones/A-20261212-ventas-04/hecha', { nota: 'listo' })).statusCode).toBe(200);
    expect((await post(`/api/vault/acciones/${ID}/hecha`, {})).statusCode).toBe(409);
  });

  it('la bandeja solo se lee y se decide desde este equipo salvo VAULT_ALLOW_REMOTE', async () => {
    const remote = await post(`/api/vault/acciones/${ID}/decision`, { decision: 'aprobar' }, { remoteAddress: '192.168.1.20' });
    expect(remote.statusCode).toBe(403);
    expect(vault.getView(ID)!.decision).toBeNull();
    expect((await api.inject({ method: 'GET', url: '/api/vault', remoteAddress: '192.168.1.20' })).statusCode).toBe(403);
    expect((await api.inject({ method: 'GET', url: `/api/vault/acciones/${ID}`, remoteAddress: '192.168.1.20' })).statusCode).toBe(403);
    const abierta = app(vault, true);
    expect((await abierta.inject({ method: 'POST', url: `/api/vault/acciones/${ID}/decision`, payload: { decision: 'aprobar' }, remoteAddress: '192.168.1.20' })).statusCode).toBe(200);
    await abierta.close();
  });

  it('desde este equipo exige un Host local: frena el DNS rebinding', async () => {
    const rebind = { headers: { host: 'malicioso.example:8787' } };
    expect((await api.inject({ method: 'GET', url: '/api/vault', ...rebind })).statusCode).toBe(403);
    expect((await post(`/api/vault/acciones/${ID}/decision`, { decision: 'aprobar' }, rebind)).statusCode).toBe(403);
    expect(vault.getView(ID)!.decision).toBeNull();
    for (const host of ['localhost:8787', '127.0.0.1:5173', '[::1]:8787', 'LOCALHOST']) {
      expect((await api.inject({ method: 'GET', url: '/api/vault', headers: { host } })).statusCode).toBe(200);
    }
  });

  it('frena orígenes ajenos', async () => {
    const r = await post(`/api/vault/acciones/${ID}/decision`, { decision: 'aprobar' }, { headers: { origin: 'https://malicioso.example' } });
    expect(r.statusCode).toBe(403);
  });
});
