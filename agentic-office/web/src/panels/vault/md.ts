import type { MdActionView, MdTono } from '@agentic-office/shared';
import type { Tone } from '../format';

/** Tonos del prototipo del HUD sobre las clases de badge del MVP. */
export const TONO_CLASS: Record<MdTono, Tone | 'accent'> = {
  neutro: 'muted',
  info: 'info',
  acento: 'accent',
  aviso: 'warn',
  ok: 'ok',
  error: 'bad',
};

/** Los proyectos son los ids que el dueño define en su perfil; se muestran tal cual. */
export function proyectoLabel(id: string): string {
  return id;
}

export const PRIORIDAD_LABEL = { 1: 'Alta', 2: 'Media', 3: 'Baja' } as const;

/** Como se ve una accion: llama tu atencion, esta trabajando, vencio o esta tranquila. */
export type Presencia = 'atencion' | 'trabajando' | 'vencida' | 'error' | 'espera' | 'quieta';

export function presencia(v: MdActionView): Presencia {
  if (!v.accion) return 'error';
  if (v.puedeDecidir || v.puedeMarcarHecha) return v.vencida ? 'vencida' : 'atencion';
  if (v.hud === 'vencida') return 'vencida';
  if (v.hud === 'en_curso' || v.hud === 'planificando') return 'trabajando';
  if (v.hud === 'espera_actualizacion' || v.hud === 'decidida' || v.hud === 'sin_noticias') return 'espera';
  return 'quieta';
}

/** Por que la accion te necesita, en una linea. Null si no te necesita. */
export function motivo(v: MdActionView): string | null {
  const a = v.accion;
  if (!a) return null;
  if (v.decisionObsoleta) {
    return a.estado === 'te_toca'
      ? 'La acción cambió después de que la marcaste hecha: revísala y vuelve a marcarla.'
      : 'La acción cambió después de tu decisión: vuelve a decidir.';
  }
  if (v.puedeDecidir) return primeraLinea(a.pregunta) ?? 'El agente espera tu decisión para seguir.';
  if (v.puedeMarcarHecha) return 'Es una acción manual tuya. Márcala hecha cuando la termines.';
  return null;
}

export function primeraLinea(text: string): string | null {
  const line = text
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l !== '');
  return line ?? null;
}

/** Orden de la bandeja: primero lo que te necesita, luego lo vencido, lo activo y al final lo cerrado. */
const PESO: Record<Presencia, number> = { atencion: 0, vencida: 1, error: 2, trabajando: 3, espera: 4, quieta: 5 };

export function porUrgencia(a: MdActionView, b: MdActionView): number {
  const d = PESO[presencia(a)] - PESO[presencia(b)];
  if (d !== 0) return d;
  const pa = a.accion?.prioridad ?? 9;
  const pb = b.accion?.prioridad ?? 9;
  if (pa !== pb) return pa - pb;
  return (b.accion?.actualizado ?? b.mtime).localeCompare(a.accion?.actualizado ?? a.mtime);
}

export function esCerrada(v: MdActionView): boolean {
  return v.hud === 'completada' || v.hud === 'rechazada' || v.hud === 'fallida';
}

export function minutos(min: number): string {
  if (min <= 0) return '0 min';
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** AAAA-MM-DD a "15 dic". */
export function fechaCorta(day: string | null): string {
  if (!day) return '';
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return day;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** Solo enlaces de sesion de claude.ai/code. El servidor ya los valida; aqui se vuelve a mirar. */
export function enlaceSesion(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'claude.ai' && u.pathname.startsWith('/code/') ? u.href : null;
  } catch {
    return null;
  }
}
