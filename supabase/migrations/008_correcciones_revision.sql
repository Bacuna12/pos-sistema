-- Correcciones de la revisión: edición de ventas, invitaciones, cierre de caja y archivos.

-- Editar venta fallaba siempre: la variable p chocaba con el alias p de las consultas
create or replace function public.editar_venta_base(
  p_documento uuid, p_cliente uuid, p_medio text, p_items jsonb, p_motivo text, p_recibido numeric)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  d public.documentos;
  d_despues public.documentos;
  t public.turnos_caja;
  prod public.productos;
  v_fecha_asiento timestamptz;
  r record;
  v_total numeric := 0;
  v_iva numeric := 0;
  v_costo numeric := 0;
  v_abonos numeric := 0;
  v_cupo numeric;
  v_debe numeric;
  v_costo_unitario numeric;
  v_iva_pct_producto numeric;
  v_nombre_producto text;
  v_codigo_producto text;
  v_unidad_producto text;
  v_esperado numeric;
  v_ids integer;
  v_ids_unicos integer;
  v_lineas_antes jsonb;
  v_abonos_antes jsonb;
  v_lineas_despues jsonb;
  v_abonos_despues jsonb;
begin
  select * into d from public.documentos where id = p_documento for update;
  if d.id is null or d.tipo <> 'venta'
     or not privado.es_miembro(d.negocio_id, array['dueno','admin']) then
    raise exception 'Factura no disponible o sin permiso';
  end if;
  if nullif(btrim(p_motivo), '') is null or length(btrim(p_motivo)) < 5 then
    raise exception 'Explica el motivo del cambio (mínimo 5 caracteres)';
  end if;
  if p_medio not in ('efectivo','banco','credito') then raise exception 'Medio de pago inválido'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'Las líneas de la factura son inválidas'; end if;
  if jsonb_array_length(p_items) = 0 then raise exception 'La factura debe tener al menos un producto'; end if;

  select count(*)::integer, count(distinct (x->>'producto_id')::uuid)::integer
    into v_ids, v_ids_unicos
  from jsonb_array_elements(p_items) x;
  if v_ids <> v_ids_unicos then raise exception 'No repitas productos; consolida sus cantidades'; end if;

  select coalesce(sum(valor), 0) into v_abonos
  from public.abonos where negocio_id = d.negocio_id and documento_id = d.id;
  if v_abonos > 0 and (p_medio is distinct from d.medio or p_cliente is distinct from d.tercero_id) then
    raise exception 'No puedes cambiar cliente o medio de pago después de registrar abonos';
  end if;
  if p_medio = 'credito' and p_cliente is null then
    raise exception 'Una venta a crédito requiere un cliente';
  end if;
  if p_cliente is not null and not exists (
    select 1 from public.terceros
    where id = p_cliente and negocio_id = d.negocio_id and tipo = 'cliente'
  ) then
    raise exception 'Cliente inválido';
  end if;

  perform p.id
  from public.productos p
  where p.negocio_id = d.negocio_id
    and p.id in (
      select l.producto_id from public.lineas l where l.negocio_id = d.negocio_id and l.documento_id = d.id
      union
      select (x->>'producto_id')::uuid from jsonb_array_elements(p_items) x
    )
  order by p.id
  for update;

  if exists (
    select 1 from public.lineas l
    join public.productos p on p.negocio_id = l.negocio_id and p.id = l.producto_id
    where l.negocio_id = d.negocio_id and l.documento_id = d.id
      and p.administra_stock is distinct from l.stock_controlado
  ) then
    raise exception 'No se puede editar: cambió la configuración de inventario de un producto';
  end if;

  create temp table _editar_lineas_venta (
    producto_id uuid primary key,
    cantidad numeric,
    precio numeric,
    costo numeric,
    iva_pct numeric,
    nombre text,
    codigo text,
    unidad text,
    stock_controlado boolean
  ) on commit drop;

  for r in
    select (x->>'producto_id')::uuid id,
           (x->>'cantidad')::numeric cantidad,
           (x->>'precio')::numeric precio
    from jsonb_array_elements(p_items) x
    order by (x->>'producto_id')::uuid
  loop
    if r.cantidad is null or r.cantidad <= 0 or r.cantidad <> round(r.cantidad, 3)
       or r.precio is null or r.precio < 0 or r.precio <> round(r.precio, 2) then
      raise exception 'Cantidad o precio inválido (usa hasta 3 decimales para cantidad y 2 para precio)';
    end if;
    select * into prod from public.productos
    where id = r.id and negocio_id = d.negocio_id;
    if prod.id is null then raise exception 'Producto no disponible'; end if;
    if not prod.activo and not exists (
      select 1 from public.lineas where documento_id = d.id and producto_id = prod.id
    ) then
      raise exception 'No se puede agregar un producto inactivo';
    end if;
    if not exists (
      select 1 from public.existencias where negocio_id = d.negocio_id
        and sucursal_id = d.sucursal_id and producto_id = prod.id
    ) then
      raise exception 'Producto no asignado a la sucursal: %', prod.nombre;
    end if;

    if exists (select 1 from public.lineas where negocio_id = d.negocio_id and documento_id = d.id and producto_id = prod.id) then
      select costo_unitario, iva_pct, producto_nombre, producto_codigo, producto_unidad
        into v_costo_unitario, v_iva_pct_producto, v_nombre_producto, v_codigo_producto, v_unidad_producto
      from public.lineas
      where documento_id = d.id and producto_id = prod.id limit 1;
    else
      v_costo_unitario := prod.costo_promedio;
      v_iva_pct_producto := prod.iva_pct;
      v_nombre_producto := prod.nombre;
      v_codigo_producto := prod.codigo;
      v_unidad_producto := prod.unidad;
    end if;
    insert into pg_temp._editar_lineas_venta
      (producto_id, cantidad, precio, costo, iva_pct, nombre, codigo, unidad, stock_controlado)
    values (prod.id, r.cantidad, r.precio, v_costo_unitario, v_iva_pct_producto, v_nombre_producto,
      v_codigo_producto, v_unidad_producto, prod.administra_stock);

    v_total := v_total + round(r.precio * r.cantidad, 2);
    v_iva := v_iva + round(r.precio * r.cantidad * v_iva_pct_producto / (100 + v_iva_pct_producto), 2);
    if prod.administra_stock then v_costo := v_costo + round(v_costo_unitario * r.cantidad, 2); end if;
  end loop;

  if v_total <= 0 then raise exception 'El total de la factura debe ser mayor que cero'; end if;
  if v_abonos > v_total then
    raise exception 'El total nuevo no puede ser menor que los abonos ya recibidos';
  end if;
  if p_medio = 'efectivo' and (p_recibido is null or p_recibido < v_total or p_recibido <> round(p_recibido, 2)) then
    raise exception 'El efectivo recibido debe cubrir el nuevo total y tener máximo 2 decimales';
  end if;
  if p_medio = 'credito' then
    select cupo_credito into v_cupo from public.terceros
    where id = p_cliente and negocio_id = d.negocio_id and tipo = 'cliente' for update;
    select coalesce(sum(saldo), 0) into v_debe
    from public.documentos
    where negocio_id = d.negocio_id and tercero_id = p_cliente and tipo = 'venta' and id <> d.id;
    if v_debe + v_total - v_abonos > v_cupo then raise exception 'Supera el cupo de crédito'; end if;
  end if;

  select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]'::jsonb) into v_lineas_antes
  from public.lineas l where l.negocio_id = d.negocio_id and l.documento_id = d.id;
  select coalesce(jsonb_agg(to_jsonb(a) order by a.id), '[]'::jsonb) into v_abonos_antes
  from public.abonos a where a.negocio_id = d.negocio_id and a.documento_id = d.id;

  for r in
    select producto_id, cantidad from public.lineas
    where negocio_id = d.negocio_id and documento_id = d.id and stock_controlado
    order by producto_id
  loop
    insert into public.existencias (negocio_id, sucursal_id, producto_id, cantidad)
    values (d.negocio_id, d.sucursal_id, r.producto_id, 0)
    on conflict (sucursal_id, producto_id) do nothing;
    update public.existencias set cantidad = cantidad + r.cantidad
    where negocio_id = d.negocio_id and sucursal_id = d.sucursal_id and producto_id = r.producto_id;
  end loop;

  for r in
    select producto_id, cantidad from pg_temp._editar_lineas_venta
    where stock_controlado order by producto_id
  loop
    update public.existencias set cantidad = cantidad - r.cantidad
    where negocio_id = d.negocio_id and sucursal_id = d.sucursal_id
      and producto_id = r.producto_id and cantidad >= r.cantidad;
    if not found then raise exception 'Stock insuficiente al corregir la factura'; end if;
  end loop;

  update public.documentos set
    tercero_id = p_cliente,
    medio = p_medio,
    total = v_total,
    iva = v_iva,
    saldo = case when p_medio = 'credito' then v_total - v_abonos else 0 end,
    valor_recibido = case p_medio when 'efectivo' then p_recibido when 'banco' then v_total else 0 end,
    cambio = case when p_medio = 'efectivo' then p_recibido - v_total else 0 end
  where id = d.id and negocio_id = d.negocio_id;

  select min(fecha) into v_fecha_asiento from public.asientos
  where negocio_id = d.negocio_id and documento_id = d.id and concepto = 'Venta';

  delete from public.partidas p
  using public.asientos a
  where a.negocio_id = d.negocio_id and a.documento_id = d.id and a.concepto = 'Venta'
    and p.negocio_id = a.negocio_id and p.asiento_id = a.id;
  delete from public.asientos
  where negocio_id = d.negocio_id and documento_id = d.id and concepto = 'Venta';
  delete from public.lineas where negocio_id = d.negocio_id and documento_id = d.id;
  insert into public.lineas (
    negocio_id, documento_id, producto_id, cantidad, valor_unitario, costo_unitario,
    producto_nombre, producto_codigo, producto_unidad, iva_pct, stock_controlado)
  select d.negocio_id, d.id, producto_id, cantidad, precio, costo,
    nombre, codigo, unidad, iva_pct, stock_controlado
  from pg_temp._editar_lineas_venta;

  perform privado.asentar(d.negocio_id, d.id, 'Venta', jsonb_build_array(
    jsonb_build_array(case p_medio when 'efectivo' then '1105' when 'banco' then '1110' else '1305' end, v_total, 0),
    jsonb_build_array('4135', 0, v_total - v_iva),
    jsonb_build_array('2408', 0, v_iva),
    jsonb_build_array('6135', v_costo, 0),
    jsonb_build_array('1435', 0, v_costo)));
  -- La corrección conserva la fecha contable de la venta original
  update public.asientos set fecha = coalesce(v_fecha_asiento, d.fecha)
  where negocio_id = d.negocio_id and documento_id = d.id and concepto = 'Venta';

  if d.turno_id is not null then
    select * into t from public.turnos_caja where id = d.turno_id for update;
    if t.id is not null and t.cerrado_en is not null then
      select t.base
        + coalesce((select sum(case when tipo = 'venta' then total else -total end)
                      from public.documentos where turno_id = t.id and medio = 'efectivo'), 0)
        + coalesce((select sum(case when x.tipo = 'venta' then a.valor else -a.valor end)
                      from public.abonos a join public.documentos x on x.id = a.documento_id
                     where a.turno_id = t.id and a.medio = 'efectivo'), 0)
        into v_esperado;
      update public.turnos_caja set esperado = v_esperado where id = t.id;
    end if;
  end if;

  select * into d_despues from public.documentos where id = d.id;
  select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]'::jsonb) into v_lineas_despues
  from public.lineas l where l.negocio_id = d.negocio_id and l.documento_id = d.id;
  select coalesce(jsonb_agg(to_jsonb(a) order by a.id), '[]'::jsonb) into v_abonos_despues
  from public.abonos a where a.negocio_id = d.negocio_id and a.documento_id = d.id;
  insert into public.facturas_auditoria (negocio_id, documento_id, usuario_id, motivo, antes, despues)
  values (d.negocio_id, d.id, auth.uid(), btrim(p_motivo),
    jsonb_build_object('documento', to_jsonb(d), 'lineas', v_lineas_antes, 'abonos', v_abonos_antes),
    jsonb_build_object('documento', to_jsonb(d_despues), 'lineas', v_lineas_despues, 'abonos', v_abonos_despues));

  return d.id;
