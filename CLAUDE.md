# CLAUDE.md

Toda sesión de Claude Code en este repo sigue el protocolo de la bandeja .md: [vault/PROTOCOLO.md](vault/PROTOCOLO.md).

- Deja tus acciones en `vault/acciones/` y tus metas de sesión en `vault/sesiones/`, con las plantillas de `vault/plantillas/`.
- Nunca escribas en `vault/decisiones/`: solo lo escribe el servidor de Agentic Office cuando el dueño decide en el HUD.
- Para esperar una decisión: `node vault/tools/esperar-decision.mjs <id> --max 9m`.
