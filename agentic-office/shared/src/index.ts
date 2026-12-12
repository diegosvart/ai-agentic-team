/**
 * Contrato compartido entre servidor y web. Es la fuente de verdad del dominio:
 * cualquier cambio aqui afecta a ambos lados.
 */

/** Nivel de modelo. El id concreto se resuelve en el servidor (MODEL_OPUS / MODEL_SONNET). */
export type ModelTier = 'opus' | 'sonnet';
export type AgentRole = 'ceo' | 'area';
export type Complexity = 'simple' | 'complex';

/** Estado visible de un agente en la oficina. */
export type AgentStatus = 'idle' | 'thinking' | 'delegating' | 'working' | 'waiting_approval';

export interface Tenant {
  id: string;
  name: string;
}

export interface Agent {
  id: string;
  tenantId: string;
  /** Slug estable y unico por tenant, p. ej. "soporte". El CEO lo usa para delegar. */
  key: string;
  name: string;
  role: AgentRole;
  /** Area de la empresa, p. ej. "Soporte". Para el CEO: "Direccion". */
  area: string;
  /** Responsabilidades del agente; se inyecta en su prompt de sistema. */
  description: string;
  /** Modelo por defecto. Las tareas marcadas "complex" escalan a opus. */
  defaultModel: ModelTier;
  /** Color hex del personaje y su escritorio en la oficina. */
  color: string;
  enabled: boolean;
  createdAt: string;
}

export type ActionParamType = 'string' | 'number' | 'boolean';

export interface ActionParam {
  name: string;
  type: ActionParamType;
  description: string;
  required: boolean;
  /** Valores permitidos (solo para type "string"). */
  enum?: string[];
}

/** Accion declarada por el usuario. Se expone al agente dueno como herramienta. */
export interface ActionDef {
  id: string;
  tenantId: string;
  agentId: string;
  /** Nombre de herramienta: ^[a-z][a-z0-9_]{1,62}$, unico por tenant. */
  key: string;
  name: string;
  /** Que hace y cuando usarla; el modelo decide con este texto. */
  description: string;
  params: ActionParam[];
  /** Clave del conector que la ejecuta (ver ConnectorInfo). */
  connector: string;
  connectorConfig: Record<string, unknown>;
  /** Si es true, la ejecucion queda en la bandeja hasta que el usuario apruebe. */
  requiresApproval: boolean;
  enabled: boolean;
  createdAt: string;
}

export interface ConnectorConfigField {
  name: string;
  label: string;
  type: 'string' | 'boolean' | 'select';
  required: boolean;
  options?: string[];
  placeholder?: string;
}

export interface ConnectorInfo {
  key: string;
  name: string;
  description: string;
  /** "ready": ejecuta de verdad. "stub": interfaz definida, ejecucion simulada. */
  maturity: 'ready' | 'stub';
  configFields: ConnectorConfigField[];
}

export type TaskStatus =
  | 'queued'
  | 'planning'
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed';

/**
 * Tarea. La raiz (parentId null) es la solicitud del usuario y pertenece al CEO;
 * las hijas son las subtareas delegadas a los agentes de area.
 */
