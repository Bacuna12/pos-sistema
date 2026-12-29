alter table public.productos
  add column sku text,
  add column tipo_codigo_barras text not null default 'code128'
    check (tipo_codigo_barras in ('code128', 'ean13', 'ean8', 'upca', 'qr')),
  add column unidad text not null default 'unidad',
  add column marca text,
  add column categoria text,
  add column subcategoria text,
  add column subtipo text,
  add column administra_stock boolean not null default true,
  add column alerta_stock_color boolean not null default false,
  add column alerta_rotacion_dias integer not null default 90 check (alerta_rotacion_dias between 1 and 3650),
  add column creado_en timestamptz not null default now(),
  add column descripcion text,
  add column imagen_url text,
  add column imagen_path text,
  add column folletos jsonb not null default '[]'::jsonb
    check (jsonb_typeof(folletos) = 'array');

create unique index productos_sku_unico on public.productos (negocio_id, sku)
  where sku is not null and btrim(sku) <> '';
create index documentos_venta_sucursal on public.documentos (negocio_id, sucursal_id, fecha desc)
  where tipo = 'venta';
create index lineas_documento_producto on public.lineas (negocio_id, documento_id, producto_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pos-productos', 'pos-productos', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pos-folletos', 'pos-folletos', false, 5242880,
  array['application/pdf','text/csv','application/zip','application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "POS product images upload" on storage.objects;
create policy "POS product images upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'pos-productos'
    and privado.es_miembro(split_part(name, '/', 1)::uuid, array['dueno','admin']));
drop policy if exists "POS product images delete" on storage.objects;
create policy "POS product images delete" on storage.objects for delete to authenticated
  using (bucket_id = 'pos-productos'
    and privado.es_miembro(split_part(name, '/', 1)::uuid, array['dueno','admin']));
drop policy if exists "POS brochures read" on storage.objects;
create policy "POS brochures read" on storage.objects for select to authenticated
  using (bucket_id = 'pos-folletos'
    and privado.es_miembro(split_part(name, '/', 1)::uuid));
drop policy if exists "POS brochures upload" on storage.objects;
create policy "POS brochures upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'pos-folletos'
    and privado.es_miembro(split_part(name, '/', 1)::uuid, array['dueno','admin']));
drop policy if exists "POS brochures delete" on storage.objects;
create policy "POS brochures delete" on storage.objects for delete to authenticated
  using (bucket_id = 'pos-folletos'
    and privado.es_miembro(split_part(name, '/', 1)::uuid, array['dueno','admin']));

create or replace function public.guardar_producto_catalogo(
  p_negocio uuid, p_producto uuid, p_datos jsonb, p_sucursales uuid[])
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_codigo text;
  v_nombre text;
  v_tipo_codigo text;
  v_unidad text;
  v_folletos jsonb;
  v_encontrado boolean;
