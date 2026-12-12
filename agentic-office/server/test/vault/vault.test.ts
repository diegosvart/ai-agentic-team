import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { vaultTimeZone } from '../../src/config';
import { createVault, VaultError, type Vault } from '../../src/vault/index';
import { parseDoc } from '../../src/vault/frontmatter';
import { actionMd, fakeBus, NOW, PERFIL, sessionMd, tempVault } from './helpers';

const ID = 'A-20261212-ventas-01';

describe('vault', () => {
  let tv: ReturnType<typeof tempVault>;
  let vault: Vault;
  let ev: ReturnType<typeof fakeBus>;
  let now = NOW;

  const make = (o: { sinNoticiasHoras?: number | null; dbPath?: string; owner?: string } = {}) =>
    createVault({
      owner: o.owner,
      dir: tv.dir,
      bus: ev.bus,
      tenantId: 't1',
      timeZone: 'America/Santiago',
      sinNoticiasHoras: o.sinNoticiasHoras ?? null,
      dbPath: o.dbPath ?? ':memory:',
      watch: false,
      sweepMs: 60_000,
      retryMs: 20,
      now: () => now,
    });

  beforeEach(() => {
    now = NOW;
    tv = tempVault();
    ev = fakeBus();
    vault = make();
  });
  afterEach(() => {
    vault.stop();
    tv.cleanup();
  });

  const view = () => vault.getView(ID)!;

  it('lee una acción y publica md_action.updated con el estado del prototipo', async () => {
    tv.write(`acciones/${ID}.md`, actionMd());
    await vault.start();
    expect(vault.enabled()).toBe(true);
    expect(view()).toMatchObject({ hud: 'pendiente_decision', etiqueta: 'Espera tu decisión', tono: 'aviso', puedeDecidir: true });
    expect(ev.events).toContainEqual(expect.objectContaining({ type: 'md_action.updated' }));
  });

  it('recorre en_curso, espera_actualizacion y pendiente_decision publicando cada cambio', async () => {
    await vault.start();
    for (const [estado, hud, tono] of [
      ['en_curso', 'en_curso', 'acento'],
      ['espera_actualizacion', 'espera_actualizacion', 'info'],
      ['pendiente_decision', 'pendiente_decision', 'aviso'],
    ] as const) {
      ev.events.length = 0;
      tv.write(`acciones/${ID}.md`, actionMd({ estado }));
      await vault.rescan();
      expect(view()).toMatchObject({ hud, tono });
      expect(ev.events.filter((e) => e.type === 'md_action.updated')).toHaveLength(1);
    }
    // Sin cambios no se repite el evento.
    ev.events.length = 0;
    await vault.rescan();
    expect(ev.events).toHaveLength(0);
  });

  it('un archivo inválido aparece como «Archivo con error» y no rompe el resto', async () => {
    tv.write(`acciones/${ID}.md`, actionMd());
    tv.write('acciones/A-20261212-ventas-02.md', actionMd({ id: 'A-20261212-ventas-02', extra: 'prioridad: 7\n' }));
    tv.write('acciones/A-20261212-ventas-03.md', '---\nid: A-20261212-ventas-03\n\tmal: 1\n---\n');
    tv.write('acciones/A-20261212-ventas-04.md', actionMd({ id: 'A-20261212-ventas-04', estado: 'volando' }));
    await vault.start();
    const snap = vault.snapshot();
    expect(snap.acciones).toHaveLength(4);
    const errores = snap.acciones.filter((v) => v.hud === 'error_archivo');
    expect(errores.map((v) => v.id).sort()).toEqual(['A-20261212-ventas-02', 'A-20261212-ventas-03', 'A-20261212-ventas-04']);
    for (const e of errores) {
      expect(e.etiqueta).toBe('Archivo con error');
      expect(e.error).toBeTruthy();
    }
    expect(view().hud).toBe('pendiente_decision');
  });

  it('marca como error las copias de conflicto de OneDrive y el id que no coincide con el archivo', async () => {
    tv.write(`acciones/${ID}-DESKTOP-ABC.md`, actionMd());
    tv.write('acciones/A-20261212-ventas-05.md', actionMd({ id: 'A-20261212-ventas-06' }));
    await vault.start();
    const errs = vault.snapshot().acciones;
    expect(errs).toHaveLength(2);
    expect(errs.every((v) => v.hud === 'error_archivo')).toBe(true);
    expect(errs.find((v) => v.ruta.includes('DESKTOP'))!.error).toMatch(/OneDrive|conflicto/i);
  });

  it('el id debe llevar al agente que escribe', async () => {
    tv.write(`acciones/${ID}.md`, actionMd({ agente: 'soporte' }));
    await vault.start();
    expect(view().hud).toBe('error_archivo');
  });

  it('decide: escribe decisiones/<id>.md con rev_accion y la acción queda «Decidida»', async () => {
    tv.write(`acciones/${ID}.md`, actionMd({ rev: 3 }));
    await vault.start();
    const v = await vault.decide(ID, 'aprobar', '  Sigue así.  ');
    expect(v).toMatchObject({ hud: 'decidida', decidida: true, puedeDecidir: false });
    const { data } = parseDoc(readFileSync(join(tv.dir, 'decisiones', `${ID}.md`), 'utf8'));
    expect(data).toMatchObject({ id: ID, decision: 'aprobar', nota: 'Sigue así.', decidido_por: 'dueno', rev_accion: 3 });
    // Una segunda decisión sobre la misma rev se rechaza.
    await expect(vault.decide(ID, 'rechazar')).rejects.toMatchObject({ code: 'conflict' });
  });

  it('decide valida opciones, nota obligatoria y estado', async () => {
    tv.write(`acciones/${ID}.md`, actionMd({ requiereNota: true }));
    tv.write('acciones/A-20261212-ventas-02.md', actionMd({ id: 'A-20261212-ventas-02', estado: 'en_curso' }));
    await vault.start();
    await expect(vault.decide(ID, 'borrar_todo', 'x')).rejects.toMatchObject({ code: 'invalid' });
    await expect(vault.decide(ID, 'aprobar')).rejects.toMatchObject({ code: 'invalid' });
    await expect(vault.decide('A-20261212-ventas-02', 'aprobar')).rejects.toMatchObject({ code: 'conflict' });
    await expect(vault.decide('A-20261212-ventas-99', 'aprobar')).rejects.toBeInstanceOf(VaultError);
  });

  it('una decisión sobre una rev anterior se marca y se vuelve a pedir', async () => {
    tv.write(`acciones/${ID}.md`, actionMd({ rev: 3 }));
    await vault.start();
    await vault.decide(ID, 'aprobar');
    // El agente cambió la acción después de la decisión (subió la rev) y sigue esperando.
    tv.write(`acciones/${ID}.md`, actionMd({ rev: 4 }));
    await vault.rescan();
    expect(view()).toMatchObject({ hud: 'pendiente_decision', decisionObsoleta: true, puedeDecidir: true });
    expect(view().avisos.join(' ')).toMatch(/rev 3/);
    const again = await vault.decide(ID, 'rechazar', 'Ahora no.');
    expect(again).toMatchObject({ hud: 'decidida', decisionObsoleta: false });
  });

  it('el agente toma la decisión: al pasar a rechazada deja de estar «Decidida»', async () => {
    tv.write(`acciones/${ID}.md`, actionMd());
    await vault.start();
    await vault.decide(ID, 'rechazar');
    tv.write(`acciones/${ID}.md`, actionMd({ estado: 'rechazada', rev: 4 }));
    await vault.rescan();
    expect(view()).toMatchObject({ hud: 'rechazada', tono: 'error', decidida: false });
  });

  it('te_toca: el dueño la marca hecha y se escribe la decisión "hecha"', async () => {
    tv.write(`acciones/${ID}.md`, actionMd({ estado: 'te_toca', tipo: 'manual', responsable: 'dueno', opciones: [] }));
    await vault.start();
    expect(view()).toMatchObject({ hud: 'te_toca', puedeMarcarHecha: true });
    expect(vault.snapshot().vista.teToca.map((v) => v.id)).toEqual([ID]);
    const v = await vault.marcarHecha(ID);
    expect(v.decision?.decision).toBe('hecha');
    expect(v.puedeMarcarHecha).toBe(false);
    expect(readFileSync(join(tv.dir, 'decisiones', `${ID}.md`), 'utf8')).toContain('decision: hecha');
    // Sale de Mi vista aunque el agente todavia no reescriba su archivo.
    expect(vault.snapshot().vista.teToca).toEqual([]);
  });

  it('lo ya decidido sale de «Pendiente de decisión»', async () => {
    tv.write(`acciones/${ID}.md`, actionMd());
    await vault.start();
    expect(vault.snapshot().vista.pendientesDecision.map((v) => v.id)).toEqual([ID]);
    await vault.decide(ID, 'aprobar');
    expect(vault.snapshot().vista.pendientesDecision).toEqual([]);
  });

  it('el dueño se configura: firma la decisión y es quien marca hecho', async () => {
    vault.stop();
    vault = make({ owner: 'ana' });
    tv.write(`acciones/${ID}.md`, actionMd({ estado: 'te_toca', tipo: 'manual', responsable: 'ana', opciones: [] }));
    tv.write('acciones/A-20261212-ventas-02.md', actionMd({ id: 'A-20261212-ventas-02', estado: 'te_toca', tipo: 'manual', responsable: 'dueno', opciones: [] }));
    await vault.start();
    expect(vault.snapshot().dueno).toBe('ana');
    expect(view().puedeMarcarHecha).toBe(true);
    const otra = vault.getView('A-20261212-ventas-02')!;
    expect(otra.puedeMarcarHecha).toBe(false);
    expect(otra.avisos.join(' ')).toMatch(/dueño configurado/);
    await expect(vault.marcarHecha('A-20261212-ventas-02')).rejects.toMatchObject({ code: 'conflict' });
    await vault.marcarHecha(ID);
    expect(parseDoc(readFileSync(join(tv.dir, 'decisiones', `${ID}.md`), 'utf8')).data.decidido_por).toBe('ana');
  });

  it('una decisión con otro id o con una rev mayor no cuenta', async () => {
    tv.write(`acciones/${ID}.md`, actionMd({ rev: 2 }));
    tv.write(`decisiones/${ID}.md`, `---\nid: A-20261212-ventas-07\ndecision: aprobar\nnota: null\ndecidido_por: dueno\ndecidido_en: 2026-12-12T12:05:00-03:00\nrev_accion: 2\n---\n`);
    await vault.start();
    expect(view()).toMatchObject({ decidida: false, puedeDecidir: true });
    expect(view().avisos.join(' ')).toMatch(/no coincide con el archivo/);
    tv.write(`decisiones/${ID}.md`, `---\nid: ${ID}\ndecision: aprobar\nnota: null\ndecidido_por: dueno\ndecidido_en: 2026-12-12T12:05:00-03:00\nrev_accion: 5\n---\n`);
    await vault.rescan();
    expect(view()).toMatchObject({ decidida: false, puedeDecidir: true });
  });

  it('la foto no lleva rutas absolutas del disco', async () => {
    tv.write(`acciones/${ID}.md`, actionMd());
    tv.write('acciones/A-20261212-ventas-02.md', '---\nid: A-20261212-ventas-02\n\tmal: 1\n---\n');
    await vault.start();
    expect(JSON.stringify(vault.snapshot())).not.toContain(tv.dir);
  });

  it('al apagar, lo que quedaba en la cola sale sin tocar la base cerrada', async () => {
    tv.write(`acciones/${ID}.md`, actionMd());
    await vault.start();
    const enCola = vault.decide(ID, 'aprobar');
    vault.stop();
    await expect(enCola).rejects.toMatchObject({ code: 'disabled' });
    await expect(vault.rescan()).rejects.toMatchObject({ code: 'disabled' });
    expect(existsSync(join(tv.dir, 'decisiones', `${ID}.md`))).toBe(false);
  });

  it('te_toca exige un responsable que no sea el agente', async () => {
    tv.write(`acciones/${ID}.md`, actionMd({ estado: 'te_toca', opciones: [] }));
    await vault.start();
    expect(view().hud).toBe('error_archivo');
  });

  it('calcula Vencida y Sin noticias', async () => {
    tv.write(`acciones/${ID}.md`, actionMd({ estado: 'en_curso', vence: '2026-12-11' }));
    tv.write('acciones/A-20261212-ventas-02.md', actionMd({ id: 'A-20261212-ventas-02', estado: 'en_curso', vence: null, actualizado: '2026-12-12T06:00:00-03:00' }));
    tv.write('acciones/A-20261212-ventas-03.md', actionMd({ id: 'A-20261212-ventas-03', estado: 'completada', vence: '2026-12-11' }));
    vault.stop();
    vault = make({ sinNoticiasHoras: 4 });
    await vault.start();
    expect(view()).toMatchObject({ hud: 'vencida', tono: 'error', vencida: true });
    expect(vault.getView('A-20261212-ventas-02')).toMatchObject({ hud: 'sin_noticias', etiqueta: 'Sin noticias' });
    expect(vault.getView('A-20261212-ventas-03')!.hud).toBe('completada');
  });

  it('una acción fallida o rechazada con la fecha pasada no queda Vencida ni abierta', async () => {
    tv.write(`acciones/${ID}.md`, actionMd({ estado: 'fallida', vence: '2026-12-11' }));
    tv.write('acciones/A-20261212-ventas-02.md', actionMd({ id: 'A-20261212-ventas-02', estado: 'rechazada', vence: '2026-12-11' }));
    await vault.start();
    expect(view()).toMatchObject({ hud: 'fallida', vencida: false });
    expect(vault.getView('A-20261212-ventas-02')).toMatchObject({ hud: 'rechazada', vencida: false });
  });

  it('un título que el YAML lee como número sigue siendo texto', async () => {
    tv.write(`acciones/${ID}.md`, actionMd().replace('titulo: "Revisar la propuesta: versión 2"', 'titulo: 2026'));
    await vault.start();
    expect(view().error).toBeNull();
    expect(view().accion?.titulo).toBe('2026');
  });

  it('te_toca marcada hecha sobre una rev anterior pide volver a marcarla, no decidir', async () => {
    const md = (rev: number) => actionMd({ estado: 'te_toca', tipo: 'manual', responsable: 'dueno', opciones: [], rev });
    tv.write(`acciones/${ID}.md`, md(3));
    await vault.start();
    await vault.marcarHecha(ID);
    tv.write(`acciones/${ID}.md`, md(4));
    await vault.rescan();
    expect(view()).toMatchObject({ decisionObsoleta: true, puedeMarcarHecha: true });
    expect(view().avisos.join(' ')).toMatch(/vuelve a marcarla/);
    expect(view().avisos.join(' ')).not.toMatch(/Vuelve a decidir/);
  });

  it('Sin noticias queda apagado sin VAULT_SIN_NOTICIAS_HORAS', async () => {
    tv.write(`acciones/${ID}.md`, actionMd({ estado: 'en_curso', vence: null, actualizado: '2026-12-01T06:00:00-03:00' }));
    await vault.start();
    expect(view().hud).toBe('en_curso');
  });

  it('descarta enlaces de sesión que no son de claude.ai/code y lo avisa', async () => {
    tv.write(`acciones/${ID}.md`, actionMd({ sesion: 'javascript:alert(1)' }));
    tv.write('acciones/A-20261212-ventas-02.md', actionMd({ id: 'A-20261212-ventas-02', sesion: 'https://claude.ai/code/session_abc' }));
    await vault.start();
    expect(view().accion!.sesion).toBeNull();
    expect(view().avisos.length).toBeGreaterThan(0);
    expect(vault.getView('A-20261212-ventas-02')!.accion!.sesion).toBe('https://claude.ai/code/session_abc');
  });

  it('dos agentes escriben a la vez sin pisarse', async () => {
    await vault.start();
    const writes = [];
    for (let i = 1; i <= 20; i++) {
      const n = String(i).padStart(2, '0');
      writes.push(Promise.resolve().then(() => tv.write(`acciones/A-20261212-ventas-${n}.md`, actionMd({ id: `A-20261212-ventas-${n}` }))));
      writes.push(
        Promise.resolve().then(() =>
          tv.write(`acciones/A-20261212-soporte-${n}.md`, actionMd({ id: `A-20261212-soporte-${n}`, agente: 'soporte', proyecto: 'soporte' })),
        ),
      );
    }
    await Promise.all(writes);
    await vault.rescan();
    const all = vault.snapshot().acciones;
    expect(all).toHaveLength(40);
    expect(all.every((v) => v.hud === 'pendiente_decision')).toBe(true);
    // Decidir en paralelo dos acciones distintas tampoco se pisa.
    await Promise.all([vault.decide('A-20261212-ventas-01', 'aprobar'), vault.decide('A-20261212-soporte-01', 'rechazar')]);
    expect(vault.getView('A-20261212-ventas-01')!.decision!.decision).toBe('aprobar');
    expect(vault.getView('A-20261212-soporte-01')!.decision!.decision).toBe('rechazar');
  });

  it('reintenta un archivo a medio escribir', async () => {
    const full = actionMd();
    tv.write(`acciones/${ID}.md`, full.slice(0, 80));
    await vault.start();
    expect(view().hud).toBe('error_archivo');
    tv.write(`acciones/${ID}.md`, full);
    await vault.rescan();
    expect(view().hud).toBe('pendiente_decision');
  });

  it('quitar una acción publica md_action.removed', async () => {
    tv.write(`acciones/${ID}.md`, actionMd());
    await vault.start();
    rmSync(join(tv.dir, 'acciones', `${ID}.md`));
    await vault.rescan();
    expect(vault.getView(ID)).toBeNull();
    expect(ev.events).toContainEqual({ type: 'md_action.removed', id: ID });
  });

  it('al reiniciar reconstruye todo desde los archivos, incluido el índice SQLite', async () => {
    const db = join(tv.dir, '..', `idx-${Date.now()}.db`);
    tv.write(`acciones/${ID}.md`, actionMd());
    tv.write('acciones/A-20261212-ventas-02.md', actionMd({ id: 'A-20261212-ventas-02', estado: 'en_curso' }));
    vault.stop();
    vault = make({ dbPath: db });
    await vault.start();
    await vault.decide(ID, 'aprobar');
    vault.stop();

    // Mientras el servidor estaba apagado, un agente borró una acción.
    rmSync(join(tv.dir, 'acciones', 'A-20261212-ventas-02.md'));
    vault = make({ dbPath: db });
    await vault.start();
    expect(view()).toMatchObject({ hud: 'decidida' });
    expect(vault.getView('A-20261212-ventas-02')).toBeNull();
    const rows = new DatabaseSync(db).prepare('SELECT id, estado, rev FROM md_actions').all();
    expect(rows).toEqual([{ id: ID, estado: 'pendiente_decision', rev: 3 }]);
    vault.stop();
    rmSync(db, { force: true });
  });

  it('se apaga sin carpeta y se enciende cuando aparece', async () => {
    const missing = join(tv.dir, 'no-existe');
    vault.stop();
    vault = createVault({ dir: missing, bus: ev.bus, tenantId: 't1', timeZone: 'America/Santiago', sinNoticiasHoras: null, dbPath: ':memory:', watch: false });
    await vault.start();
    expect(vault.enabled()).toBe(false);
    expect(vault.snapshot().habilitado).toBe(false);
    await expect(vault.decide(ID, 'aprobar')).rejects.toMatchObject({ code: 'disabled' });
    mkdirSync(join(missing, 'acciones'), { recursive: true });
    writeFileSync(join(missing, 'acciones', `${ID}.md`), actionMd());
    await vault.rescan();
    expect(vault.enabled()).toBe(true);
    expect(vault.getView(ID)).not.toBeNull();
  });

  it('arma la vista personal: objetivos, prioridades, tiempos, cumplimiento y sesiones', async () => {
    tv.write('perfil/objetivos.md', PERFIL);
    tv.write(`acciones/${ID}.md`, actionMd({ estado: 'completada', vence: '2026-12-15', tiempoRealMin: 30 }));
    tv.write('acciones/A-20261212-ventas-02.md', actionMd({ id: 'A-20261212-ventas-02', estado: 'en_curso', vence: '2026-12-10', tiempoRealMin: 15 }));
    tv.write('acciones/A-20261212-ventas-03.md', actionMd({ id: 'A-20261212-ventas-03' }));
    tv.write('sesiones/S-20261212-ventas-01.md', sessionMd());
    tv.write('sesiones/S-20261211-ventas-01.md', sessionMd({ id: 'S-20261211-ventas-01', estado: 'cumplida', inicio: '2026-12-11T10:00:00-03:00', fin: '2026-12-11T11:30:00-03:00' }));
    await vault.start();
    const s = vault.snapshot();
    expect(s.perfilError).toBeNull();
    const v = s.vista;
    expect(v.hoy).toBe('2026-12-12');
    expect(v.objetivos[0]).toMatchObject({ objetivo: { id: 'O-VEN-01' }, acciones: { hechas: 1, total: 3 }, vencido: false });
    expect(v.prioridades).toContainEqual({ proyecto: 'ventas', prioridad: 1, acciones: { hechas: 1, total: 3 } });
    expect(v.pendientesDecision.map((a) => a.id)).toEqual(['A-20261212-ventas-03']);
    expect(v.tiempos).toMatchObject({ desde: '2026-12-07', hasta: '2026-12-13', repartoDefinido: true });
    const ventasT = v.tiempos.proyectos.find((p) => p.proyecto === 'ventas')!;
    expect(ventasT.repartoPct).toBe(50);
    expect(ventasT.anotadoMin).toBe(30 + 15 + 30);
    // 90 min de la sesión cerrada + 3 h de la abierta (09:00 a 12:00).
    expect(ventasT.sesionesMin).toBe(90 + 180);
    const c = v.cumplimiento.find((x) => x.proyecto === 'ventas')!;
    expect(c.accionesATiempo).toEqual({ hechas: 1, total: 2 });
    expect(c.metasCumplidas).toEqual({ hechas: 1, total: 1 });
    expect(v.sesionesAbiertas).toHaveLength(1);
    expect(v.sesionesAbiertas[0]!.sesion.criterios).toEqual({ hechos: 1, total: 2 });
  });

  it('sin perfil el reparto queda sin definir y nada se inventa', async () => {
    await vault.start();
    const v = vault.snapshot().vista;
    expect(v.objetivos).toEqual([]);
    expect(v.tiempos.repartoDefinido).toBe(false);
    expect(v.tiempos.proyectos.every((p) => p.repartoPct === 0)).toBe(true);
  });

  it('la plantilla de perfil que trae el repo es válida y trae solo proyectos de ejemplo', async () => {
    writeFileSync(join(tv.dir, 'perfil', 'objetivos.md'), readFileSync(new URL('../../../../vault/plantillas/objetivos.md', import.meta.url), 'utf8'));
    await vault.start();
    expect(vault.snapshot().perfilError).toBeNull();
    expect(vault.snapshot().perfil).toMatchObject({ objetivos: [], repartoSemanal: { alfa: 0, beta: 0 } });
  });
});

describe('VAULT_TZ', () => {
  it('una zona inválida no bota el servidor: usa America/Santiago y avisa', () => {
    const avisos: string[] = [];
    expect(vaultTimeZone('Santiago', (m) => avisos.push(m))).toBe('America/Santiago');
    expect(avisos[0]).toMatch(/Santiago/);
    expect(vaultTimeZone('Europe/Madrid', (m) => avisos.push(m))).toBe('Europe/Madrid');
    expect(vaultTimeZone(undefined, (m) => avisos.push(m))).toBe('America/Santiago');
    expect(avisos).toHaveLength(1);
  });
});
