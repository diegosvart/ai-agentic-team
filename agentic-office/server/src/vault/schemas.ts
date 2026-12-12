import { z } from 'zod';
import {
  MD_ACTION_ID_PATTERN,
  MD_ESTADOS,
  MD_SESSION_ID_PATTERN,
  type MdAction,
  type MdDecision,
  type MdSession,
  type VaultPerfil,
} from '@agentic-office/shared';
import { bodySections, type Frontmatter } from './frontmatter';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const AGENT = /^[a-z][a-z0-9-]{0,40}$/;
const OPTION = /^[a-z][a-z0-9_]{0,40}$/;
/** Id de proyecto: los define el dueño como claves de reparto_semanal en vault/perfil/objetivos.md. */
const PROYECTO = /^[a-z][a-z0-9-]{0,40}$/;
const proyecto = z.string().regex(PROYECTO, 'proyecto en minúsculas, p. ej. alfa');

const isoDateTime = z
  .string()
  .refine((s) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s) && !Number.isNaN(Date.parse(s)), {
    message: 'fecha y hora ISO con zona, p. ej. 2026-12-12T09:10:00-03:00',
  });
const date = z.string().regex(DATE, 'fecha AAAA-MM-DD');
const prioridad = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const minutes = z.number().int().min(0).max(100_000).nullable().default(null);
/** Un titulo como `2026` o `true` llega del YAML como numero o booleano: se lee como texto. */
const asText = (v: unknown) => (typeof v === 'number' || typeof v === 'boolean' ? String(v) : v);
const text = (max: number) => z.preprocess(asText, z.string().trim().min(1).max(max));
const optText = (max: number) => z.preprocess(asText, z.string().max(max).nullable().default(null));

const actionFm = z
  .object({
    id: z.string().regex(MD_ACTION_ID_PATTERN, 'id A-AAAAMMDD-<agente>-NN'),
    agente: z.string().regex(AGENT, 'agente en minúsculas, p. ej. ventas'),
    proyecto,
    titulo: text(200),
    tipo: z.enum(['tarea', 'ejecucion', 'decision', 'manual']),
    estado: z.enum(MD_ESTADOS),
    responsable: z.string().regex(AGENT, 'responsable en minúsculas: agente o el dueño (VAULT_OWNER)').default('agente'),
    prioridad,
    objetivo: optText(60),
    sesion_id: z.string().regex(MD_SESSION_ID_PATTERN, 'id S-AAAAMMDD-<agente>-NN').nullable().default(null),
    opciones: z.array(z.string().regex(OPTION, 'opción en minúsculas, p. ej. aprobar')).max(8).nullable().default(null),
    requiere_nota: z.boolean().default(false),
    vence: date.nullable().default(null),
    tiempo_estimado_min: minutes,
    tiempo_real_min: minutes,
    creado: isoDateTime,
    actualizado: isoDateTime,
    rev: z.number().int().min(1),
    sesion: z.string().max(500).nullable().default(null),
    rama: z.string().max(200).nullable().default(null),
  })
  .passthrough()
  .superRefine((a, ctx) => {
    const m = /^A-(\d{8})-(.+)-\d{2,3}$/.exec(a.id);
    if (m && m[2] !== a.agente) {
      ctx.addIssue({ code: 'custom', path: ['id'], message: `el id debe llevar el agente: A-${m[1]}-${a.agente}-NN` });
    }
    if (a.estado === 'pendiente_decision' && !(a.opciones && a.opciones.length > 0)) {
      ctx.addIssue({ code: 'custom', path: ['opciones'], message: 'una acción en pendiente_decision necesita opciones' });
    }
    if (a.estado === 'te_toca' && a.responsable === 'agente') {
      ctx.addIssue({ code: 'custom', path: ['responsable'], message: 'te_toca es para acciones del dueño: pon su id en responsable' });
    }
    if (a.opciones && new Set(a.opciones).size !== a.opciones.length) {
      ctx.addIssue({ code: 'custom', path: ['opciones'], message: 'opciones repetidas' });
    }
  });

const sessionFm = z
  .object({
    id: z.string().regex(MD_SESSION_ID_PATTERN, 'id S-AAAAMMDD-<agente>-NN'),
    agente: z.string().regex(AGENT, 'agente en minúsculas, p. ej. ventas'),
    proyecto,
    meta: text(300),
    objetivo: optText(60),
    inicio: isoDateTime,
    fin: isoDateTime.nullable().default(null),
    estado: z.enum(['abierta', 'cumplida', 'parcial', 'no_cumplida']),
    acciones: z.array(z.string().regex(MD_ACTION_ID_PATTERN, 'id de acción')).nullable().default(null),
  })
  .passthrough()
  .superRefine((s, ctx) => {
    const m = /^S-(\d{8})-(.+)-\d{2,3}$/.exec(s.id);
    if (m && m[2] !== s.agente) {
      ctx.addIssue({ code: 'custom', path: ['id'], message: `el id debe llevar el agente: S-${m[1]}-${s.agente}-NN` });
    }
    if (s.estado !== 'abierta' && !s.fin) {
      ctx.addIssue({ code: 'custom', path: ['fin'], message: 'una sesión cerrada necesita fin' });
    }
    if (s.fin && Date.parse(s.fin) < Date.parse(s.inicio)) {
      ctx.addIssue({ code: 'custom', path: ['fin'], message: 'fin es anterior a inicio' });
    }
  });