begin
  if not privado.es_miembro(p_negocio, array['dueno','admin']) then
    raise exception 'Sin permiso';
  end if;
  if p_producto is null or jsonb_typeof(p_datos) <> 'object' then
    raise exception 'Datos de producto inválidos';
  end if;

  v_codigo := nullif(btrim(p_datos->>'codigo'), '');
  v_nombre := nullif(btrim(p_datos->>'nombre'), '');
  v_tipo_codigo := coalesce(nullif(p_datos->>'tipo_codigo_barras', ''), 'code128');
  v_unidad := nullif(btrim(p_datos->>'unidad'), '');
  v_folletos := coalesce(p_datos->'folletos', '[]'::jsonb);

  if v_codigo is null or v_nombre is null or v_unidad is null then
    raise exception 'Código, nombre y unidad son obligatorios';
  end if;
  if v_tipo_codigo not in ('code128','ean13','ean8','upca','qr') then
    raise exception 'Tipo de código de barras inválido';
  end if;
  if jsonb_typeof(v_folletos) <> 'array' then
    raise exception 'La lista de folletos debe ser un arreglo';
  end if;
  if coalesce(nullif(p_datos->>'precio', '')::numeric, -1) < 0
     or coalesce(nullif(p_datos->>'iva_pct', '')::numeric, 19) not between 0 and 100
     or coalesce(nullif(p_datos->>'stock_minimo', '')::numeric, 0) < 0 then
    raise exception 'Precio, IVA o stock mínimo fuera de rango';
  end if;
  if p_sucursales is null or cardinality(p_sucursales) = 0
     or array_position(p_sucursales, null) is not null then
    raise exception 'Selecciona al menos una sucursal';
  end if;
  if (select count(distinct sucursal_id) from unnest(p_sucursales) as u(sucursal_id))
     <> cardinality(p_sucursales) then
    raise exception 'Hay sucursales duplicadas';
  end if;
  if exists (
    select 1 from unnest(p_sucursales) as u(sucursal_id)
    where not exists (select 1 from public.sucursales where id = u.sucursal_id and negocio_id = p_negocio)
  ) then
    raise exception 'Una sucursal seleccionada no pertenece al negocio';
  end if;
  if exists (select 1 from public.productos where id = p_producto and negocio_id <> p_negocio) then
    raise exception 'Producto no disponible';
  end if;
  if not coalesce((p_datos->>'administra_stock')::boolean, true)
     and exists (select 1 from public.existencias where negocio_id = p_negocio
       and producto_id = p_producto and cantidad > 0) then
    raise exception 'Retira las existencias antes de desactivar la administración de stock';
  end if;

  select exists (select 1 from public.productos where id = p_producto and negocio_id = p_negocio)
    into v_encontrado;
  if v_encontrado then
    update public.productos set
      codigo = v_codigo,
      sku = nullif(btrim(p_datos->>'sku'), ''),
      tipo_codigo_barras = v_tipo_codigo,
      nombre = v_nombre,
      unidad = v_unidad,
      marca = nullif(btrim(p_datos->>'marca'), ''),
      categoria = nullif(btrim(p_datos->>'categoria'), ''),
      subcategoria = nullif(btrim(p_datos->>'subcategoria'), ''),
      subtipo = nullif(btrim(p_datos->>'subtipo'), ''),
      precio = (p_datos->>'precio')::numeric,
      iva_pct = coalesce(nullif(p_datos->>'iva_pct', '')::numeric, 19),
      stock_minimo = coalesce(nullif(p_datos->>'stock_minimo', '')::numeric, 0),
      activo = coalesce((p_datos->>'activo')::boolean, true),
      administra_stock = coalesce((p_datos->>'administra_stock')::boolean, true),
      alerta_stock_color = coalesce((p_datos->>'alerta_stock_color')::boolean, false),
      alerta_rotacion_dias = coalesce(nullif(p_datos->>'alerta_rotacion_dias', '')::integer, 90),
      descripcion = nullif(btrim(p_datos->>'descripcion'), ''),
      imagen_url = nullif(p_datos->>'imagen_url', ''),
      imagen_path = nullif(p_datos->>'imagen_path', ''),
      folletos = v_folletos
    where id = p_producto and negocio_id = p_negocio;
  else
    insert into public.productos (
      id, negocio_id, codigo, sku, tipo_codigo_barras, nombre, unidad, marca, categoria,
      subcategoria, subtipo, precio, iva_pct, stock_minimo, activo, administra_stock,
      alerta_stock_color, alerta_rotacion_dias, descripcion, imagen_url, imagen_path, folletos)
    values (
      p_producto, p_negocio, v_codigo, nullif(btrim(p_datos->>'sku'), ''), v_tipo_codigo,
      v_nombre, v_unidad, nullif(btrim(p_datos->>'marca'), ''),
      nullif(btrim(p_datos->>'categoria'), ''), nullif(btrim(p_datos->>'subcategoria'), ''),
      nullif(btrim(p_datos->>'subtipo'), ''), (p_datos->>'precio')::numeric,
      coalesce(nullif(p_datos->>'iva_pct', '')::numeric, 19),
      coalesce(nullif(p_datos->>'stock_minimo', '')::numeric, 0),
      coalesce((p_datos->>'activo')::boolean, true),
      coalesce((p_datos->>'administra_stock')::boolean, true),
      coalesce((p_datos->>'alerta_stock_color')::boolean, false),
      coalesce(nullif(p_datos->>'alerta_rotacion_dias', '')::integer, 90),
      nullif(btrim(p_datos->>'descripcion'), ''),
      nullif(p_datos->>'imagen_url', ''), nullif(p_datos->>'imagen_path', ''), v_folletos);
  end if;

  if exists (
    select 1 from public.existencias e
    where e.negocio_id = p_negocio and e.producto_id = p_producto and e.cantidad > 0
      and not (e.sucursal_id = any(p_sucursales))
  ) then
    raise exception 'No se puede quitar una sucursal que todavía tiene existencias';
  end if;

  delete from public.existencias e
  where e.negocio_id = p_negocio and e.producto_id = p_producto and e.cantidad = 0
    and not (e.sucursal_id = any(p_sucursales));
  insert into public.existencias (negocio_id, sucursal_id, producto_id, cantidad)
  select p_negocio, u.sucursal_id, p_producto, 0 from unnest(p_sucursales) as u(sucursal_id)
  on conflict (sucursal_id, producto_id) do nothing;

  return p_producto;
