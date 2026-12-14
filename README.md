# Empaque Rimonim — Supabase + Vercel

## Salida y conciliación de pallets

Aplicar `20261214180000_dispatch_balance.sql` después de `20261208120000_flow_logic_fixes.sql` y antes de publicar el cliente. La migración valida las nuevas salidas al confirmar en el servidor, incluidas las que se sincronizan después de trabajar sin conexión. Conserva los despachos históricos.

En Producción, «Descarte por jornada» sugiere el primer día sin cobertura. Un administrador o supervisor debe cargar el porcentaje real vigente para cada período. Ante una diferencia, revisar productor, variedad, fechas, kilos y vuelcos pendientes de sincronización. Después de conciliar, reintentar la salida. El alta de pallets y la carga del transporte pueden continuar mientras tanto.

El estado interno `despachado` del pallet indica carga física. Producción recibe solo la confirmación de salida de su transporte. Sin confirmación verificable, el cliente evita mostrar «Enviado».

## Lotes de origen de los pallets

La migración `20261020182827_pallet_origin_traceability.sql` incorpora porcentajes
de descarte por fecha y un snapshot consistente del balance de la empresa.
Administrador y Supervisor configuran el porcentaje desde Producción; las
revisiones se agregan al historial sin borrar las anteriores. Se aplica el valor
vigente para el día del vuelco en San Juan; sin configuración no se inventa un
porcentaje ni se bloquea el palletizado.

`fifoTraceability.mjs` calcula la asignación estimada FIFO por productor y
variedad. Fresco y fruta para arilos consumen un mismo saldo aprovechable,
descontando una sola vez la merma. Los eventos se ordenan por la hora real de
vuelco, no por su sincronización. Vuelcos posteriores al pallet no justifican su
origen. Un escaneo sincronizado tarde recalcula la proyección; los faltantes se
muestran como pendientes. No se presentan como vínculos físicos exactos ni se
atribuyen cajas o BINs individuales a un pallet.

El origen calculado es una proyección consultable en Producción y Trazabilidad,
en ambos sentidos y por despacho; no reescribe registros operativos ni congela
asignaciones históricas. Ajustar el descarte o sincronizar eventos anteriores
puede cambiar la estimación. La caché identifica usuario, empresa y fecha de
consulta, y siempre se muestra provisional sin conexión. El RPC permite a
Producción leer únicamente los datos de origen necesarios para su balance y
mantiene la restricción de acceso a otras estaciones. Crear un pallet no depende
del RPC, ni de que haya señal, kilos disponibles o descarte configurado.
Las apps anteriores continúan funcionando y necesitan actualizarse para ver
este balance automático.

Verificar con `node scripts/check-traceability.mjs` y
`node scripts/check-pallet-origins.mjs` (incluidos en `check:app`).

## Correcciones de lógica del flujo (dic-2026)

Aplicar `20261208120000_flow_logic_fixes.sql` antes de desplegar el frontend.

- **Origen por BIN:** el balance de Producción asigna cada vuelco según el
  productor y la variedad de su BIN. Un consolidado que mezcla productores ya no
  deja kilos sin asignar. Un lote retenido después de volcar conserva el origen
  de la fruta ya procesada.
- **Hora real:** la cola offline envía `x-empaco-occurred-at` con la hora en que
  se registró la operación en el dispositivo. El servidor la usa para cosecha,
  consolidado, pesado, playa, vuelco, prefrío, cámaras y salida del despacho,
  nunca en el futuro, nunca más de 7 días atrás y nunca antes de la etapa anterior
  del lote. Las apps anteriores siguen enviando sin cabecera y usan la hora del
  servidor.
- **Retención por calidad:** Administrador y Supervisor retienen o liberan lotes
  y pallets desde su ficha, con causa (Catálogos → Causas de retención) y
  observaciones. Queda historial en el registro y un `QualityHold` por operación.
  Un lote volcado completo o un pallet cargado en un despacho no se retienen.

Verificar con `node scripts/check-flow-logic-fixes.mjs` (incluido en `check:app`).

