import { useEffect, useMemo, useRef, useState } from 'react';
import type { MdActionView, VaultSnapshot } from '@agentic-office/shared';
import { EmptyState, ErrorState, LoadingState } from '../ui';
import { AgentesBandeja } from './AgentesBandeja';
import { MdActionCard } from './MdActionCard';
import { esCerrada, porUrgencia } from './md';

interface Props {
  snapshot: VaultSnapshot | null;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  onChanged: (view: MdActionView) => void;
  /** Accion a mostrar al abrir (por ejemplo desde Mi vista). */
  focusId?: string | null;
  /** Se llama cuando ya se mostro `focusId` (o ya no existe), para que el padre lo limpie. */
  onFocused?: () => void;
}

export function VaultDisabled({ snapshot }: { snapshot: VaultSnapshot }) {
  return (
    <EmptyState title="La bandeja .md está apagada">
      No existe la carpeta del vault. Créala o define <code>VAULT_DIR</code> y reinicia el
      servidor.
    </EmptyState>
  );
}

export function BandejaPanel({ snapshot, loading, error, onReload, onChanged, focusId, onFocused }: Props) {
  const [verCerradas, setVerCerradas] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const acciones = useMemo(() => [...(snapshot?.acciones ?? [])].sort(porUrgencia), [snapshot]);
  const abiertas = acciones.filter((v) => !esCerrada(v));
  const cerradas = acciones.length - abiertas.length;
  const visibles = verCerradas ? acciones : abiertas;

  const scrollTo = (id: string): boolean => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-md-id="${CSS.escape(id)}"]`);
    if (!el) return false;
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    el.querySelector<HTMLElement>('article')?.focus();
    return true;
  };
  // Se reintenta en cada render hasta que la accion este en la lista (la bandeja puede venir cargando);
  // una accion cerrada abre la lista de cerradas. Al mostrarla, o si ya no existe, se avisa al padre.
  useEffect(() => {
    if (!focusId || !snapshot) return;
    const target = acciones.find((v) => v.id === focusId);
    if (!target) {
      if (!loading) onFocused?.();
      return;
    }
    if (esCerrada(target) && !verCerradas) {
      setVerCerradas(true);
      return;
    }
    if (scrollTo(focusId)) onFocused?.();
  });

  if (!snapshot) {
    if (loading) return <LoadingState label="Leyendo la bandeja…" />;
    return <ErrorState message={error ?? 'No se pudo leer la bandeja.'} onRetry={onReload} />;
  }
  if (!snapshot.habilitado) return <VaultDisabled snapshot={snapshot} />;

  return (
    <div className="list">
      {error ? <p className="small text-error">No se pudo actualizar la bandeja: {error}</p> : null}
      <AgentesBandeja acciones={abiertas} onPick={scrollTo} />
      {visibles.length === 0 ? (
        <EmptyState title="Bandeja vacía">
          Cuando un agente cree una acción en <code>vault/acciones/</code> aparecerá aquí en uno o dos segundos.
        </EmptyState>
      ) : (
        <ul className="list" ref={listRef}>
          {visibles.map((v) => (
            <li key={v.id} data-md-id={v.id}>
              <MdActionCard view={v} expanded={v.puedeDecidir || v.accion === null} onChanged={onChanged} />
            </li>
          ))}
        </ul>
      )}
      {cerradas > 0 ? (
        <button type="button" className="btn btn-ghost" onClick={() => setVerCerradas(!verCerradas)}>
          {verCerradas ? 'Ocultar cerradas' : `Ver ${cerradas} cerradas`}
        </button>
      ) : null}
    </div>
  );
}
