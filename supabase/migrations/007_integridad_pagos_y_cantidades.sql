alter table public.documentos
  drop constraint if exists documentos_medio_check;
alter table public.documentos
  add constraint documentos_medio_por_tipo_check check (
    (tipo = 'venta' and medio in (
      'efectivo', 'banco', 'tarjeta_debito', 'tarjeta_credito',
      'transferencia', 'nequi', 'daviplata', 'pse', 'qr', 'credito'
    ))
    or (tipo = 'compra' and medio in ('efectivo', 'banco', 'credito'))
    or (tipo = 'gasto' and medio in ('efectivo', 'banco'))
  );

create or replace function public.registrar_venta_con_recibido(
  p_negocio uuid, p_sucursal uuid, p_medio text, p_items jsonb,
  p_cliente uuid, p_clave uuid, p_recibido numeric)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  documento uuid;
  venta public.documentos;
  medio_contable text;
begin
  if not privado.es_miembro(p_negocio) then raise exception 'Sin permiso'; end if;
  if p_medio not in (
    'efectivo', 'banco', 'tarjeta_debito', 'tarjeta_credito',
    'transferencia', 'nequi', 'daviplata', 'pse', 'qr', 'credito'
  ) then
    raise exception 'Medio de pago inválido';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Las líneas de venta deben ser una lista';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception 'La venta no tiene productos';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) x
    where coalesce(nullif(x->>'cantidad', '')::numeric, 0) <= 0
       or coalesce(nullif(x->>'cantidad', '')::numeric, 0)
          <> round(coalesce(nullif(x->>'cantidad', '')::numeric, 0), 3)
  ) then
    raise exception 'Cada cantidad debe ser mayor que cero y tener máximo 3 decimales';
  end if;

  medio_contable := case
    when p_medio = 'efectivo' then 'efectivo'
    when p_medio = 'credito' then 'credito'
    else 'banco'
  end;
  documento := public.registrar_venta(
    p_negocio, p_sucursal, medio_contable, p_items, p_cliente, p_clave
  );
  select * into venta from public.documentos
  where negocio_id = p_negocio and id = documento for update;

  if venta.valor_recibido is not null then return documento; end if;
  if p_medio = 'efectivo' and (
    p_recibido is null or p_recibido < venta.total or p_recibido <> round(p_recibido, 2)
  ) then
    raise exception 'El efectivo recibido debe cubrir el total y tener máximo 2 decimales';
  end if;

  update public.documentos
  set medio = p_medio,
      valor_recibido = case when p_medio = 'efectivo' then p_recibido
                            when p_medio = 'credito' then 0
                            else venta.total end,
      cambio = case when p_medio = 'efectivo' then p_recibido - venta.total else 0 end
  where negocio_id = p_negocio and id = documento;
  return documento;
end $$;

revoke all on function public.registrar_venta(uuid, uuid, text, jsonb, uuid, uuid)
  from public, anon, authenticated;

create or replace function public.registrar_compra(
  p_negocio uuid, p_sucursal uuid, p_medio text, p_items jsonb,
  p_proveedor uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  doc uuid := gen_random_uuid();
  turno uuid;
  r record;
  p public.productos;
  base numeric := 0;
  impuesto numeric := 0;
  cantidad_existente numeric;
begin
  if not privado.es_miembro(p_negocio, array['dueno','admin']) then
    raise exception 'Sin permiso';
  end if;
  if p_medio not in ('efectivo', 'banco', 'credito') then
    raise exception 'Medio de pago inválido para una compra';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Las líneas de compra deben ser una lista';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception 'La compra no tiene productos';
  end if;
  if p_medio = 'credito' and p_proveedor is null then
    raise exception 'La compra a crédito requiere proveedor';
  end if;
  if p_proveedor is not null and not exists (
    select 1 from public.terceros
    where id = p_proveedor and negocio_id = p_negocio and tipo = 'proveedor'
  ) then
    raise exception 'Proveedor inválido';
  end if;
  if p_medio = 'efectivo' then
    turno := privado.turno_de(p_negocio, p_sucursal);
  end if;

  for r in
    select (x->>'producto_id')::uuid as id,
           (x->>'cantidad')::numeric as cantidad,
           (x->>'costo')::numeric as costo
    from jsonb_array_elements(p_items) x
  loop
    if coalesce(r.cantidad, 0) <= 0
       or r.cantidad <> round(r.cantidad, 3)
       or r.costo is null or r.costo < 0
       or r.costo <> round(r.costo, 2) then
      raise exception 'Cantidad o costo inválido (máximo 3 decimales para cantidad y 2 para costo)';
    end if;
    select * into p from public.productos
    where id = r.id and negocio_id = p_negocio for update;
    if p.id is null or not p.administra_stock then
      raise exception 'Producto no disponible para compras';
    end if;
    base := base + round(r.cantidad * r.costo, 2);
    impuesto := impuesto + round(r.cantidad * r.costo * p.iva_pct / 100, 2);
  end loop;

  insert into public.documentos (
    id, negocio_id, sucursal_id, tipo, tercero_id, turno_id,
    medio, total, iva, saldo, usuario_id
  )
  values (
    doc, p_negocio, p_sucursal, 'compra', p_proveedor, turno,
    p_medio, base + impuesto, impuesto,
    case when p_medio = 'credito' then base + impuesto else 0 end, auth.uid()
  );

  for r in
    select (x->>'producto_id')::uuid as id,
           (x->>'cantidad')::numeric as cantidad,
           (x->>'costo')::numeric as costo
    from jsonb_array_elements(p_items) x
  loop
    select coalesce(sum(cantidad), 0) into cantidad_existente
    from public.existencias
    where negocio_id = p_negocio and producto_id = r.id;
    update public.productos
    set costo_promedio =
      (cantidad_existente * costo_promedio + r.cantidad * r.costo)
      / (cantidad_existente + r.cantidad)
    where id = r.id and negocio_id = p_negocio;
    insert into public.existencias (negocio_id, sucursal_id, producto_id, cantidad)
    values (p_negocio, p_sucursal, r.id, r.cantidad)
    on conflict (sucursal_id, producto_id)
    do update set cantidad = public.existencias.cantidad + excluded.cantidad;
    insert into public.lineas (
      negocio_id, documento_id, producto_id, cantidad, valor_unitario, costo_unitario
    )
    values (p_negocio, doc, r.id, r.cantidad, r.costo, r.costo);
  end loop;

  perform privado.asentar(p_negocio, doc, 'Compra', jsonb_build_array(
    jsonb_build_array('1435', base, 0),
    jsonb_build_array('2408', impuesto, 0),
    jsonb_build_array(case p_medio when 'efectivo' then '1105' when 'banco' then '1110' else '2205' end,
      0, base + impuesto)
  ));
  return doc;
end $$;

notify pgrst, 'reload schema';
