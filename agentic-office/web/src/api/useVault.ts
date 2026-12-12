import { useCallback, useEffect, useRef, useState } from 'react';
import type { OfficeEvent, VaultSnapshot } from '@agentic-office/shared';
import { api, errorMessage } from './client';

export interface UseVault {
  snapshot: VaultSnapshot | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/** Espera para agrupar varios eventos de la bandeja en una sola recarga. */
const REFETCH_MS = 120;

function isVaultEvent(e: OfficeEvent): boolean {
  return e.type === 'md_action.updated' || e.type === 'md_action.removed' || e.type === 'vault.changed';
}

/**
 * Estado de la bandeja .md. Carga GET /api/vault y lo vuelve a pedir con cada evento de la bandeja
 * que llega por el SSE de la oficina, y al reconectar (pudo haber cambios mientras tanto).
 */
export function useVault(
  subscribe: (listener: (event: OfficeEvent) => void) => () => void,
  connection: 'connecting' | 'online' | 'offline',
): UseVault {
  const [snapshot, setSnapshot] = useState<VaultSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const snap = await api.getVault();
      if (mine !== seq.current) return; // llego una respuesta mas nueva
      setSnapshot(snap);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      setError(errorMessage(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void load();
    }, REFETCH_MS);
  }, [load]);

  useEffect(() => {
    void load();
    const off = subscribe((e) => {
      if (isVaultEvent(e)) schedule();
    });
    return () => {
      off();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load, schedule, subscribe]);

  const prev = useRef(connection);
  useEffect(() => {
    if (prev.current !== 'online' && connection === 'online') schedule();
    prev.current = connection;
  }, [connection, schedule]);

  const reload = useCallback(() => {
    setLoading(true);
    void load();
  }, [load]);

  return { snapshot, loading, error, reload };
}