end $$;
revoke all on function public.guardar_producto_catalogo(uuid, uuid, jsonb, uuid[]) from public, anon;
grant execute on function public.guardar_producto_catalogo(uuid, uuid, jsonb, uuid[]) to authenticated;

create function public.productos_ultima_venta(p_negocio uuid, p_sucursal uuid)
returns table(producto_id uuid, ultima_venta timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if not privado.es_miembro(p_negocio) then raise exception 'Sin permiso'; end if;
  if not exists (select 1 from public.sucursales where id = p_sucursal and negocio_id = p_negocio) then
    raise exception 'Sucursal inválida';
  end if;
  return query
    select l.producto_id, max(d.fecha)
    from public.lineas l
    join public.documentos d on d.negocio_id = l.negocio_id and d.id = l.documento_id
    where l.negocio_id = p_negocio and d.sucursal_id = p_sucursal and d.tipo = 'venta'
    group by l.producto_id;
end $$;

revoke all on function public.productos_ultima_venta(uuid, uuid) from public, anon;
grant execute on function public.productos_ultima_venta(uuid, uuid) to authenticated;

create or replace function public.registrar_venta(
  p_negocio uuid, p_sucursal uuid, p_medio text, p_items jsonb,
  p_cliente uuid default null, p_clave uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare doc uuid; t uuid; r record; p public.productos;
        v_total numeric := 0; v_iva numeric := 0; v_costo numeric := 0; cupo numeric; debe numeric;
begin
  if not privado.es_miembro(p_negocio) then raise exception 'Sin permiso'; end if;
  if p_clave is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_negocio::text || p_clave::text, 0));
    select id into doc from public.documentos where negocio_id = p_negocio and clave_idempotencia = p_clave;
    if doc is not null then return doc; end if;
  end if;
  if coalesce(jsonb_array_length(p_items), 0) = 0 then raise exception 'La venta no tiene productos'; end if;
  t := privado.turno_de(p_negocio, p_sucursal);

  create temp table if not exists _l (producto_id uuid, cantidad numeric, precio numeric, costo numeric) on commit drop;
  delete from pg_temp._l where true;

  for r in select (x->>'producto_id')::uuid id, sum((x->>'cantidad')::numeric) cant
             from jsonb_array_elements(p_items) x group by 1 order by 1 loop
    if r.cant is null or r.cant <= 0 then raise exception 'Cantidad inválida'; end if;
    select * into p from public.productos where id = r.id and negocio_id = p_negocio and activo for update;
    if p.id is null then raise exception 'Producto no disponible'; end if;
    if not exists (select 1 from public.existencias where sucursal_id = p_sucursal and producto_id = p.id) then
      raise exception 'Producto no disponible en esta sucursal: %', p.nombre;
    end if;
    if p.administra_stock then
      update public.existencias set cantidad = cantidad - r.cant
       where sucursal_id = p_sucursal and producto_id = p.id and cantidad >= r.cant;
      if not found then raise exception 'Stock insuficiente: %', p.nombre; end if;
      v_costo := v_costo + round(p.costo_promedio * r.cant, 2);
    end if;
    v_total := v_total + round(p.precio * r.cant, 2);
    v_iva := v_iva + round(p.precio * r.cant * p.iva_pct / (100 + p.iva_pct), 2);
    insert into pg_temp._l values (p.id, r.cant, p.precio,
      case when p.administra_stock then p.costo_promedio else 0 end);
  end loop;

  if p_medio = 'credito' then
    select cupo_credito into cupo from public.terceros
     where id = p_cliente and negocio_id = p_negocio and tipo = 'cliente' for update;
    if cupo is null then raise exception 'La venta a crédito requiere un cliente'; end if;
    select coalesce(sum(saldo), 0) into debe from public.documentos
     where negocio_id = p_negocio and tercero_id = p_cliente and tipo = 'venta';
    if debe + v_total > cupo then raise exception 'Supera el cupo de crédito'; end if;
  end if;

  insert into public.documentos (negocio_id, sucursal_id, tipo, tercero_id, turno_id, medio, total, iva, saldo, clave_idempotencia, usuario_id)
  values (p_negocio, p_sucursal, 'venta', p_cliente, t, p_medio, v_total, v_iva,
          case when p_medio = 'credito' then v_total else 0 end, p_clave, auth.uid())
  returning id into doc;
  insert into public.lineas (negocio_id, documento_id, producto_id, cantidad, valor_unitario, costo_unitario)
  select p_negocio, doc, producto_id, cantidad, precio, costo from pg_temp._l;

  perform privado.asentar(p_negocio, doc, 'Venta', jsonb_build_array(
    jsonb_build_array(case p_medio when 'efectivo' then '1105' when 'banco' then '1110' else '1305' end, v_total, 0),
    jsonb_build_array('4135', 0, v_total - v_iva),
    jsonb_build_array('2408', 0, v_iva),
    jsonb_build_array('6135', v_costo, 0),
    jsonb_build_array('1435', 0, v_costo)));
  return doc;
