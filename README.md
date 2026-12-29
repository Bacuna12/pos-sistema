# pos-sistema

POS multi-negocio con contabilidad por partida doble (Supabase + React + Cloudflare).

## Puesta en marcha
1. Aplicar `supabase/migrations/001_pos_base.sql` en el proyecto de Supabase.
2. En `web/`: copiar `.env.example` a `.env`, llenar la URL y la clave publicable (nunca la `service_role`).
3. `npm install && npm run dev`

## Cloudflare
Conectar este repositorio en Workers: directorio raíz `web`, compilación `npm run build`,
despliegue `npx wrangler deploy`, y definir las dos variables `VITE_*` como variables de compilación.

## Pendiente
Usuarios y sucursales adicionales, traslados, anulaciones y devoluciones, inventario inicial y ajustes,
base de caja y aportes en contabilidad, estados financieros, costos ocultos al cajero, facturación DIAN.
