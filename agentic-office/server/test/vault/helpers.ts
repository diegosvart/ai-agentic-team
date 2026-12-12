import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OfficeEventPayload } from '@agentic-office/shared';
import type { EventBus } from '../../src/contracts';

export const NOW = new Date('2026-12-12T12:00:00-03:00');

export interface ActionOpts {
  id?: string;
  agente?: string;
  proyecto?: string;
  estado?: string;
  tipo?: string;
  responsable?: string;
  prioridad?: number;
  opciones?: string[];
  requiereNota?: boolean;
  vence?: string | null;
  rev?: number;
  actualizado?: string;
  tiempoRealMin?: number;
  objetivo?: string | null;
  sesion?: string | null;
  extra?: string;
}

/** Una accion valida en el formato del protocolo, con comentarios como la plantilla. */
export function actionMd(o: ActionOpts = {}): string {
  const id = o.id ?? 'A-20261212-ventas-01';
  const opciones = o.opciones ?? (o.estado === 'pendiente_decision' || o.estado === undefined ? ['aprobar', 'rechazar'] : []);
  return `---
id: ${id}
agente: ${o.agente ?? 'ventas'}
proyecto: ${o.proyecto ?? 'ventas'}                # ventas | soporte | gamma
titulo: "Revisar la propuesta: versión 2"
tipo: ${o.tipo ?? 'decision'}
estado: ${o.estado ?? 'pendiente_decision'}
responsable: ${o.responsable ?? 'agente'}
prioridad: ${o.prioridad ?? 1}
objetivo: ${o.objetivo === undefined ? 'O-VEN-01' : (o.objetivo ?? '')}
sesion_id:
opciones: [${opciones.join(', ')}]
requiere_nota: ${o.requiereNota ?? false}
vence: ${o.vence === undefined ? '2026-12-15' : (o.vence ?? '')}
tiempo_estimado_min: 45
tiempo_real_min: ${o.tiempoRealMin ?? 30}
creado: 2026-12-12T09:10:00-03:00
actualizado: ${o.actualizado ?? '2026-12-12T09:42:00-03:00'}
rev: ${o.rev ?? 3}
sesion: ${o.sesion ?? ''}
rama: feature/ejemplo
${o.extra ?? ''}---
## Contexto
Qué hizo el agente y por qué pide la decisión.

## Pregunta
¿Apruebas la versión 2?

## Bitácora
- 09:10 Creada.
- 09:42 Lista; espera decisión.
`;
}

export function sessionMd(o: { id?: string; agente?: string; estado?: string; fin?: string; inicio?: string } = {}): string {
  return `---
id: ${o.id ?? 'S-20261212-ventas-01'}
agente: ${o.agente ?? 'ventas'}
proyecto: ventas
meta: Dejar lista la propuesta
objetivo: O-VEN-01
inicio: ${o.inicio ?? '2026-12-12T09:00:00-03:00'}
fin: ${o.fin ?? ''}
estado: ${o.estado ?? 'abierta'}
acciones: [A-20261212-ventas-01]
---
## Criterios
- [x] Borrador listo
- [ ] Decisión de Diego

## Cierre
`;
}

export const PERFIL = `---
actualizado: 2026-12-12
reparto_semanal: { ventas: 50, soporte: 30, gamma: 20 }
objetivos:
  - id: O-VEN-01
    proyecto: ventas
    titulo: Propuesta aprobada
    prioridad: 1
    vence: 2026-12-31
---
`;

export function tempVault(): { dir: string; write: (rel: string, text: string) => void; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'vault-test-'));
  for (const d of ['acciones', 'decisiones', 'sesiones', 'perfil', 'plantillas']) mkdirSync(join(dir, d));
  return {
    dir,
    write: (rel, text) => writeFileSync(join(dir, rel), text, 'utf8'),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

export function fakeBus() {
  const events: OfficeEventPayload[] = [];
  const bus = {
    publish: (_t: string, p: OfficeEventPayload) => (events.push(p), { ...p, seq: events.length, ts: '' }),
    subscribe: () => () => {},
    recent: () => [],
  } as unknown as EventBus;
  return { bus, events };
}
