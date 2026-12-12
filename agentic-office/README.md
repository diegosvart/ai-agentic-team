# Agentic Office

Plantilla de equipo de agentes AI para un SaaS: un CEO que orquesta y agentes por area (Soporte,
Marketing, Contabilidad, Comunicaciones, Ventas, RR. HH.). El cliente declara las acciones que cada
agente puede ejecutar; el CEO delega y una oficina pixel-art muestra el trabajo en tiempo real.
Detalle completo en [SPEC.md](SPEC.md).

## Inicio rapido

```bash
npm install
npm run dev          # servidor (8787) + web (5173)
```

Abre http://localhost:5173 y escribele una solicitud al CEO. Sin API key arranca en modo simulacion.

```bash
npm test             # tests del servidor
npm run typecheck
npm run build && npm start   # produccion: el servidor sirve web/dist en el mismo puerto
```

## Simulacion vs. real

- **Simulacion** (por defecto): un LLM mock determinista; no gasta tokens. Util para demos y tests.
- **Real**: define `ANTHROPIC_API_KEY`. El CEO usa Opus; los agentes de area usan Sonnet y escalan a
  Opus cuando el CEO marca la subtarea como `complex`. Fuerza la simulacion con `LLM_MODE=mock`.

## Variables de entorno

Opcional: copia `.env.example` a `.env` en esta carpeta; el servidor lo carga al arrancar y las
variables ya definidas en el entorno tienen prioridad.

| Variable | Defecto | Descripcion |
|----------|---------|-------------|
| `PORT` | `8787` | Puerto del servidor. |
| `DB_PATH` | `./data/agentic-office.db` | Archivo SQLite, relativo al directorio de trabajo (`server/` con los scripts npm). `:memory:` para pruebas. |
| `ANTHROPIC_API_KEY` | (vacia) | Activa el modo real. |
| `LLM_MODE` | (vacia) | `mock` fuerza la simulacion. |
| `MODEL_OPUS` / `MODEL_SONNET` | `claude-opus-5-5` / `claude-sonnet-5-5` | Ids de modelo. |
| `MOCK_STEP_DELAY_MS` | `900` | Pausa entre pasos en simulacion (para que se vea la animacion). |
| `WEBHOOK_ALLOW_PRIVATE` | (vacia) | `1` permite al conector webhook llamar a direcciones privadas. |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Origenes externos que pueden usar la API (coma). El mismo origen siempre se admite; el resto recibe 403 al modificar datos. |
| `VAULT_DIR` | `<repo>/vault` | Carpeta de la bandeja .md. Si no existe, la bandeja queda apagada y el HUD lo dice. |
| `VAULT_TZ` | `America/Santiago` | Zona horaria IANA para "hoy", vencimientos y la semana de tiempos. Si no es valida, el servidor avisa y usa `America/Santiago`. |
| `VAULT_SIN_NOTICIAS_HORAS` | (vacia) | Horas sin cambios para marcar una accion en curso como "Sin noticias". Vacia la apaga. |
| `VAULT_OWNER` | `dueno` | Id del dueño de la bandeja, en minusculas: el `responsable` de las acciones que le tocan y la firma de sus decisiones. |
| `VAULT_ALLOW_REMOTE` | (vacia) | `1` abre la bandeja a otros equipos de la red (leer, decidir y sus eventos SSE). Por defecto solo desde este PC (`127.0.0.1`). |

## Bandeja .md (fase M del puente)

Los agentes de Claude Code dejan sus acciones como archivos .md en `vault/` (en la raiz del repo) y
el HUD las muestra en las pestañas **Mi vista** y **Bandeja**, sin API key. El dueño decide en el HUD y
el servidor escribe la decision en `vault/decisiones/`; el agente la espera con
`node vault/tools/esperar-decision.mjs <id> --max 9m`. El protocolo completo para agentes esta en
[`vault/PROTOCOLO.md`](../vault/PROTOCOLO.md) y el `CLAUDE.md` de la raiz lo enlaza.

- El servidor vigila la carpeta (`fs.watch` con 300 ms de espera y un barrido cada 30 s) y avisa
  al HUD por el mismo SSE (`md_action.updated`, `md_action.removed`, `vault.changed`).
- Rutas: `GET /api/vault`, `GET /api/vault/acciones/:id`, `POST /api/vault/acciones/:id/decision`,
  `POST /api/vault/acciones/:id/hecha`. Salvo `VAULT_ALLOW_REMOTE=1`, todas piden una conexion desde
  este PC con un Host local (`localhost`, `127.0.0.1` o `[::1]`, para frenar el DNS rebinding) y los eventos de la bandeja no salen por SSE hacia otros equipos; las POST piden ademas
  mismo origen. Las respuestas no incluyen rutas absolutas del disco.
- El indice `md_actions` vive en una SQLite en memoria que se rehace al arrancar.
- `node vault/tools/esperar-decision.mjs` busca el vault con la misma regla que el servidor
  (`--vault`, `VAULT_DIR` del entorno o de `agentic-office/.env`, y si no `<repo>/vault`).
- El repo es publico: `acciones/`, `decisiones/`, `sesiones/`, `perfil/` y `agentes/` quedan fuera
  de git. Copia `vault/plantillas/objetivos.md` a `vault/perfil/objetivos.md` y pon tus proyectos.
- `.claude/settings.json` niega a Claude Code `Write` y `Edit` sobre `vault/decisiones/**`. La regla
  no cubre comandos de `Bash`, y si `VAULT_DIR` apunta fuera del repo hay que agregarla con ruta
  absoluta (`//ruta/al/vault/decisiones/**`) en la configuracion de cada equipo.
- Con OneDrive, deja el vault fuera de la carpeta sincronizada o pausa la sincronizacion: las
  copias de conflicto aparecen en el HUD como archivo con error.
- Los campos extra en el frontmatter se ignoran, asi que un hook o una version futura puede
  agregar los suyos sin romper el formato.

## Estructura

```
shared/   tipos de dominio, eventos y DTOs (fuente de verdad)
server/   Fastify: api/, engine/, llm/, connectors/, store/ (SQLite), events/
web/      React + Vite: oficina en canvas y paneles
docs/     INTEGRATIONS.md
```

## Como orquesta

1. `POST /api/requests` crea la tarea raiz del CEO y responde de inmediato.
2. El CEO (Opus) recibe el equipo habilitado con sus acciones y devuelve un plan estructurado.
3. Cada subtarea se delega a un agente de area; agentes distintos corren en paralelo.
4. Cada agente ejecuta un bucle de herramientas con sus acciones (max. 8 turnos).
5. Los parametros se validan contra la definicion de la accion antes de ejecutarla.
6. Una accion con `requiresApproval` queda en la bandeja y pausa la subtarea.
7. Aprobar ejecuta el conector; rechazar devuelve el motivo al agente, que continua.
8. Cuando terminan todas las subtareas, el CEO sintetiza la respuesta final.
9. Todo se emite por SSE (`GET /api/events`) y la oficina lo anima.
10. Al reiniciar, las tareas a medias fallan, salvo las que esperan aprobacion.

## Limites del MVP

- Un solo tenant demo, sin login ni roles (todo el codigo ya filtra por `tenant_id`).
- WhatsApp, voz/TTS y email son stubs: configuracion real, ejecucion simulada.
- Sin memoria entre solicitudes, tareas programadas ni archivos adjuntos.
- SQLite y orquestacion en el mismo proceso: sin colas ni workers; pensado para una instancia.
- El bus de eventos es en memoria: se pierde al reiniciar.
