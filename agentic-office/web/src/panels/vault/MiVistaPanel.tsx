import type { ReactNode } from 'react';
import type { MdActionView, VaultSnapshot } from '@agentic-office/shared';
import { formatTime } from '../format';
import { EmptyState, ErrorState, LoadingState } from '../ui';
import { VaultDisabled } from './BandejaPanel';
import { MdActionCard, MdBadge } from './MdActionCard';
import { fechaCorta, minutos, motivo, PRIORIDAD_LABEL, proyectoLabel } from './md';

interface Props {
  snapshot: VaultSnapshot | null;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  onChanged: (view: MdActionView) => void;
  onOpenAction: (id: string) => void;
}

const pct = (n: number, d: number) => (d === 0 ? null : Math.round((n / d) * 100));

/** Portada del HUD: objetivos, prioridades, lo que te toca, tiempos, cumplimiento y metas de sesion. */
export function MiVistaPanel({ snapshot, loading, error, onReload, onChanged, onOpenAction }: Props) {
  if (!snapshot) {
    if (loading) return <LoadingState label="Armando tu vista…" />;
    return <ErrorState message={error ?? 'No se pudo leer la bandeja.'} onRetry={onReload} />;
  }
  if (!snapshot.habilitado) return <VaultDisabled snapshot={snapshot} />;
  const v = snapshot.vista;

  return (
    <div className="list md-vista">
      {error ? <p className="small text-error">No se pudo actualizar: {error}</p> : null}
      {snapshot.perfilError ? (
        <p className="small text-error md-text">vault/perfil/objetivos.md tiene un error: {snapshot.perfilError}</p>
      ) : null}

      <Block title="Pendiente de decisión" count={v.pendientesDecision.length}>
        {v.pendientesDecision.length === 0 ? (
          <p className="muted small">Nada espera tu decisión.</p>
        ) : (
          <ul className="list">
            {v.pendientesDecision.map((a) => (
              <li key={a.id}>
                <Pendiente view={a} onOpen={onOpenAction} />
              </li>
            ))}
          </ul>
        )}
      </Block>

      <Block title="Te toca" count={v.teToca.length}>
        {v.teToca.length === 0 ? (
          <p className="muted small">No tienes acciones manuales pendientes.</p>
        ) : (
          <ul className="list">
            {v.teToca.map((a) => (
              <li key={a.id}>
                <MdActionCard view={a} expanded={false} onChanged={onChanged} />
              </li>
            ))}
          </ul>
        )}
      </Block>

      <Block title="Objetivos presentes">
        {v.objetivos.length === 0 ? (
          <p className="muted small">
            Sin objetivos todavía. Se definen en <code>vault/perfil/objetivos.md</code>.
          </p>
        ) : (
          <ul className="md-rows">
            {v.objetivos.map(({ objetivo: o, acciones, vencido }) => (
              <li key={o.id} className="md-row">
                <div className="md-row-main">
                  <strong>{o.titulo}</strong>
                  <span className="muted small">
                    {proyectoLabel(o.proyecto)} · Prioridad {PRIORIDAD_LABEL[o.prioridad].toLowerCase()}
                    {o.vence ? ` · ${vencido ? 'venció' : 'vence'} el ${fechaCorta(o.vence)}` : ''}
                  </span>
                </div>
                <Progress hechas={acciones.hechas} total={acciones.total} bad={vencido} />
              </li>
            ))}
          </ul>
        )}
      </Block>

      <Block title="Avance de prioridades">
        {v.prioridades.length === 0 ? (
          <p className="muted small">Sin acciones con prioridad todavía.</p>
        ) : (
          <ul className="md-rows">
            {v.prioridades.map((p) => (
              <li key={`${p.proyecto}-${p.prioridad}`} className="md-row">
                <span>
                  {proyectoLabel(p.proyecto)} · {PRIORIDAD_LABEL[p.prioridad]}
                </span>
                <Progress hechas={p.acciones.hechas} total={p.acciones.total} />
              </li>
            ))}
          </ul>
        )}
      </Block>

      <Block title={`Tiempos de la semana (${fechaCorta(v.tiempos.desde)} al ${fechaCorta(v.tiempos.hasta)})`}>
        <table className="md-table">
          <thead>
            <tr>
              <th scope="col">Proyecto</th>
              <th scope="col">Anotado</th>
              <th scope="col">En sesiones</th>
              <th scope="col">Reparto</th>
            </tr>
          </thead>
          <tbody>
            {v.tiempos.proyectos.map((t) => (
              <tr key={t.proyecto}>
                <th scope="row">{proyectoLabel(t.proyecto)}</th>
                <td>{minutos(t.anotadoMin)}</td>
                <td>{minutos(t.sesionesMin)}</td>
                <td>{v.tiempos.repartoDefinido ? `${t.repartoPct} %` : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">
          «Anotado» suma el tiempo real que registran los agentes; «En sesiones», la duración de las sesiones.
          {v.tiempos.repartoDefinido ? '' : ' El reparto semanal aún no está definido en vault/perfil/objetivos.md.'}
        </p>
      </Block>

      <Block title="Cumplimiento">
        <table className="md-table">
          <thead>
            <tr>
              <th scope="col">Proyecto</th>
              <th scope="col">Acciones a tiempo</th>
              <th scope="col">Metas cumplidas</th>
            </tr>
          </thead>
          <tbody>
            {v.cumplimiento.map((c) => (
              <tr key={c.proyecto}>
                <th scope="row">{proyectoLabel(c.proyecto)}</th>
                <td>{ratio(c.accionesATiempo.hechas, c.accionesATiempo.total)}</td>
                <td>{ratio(c.metasCumplidas.hechas, c.metasCumplidas.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Block>

      <Block title="Metas de sesión abiertas" count={v.sesionesAbiertas.length}>
        {v.sesionesAbiertas.length === 0 ? (
          <p className="muted small">No hay sesiones abiertas.</p>
        ) : (
          <ul className="md-rows">
            {v.sesionesAbiertas.map(({ sesion: s, acciones }) => (
              <li key={s.id} className="md-row">
                <div className="md-row-main">
                  <strong>{s.meta}</strong>
                  <span className="muted small">
                    {s.agente} · {proyectoLabel(s.proyecto)} · desde {formatTime(s.inicio)}
                    {acciones.total > 0 ? ` · ${acciones.hechas} de ${acciones.total} acciones` : ''}
                  </span>
                </div>
                <Progress hechas={s.criterios.hechos} total={s.criterios.total} label="criterios" />
              </li>
            ))}
          </ul>
        )}
      </Block>
    </div>
  );
}

function ratio(n: number, d: number): string {
  const p = pct(n, d);
  return p === null ? '–' : `${n} de ${d} (${p} %)`;
}

function Block({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="card pad md-block">
      <h2 className="md-block-title">
        {title}
        {count ? <span className="count">{count}</span> : null}
      </h2>
      {children}
    </section>
  );
}

function Progress({ hechas, total, bad, label = 'acciones' }: { hechas: number; total: number; bad?: boolean; label?: string }) {
  if (total === 0) return <span className="muted small">sin {label}</span>;
  const p = pct(hechas, total) ?? 0;
  return (
    <span className="md-progress" title={`${hechas} de ${total} ${label}`}>
      <span className="md-bar" aria-hidden="true">
        <span className={`md-bar-fill${bad ? ' md-bar-bad' : ''}`} style={{ width: `${p}%` }} />
      </span>
      <span className="small">
        {hechas}/{total}
      </span>
    </span>
  );
}

function Pendiente({ view, onOpen }: { view: MdActionView; onOpen: (id: string) => void }) {
  const a = view.accion;
  if (!a) return null;
  return (
    <button type="button" className="md-pending md-atencion" onClick={() => onOpen(view.id)}>
      <span className="row wrap between">
        <span className="row">
          <span className="md-presence md-presence-atencion" aria-hidden="true" />
          <strong>{a.titulo}</strong>
        </span>
        <MdBadge view={view} />
      </span>
      <span className="small">{motivo(view)}</span>
      <span className="muted small">
        {a.agente} · {proyectoLabel(a.proyecto)} · espera desde {formatTime(a.actualizado)}
      </span>
    </button>
  );
}