export interface Task {
  id: string;
  tenantId: string;
  parentId: string | null;
  agentId: string;
  title: string;
  instructions: string;
  complexity: Complexity;
  /** Id del modelo realmente usado ("mock" en modo simulacion). */
  model: string | null;
  status: TaskStatus;
  result: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ActionRunStatus =
  | 'pending_approval'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'rejected';

/** Una invocacion de una accion por un agente. Es tambien el registro de auditoria. */
export interface ActionRun {
  id: string;
  tenantId: string;
  taskId: string;
  agentId: string;
  actionId: string;
  actionKey: string;
  actionName: string;
  params: Record<string, unknown>;
  status: ActionRunStatus;
  result: unknown;
  error: string | null;
  /** Nota que el usuario escribio al aprobar o rechazar (se le entrega al agente). */
  note: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface TaskTree {
  task: Task;
  children: Task[];
  /** Ejecuciones de acciones de la raiz y de todas sus hijas. */
  actionRuns: ActionRun[];
}

/** Eventos en tiempo real (SSE en GET /api/events). */
export type OfficeEventPayload =
  | { type: 'task.created'; task: Task }
  | { type: 'task.updated'; task: Task }
  | { type: 'agent.status'; agentId: string; status: AgentStatus; taskId: string | null; detail: string | null }
  /** El CEO entrega una subtarea a un agente: el frontend anima el recorrido. */
  | { type: 'delegation'; fromAgentId: string; toAgentId: string; task: Task }
  | { type: 'action.updated'; run: ActionRun }
  /** Frase corta para el globo de dialogo del agente. */
  | { type: 'agent.say'; agentId: string; text: string }
  | { type: 'config.changed' }
  /** Vault .md (fase M): una accion cambio en disco o recibio una decision. */
  | { type: 'md_action.updated'; view: MdActionView }
  /** El archivo de la accion ya no existe. */
  | { type: 'md_action.removed'; id: string }
  /** Cambiaron sesiones, perfil o algo que altera la vista personal: el front recarga GET /api/vault. */
  | { type: 'vault.changed' };

export type OfficeEvent = OfficeEventPayload & { seq: number; ts: string };

// ---------- DTOs de la API REST (prefijo /api) ----------

export interface HealthResponse {
  ok: true;
  /** "live": llamadas reales a Claude. "mock": simulacion sin API key. */
  llmMode: 'live' | 'mock';
  models: Record<ModelTier, string>;
}

/** GET /api/state */
export interface StateResponse {
  tenant: Tenant;
  agents: Agent[];
  actions: ActionDef[];
  connectors: ConnectorInfo[];
  /** Estado actual de cada agente, para pintar la oficina al cargar. */
  agentStatus: Record<string, { status: AgentStatus; taskId: string | null; detail: string | null }>;
}

/** POST /api/agents, PATCH /api/agents/:id (parcial). El CEO no se puede crear ni borrar. */
export interface AgentInput {
  key: string;
  name: string;
  area: string;
  description: string;
  defaultModel: ModelTier;
  color: string;
  enabled: boolean;
}

/** POST /api/actions, PATCH /api/actions/:id (parcial). */
export interface ActionInput {
  agentId: string;
  key: string;
  name: string;
  description: string;
  params: ActionParam[];
  connector: string;
  connectorConfig: Record<string, unknown>;
  requiresApproval: boolean;
  enabled: boolean;
}

/** POST /api/requests -> TaskTree (201). La orquestacion corre en segundo plano. */
export interface CreateRequestInput {
  text: string;
}

/** GET /api/tasks -> TaskTree[] (raices mas recientes primero). GET /api/tasks/:id -> TaskTree. */
/** GET /api/approvals -> ActionRun[] en estado pending_approval. */
/** POST /api/action-runs/:id/approve | /reject  body: ResolveApprovalInput -> ActionRun */
export interface ResolveApprovalInput {
  note?: string;
}

export interface ApiError {
  error: string;
  details?: unknown;
}

export const ACTION_KEY_PATTERN = /^[a-z][a-z0-9_]{1,62}$/;
export const AGENT_KEY_PATTERN = /^[a-z][a-z0-9_-]{1,40}$/;

// ---------- Vault .md: bandeja de acciones (fase M del puente) ----------
//
// Los agentes (sesiones de Claude Code) escriben vault/acciones/<id>.md y vault/sesiones/<id>.md;
// el servidor solo escribe vault/decisiones/<id>.md tras un clic de Diego. Los archivos son la
// fuente de verdad: todo lo de abajo se recalcula leyendo el vault.

/** Bloque de la vista personal agrupado por proyecto. */
/**
 * Id de proyecto (minusculas, p. ej. "alfa"). La lista no va en el codigo: son las claves de
 * reparto_semanal en vault/perfil/objetivos.md, que vive fuera de git.
 */
export type VaultProyecto = string;

/** Estados que escribe el agente en el frontmatter (`estado:`). */
export const MD_ESTADOS = [
  'en_cola',
  'planificando',
  'en_curso',
  'espera_actualizacion',
  'pendiente_decision',
  'completada',
  'fallida',
  'rechazada',
  'te_toca',
] as const;
export type MdEstado = (typeof MD_ESTADOS)[number];

/** Estado que muestra el HUD: los del agente mas los que calcula el servidor. */
export type MdHudEstado = MdEstado | 'decidida' | 'sin_noticias' | 'vencida' | 'error_archivo';

/** Tonos del prototipo del HUD. */
export type MdTono = 'neutro' | 'info' | 'acento' | 'aviso' | 'ok' | 'error';

export type MdTipo = 'tarea' | 'ejecucion' | 'decision' | 'manual';
/** 'agente' o el id del dueño de la bandeja (VAULT_OWNER, por defecto 'dueno'). */
export type MdResponsable = string;

/** Una accion tal como esta en vault/acciones/<id>.md. */
export interface MdAction {
  id: string;
  agente: string;
  proyecto: VaultProyecto;
  titulo: string;
  tipo: MdTipo;
  estado: MdEstado;
  responsable: MdResponsable;
  prioridad: 1 | 2 | 3;
  objetivo: string | null;
  sesionId: string | null;
  opciones: string[];
  requiereNota: boolean;
  /** AAAA-MM-DD. */
  vence: string | null;
  tiempoEstimadoMin: number | null;
  tiempoRealMin: number | null;
  creado: string;
  actualizado: string;
  rev: number;
  /** Enlace para retomar la sesion; null si no paso la validacion (https://claude.ai/code/...). */
  sesion: string | null;
  /** Rama de git; se muestra como texto, nunca como enlace. */
  rama: string | null;
  /** Secciones del cuerpo, como texto plano. */
  contexto: string;
  pregunta: string;
  bitacora: string;
}

/** Decision escrita por el servidor en vault/decisiones/<id>.md. */
export interface MdDecision {
  id: string;
  /** Uno de `opciones` de la accion, o "hecha" en una accion manual (te_toca). */
  decision: string;
  nota: string | null;
  decididoPor: string;
  decididoEn: string;
  /** rev de la accion sobre la que se decidio. */
  revAccion: number;
}

/** Una fila de la bandeja: el archivo, su estado calculado y su decision. */
export interface MdActionView {
  id: string;
  /** Ruta relativa al vault, con "/". */
  ruta: string;
  mtime: string;
  /** null si el archivo no se pudo leer o validar (ver `error`). */
  accion: MdAction | null;
  error: string | null;
  hud: MdHudEstado;
  etiqueta: string;
  tono: MdTono;
  decision: MdDecision | null;
  /** Hay decision y la accion sigue esperando: el agente aun no la toma. */
  decidida: boolean;
  /** La decision se tomo sobre una rev anterior: el HUD la vuelve a pedir. */
  decisionObsoleta: boolean;
  vencida: boolean;
  sinNoticias: boolean;
  /** Avisos que no invalidan el archivo (p. ej. enlace de sesion descartado). */
  avisos: string[];
  /** Que puede hacer Diego ahora en el HUD. */
  puedeDecidir: boolean;
  puedeMarcarHecha: boolean;
}

export type MdSesionEstado = 'abierta' | 'cumplida' | 'parcial' | 'no_cumplida';

/** Meta de una sesion de agente (vault/sesiones/<id>.md). */
export interface MdSession {
  id: string;
  agente: string;
  proyecto: VaultProyecto;
  meta: string;
  objetivo: string | null;
  inicio: string;
  fin: string | null;
  estado: MdSesionEstado;
  acciones: string[];
  /** Casillas de "## Criterios". */
  criterios: { hechos: number; total: number };
  cierre: string;
}

export interface MdSessionView {
  id: string;
  ruta: string;
  mtime: string;
  sesion: MdSession | null;
  error: string | null;
}

export interface VaultObjetivo {
  id: string;
  proyecto: VaultProyecto;
  titulo: string;
  prioridad: 1 | 2 | 3;
  vence: string | null;
}

/** vault/perfil/objetivos.md. */
export interface VaultPerfil {
  actualizado: string | null;
  /** Porcentaje semanal por proyecto; sus claves son la lista de proyectos. Todo en 0 = reparto sin definir. */
  repartoSemanal: Record<VaultProyecto, number>;
  objetivos: VaultObjetivo[];
}

export interface Conteo {
  hechas: number;
  total: number;
}

/** Portada del HUD: lo que Diego necesita para avanzar sus prioridades. */
export interface VistaPersonal {
  /** AAAA-MM-DD en la zona horaria del vault. */
  hoy: string;
  objetivos: Array<{ objetivo: VaultObjetivo; acciones: Conteo; vencido: boolean }>;
  prioridades: Array<{ proyecto: VaultProyecto; prioridad: 1 | 2 | 3; acciones: Conteo }>;
  /** Acciones manuales de Diego, por vencimiento. */
  teToca: MdActionView[];
  tiempos: {
    /** Lunes y domingo de la semana actual (AAAA-MM-DD). */
    desde: string;
    hasta: string;
    repartoDefinido: boolean;
    proyectos: Array<{
      proyecto: VaultProyecto;
      repartoPct: number;
      /** Suma de tiempo_real_min de las acciones actualizadas esta semana. */
      anotadoMin: number;
      /** Duracion de las sesiones dentro de la semana (las abiertas, hasta ahora). */
      sesionesMin: number;
    }>;
  };
  cumplimiento: Array<{
    proyecto: VaultProyecto;
    /** Acciones con `vence`: completadas a tiempo sobre completadas + vencidas. */
    accionesATiempo: Conteo;
    /** Sesiones cerradas: cumplidas sobre cerradas. */
    metasCumplidas: Conteo;
  }>;
  sesionesAbiertas: Array<{ sesion: MdSession; acciones: Conteo }>;
  /** Lo que espera tu decision, del mas antiguo al mas nuevo. */
  pendientesDecision: MdActionView[];
}

/** GET /api/vault */
export interface VaultSnapshot {
  /** false si VAULT_DIR no existe: el HUD muestra como configurarlo. */
  habilitado: boolean;
  /** Id del dueño de la bandeja (VAULT_OWNER): el valor de responsable en "Te toca". */
  dueno: string;
  generadoEn: string;
  /** Horas sin cambios para "Sin noticias"; null = apagado (VAULT_SIN_NOTICIAS_HORAS). */
  sinNoticiasHoras: number | null;
  acciones: MdActionView[];
  sesiones: MdSessionView[];
  perfil: VaultPerfil | null;
  perfilError: string | null;
  vista: VistaPersonal;
}

/** POST /api/vault/acciones/:id/decision -> MdActionView */
export interface MdDecisionInput {
  decision: string;
  nota?: string;
}

/** POST /api/vault/acciones/:id/hecha -> MdActionView (accion manual de Diego). */
export interface MdHechaInput {
  nota?: string;
}

/** Etiqueta y tono de cada estado, iguales a los del prototipo del HUD. */
export const MD_HUD_ESTADO: Record<MdHudEstado, { etiqueta: string; tono: MdTono }> = {
  en_cola: { etiqueta: 'En cola', tono: 'neutro' },
  planificando: { etiqueta: 'Planificando', tono: 'info' },
  en_curso: { etiqueta: 'En curso', tono: 'acento' },
  espera_actualizacion: { etiqueta: 'Esperando actualización', tono: 'info' },
  pendiente_decision: { etiqueta: 'Espera tu decisión', tono: 'aviso' },
  completada: { etiqueta: 'Completada', tono: 'ok' },
  fallida: { etiqueta: 'Fallida', tono: 'error' },
  rechazada: { etiqueta: 'Rechazada', tono: 'error' },
  decidida: { etiqueta: 'Decidida, el agente aún no la toma', tono: 'aviso' },
  sin_noticias: { etiqueta: 'Sin noticias', tono: 'aviso' },
  te_toca: { etiqueta: 'Te toca', tono: 'aviso' },
  vencida: { etiqueta: 'Vencida', tono: 'error' },
  error_archivo: { etiqueta: 'Archivo con error', tono: 'error' },
};

export const MD_ACTION_ID_PATTERN = /^A-\d{8}-[a-z][a-z0-9-]*-\d{2,3}$/;
export const MD_SESSION_ID_PATTERN = /^S-\d{8}-[a-z][a-z0-9-]*-\d{2,3}$/;