React/Vite frontend on Vercel; Supabase Auth and Postgres for users and operational records. Base44 is no longer used at runtime.

## Setup

1. Create a Supabase project. Apply every file in `supabase/migrations/` in filename order. Later migrations add the atomic operational functions and current permissions.
2. In Supabase Auth, configure the Site URL to the production Vercel URL and the redirect URLs used by invitations and password recovery. Keep public email signups disabled and configure an email sender for invitations and password recovery.
3. Create the first administrator through the Supabase Auth dashboard, then set `role='admin'` on their row in `public.profiles`. After that, administrators invite users from **Usuarios y roles** inside the app and assign their roles there. Public self-registration is unavailable.
4. In Vercel, import this GitHub repo as a Vite project. Configure `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and server-only `SUPABASE_SERVICE_ROLE_KEY`. Set `APP_URL` to the production origin for invitation links. Redeploy after adding variables.
5. For local development, copy `example.env` to `.env.local`, fill the first two variables, run `npm install` and `npm run dev`. The invitation endpoint runs only on Vercel or `vercel dev`.

**Never put the service role key in a `VITE_` variable, commit it, or expose it to the browser.**

## Migrating data

Export all Base44 entities as JSON arrays keyed by entity name, for example:

```json
{"ReceiptLot":[{"id":"old-id","created_date":"2026-03-24T10:00:00Z"}],"Pallet":[]}
```

Use `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` locally, then run `npm run import-data -- /path/to/export.json`. The script preserves old IDs, dates, and relationships; it upserts in batches so it can resume. Never commit exports containing operational or personal data. User passwords cannot be exported or migrated: invite users anew and assign their roles. Check record counts and traceability before stopping Base44.

The standalone app uses one `records` JSONB table and a `profiles` table. Row-level security enforces write access by job role. An import via service role bypasses RLS and must run only from a trusted machine. The frontend compatibility module retains the `base44` variable name for existing screens; it talks only to Supabase.

## Empresas y espacios de trabajo

Aplicar `20261005140713_multi_company_isolation.sql` antes de desplegar el nuevo frontend. Conserva todos los registros y usuarios existentes en **Rimonim**. `companies` identifica empresas y `company_memberships` define el rol por empresa; `profiles.role` queda como compatibilidad de Rimonim. Una cuenta puede pertenecer a varias empresas con roles distintos.

Todas las operaciones usan el encabezado `x-empaco-company`, validado contra membresías activas en el servidor. La política RLS restrictiva impide leer o escribir registros de otra empresa, incluso por RPC. Los clientes antiguos sin encabezado solo acceden a Rimonim si pertenecen a ella. Los identificadores de registros siguen siendo globales; romaneos y códigos de pallets son únicos por empresa. Los disparadores privilegiados verifican empresa y referencias.

Solo el titular identificado de Empaco (`jonatan@rimonim.com.ar`, si existe al migrar) se incorpora a la administración de plataforma. Los administradores de Rimonim no reciben ese privilegio. En **Espacio de trabajo**, el titular crea empresas vacías y recibe una membresía explícita como administrador para configurarlas. `created_by` registra quién creó cada espacio. Cada administrador invita usuarios o incorpora cuentas existentes únicamente a su empresa; no cambia sus permisos en otras. Los catálogos, ubicaciones y registros operativos se configuran dentro de cada espacio. Esta versión conserva las estaciones operativas actuales; no incluye un constructor de flujos arbitrarios ni facturación de suscripciones.

El selector cambia de empresa mediante recarga completa y conserva la elección por pestaña. Los snapshots y comandos offline usan usuario + empresa; los pendientes de Rimonim se migran una sola vez sin borrarlos. Cambiar de empresa requiere conexión y no sincroniza pendientes de otro espacio. Las nuevas empresas imprimen su nombre y QR con empresa incorporada; los QR de Rimonim mantienen compatibilidad con apps instaladas. Un ingreso manual busca solamente en la empresa actual.

El importador exige `COMPANY_SLUG`; nunca ejecutar una importación sin identificar el cliente. Verificar con `npm run check:companies`, `npm run check:app` y `npm run check:cold-storage`. Los cambios de interfaz nativa requieren nuevos paquetes iOS/Android, separados del despliegue web. La página comercial permanece desactivada hasta nueva autorización.

## Perfil Solo lectura

El rol `consulta` permite consultar las secciones operativas, Stock Insumos,
catálogos, dashboard y trazabilidad de su empresa, incluyendo fichas e impresión.
No accede a Usuarios ni a Espacio de trabajo. Solo un administrador de la empresa
puede asignarlo o invitar una cuenta con este perfil desde Usuarios y roles.
Aplicar `20261020154351_read_only_company_role.sql` antes del frontend.
Los permisos de escritura del servidor excluyen este rol; la interfaz oculta
acciones de modificación y la cola offline rechaza comandos nuevos antes de
guardarlos. Los datos de consulta previamente descargados siguen disponibles
offline. `check-read-only.mjs` verifica aislamiento, RPCs, asignación y bloqueo
de operaciones locales. Las apps instaladas requieren actualizar su versión
para mostrar las secciones y controles correspondientes al nuevo perfil.

## Perfiles por estación

Aplicar `20261020162802_station_operator_permissions.sql` antes del frontend.
Usuarios y roles ofrece Cosecha, Consolidado de Lote, Pesado de Lote, Recepción
Playa Empaque, Vuelco, Producción, Prefrío, Cámaras, Despachos y Stock Insumos.
Cada operador entra directamente a su estación; no tiene Dashboard,
Trazabilidad general, Catálogos, Usuarios ni otras estaciones. Los catálogos de
selección y las referencias de fruta necesarias se leen desde la propia estación.
Administrador y Supervisor conservan su alcance; Solo lectura sigue separado.
Los perfiles antiguos Recepción, Frío y Calidad quedan sin acceso operativo y
no se ofrecen en nuevas invitaciones: un administrador debe elegir una estación.
No se reasigna ninguna cuenta automáticamente.

Los operadores registran avances, no correcciones: consolidar/agregar BIN/cerrar,
pesar por primera vez, recibir, volcar, crear pallets, ingresar/retirar de frío,
iniciar/finalizar prefrío, completar cargas, cargar pallets y confirmar despacho.
No pueden retirar BINs del consolidado, modificar pallets, cambiar posiciones o
distribuciones, eliminar, reabrir ni revertir comprobantes. En despacho pueden
completar datos vacíos al confirmar la salida, sin sustituir datos ya registrados.
Stock Insumos permite ingresos, devoluciones, roturas y traslados con nuevos
comprobantes; configuración, inventario inicial, ajustes y reversión quedan a
cargo de responsables con permisos de gestión.

El servidor rechaza lecturas completas y escrituras REST directas para operadores.
`station_records` entrega solo entidades/campos permitidos (incluyendo respuestas
de comandos), sin pesos ni historiales posteriores en Consolidado. Las funciones
validadas usan `empaco_station_executor`, rol NOLOGIN/NOBYPASSRLS que hereda
las políticas de authenticated y mantiene el aislamiento por empresa. Sus
implementaciones privadas no son ejecutables por clientes. Los permisos se
validan también al repetir comandos offline. Las listas descargadas se limitan
al perfil y se invalidan al cambiar rol o versión de permisos; nunca se eliminan
comandos pendientes. Una revocación requiere reconexión para actualizar el
perfil guardado en un dispositivo sin señal.

`check-station-permissions.mjs` comprueba la matriz de estaciones, escritura
directa y APIs rechazadas, el flujo completo Cosecha→Despachos con perfiles
distintos, remitos y aislamiento. Las apps instaladas necesitan una nueva versión.

## Operational checks before switching traffic

- Test login, invitation, password reset, Google OAuth if enabled, and permissions for every role.
- Test receipt → bins → dumping → production → pallet → tunnel → cold room → shipment and traceability with realistic data.
- Compare counts and IDs from the Base44 export to Supabase. Back up Supabase and keep Base44 available until the new system is verified.

### Historial de Pesado de Lote

Pesado conserva la tabla de pendientes y agrega **Lotes pesados** con todos los
registros que tienen `weighed_at`, aunque su estado ya sea recibido o volcado.
Se ordenan por fecha de pesado descendente; la búsqueda recorre todo el historial
por código, transportista, productor y variedad. La tabla muestra 50 filas por
página sin limitar la cantidad total. Usa los mismos datos y proyecciones offline
que el flujo operativo, identificando pendientes/conflictos sin presentarlos como
confirmados. Permite consultar/imprimir la ficha y conserva las correcciones
administrativas existentes. `check-weighed-lots.mjs` forma parte de `check:app`.

## QR workflow and operational dashboard

New records use workflow version 3: Cosecha registers individual BINs; Consolidado de Lote associates them and captures transport; Pesado records gross/tare and prorates net weight; Recepción Playa Empaque confirms arrival; Vuelco scans each BIN and atomically deducts its weight. Legacy lots preserve their existing balances and compatible workflows.

The dashboard shows activity for the selected dates in Argentina time and all current backlog, regardless of receipt date. Producer and variety apply throughout; origin/cuadro applies to BINs because pallets do not carry that field. Stage averages use completed intervals ending within the period, weighted per BIN or pallet. Multiple completed stays in the same cold station are summed per pallet within the selected period. Pending waits are separate from completed averages. Missing or backward dates do not become estimated durations.

Shipment loading and departure are distinct. Apply `20260930191411_dashboard_pallet_dispatch_timing.sql` before publishing: it stamps the transition to enviado on the server and records one departure event per loaded pallet in the same transaction. Retrying or editing metadata preserves the timestamp. Reopening clears the current departure but retains the event history; reconfirming records the corrected shipment. Previously sent shipments have no invented departure dates.

Dashboard delay limits are optional hours saved in a Catalog record of type dashboard_limits, shared across users. Only administrators and supervisors can edit them. The dashboard refreshes automatically every minute while visible, on focus and after queue changes. Pending local commands are explicitly identified and do not contribute to confirmed totals or averages.

Validation: `npm run lint`, `npm run typecheck`, `npm run build`, `node scripts/check-dashboard-metrics.mjs`, and existing workflow/queue checks. Execute `scripts/check-dashboard-departure.sql` to validate departure timestamps, replay behavior, corrections and permissions; synthetic data is rolled back. Installed native apps require a separate new build.

### Planos y posiciones de frío

En Prefrío y Cámaras se elige primero la distribución. Los túneles tienen 18 posiciones (dos filas de nueve); las cámaras admiten cinco cargas (20 + 20 + 20 + 20 + **21**, total 101) o cuatro cargas de 21 (total 84). La numeración respeta los planos físicos. Las cargas son sectores de almacenamiento y no representan despachos.

El servidor asigna la primera posición libre por número en la carga seleccionada. «Editar posición» permite confirmar otra posición libre. No se puede cambiar la distribución con posiciones asignadas. Los pallets históricos quedan pendientes de ubicar: el operador confirma su ubicación real y no se inventa una fecha de ingreso.

Se puede iniciar un túnel con al menos un pallet, sin completarlo. Desde el inicio hasta el fin del ciclo no se puede agregar, retirar ni cambiar posiciones, incluso desde otro dispositivo o mediante las APIs anteriores. Todos los miembros conservan el mismo inicio y fin. Finalizar cambia el estado a `prefrio_finalizado` pero **conserva la ubicación y su ocupación** hasta confirmar la salida o escanear el pallet en una cámara. Ese traslado directo confirma ambas ubicaciones en una sola transacción.

Se muestran por separado la espera antes del prefrío y el prefrío efectivo. En cámara, cada pallet tiene su propio tiempo desde el ingreso; cada carga conserva el ingreso del primer pallet, su primera fecha de completado y su inicio (automático al completarse o manual si está incompleta). La carga termina cuando sale su último pallet. El historial conserva los miembros y tiempos aunque cambie la ocupación.

Sin conexión, los movimientos se guardan con un UUID y se muestran pendientes; no reservan una posición confirmada. Al reconectar, el servidor valida la asignación original y la versión del plano, asigna una posición libre y evita duplicados. Los cambios de distribución y de ciclo requieren conexión. Los conflictos permanecen en revisión en el indicador de sincronización. El inicio de un ciclo se deshabilita si este dispositivo tiene movimientos pendientes en ese túnel.

Verificaciones de regresión: `npm run check:cold-storage`, `node scripts/check-offline-queue.mjs` y `node scripts/check-dashboard-metrics.mjs`. La primera ejecuta la migración en PostgreSQL aislado (PGlite) con políticas de acceso y comprueba además el almacenamiento IndexedDB real, sin utilizar registros productivos.

### Revisión funcional del 2 de octubre de 2026

Se verificaron cosecha → consolidado → pesado → playa → vuelco, pallets → prefrío → cámaras → despachos, trazabilidad, roles, sincronización y pantallas de celular. `npm run check:app` ejecuta los casos de regresión y una instalación completa desde cero; `npm run check:cold-storage` comprueba las posiciones y bloqueos con todas las protecciones actuales.

Correcciones: avisos operativos visibles; invitaciones compatibles con el origen de iOS y Android; QR de consulta generados sin conexión; búsquedas normalizadas y con datos actualizados; trazabilidad que no une registros sin una corrida explícita; listas de pallets y cargas completas; errores de consulta y catálogos visibles; perfiles en caché conservados ante una pérdida de señal sin ocultar sesiones realmente rechazadas. El precargado sin conexión incluye las cargas físicas (`StorageBatch`).

Postgres asigna los romaneos mediante un contador anual privado y bloquea números/QR repetidos. Conserva los números históricos. Al editar el peso o los bultos de un pallet cargado, actualiza los totales de la carga en la misma transacción, también con el rol Producción. Para corregir un pallet enviado se reabre primero el despacho. Los pallets con movimientos o asociados a despachos no se pueden borrar; tampoco se permite reducir capacidad ni cambiar producto de una carga con pallets.

La trazabilidad de origen de los pallets creados manualmente sigue sin estar confirmada cuando no tienen una corrida vinculada: la pantalla lo indica y no inventa lotes. La revisión de permisos no habilita cuentas pendientes; el rol `user` se identifica como «Sin acceso» para reflejar la autorización que realmente aplica el servidor.

### Cargas flexibles en cámaras

Aplicar `20261002162159_flexible_chamber_loads.sql`. Las cargas 1–4 conservan su numeración y admiten 20 o 21 pallets. La quinta se habilita sin reemplazar el plano ocupado; el total es 101. Sus posiciones disponibles son 21 menos la cantidad de posiciones 21 ocupadas en las primeras cuatro: 20+20+21+21 deja 19; 4×21 deja 17. El servidor rechaza ocupar una posición 21 si invade posiciones ocupadas de la quinta.

Las primeras cuatro pueden marcarse completas con 20 o 21; la quinta con su cantidad real. Una carga completa requiere reapertura explícita para agregar pallets. Reabrir conserva el inicio del tiempo y registra la información anterior en el evento. Los traslados y salidas siguen habilitados; los túneles mantienen sus reglas de bloqueo durante el prefrío.
# Private commercial website review

### Offline operativo (9 de octubre de 2026)

Build 21: la cola conserva el UUID de una edición de pallet hasta guardar el
despacho relacionado; una salida conserva el UUID hasta guardar los pallets
enviados. Un corte después del commit se reintenta sin repetir la operación.
`check-sync-snapshots.mjs` verifica el reinicio entre confirmación y lectura.
Los refrescos automáticos de Dashboard, Producción, Despachos, Vuelco y Frío
agrupan avisos durante 150 ms, evitan solaparse y se pausan con la pantalla oculta.
Al volver se consulta de nuevo. `check-operational-refresh.mjs` verifica 60
clientes simulados; no es una prueba de capacidad del servidor productivo.
Las listas históricas todavía se descargan completas: siguen pendientes la
paginación/filtros en servidor y una prueba de carga con usuarios reales.


Build 20: los totales locales de Despachos se recalculan con los pallets
proyectados al cargar, retirar o editar peso/bultos sin conexión. La carga se
identifica como pendiente; `listConfirmed` conserva los totales del servidor.
Si falta un pallet en el caché, se indica que faltan datos en vez de mostrar una
suma parcial. `check:offline` verifica estos casos y los reintentos idempotentes.

Revisión del 12/10: la proyección de carga/retiro actualiza el estado de la carga
en orden, sin presentar una salida local como confirmada. Una salida pendiente
bloquea cambios posteriores. El dashboard usa `listConfirmed`, preservando la
versión del servidor de registros editados offline. `check:offline` incluye la
consulta confirmada y la regresión de salida con el estado calculado antes de
reconectar. Build 19 publica pruebas internas; la automatización externa queda
pendiente del permiso de Apple que rechazó la asignación al grupo con 403.

Pallets y despachos guardan altas, ediciones y salida en IndexedDB antes de
enviarlas. Los pendientes permanecen separados por usuario y empresa. El servidor
valida permisos, campos originales y reglas operativas en una transacción;
reintentar el mismo UUID no repite la operación. Un cambio concurrente se conserva
para revisión, sin sobreescribirlo automáticamente. Los romaneos oficiales se
numeran al sincronizar; no se imprimen romaneos ni packing lists pendientes.
La salida offline se muestra pendiente y no cuenta como despacho confirmado.
Las altas conservan la fecha local de elaboración; los tiempos de confirmación
de salida siguen siendo los del servidor. Reabrir un despacho enviado y los
bloqueos de ciclo de prefrío siguen requiriendo conexión.

La sesión nativa recupera únicamente la identidad local previamente validada ante
un error transitorio de red, incluso con Wi-Fi sin internet y el token vencido;
un rechazo real de credenciales no habilita ese fallback. Aplicar la migración
`20261009134143_offline_pallet_shipment_commands.sql` antes del frontend y
ejecutar `npm run check:offline`. Las apps instaladas requieren una nueva versión.

The selected design is available only through `/web-privada`, with a separate
login session and server-verified email allowlist. Only
`jonatan@rimonim.com.ar` can authorize/revoke reviewers. Operational administrator
roles do not grant this access. New reviewer invitations create an Auth account
without any company membership; existing accounts keep their current permissions.
The HTML is stored compressed in `private_web_design`, with direct client access
revoked and RLS enabled. It is not bundled in public frontend assets. The latest
source is the uploaded `empaco-web-editable(1).zip` (October 5, 2026).
Demo submissions and purchase buttons are illustrative in this private review.
Run `node scripts/check-private-web.mjs` to verify access boundaries.

### Correcciones administrativas de cosecha

Aplicar `20261016153359_admin_harvest_corrections.sql` antes de publicar el frontend.
La última columna de las tablas de Cosecha, Consolidado de Lote, Pesado y Playa
muestra **Editar** solo al rol administrador de la empresa. El RPC vuelve a
validar ese rol y RLS mantiene el aislamiento. Estas correcciones requieren
conexión y que el dispositivo no tenga operaciones pendientes.

Se pueden corregir datos de cosecha del bin, transportista/notas del lote y
bruto/tara del pesaje. Los resúmenes del lote y los pesos de sus bines se actualizan
en la misma transacción. No se editan identificadores ni estados manualmente.
Los pesajes existentes se administran desde **Editar → Pesaje** en Consolidado.
Eliminar un bin exige que esté libre o en un consolidado abierto. Eliminar un
lote sin pesaje libera sus bines de cosecha, sin borrarlos. Eliminar un pesaje
antes de recepción devuelve el lote a pendientes de pesado. No se permiten
correcciones con vuelcos realizados ni eliminar pesajes ya recibidos en playa.
Cada corrección conserva actor, datos previos e identificador idempotente en
`empaque_private.harvest_corrections`. Las versiones concurrentes se rechazan
para no sobrescribir cambios de otro usuario. Verificar con
`node scripts/check-admin-harvest.mjs` (también incluido en `check:app`).

### Dashboard: tiempos y productividad

El dashboard separa **Tiempos de proceso** y **Productividad**, con filtros
compartidos y selector de sección en celular. En escritorio se ven ambas.
Los promedios usan etapas terminadas en el período; al tocar una etapa se
muestran sus unidades medidas y pendientes actuales. El prefrío efectivo usa
los ciclos confirmados, separado de la permanencia total en túnel.

Productividad usa pallets confirmados y no anulados, fechados por creación,
para kg, pallets, bultos, gráfico diario y tabla por productor/variedad/categoría.
Los kg cosechados usan la fecha declarada de cosecha y el peso asignado al bin;
se informa cuántos todavía no tienen peso. Volcado y despacho usan sus eventos
confirmados. Stock y ocupación incluyen todos los días; el filtro Cuadro afecta
solo a bines y la ocupación física total siempre incluye todos los productores.
No se presenta un rendimiento porcentual ni kg/hora sin vínculos y horas reales.
`check-dashboard-metrics.mjs` comprueba períodos, pesos faltantes, producción,
stock, ciclos repetidos y exclusión de registros locales pendientes.

### Stock Insumos

Aplicar `20261016164332_supply_stock_and_pallet_consumption.sql` antes de desplegar.
La nueva pestaña `/stock-insumos` usa icono Boxes y permite consulta a los roles
operativos; administradores y supervisores gestionan insumos, depósitos,
remitos y reglas. No se inicializa inventario ficticio. Configurar insumos y
unidades, depósitos, stock inicial/ingresos y después reglas por producto/envase
(con categoría, marca y calibre opcionales). Las reglas más específicas tienen
prioridad; coincidencias ambiguas se rechazan. Cada depósito decide si bloquea
faltantes (por defecto) o permite saldo negativo alertado.

Entradas, stock inicial, devoluciones, roturas, ajustes de diferencia y traslados
se registran con comprobantes. Ingresos exigen proveedor y remito únicos por
empresa; demás movimientos exigen motivo. Las correcciones generan reversión y
conservan originales. Fotos JPG/PNG/WebP o PDF (hasta 3 × 10 MB) se guardan en
`supply-remitos`, bucket privado y rutas por empresa, con enlaces de 2 minutos.
El historial usa paginación estable de 100 movimientos; cada remito se consulta
completo independientemente de la página, y la exportación incluye la vista
cargada. Todos los saldos se mantienen junto con el ledger en una transacción.

Un trigger privado de alcance limitado integra cualquier alta/edición/borrado
permitido de Pallet con su consumo. Producción no obtiene permisos para editar
stock. Cada pallet guarda su receta/version y materiales netos: una edición
240→214 devuelve 26 cajas si la regla usa una caja por bulto. Cambios solo de
peso o ubicación no consumen otra vez; eliminar un pallet permitido revierte
su consumo. Cambiar el armado elige la nueva regla, revirtiendo diferencias.
Las reglas editadas no recalculan pallets anteriores. Pallets ya existentes e
importaciones de servicio no reciben consumos retroactivos. Nuevos pallets sin
regla quedan visibles como pendientes de regla: una vez configurada se aplica
explícitamente desde Stock Insumos, con idempotencia y control de faltantes.

La generación offline de pallets sigue en la cola existente: el pallet y su
consumo se confirman juntos al sincronizar; un faltante queda en revisión para
reintentar tras corregir stock. Stock/remitos/reglas requieren conexión para
escrituras. Consultas previamente guardadas se pueden ver offline, indicando
fecha de consulta y pendientes; no se presentan reservas locales como stock
confirmado. La caché está separada por usuario/empresa y filtro. Los adjuntos
requieren conexión para abrir enlaces privados.

Verificar con `node scripts/check-supply-stock.mjs` (incluido en `check:app`),
`check:offline`, `check:companies`, `check:cold-storage`, lint, typecheck y build.
