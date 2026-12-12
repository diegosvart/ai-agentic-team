import type { MdActionView } from '@agentic-office/shared';
import { motivo, porUrgencia, presencia, type Presencia } from './md';

const PRESENCIA_LABEL: Record<Presencia, string> = {
  atencion: 'Te necesita',
  vencida: 'Tiene algo vencido',
  error: 'Archivo con error',
  trabajando: 'Trabajando',
  espera: 'Esperando',
  quieta: 'Sin pendientes',
};

/**
 * Un chip por agente de la bandeja con el estado de su accion mas urgente: pulso ambar si te
 * necesita, animacion de trabajo si esta en curso y rojo fijo si algo vencio.
 */
export function AgentesBandeja({ acciones, onPick }: { acciones: MdActionView[]; onPick?: (id: string) => void }) {
  const porAgente = new Map<string, MdActionView>();
  for (const v of [...acciones].sort(porUrgencia)) {
    const agente = v.accion?.agente ?? agenteDeRuta(v.ruta);
    if (!porAgente.has(agente)) porAgente.set(agente, v);
  }
  if (porAgente.size === 0) return null;
  return (
    <ul className="md-agents" aria-label="Agentes de la bandeja">
      {[...porAgente].map(([agente, v]) => {
        const p = presencia(v);
        const why = motivo(v);
        const label = `${agente}: ${PRESENCIA_LABEL[p]}${v.accion ? `. ${v.accion.titulo}` : ''}`;
        return (
          <li key={agente}>
            <button
              type="button"
              className={`md-agent md-agent-${p}`}
              title={why ?? v.accion?.titulo ?? v.ruta}
              aria-label={label}
              onClick={() => onPick?.(v.id)}
            >
              <span className={`md-presence md-presence-${p}`} aria-hidden="true" />
              <span className="md-agent-name">{agente}</span>
              <span className="md-agent-state">{PRESENCIA_LABEL[p]}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function agenteDeRuta(ruta: string): string {
  const m = /A-\d{8}-([a-z][a-z0-9-]*)-\d{2,3}/.exec(ruta);
  return m?.[1] ?? 'desconocido';
}