end $$;

create or replace function public.aceptar_invitacion_pendiente()
returns uuid language plpgsql security definer set search_path = '' as $$
declare correo text; confirmado timestamptz; negocio uuid; rol_miembro text;
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  -- Quien ya pertenece a un negocio entra normal, aunque tenga una invitación pendiente
  if exists (select 1 from public.miembros m where m.usuario_id = auth.uid()) then return null; end if;
  select lower(u.email), u.email_confirmed_at into correo, confirmado
    from auth.users u where u.id = auth.uid();
  if correo is null then raise exception 'La cuenta no tiene un correo electrónico'; end if;
  select i.negocio_id, i.rol into negocio, rol_miembro
    from public.invitaciones_miembros i where i.email = correo and i.aceptada_en is null
    for update;
  if negocio is null then return null; end if;
  if confirmado is null then raise exception 'Confirma tu correo antes de aceptar la invitación'; end if;
  insert into public.miembros (negocio_id, usuario_id, rol) values (negocio, auth.uid(), rol_miembro);
  update public.invitaciones_miembros set aceptada_en = now()
    where email = correo and aceptada_en is null;
  return negocio;
end $$;

create or replace function public.cerrar_caja(p_turno uuid, p_contado numeric) returns numeric
language plpgsql security definer set search_path = '' as $$
declare t public.turnos_caja; e numeric;
begin
  if p_contado is null or p_contado < 0 then raise exception 'Indica el efectivo contado (cero o más)'; end if;
  select * into t from public.turnos_caja where id = p_turno and cerrado_en is null for update;
  if t.id is null or not privado.es_miembro(t.negocio_id)
     or (t.usuario_id <> auth.uid() and not privado.es_miembro(t.negocio_id, array['dueno','admin'])) then
    raise exception 'Turno no disponible';
  end if;
  select t.base
    + coalesce((select sum(case when tipo = 'venta' then total else -total end)
                  from public.documentos where turno_id = t.id and medio = 'efectivo'), 0)
    + coalesce((select sum(case when d.tipo = 'venta' then a.valor else -a.valor end)
                  from public.abonos a join public.documentos d on d.id = a.documento_id
                 where a.turno_id = t.id and a.medio = 'efectivo'), 0)
    into e;
  update public.turnos_caja set cerrado_en = now(), contado = p_contado, esperado = e where id = t.id;
  return p_contado - e;  -- sobrante (+) o faltante (-)
end $$;

-- Storage exige permiso de lectura para poder borrar; sin esto las imágenes viejas nunca se eliminan
drop policy if exists "POS product images read" on storage.objects;
create policy "POS product images read" on storage.objects for select to authenticated
  using (bucket_id = 'pos-productos'
    and privado.es_miembro(split_part(name, '/', 1)::uuid, array['dueno','admin']));
drop policy if exists "POS business logos read" on storage.objects;
create policy "POS business logos read" on storage.objects for select to authenticated
  using (bucket_id = 'pos-logos'
    and privado.es_miembro(split_part(name, '/', 1)::uuid, array['dueno','admin']));

-- Windows envía los ZIP con este tipo
update storage.buckets set allowed_mime_types = array_append(allowed_mime_types, 'application/x-zip-compressed')
where id = 'pos-folletos' and not ('application/x-zip-compressed' = any(allowed_mime_types));

notify pgrst, 'reload schema';
