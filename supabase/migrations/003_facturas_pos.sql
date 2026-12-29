alter table public.lineas
  add column if not exists producto_nombre text,
  add column if not exists producto_codigo text,
  add column if not exists producto_unidad text,
  add column if not exists iva_pct numeric(5,2) check (iva_pct between 0 and 100),
  add column if not exists stock_controlado boolean;

alter table public.documentos
  add column if not exists valor_recibido numeric(14,2) check (valor_recibido >= 0),
  add column if not exists cambio numeric(14,2) check (cambio >= 0);

update public.lineas l
set producto_nombre = p.nombre,
    producto_codigo = p.codigo,
    producto_unidad = p.unidad,
    iva_pct = p.iva_pct,
    stock_controlado = p.administra_stock
from public.productos p
where p.negocio_id = l.negocio_id and p.id = l.producto_id
  and (l.producto_nombre is null or l.producto_codigo is null or l.producto_unidad is null
       or l.iva_pct is null or l.stock_controlado is null);

alter table public.lineas
  alter column producto_nombre set not null,
  alter column producto_codigo set not null,
  alter column producto_unidad set not null,
  alter column iva_pct set not null,
  alter column stock_controlado set not null;

create or replace function privado.capturar_producto_linea() returns trigger
language plpgsql set search_path = '' as $$
declare p public.productos;
begin
  if new.producto_nombre is null or new.producto_codigo is null or new.producto_unidad is null
     or new.iva_pct is null or new.stock_controlado is null then
    select * into p from public.productos
    where negocio_id = new.negocio_id and id = new.producto_id;
    if p.id is null then raise exception 'Producto de línea no disponible'; end if;
    new.producto_nombre := coalesce(new.producto_nombre, p.nombre);
    new.producto_codigo := coalesce(new.producto_codigo, p.codigo);
    new.producto_unidad := coalesce(new.producto_unidad, p.unidad);
    new.iva_pct := coalesce(new.iva_pct, p.iva_pct);
    new.stock_controlado := coalesce(new.stock_controlado, p.administra_stock);
  end if;
  return new;
end $$;

drop trigger if exists capturar_producto_linea on public.lineas;
create trigger capturar_producto_linea
before insert on public.lineas
for each row execute function privado.capturar_producto_linea();

create table if not exists public.facturas_auditoria (
  id bigint generated always as identity primary key,
  negocio_id uuid not null,
  documento_id uuid not null,
  usuario_id uuid not null references auth.users,
  motivo text not null check (length(btrim(motivo)) >= 5),
  fecha timestamptz not null default now(),
  antes jsonb not null,
  despues jsonb not null,
  foreign key (negocio_id, documento_id) references public.documentos (negocio_id, id)
);
create index if not exists facturas_auditoria_documento on public.facturas_auditoria
  (negocio_id, documento_id, fecha desc);
alter table public.facturas_auditoria enable row level security;
revoke all on public.facturas_auditoria from anon, authenticated;
grant select on public.facturas_auditoria to authenticated;
drop policy if exists leer_auditoria_facturas on public.facturas_auditoria;
create policy leer_auditoria_facturas on public.facturas_auditoria for select to authenticated
  using (privado.es_miembro(negocio_id, array['dueno','admin']));

