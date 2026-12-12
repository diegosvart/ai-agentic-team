import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { MdActionView, VaultSnapshot } from '@agentic-office/shared';
import type { Vault } from '../vault/index';

const decisionBody = z.object({
  decision: z.string().trim().min(1).max(41),
  nota: z.string().max(2000).optional(),
});
const hechaBody = z.object({ nota: z.string().max(2000).optional() });

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Nombre de host de una cabecera Host, sin puerto y en minusculas. */
export function hostName(host: string | undefined): string {
  const h = (host ?? '').trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.split(':')[0] ?? '';
}

/**
 * true si la conexion viene de este mismo equipo y apunta a un nombre local. Mirar solo la IP no basta:
 * con DNS rebinding una pagina web hace que su dominio apunte a 127.0.0.1 y el navegador manda su Host.
 */
export function isLocalRequest(req: FastifyRequest): boolean {
  const ip = req.socket.remoteAddress ?? '';
  const ipLocal = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  return ipLocal && LOCAL_HOSTS.has(hostName(req.headers.host));
}

/**
 * Rutas de la bandeja .md. Las que escriben pasan por el chequeo de origen de buildApp: solo el HUD
 * (mismo origen o CORS_ORIGINS) puede registrar una decision, y siempre con un valor de `opciones`.
 */
export function registerVaultRoutes(app: FastifyInstance, vault: Vault, opts: { allowRemote?: boolean } = {}) {
  // Sin login todavia (fase 3 del puente), la bandeja solo se lee y se decide desde el propio PC:
  // el servidor escucha en 0.0.0.0 y el chequeo de origen no frena a un cliente que no manda Origin.
  const DENY = 'La bandeja solo se abre desde este equipo (VAULT_ALLOW_REMOTE=1 para permitir la red).';
  const guard = (req: FastifyRequest, reply: FastifyReply) => {
    if (opts.allowRemote || isLocalRequest(req)) return false;
    void reply.status(403).send({ error: DENY });
    return true;
  };

  app.get('/api/vault', async (req, reply) => {
    if (guard(req, reply)) return reply;
    return vault.snapshot() satisfies VaultSnapshot;
  });

  app.get<{ Params: { id: string } }>('/api/vault/acciones/:id', async (req, reply) => {
    if (guard(req, reply)) return reply;
    const view = vault.getView(req.params.id);
    if (!view) return reply.status(404).send({ error: 'Acción no encontrada' });
    return view satisfies MdActionView;
  });

  app.post<{ Params: { id: string } }>('/api/vault/acciones/:id/decision', async (req, reply) => {
    if (guard(req, reply)) return reply;
    const { decision, nota } = decisionBody.parse(req.body ?? {});
    return vault.decide(req.params.id, decision, nota);
  });

  app.post<{ Params: { id: string } }>('/api/vault/acciones/:id/hecha', async (req, reply) => {
    if (guard(req, reply)) return reply;
    const { nota } = hechaBody.parse(req.body ?? {});
    return vault.marcarHecha(req.params.id, nota);
  });
}
