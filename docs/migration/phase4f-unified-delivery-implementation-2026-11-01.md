# Fase 4F — implementación del publicador único aislado

**Rama:** `feature/v9-unified-sync-phase4f-20261101`  
**Estado:** código y pruebas locales; sin despliegue, sin cambio de Apps Script y sin escritura remota.

Esta continuación conserva el libro privado 4E/4F como fuente de borradores y añade, en el mismo libro, `V9_DELIVERY_OUTBOX`. No crea otro proyecto ni otro script Apps Script.

## Contrato aplicado

- Solo `PREPARED_NO_SEND` puede entrar al outbox de entrega. `WAITING_PRODUCTIVITY_NO_SEND`, horas ROP02 sin tarea y lagunas históricas nunca se transmiten ni se convierten en baja.
- La identidad es el `task_key` estable (dataset + ID original AppSheet + ordinal de tarea), no la fila física.
- La primera revisión de entrega es `1`, independiente de las revisiones de borrador 4E/4F.
- `request_id` deriva de dataset, identidad, revisión y SHA-256; se conserva para cada reintento. No se genera un UUID nuevo después de una respuesta incierta.
- El publicador procesa una sola entrega persistida por ejecución. Esto limita el radio de una confirmación HTTP ambigua y permite reconciliar antes de repetir.
- El envío permanece bloqueado salvo que se configuren **ambas** propiedades explícitas de corte en el clon. Su destino continúa fijado al sandbox aislado `biztlietuvvonigcfdwy`; no existe ruta de escritura a `jwfocqaxlckuxoklwyxs`.

## Plan de corte y rollback (no ejecutado)

1. Instalar el archivo actualizado reemplazando el publicador V9 existente del clon, sin activar triggers; ejecutar únicamente `dmV9StandalonePrepareDeliveryOutbox` y auditar sus conteos.
2. Implementar y probar la conciliación de recibos por `request_id` exclusivamente contra el sandbox. Cortar ante cualquier ACK incompleto, digest distinto, revisión salteada o ID en cuarentena.
3. Ejecutar sombra en paralelo con V8.1, sin lector ni escritor productivo V9, hasta obtener conciliación completa y aprobación formal del criterio de cierre de productividad.
4. Antes de producción: migración sidecar reversible, backup verificable de definiciones, límites de acceso, medición de carga y autorización explícita. Mantener V8.1 activo durante el período de comparación.
5. Rollback: deshabilitar el doble opt-in V9, conservar el ledger/recibos para auditoría y continuar V8.1. No se borran filas, no se reescriben ROP05 y no se apagan sincronizadores heredados.
