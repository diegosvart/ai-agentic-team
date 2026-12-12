---
id: A-AAAAMMDD-agente-NN
agente: agente               # tu nombre, el de vault/agentes/<agente>.md
proyecto: alfa               # una clave de reparto_semanal en vault/perfil/objetivos.md
titulo: "Qué se hace, en pocas palabras"
tipo: tarea                  # tarea | ejecucion | decision | manual
estado: en_cola              # ver PROTOCOLO.md
responsable: agente          # agente, o el id del dueño (VAULT_OWNER, por defecto dueno) si es una acción manual suya
prioridad: 2                 # 1 alta, 2 media, 3 baja
objetivo:                    # id en vault/perfil/objetivos.md
sesion_id:                   # S-AAAAMMDD-agente-NN
opciones: []                 # obligatorio en pendiente_decision, por ejemplo [aprobar, rechazar]
requiere_nota: false
vence:                       # AAAA-MM-DD
tiempo_estimado_min:
tiempo_real_min: 0           # lo suma el agente al cerrar cada tramo
creado: AAAA-MM-DDTHH:MM:SS-03:00
actualizado: AAAA-MM-DDTHH:MM:SS-03:00
rev: 1
sesion:                      # opcional: https://claude.ai/code/... para retomarla
rama:                        # opcional
---
## Contexto
Qué hizo el agente y por qué.

## Pregunta
Solo en pendiente_decision: la pregunta concreta para el dueño.

## Bitácora
- HH:MM Creada.
