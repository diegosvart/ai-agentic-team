import {
  MD_HUD_ESTADO,
  type Conteo,
  type MdAction,
  type MdActionView,
  type MdDecision,
  type MdHudEstado,
  type MdSessionView,
  type VaultPerfil,
  type VaultProyecto,
  type VistaPersonal,
} from '@agentic-office/shared';

export interface DeriveOptions {
  now: Date;
  timeZone: string;
  /** null = "Sin noticias" apagado. */
  sinNoticiasHoras: number | null;
  /** Id del dueño de la bandeja (VAULT_OWNER). */
  owner: string;
}

/** AAAA-MM-DD de un instante en la zona horaria dada. */
export function localDate(d: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Suma dias a una fecha AAAA-MM-DD (calendario puro, sin zona). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Lunes y domingo de la semana de `hoy`. */
export function weekOf(hoy: string): { desde: string; hasta: string } {
  const dow = new Date(`${hoy}T00:00:00Z`).getUTCDay(); // 0 domingo
  const desde = addDays(hoy, -((dow + 6) % 7));
  return { desde, hasta: addDays(desde, 6) };
}

/**
 * Instante (ms) en que empieza un dia local. Se busca el desfase de la zona a mediodia y se ajusta,
 * suficiente para zonas con cambio de hora a medianoche como America/Santiago.
 */
export function startOfLocalDay(day: string, timeZone: string): number {
  const guess = Date.parse(`${day}T00:00:00Z`);
  const offsetAt = (ms: number) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(ms));
    const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
    return asUtc - ms;
  };
  let ms = guess - offsetAt(guess);
  // Segunda pasada por si el desfase cambia entre el primer intento y el resultado.
  ms = guess - offsetAt(ms);
  return ms;
}

/** Estados en que la accion ya termino: no vencen ni cuentan como abiertas. */
const CERRADOS: ReadonlySet<MdAction['estado']> = new Set(['completada', 'fallida', 'rechazada']);

export interface ActionFile {
  id: string;
  ruta: string;
  mtime: string;
  accion: MdAction | null;
  error: string | null;
  avisos: string[];
}

/** Estado del HUD de una accion. Precedencia: error, completada, vencida, decidida, sin noticias, agente. */
export function deriveView(file: ActionFile, decision: MdDecision | null, opts: DeriveOptions): MdActionView {
  const a = file.accion;
  const base = {
    id: file.id,
    ruta: file.ruta,
    mtime: file.mtime,
    accion: a,
    error: file.error,
    decision,
    avisos: [...file.avisos],
  };
  if (!a) {
    const s = MD_HUD_ESTADO.error_archivo;
    return {
      ...base,
      hud: 'error_archivo',
      etiqueta: s.etiqueta,
      tono: s.tono,
      decidida: false,
      decisionObsoleta: false,
      vencida: false,
      sinNoticias: false,
      puedeDecidir: false,
      puedeMarcarHecha: false,
    };
  }

  const hoy = localDate(opts.now, opts.timeZone);
  const vencida = a.vence !== null && !CERRADOS.has(a.estado) && a.vence < hoy;
  const espera = a.estado === 'pendiente_decision' || a.estado === 'te_toca';
  const idOk = decision !== null && decision.id === a.id;
  const decisionObsoleta = espera && idOk && decision.revAccion < a.rev;
  const decidida = espera && idOk && decision.revAccion === a.rev;
  if (decision && !idOk) {
    base.avisos.push(`La decisión dice id ${decision.id}, no ${a.id}: no se toma en cuenta.`);
  }
  if (decision && idOk && decision.revAccion > a.rev) {
    base.avisos.push('La decisión dice una rev mayor que la de la acción: revisa el archivo.');
  }
  if (a.estado === 'te_toca' && a.responsable !== opts.owner) {
    base.avisos.push(`Te toca, pero responsable dice «${a.responsable}» y el dueño configurado es «${opts.owner}».`);
  }
  if (decisionObsoleta) {
    base.avisos.push(
      a.estado === 'te_toca'
        ? `La marcaste hecha sobre la rev ${decision.revAccion}; la acción va en la rev ${a.rev}. Revísala y vuelve a marcarla.`
        : `Decidiste sobre la rev ${decision.revAccion}; la acción va en la rev ${a.rev}. Vuelve a decidir.`,
    );
  }
  const horas = opts.sinNoticiasHoras;
  const sinNoticias =
    horas !== null && a.estado === 'en_curso' && opts.now.getTime() - Date.parse(a.actualizado) > horas * 3_600_000;

  let hud: MdHudEstado = a.estado;
  if (a.estado === 'completada') hud = 'completada';
  else if (vencida) hud = 'vencida';
  else if (decidida) hud = 'decidida';
  else if (sinNoticias) hud = 'sin_noticias';

  const s = MD_HUD_ESTADO[hud];
  return {
    ...base,
    hud,
    etiqueta: s.etiqueta,
    tono: s.tono,
    decidida,
    decisionObsoleta,
    vencida,
    sinNoticias,
    puedeDecidir: a.estado === 'pendiente_decision' && !decidida,
    puedeMarcarHecha: a.estado === 'te_toca' && a.responsable === opts.owner && !decidida,
  };
}

const conteo = (): Conteo => ({ hechas: 0, total: 0 });

/** Minutos de [ini, fin] que caen en [desde, hasta). */
function overlapMin(ini: number, fin: number, desde: number, hasta: number): number {
  const ms = Math.min(fin, hasta) - Math.max(ini, desde);
  return ms > 0 ? Math.round(ms / 60_000) : 0;
}

