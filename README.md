# TUPOS

POS multi-negocio con contabilidad por partida doble (Supabase + React + Cloudflare).

## Puesta en marcha
1. Aplicar en orden todos los archivos de `supabase/migrations/`: `001_pos_base.sql`, `002_catalogo_producto.sql`, `003_facturas_pos.sql`, `004_configuracion.sql`, `005_logo_negocio.sql`, `006_medios_pago_colombia.sql`, `007_integridad_pagos_y_cantidades.sql`, `008_correcciones_revision.sql`, `009_suscripciones_plataforma.sql` y `010_corregir_trigger_suscripcion.sql`.
2. En `web/`: copiar `.env.example` a `.env`, llenar la URL y la clave publicable (nunca la `service_role`).
3. `npm install && npm run dev`

La migración `002_catalogo_producto.sql` amplía los datos del catálogo y configura los buckets de Storage para imágenes públicas y folletos privados. Para una base de datos que ya ejecutó la migración 001, aplica únicamente la 002 en el SQL Editor de Supabase: copia y ejecuta el contenido completo del archivo, no su ruta.

La migración `003_facturas_pos.sql` habilita el alta rápida de clientes desde el POS, conserva los datos de producto y el efectivo recibido/cambio en cada comprobante, y agrega edición auditada de ventas para dueños y administradores. Para una base de datos que ya ejecutó las migraciones 001 y 002, aplica la 003 completa en el SQL Editor de Supabase. Después de aplicar migraciones posteriores, no vuelvas a ejecutar la 003: puede sobrescribir funciones actualizadas; crea y aplica una nueva migración numerada. Si el POS aún indica que no encuentra una función, ejecuta `NOTIFY pgrst, 'reload schema';` en el SQL Editor y comprueba que la migración correspondiente se aplicó sin errores. Los comprobantes impresos son internos y no reemplazan una factura electrónica DIAN.

La migración `004_configuracion.sql` agrega datos y preferencias del negocio, administración de sucursales e invitaciones seguras al equipo. Aplícala después de la 003 desde el SQL Editor de Supabase. Las invitaciones no envían correo automáticamente: la persona invitada debe registrarse o iniciar sesión con el correo indicado; la aplicación acepta la invitación cuando ese correo está confirmado.

La migración `005_logo_negocio.sql` habilita la carga y eliminación del logo del negocio en los comprobantes. Aplícala después de la 004; admite PNG, JPG y WebP de hasta 2 MB.

La migración `006_medios_pago_colombia.sql` habilita en el POS pagos con tarjeta débito/crédito, transferencia, Nequi, DaviPlata, PSE y código QR; los registra en la cuenta bancaria y conserva el medio exacto en el comprobante. Aplícala después de las migraciones anteriores. Al cobrar, el sistema abre el comprobante y lanza el diálogo de impresión.

La migración `007_integridad_pagos_y_cantidades.sql` amplía los medios permitidos según tipo de documento, evita el uso accidental de ventas sin registrar el pago recibido y rechaza cantidades o costos con más decimales de los que admite el inventario. Para una base existente que ya ejecutó hasta la 006, aplica únicamente la 007 completa.

La migración `008_correcciones_revision.sql` corrige la edición de ventas, evita que una invitación pendiente bloquee a quien ya tiene negocio, valida el efectivo contado al cerrar caja y permite borrar imágenes reemplazadas. Para una base que ya ejecutó hasta la 007, aplica únicamente la 008.

La migración `009_suscripciones_plataforma.sql` crea el plan Básico (COP $50.000 al mes), los límites de sucursales, usuarios y productos, y una prueba de 7 días para negocios existentes y nuevos. Los pagos y renovaciones se registran manualmente desde el panel de administración de plataforma. Las cuentas vencidas o suspendidas conservan lectura y pueden cerrar una caja abierta, pero no iniciar operaciones ni modificar datos.

La migración `010_corregir_trigger_suscripcion.sql` evita que el control de suscripción lea columnas de cierre de caja al escribir en otras tablas.

Después de aplicar la 009, registra al administrador inicial desde el SQL Editor de Supabase con el correo de una cuenta ya creada en Auth; sustituye el marcador y no guardes el correo personal en este repositorio:

```sql
do $$
declare usuario_admin uuid;
begin
  select id into usuario_admin from auth.users
  where lower(email) = lower('CORREO_DEL_ADMINISTRADOR');
  if usuario_admin is null then
    raise exception 'No se encontró esa cuenta en Supabase Auth';
  end if;
  insert into public.administradores_plataforma (usuario_id)
  values (usuario_admin) on conflict (usuario_id) do nothing;
end $$;
```

## Cloudflare
Conectar este repositorio en Workers: directorio raíz `web`, compilación `npm run build`,
despliegue `npx wrangler deploy`, y definir las dos variables `VITE_*` como variables de compilación.
En **Settings > Build > Previews Base**, configura también la raíz `web`, la compilación `npm run build`
y el comando de vista previa `npx wrangler preview`.

Los Workers Builds de Cloudflare se ejecutan al recibir un commit en la rama de producción. Después de cambiar la configuración o las variables de compilación, confirma un nuevo commit para iniciar el despliegue.

## Pendiente
Usuarios y sucursales adicionales, traslados, anulaciones y devoluciones, inventario inicial y ajustes,
base de caja y aportes en contabilidad, estados financieros, costos ocultos al cajero, facturación DIAN.