const decisionFm = z.object({
  id: z.string().regex(MD_ACTION_ID_PATTERN),
  decision: z.string().regex(OPTION),
  nota: optText(2000),
  decidido_por: z.string().min(1).max(60),
  decidido_en: isoDateTime,
  rev_accion: z.number().int().min(1),
});

const perfilFm = z
  .object({
    actualizado: z.union([date, isoDateTime]).nullable().default(null),
    reparto_semanal: z
      .record(z.string(), z.number().min(0).max(100))
      .nullable()
      .default(null)
      .superRefine((r, ctx) => {
        for (const k of Object.keys(r ?? {})) {
          if (!PROYECTO.test(k)) ctx.addIssue({ code: 'custom', message: `id de proyecto inválido en reparto_semanal: ${k}` });
        }
      }),
    objetivos: z
      .array(
        z.object({
          id: text(60),
          proyecto,
          titulo: text(200),
          prioridad,
          vence: date.nullable().default(null),
        }),
      )
      .nullable()
      .default(null),
  })
  .passthrough();

/** Mensaje corto y legible de un error de validacion. */
export function issuesMessage(err: z.ZodError): string {
  return err.issues
    .slice(0, 4)
    .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
    .join('; ');
}

export class VaultFormatError extends Error {}

function check<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new VaultFormatError(issuesMessage(r.error));
  return r.data;
}

/** Solo enlaces a sesiones de claude.ai/code: el texto del agente no es de confianza. */
export function validSessionUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.hostname !== 'claude.ai' || !u.pathname.startsWith('/code/')) return null;
    if (u.username || u.password || u.port) return null;
    return u.toString();
  } catch {
    return null;
  }
}

const RAMA = /^(?!.*\.\.)(?!\/)[A-Za-z0-9._/-]{1,200}$/;

export function toAction(fm: Frontmatter, body: string): { accion: MdAction; avisos: string[] } {
  const a = check(actionFm, fm);
  const avisos: string[] = [];
  const sesion = validSessionUrl(a.sesion);
  if (a.sesion && !sesion) avisos.push('Enlace de sesión descartado: solo se aceptan https://claude.ai/code/...');
  const rama = a.rama && RAMA.test(a.rama) ? a.rama : null;
  if (a.rama && !rama) avisos.push('Nombre de rama descartado: tiene caracteres no válidos');
  const sec = bodySections(body);
  return {
    accion: {
      id: a.id,
      agente: a.agente,
      proyecto: a.proyecto,
      titulo: a.titulo,
      tipo: a.tipo,
      estado: a.estado,
      responsable: a.responsable,
      prioridad: a.prioridad,
      objetivo: a.objetivo,
      sesionId: a.sesion_id,
      opciones: a.opciones ?? [],
      requiereNota: a.requiere_nota,
      vence: a.vence,
      tiempoEstimadoMin: a.tiempo_estimado_min,
      tiempoRealMin: a.tiempo_real_min,
      creado: a.creado,
      actualizado: a.actualizado,
      rev: a.rev,
      sesion,
      rama,
      contexto: sec.contexto ?? '',
      pregunta: sec.pregunta ?? '',
      bitacora: sec.bitacora ?? '',
    },
    avisos,
  };
}

export function toSession(fm: Frontmatter, body: string): MdSession {
  const s = check(sessionFm, fm);
  const sec = bodySections(body);
  const crit = sec.criterios ?? '';
  const total = (crit.match(/^\s*[-*]\s+\[[ xX]\]/gm) ?? []).length;
  const hechos = (crit.match(/^\s*[-*]\s+\[[xX]\]/gm) ?? []).length;
  return {
    id: s.id,
    agente: s.agente,
    proyecto: s.proyecto,
    meta: s.meta,
    objetivo: s.objetivo,
    inicio: s.inicio,
    fin: s.fin,
    estado: s.estado,
    acciones: s.acciones ?? [],
    criterios: { hechos, total },
    cierre: sec.cierre ?? '',
  };
}

export function toDecision(fm: Frontmatter): MdDecision {
  const d = check(decisionFm, fm);
  return {
    id: d.id,
    decision: d.decision,
    nota: d.nota,
    decididoPor: d.decidido_por,
    decididoEn: d.decidido_en,
    revAccion: d.rev_accion,
  };
}

export function toPerfil(fm: Frontmatter): VaultPerfil {
  const p = check(perfilFm, fm);
  const reparto: Record<string, number> = { ...(p.reparto_semanal ?? {}) };
  // Un proyecto que solo aparece en los objetivos tambien cuenta, con 0 % de reparto.
  for (const o of p.objetivos ?? []) if (!(o.proyecto in reparto)) reparto[o.proyecto] = 0;
  return {
    actualizado: p.actualizado,
    repartoSemanal: reparto,
    objetivos: (p.objetivos ?? []).map((o) => ({ ...o })),
  };
}
