import { useEffect, useId, useState } from 'react';
import type { MdActionView } from '@agentic-office/shared';
import { api } from '../../api/client';
import { formatTime } from '../format';
import { FormError } from '../ui';
import { enlaceSesion, fechaCorta, minutos, motivo, presencia, PRIORIDAD_LABEL, proyectoLabel, TONO_CLASS } from './md';

interface Props {
  view: MdActionView;
  /** Muestra contexto, bitacora y detalle. En la vista personal va cerrada. */
  expanded?: boolean;
  onChanged: (view: MdActionView) => void;
}

/** Etiqueta de estado con el tono del prototipo. */
export function MdBadge({ view }: { view: MdActionView }) {
  return <span className={`badge badge-${TONO_CLASS[view.tono]}`}>{view.etiqueta}</span>;
}

/**
 * Una accion de la bandeja. Todo lo que escribio el agente se muestra como texto plano: React
 * escapa el contenido y aqui no hay HTML ni Markdown activo.
 */
export function MdActionCard({ view, expanded = true, onChanged }: Props) {
  const [open, setOpen] = useState(expanded);
  // Si la accion pasa a pedirte algo (p. ej. llega una decision pendiente), se abre sola. No se cierra
  // sola: podrias estar leyendola.
  useEffect(() => {
    if (expanded) setOpen(true);
  }, [expanded]);
  const p = presencia(view);
  const a = view.accion;

  if (!a) {
    return (
      <article tabIndex={-1} className="card pad md-card md-error" aria-label={`Archivo con error: ${view.ruta}`}>
        <div className="row wrap between">
          <strong className="mono small">{view.ruta}</strong>
          <MdBadge view={view} />
        </div>
        <p className="small text-error md-text">{view.error}</p>
        <p className="muted small">El agente que lo escribió debe corregirlo. El resto de la bandeja sigue funcionando.</p>
      </article>
    );
  }

  const why = motivo(view);
  const sesion = enlaceSesion(a.sesion);

  return (
    <article tabIndex={-1} className={`card pad md-card md-${p}`} aria-label={`${a.titulo}: ${view.etiqueta}`}>
      <div className="row wrap between">
        <div className="row wrap">
          <span className={`md-presence md-presence-${p}`} aria-hidden="true" />
          <strong className="card-title">{a.titulo}</strong>
        </div>
        <MdBadge view={view} />
      </div>
      <div className="row wrap muted small">
        <span>{a.agente}</span>
        <span>· {proyectoLabel(a.proyecto)}</span>
        <span>· Prioridad {PRIORIDAD_LABEL[a.prioridad].toLowerCase()}</span>
        {a.vence ? <span className={view.vencida ? 'text-error' : undefined}>· {view.vencida ? 'Venció' : 'Vence'} el {fechaCorta(a.vence)}</span> : null}
        <span>· {formatTime(a.actualizado)}</span>
      </div>

      {why ? (
        <p className="md-why" role={p === 'atencion' ? 'status' : undefined}>
          <strong>{view.puedeMarcarHecha ? 'Te toca: ' : 'Te necesita: '}</strong>
          {why}
        </p>
      ) : null}

      {view.avisos.map((aviso) => (
        <p key={aviso} className="small md-aviso">
          {aviso}
        </p>
      ))}

      {view.decision && !view.decisionObsoleta ? (
        <p className="small muted">
          Decidiste <strong>{view.decision.decision}</strong> {formatTime(view.decision.decididoEn)}
          {view.decidida ? '. El agente aún no la toma.' : '.'}
          {view.decision.nota ? <span className="md-text"> Nota: {view.decision.nota}</span> : null}
        </p>
      ) : null}

      {view.puedeDecidir ? <DecisionForm view={view} onChanged={onChanged} /> : null}
      {view.puedeMarcarHecha ? <HechaForm view={view} onChanged={onChanged} /> : null}

      <button type="button" className="btn btn-ghost md-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Ocultar detalle' : 'Ver detalle'}
      </button>
      {open ? (
        <div className="md-detail">
          {a.pregunta && a.pregunta.trim() !== why ? <Section title="Pregunta" text={a.pregunta} /> : null}
          {a.contexto ? <Section title="Contexto" text={a.contexto} /> : null}
          {a.bitacora ? <Section title="Bitácora" text={a.bitacora} /> : null}
          <dl className="kv">
            <div className="kv-row">
              <dt>id</dt>
              <dd className="mono">{a.id}</dd>
            </div>
            <div className="kv-row">
              <dt>rev</dt>
              <dd>{a.rev}</dd>
            </div>
            {a.objetivo ? (
              <div className="kv-row">
                <dt>objetivo</dt>
                <dd>{a.objetivo}</dd>
              </div>
            ) : null}
            {a.tiempoRealMin !== null || a.tiempoEstimadoMin !== null ? (
              <div className="kv-row">
                <dt>tiempo</dt>
                <dd>
                  {a.tiempoRealMin !== null ? minutos(a.tiempoRealMin) : '–'}
                  {a.tiempoEstimadoMin !== null ? ` de ${minutos(a.tiempoEstimadoMin)} estimados` : ''}
                </dd>
              </div>
            ) : null}
            {a.rama ? (
              <div className="kv-row">
                <dt>rama</dt>
                <dd className="mono">{a.rama}</dd>
              </div>
            ) : null}
            {sesion ? (
              <div className="kv-row">
                <dt>sesión</dt>
                <dd>
                  <a href={sesion} target="_blank" rel="noopener noreferrer">
                    Retomar la sesión
                  </a>
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
      ) : null}
    </article>
  );
}

function Section({ title, text }: { title: string; text: string }) {
  return (
    <div className="md-section">
      <p className="small muted">{title}</p>
      <p className="md-text small">{text}</p>
    </div>
  );
}

function DecisionForm({ view, onChanged }: { view: MdActionView; onChanged: (v: MdActionView) => void }) {
  const a = view.accion!;
  const noteId = useId();
  const [nota, setNota] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const faltaNota = a.requiereNota && nota.trim() === '';

  async function decide(opcion: string) {
    setBusy(opcion);
    setError(null);
    try {
      onChanged(await api.decideMd(a.id, opcion, nota.trim()));
      setNota('');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="md-decide">
      <div className="field">
        <label htmlFor={noteId}>{a.requiereNota ? 'Nota (obligatoria)' : 'Nota (opcional)'}</label>
        <textarea
          id={noteId}
          rows={2}
          maxLength={2000}
          value={nota}
          onChange={(e) => setNota(e.target.value)}
          placeholder="El agente la lee junto con tu decisión. Vale solo para esta acción."
          disabled={busy !== null}
        />
      </div>
      <FormError error={error} />
      <div className="row wrap">
        {a.opciones.map((o, i) => (
          <button
            key={o}
            type="button"
            className={`btn ${i === 0 ? 'btn-primary' : ''}`}
            disabled={busy !== null || faltaNota}
            onClick={() => void decide(o)}
          >
            {busy === o ? 'Enviando…' : o.replace(/_/g, ' ')}
          </button>
        ))}
      </div>
      {faltaNota ? <p className="small muted">Esta decisión necesita una nota.</p> : null}
    </div>
  );
}

function HechaForm({ view, onChanged }: { view: MdActionView; onChanged: (v: MdActionView) => void }) {
  const a = view.accion!;
  const noteId = useId();
  const [nota, setNota] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function done() {
    setBusy(true);
    setError(null);
    try {
      onChanged(await api.marcarHechaMd(a.id, nota.trim()));
      setNota('');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="md-decide">
      <div className="field">
        <label htmlFor={noteId}>Nota (opcional)</label>
        <textarea id={noteId} rows={1} maxLength={2000} value={nota} onChange={(e) => setNota(e.target.value)} disabled={busy} />
      </div>
      <FormError error={error} />
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void done()}>
          {busy ? 'Guardando…' : 'Marcar hecha'}
        </button>
      </div>
    </div>
  );
}