create or replace function public.crear_cliente_rapido(
  p_negocio uuid, p_nombre text, p_documento text default null, p_telefono text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare cliente uuid;
begin
  if not privado.es_miembro(p_negocio) then raise exception 'Sin permiso'; end if;
  if nullif(btrim(p_nombre), '') is null then raise exception 'El nombre del cliente es obligatorio'; end if;
  if nullif(btrim(p_documento), '') is not null and exists (
    select 1 from public.terceros
    where negocio_id = p_negocio and tipo = 'cliente'
      and lower(btrim(documento)) = lower(btrim(p_documento))
  ) then
    raise exception 'Ya existe un cliente con ese documento';
  end if;
  insert into public.terceros (negocio_id, tipo, nombre, documento, telefono, cupo_credito)
  values (p_negocio, 'cliente', btrim(p_nombre), nullif(btrim(p_documento), ''),
          nullif(btrim(p_telefono), ''), 0)
  returning id into cliente;
  return cliente;
end $$;

revoke all on function public.crear_cliente_rapido(uuid, text, text, text) from public, anon;
grant execute on function public.crear_cliente_rapido(uuid, text, text, text) to authenticated;

create or replace function public.registrar_venta_con_recibido(
  p_negocio uuid, p_sucursal uuid, p_medio text, p_items jsonb,
  p_cliente uuid, p_clave uuid, p_recibido numeric)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  documento uuid;
  venta public.documentos;
begin
  if not privado.es_miembro(p_negocio) then raise exception 'Sin permiso'; end if;
  documento := public.registrar_venta(p_negocio, p_sucursal, p_medio, p_items, p_cliente, p_clave);
  select * into venta from public.documentos
  where negocio_id = p_negocio and id = documento for update;
  if venta.valor_recibido is not null then return documento; end if;
  if venta.medio = 'efectivo' then
    if p_recibido is null or p_recibido < venta.total or p_recibido <> round(p_recibido, 2) then
      raise exception 'El efectivo recibido debe cubrir el total y tener máximo 2 decimales';
    end if;
    update public.documentos set valor_recibido = p_recibido, cambio = p_recibido - venta.total
    where negocio_id = p_negocio and id = documento;
  elsif venta.medio = 'banco' then
    update public.documentos set valor_recibido = venta.total, cambio = 0
    where negocio_id = p_negocio and id = documento;
  else
    update public.documentos set valor_recibido = 0, cambio = 0
    where negocio_id = p_negocio and id = documento;
  end if;
  return documento;
end $$;

revoke all on function public.registrar_venta_con_recibido(uuid, uuid, text, jsonb, uuid, uuid, numeric) from public, anon;
grant execute on function public.registrar_venta_con_recibido(uuid, uuid, text, jsonb, uuid, uuid, numeric) to authenticated;

drop function if exists public.editar_venta(uuid, uuid, text, jsonb, text);
create or replace function public.editar_venta(
  p_documento uuid, p_cliente uuid, p_medio text, p_items jsonb, p_motivo text, p_recibido numeric)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  d public.documentos;
  d_despues public.documentos;
  t public.turnos_caja;
  p public.productos;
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
    select * into p from public.productos
    where id = r.id and negocio_id = d.negocio_id;
    if p.id is null then raise exception 'Producto no disponible'; end if;
    if not p.activo and not exists (
      select 1 from public.lineas where documento_id = d.id and producto_id = p.id
    ) then
      raise exception 'No se puede agregar un producto inactivo';
    end if;
    if not exists (
      select 1 from public.existencias where negocio_id = d.negocio_id
        and sucursal_id = d.sucursal_id and producto_id = p.id
    ) then
      raise exception 'Producto no asignado a la sucursal: %', p.nombre;
    end if;

    if exists (select 1 from public.lineas where negocio_id = d.negocio_id and documento_id = d.id and producto_id = p.id) then
      select costo_unitario, iva_pct, producto_nombre, producto_codigo, producto_unidad
        into v_costo_unitario, v_iva_pct_producto, v_nombre_producto, v_codigo_producto, v_unidad_producto
      from public.lineas
      where documento_id = d.id and producto_id = p.id limit 1;
    else
      v_costo_unitario := p.costo_promedio;
      v_iva_pct_producto := p.iva_pct;
      v_nombre_producto := p.nombre;
      v_codigo_producto := p.codigo;
      v_unidad_producto := p.unidad;
    end if;
    insert into pg_temp._editar_lineas_venta
      (producto_id, cantidad, precio, costo, iva_pct, nombre, codigo, unidad, stock_controlado)
    values (p.id, r.cantidad, r.precio, v_costo_unitario, v_iva_pct_producto, v_nombre_producto,
      v_codigo_producto, v_unidad_producto, p.administra_stock);

    v_total := v_total + round(r.precio * r.cantidad, 2);
    v_iva := v_iva + round(r.precio * r.cantidad * v_iva_pct_producto / (100 + v_iva_pct_producto), 2);
    if p.administra_stock then v_costo := v_costo + round(v_costo_unitario * r.cantidad, 2); end if;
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

revoke all on function public.editar_venta(uuid, uuid, text, jsonb, text, numeric) from public, anon;
grant execute on function public.editar_venta(uuid, uuid, text, jsonb, text, numeric) to authenticated;

notify pgrst, 'reload schema';