end $$;

create or replace function public.registrar_compra(
  p_negocio uuid, p_sucursal uuid, p_medio text, p_items jsonb, p_proveedor uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare doc uuid := gen_random_uuid(); t uuid; r record; p public.productos;
        v_base numeric := 0; v_iva numeric := 0; hay numeric;
begin
  if not privado.es_miembro(p_negocio, array['dueno','admin']) then raise exception 'Sin permiso'; end if;
  if coalesce(jsonb_array_length(p_items), 0) = 0 then raise exception 'La compra no tiene productos'; end if;
  if p_medio = 'credito' and p_proveedor is null then raise exception 'La compra a crédito requiere proveedor'; end if;
  if p_proveedor is not null and not exists (select 1 from public.terceros
       where id = p_proveedor and negocio_id = p_negocio and tipo = 'proveedor') then
    raise exception 'Proveedor inválido'; end if;
  if p_medio = 'efectivo' then t := privado.turno_de(p_negocio, p_sucursal); end if;

  for r in select (x->>'producto_id')::uuid id, (x->>'cantidad')::numeric cant, (x->>'costo')::numeric costo
             from jsonb_array_elements(p_items) x loop
    if coalesce(r.cant, 0) <= 0 or r.costo is null or r.costo < 0 then raise exception 'Cantidad o costo inválido'; end if;
    select * into p from public.productos where id = r.id and negocio_id = p_negocio for update;
    if p.id is null or not p.administra_stock then raise exception 'Producto no disponible para compras'; end if;
    v_base := v_base + round(r.cant * r.costo, 2);
    v_iva := v_iva + round(r.cant * r.costo * p.iva_pct / 100, 2);
  end loop;

  insert into public.documentos (id, negocio_id, sucursal_id, tipo, tercero_id, turno_id, medio, total, iva, saldo, usuario_id)
  values (doc, p_negocio, p_sucursal, 'compra', p_proveedor, t, p_medio, v_base + v_iva, v_iva,
          case when p_medio = 'credito' then v_base + v_iva else 0 end, auth.uid());

  for r in select (x->>'producto_id')::uuid id, (x->>'cantidad')::numeric cant, (x->>'costo')::numeric costo
             from jsonb_array_elements(p_items) x loop
    select coalesce(sum(cantidad), 0) into hay from public.existencias where negocio_id = p_negocio and producto_id = r.id;
    update public.productos set costo_promedio = (hay * costo_promedio + r.cant * r.costo) / (hay + r.cant) where id = r.id;
    insert into public.existencias values (p_negocio, p_sucursal, r.id, r.cant)
    on conflict (sucursal_id, producto_id) do update set cantidad = public.existencias.cantidad + excluded.cantidad;
    insert into public.lineas (negocio_id, documento_id, producto_id, cantidad, valor_unitario, costo_unitario)
    values (p_negocio, doc, r.id, r.cant, r.costo, r.costo);
  end loop;

  perform privado.asentar(p_negocio, doc, 'Compra', jsonb_build_array(
    jsonb_build_array('1435', v_base, 0),
    jsonb_build_array('2408', v_iva, 0),
    jsonb_build_array(case p_medio when 'efectivo' then '1105' when 'banco' then '1110' else '2205' end, 0, v_base + v_iva)));
  return doc;
end $$;