export function deriveVista(
  views: MdActionView[],
  sesiones: MdSessionView[],
  perfil: VaultPerfil | null,
  opts: DeriveOptions,
): VistaPersonal {
  const hoy = localDate(opts.now, opts.timeZone);
  const valid = views.filter((v): v is MdActionView & { accion: MdAction } => v.accion !== null);
  const sess = sesiones.flatMap((s) => (s.sesion ? [s.sesion] : []));

  // Objetivos presentes: los del perfil, con las acciones enlazadas.
  const objetivos = (perfil?.objetivos ?? []).map((objetivo) => {
    const c = conteo();
    for (const v of valid) {
      if (v.accion.objetivo !== objetivo.id) continue;
      c.total++;
      if (v.accion.estado === 'completada') c.hechas++;
    }
    return { objetivo, acciones: c, vencido: objetivo.vence !== null && objetivo.vence < hoy && c.hechas < c.total };
  });

  // Proyectos: los del perfil (en su orden) y luego los que solo aparecen en acciones o sesiones.
  const reparto = perfil?.repartoSemanal ?? {};
  const proyectos = [...Object.keys(reparto)];
  for (const p of [...valid.map((v) => v.accion.proyecto), ...sess.map((s) => s.proyecto)].sort()) {
    if (!proyectos.includes(p)) proyectos.push(p);
  }

  // Avance de prioridades: acciones hechas sobre el total, por proyecto y prioridad.
  const prioridades: VistaPersonal['prioridades'] = [];
  for (const proyecto of proyectos) {
    for (const prioridad of [1, 2, 3] as const) {
      const c = conteo();
      for (const v of valid) {
        if (v.accion.proyecto !== proyecto || v.accion.prioridad !== prioridad) continue;
        c.total++;
        if (v.accion.estado === 'completada') c.hechas++;
      }
      if (c.total > 0) prioridades.push({ proyecto, prioridad, acciones: c });
    }
  }

  const byVence = (x: MdActionView, y: MdActionView) =>
    (x.accion?.vence ?? '9999-12-31').localeCompare(y.accion?.vence ?? '9999-12-31') ||
    (x.accion?.prioridad ?? 3) - (y.accion?.prioridad ?? 3);
  // Lo ya decidido o marcado hecho sale de Mi vista aunque el agente aun no reescriba su archivo.
  const teToca = valid
    .filter((v) => v.accion.responsable === opts.owner && v.accion.estado === 'te_toca' && !v.decidida)
    .sort(byVence);

  // Tiempos de la semana: dos medidas lado a lado hasta que el dueño elija una (pregunta abierta).
  const { desde, hasta } = weekOf(hoy);
  const desdeMs = startOfLocalDay(desde, opts.timeZone);
  const hastaMs = startOfLocalDay(addDays(hasta, 1), opts.timeZone);
  const tiempos = proyectos.map((proyecto: VaultProyecto) => {
    let anotadoMin = 0;
    for (const v of valid) {
      if (v.accion.proyecto !== proyecto || !v.accion.tiempoRealMin) continue;
      const t = Date.parse(v.accion.actualizado);
      if (t >= desdeMs && t < hastaMs) anotadoMin += v.accion.tiempoRealMin;
    }
    let sesionesMin = 0;
    for (const s of sess) {
      if (s.proyecto !== proyecto) continue;
      const fin = s.fin ? Date.parse(s.fin) : opts.now.getTime();
      sesionesMin += overlapMin(Date.parse(s.inicio), fin, desdeMs, hastaMs);
    }
    return { proyecto, repartoPct: reparto[proyecto] ?? 0, anotadoMin, sesionesMin };
  });

  // Cumplimiento: las dos lecturas posibles, hasta que el dueño elija.
  const cumplimiento = proyectos.map((proyecto) => {
    const aTiempo = conteo();
    for (const v of valid) {
      const a = v.accion;
      if (a.proyecto !== proyecto || a.vence === null) continue;
      if (a.estado === 'completada') {
        aTiempo.total++;
        if (localDate(new Date(a.actualizado), opts.timeZone) <= a.vence) aTiempo.hechas++;
      } else if (v.vencida) {
        aTiempo.total++;
      }
    }
    const metas = conteo();
    for (const s of sess) {
      if (s.proyecto !== proyecto || s.estado === 'abierta') continue;
      metas.total++;
      if (s.estado === 'cumplida') metas.hechas++;
    }
    return { proyecto, accionesATiempo: aTiempo, metasCumplidas: metas };
  });

  const byId = new Map(valid.map((v) => [v.id, v]));
  const sesionesAbiertas = sess
    .filter((s) => s.estado === 'abierta')
    .sort((x, y) => Date.parse(x.inicio) - Date.parse(y.inicio))
    .map((sesion) => {
      const c = conteo();
      const ids = new Set(sesion.acciones);
      for (const v of valid) if (v.accion.sesionId === sesion.id) ids.add(v.id);
      for (const id of ids) {
        const v = byId.get(id);
        if (!v) continue;
        c.total++;
        if (v.accion.estado === 'completada') c.hechas++;
      }
      return { sesion, acciones: c };
    });

  const pendientesDecision = valid
    .filter((v) => v.accion.estado === 'pendiente_decision' && !v.decidida)
    .sort((x, y) => Date.parse(x.accion.actualizado) - Date.parse(y.accion.actualizado));

  return {
    hoy,
    objetivos,
    prioridades,
    teToca,
    tiempos: { desde, hasta, repartoDefinido: Object.values(reparto).some((n) => n > 0), proyectos: tiempos },
    cumplimiento,
    sesionesAbiertas,
    pendientesDecision,
  };
}
