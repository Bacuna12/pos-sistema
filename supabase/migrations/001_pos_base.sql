-- POS genérico multi-negocio con contabilidad por partida doble (Colombia / PUC)

create schema if not exists privado;
revoke all on schema privado from public;
grant usage on schema privado to authenticated;

-- ========== Negocios, usuarios y sucursales ==========
create table public.negocios (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (btrim(nombre) <> ''),
  nit text,
  creado_en timestamptz not null default now()
);

create table public.sucursales (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.negocios,
  nombre text not null,
  unique (negocio_id, id)
);

create table public.miembros (
  negocio_id uuid not null references public.negocios,
  usuario_id uuid not null references auth.users,
  rol text not null check (rol in ('dueno','admin','cajero')),
  primary key (negocio_id, usuario_id)
);
create index on public.miembros (usuario_id);

create function privado.es_miembro(n uuid, roles text[] default array['dueno','admin','cajero'])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.miembros
    where negocio_id = n and usuario_id = auth.uid() and rol = any(roles));
$$;

-- ========== Catálogo, terceros e inventario ==========
create table public.productos (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.negocios,
  codigo text not null,
  nombre text not null,
  precio numeric(14,2) not null check (precio >= 0),           -- incluye IVA
  iva_pct numeric(5,2) not null default 19 check (iva_pct between 0 and 100),
  costo_promedio numeric(14,4) not null default 0,             -- sin IVA
  stock_minimo numeric(14,3) not null default 0,
  activo boolean not null default true,
  unique (negocio_id, codigo),
  unique (negocio_id, id)
);

create table public.terceros (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.negocios,
  tipo text not null check (tipo in ('cliente','proveedor')),
  nombre text not null,
  documento text,
  telefono text,
  cupo_credito numeric(14,2) not null default 0 check (cupo_credito >= 0),
  unique (negocio_id, id)
);

create table public.existencias (
  negocio_id uuid not null,
  sucursal_id uuid not null,
  producto_id uuid not null,
  cantidad numeric(14,3) not null default 0 check (cantidad >= 0),
  primary key (sucursal_id, producto_id),
  foreign key (negocio_id, sucursal_id) references public.sucursales (negocio_id, id),
  foreign key (negocio_id, producto_id) references public.productos (negocio_id, id)
);
create index on public.existencias (negocio_id, producto_id);

-- ========== Documentos ==========
create table public.turnos_caja (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null,
  sucursal_id uuid not null,
  usuario_id uuid not null references auth.users,
  base numeric(14,2) not null check (base >= 0),
  abierto_en timestamptz not null default now(),
  cerrado_en timestamptz,
  contado numeric(14,2),
  esperado numeric(14,2),
  foreign key (negocio_id, sucursal_id) references public.sucursales (negocio_id, id)
);
create unique index un_turno_abierto on public.turnos_caja (sucursal_id, usuario_id) where cerrado_en is null;
create index on public.turnos_caja (negocio_id, abierto_en);

-- Venta, compra o gasto. saldo > 0 = cartera por cobrar o cuenta por pagar.
create table public.documentos (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null,
  sucursal_id uuid not null,
  tipo text not null check (tipo in ('venta','compra','gasto')),
  tercero_id uuid,
  turno_id uuid references public.turnos_caja,
  medio text not null check (medio in ('efectivo','banco','credito')),
  total numeric(14,2) not null check (total > 0),
  iva numeric(14,2) not null default 0,
  saldo numeric(14,2) not null default 0 check (saldo >= 0),
  detalle text,
  clave_idempotencia uuid,
  usuario_id uuid not null references auth.users,
  fecha timestamptz not null default now(),
  unique (negocio_id, id),
  unique (negocio_id, clave_idempotencia),
  foreign key (negocio_id, sucursal_id) references public.sucursales (negocio_id, id),
  foreign key (negocio_id, tercero_id) references public.terceros (negocio_id, id)
);
create index on public.documentos (negocio_id, tipo, fecha);
create index on public.documentos (negocio_id, tercero_id) where saldo > 0;
create index on public.documentos (turno_id);

create table public.lineas (
  id bigint generated always as identity primary key,
  negocio_id uuid not null,
  documento_id uuid not null,
  producto_id uuid not null,
  cantidad numeric(14,3) not null check (cantidad > 0),
  valor_unitario numeric(14,2) not null check (valor_unitario >= 0),
  costo_unitario numeric(14,4) not null,
  foreign key (negocio_id, documento_id) references public.documentos (negocio_id, id),
  foreign key (negocio_id, producto_id) references public.productos (negocio_id, id)
);
create index on public.lineas (negocio_id, documento_id);
create index on public.lineas (negocio_id, producto_id);

create table public.abonos (
  id bigint generated always as identity primary key,
  negocio_id uuid not null,
  documento_id uuid not null,
  turno_id uuid references public.turnos_caja,
  medio text not null check (medio in ('efectivo','banco')),
  valor numeric(14,2) not null check (valor > 0),
  usuario_id uuid not null references auth.users,
  fecha timestamptz not null default now(),
  foreign key (negocio_id, documento_id) references public.documentos (negocio_id, id)
);
create index on public.abonos (negocio_id, documento_id);
create index on public.abonos (turno_id);

-- ========== Contabilidad ==========
create table public.cuentas (
  negocio_id uuid not null references public.negocios,
  codigo text not null,
  nombre text not null,
  primary key (negocio_id, codigo)
);

create table public.asientos (
  id bigint generated always as identity primary key,
  negocio_id uuid not null references public.negocios,
  documento_id uuid,
  concepto text not null,
  fecha timestamptz not null default now(),
  unique (negocio_id, id),
  foreign key (negocio_id, documento_id) references public.documentos (negocio_id, id)
);
create index on public.asientos (negocio_id, fecha);

create table public.partidas (
  id bigint generated always as identity primary key,
  negocio_id uuid not null,
  asiento_id bigint not null,
  cuenta text not null,
  debito numeric(14,2) not null default 0 check (debito >= 0),
  credito numeric(14,2) not null default 0 check (credito >= 0),
  check ((debito > 0) <> (credito > 0)),
  foreign key (negocio_id, asiento_id) references public.asientos (negocio_id, id),
  foreign key (negocio_id, cuenta) references public.cuentas (negocio_id, codigo)
);
create index on public.partidas (negocio_id, cuenta);
create index on public.partidas (asiento_id);

-- Ningún asiento puede quedar descuadrado
create function privado.validar_cuadre() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select sum(debito) - sum(credito) from public.partidas where asiento_id = new.asiento_id) <> 0 then
    raise exception 'Asiento % descuadrado', new.asiento_id;
  end if;
  return null;
end $$;
create constraint trigger cuadre after insert or update on public.partidas
  deferrable initially deferred for each row execute function privado.validar_cuadre();

-- p: [["cuenta", debito, credito], ...]  (las líneas en cero se ignoran)
create function privado.asentar(n uuid, doc uuid, concepto text, p jsonb) returns void
language plpgsql set search_path = '' as $$
declare a bigint;
begin
  insert into public.asientos (negocio_id, documento_id, concepto) values (n, doc, concepto) returning id into a;
  insert into public.partidas (negocio_id, asiento_id, cuenta, debito, credito)
  select n, a, x->>0, (x->>1)::numeric, (x->>2)::numeric
  from jsonb_array_elements(p) x
  where (x->>1)::numeric <> 0 or (x->>2)::numeric <> 0;
end $$;

create function privado.turno_de(n uuid, s uuid) returns uuid
language plpgsql set search_path = '' as $$
declare t uuid;
begin
  select id into t from public.turnos_caja
   where negocio_id = n and sucursal_id = s and usuario_id = auth.uid() and cerrado_en is null
   for update;
  if t is null then raise exception 'Debes abrir la caja primero'; end if;
  return t;
end $$;

-- ========== Operaciones (única forma de escribir documentos) ==========
create function public.crear_negocio(p_nombre text, p_nit text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare n uuid;
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  insert into public.negocios (nombre, nit) values (p_nombre, p_nit) returning id into n;
  insert into public.miembros values (n, auth.uid(), 'dueno');
  insert into public.sucursales (negocio_id, nombre) values (n, 'Principal');
  insert into public.cuentas (negocio_id, codigo, nombre)
  select n, c.codigo, c.nombre from (values
    ('1105','Caja'), ('1110','Bancos'), ('1305','Clientes'), ('1435','Mercancías'),
    ('2205','Proveedores'), ('2408','IVA por pagar'), ('3115','Aportes del propietario'),
    ('4135','Ventas'), ('5195','Gastos diversos'), ('6135','Costo de ventas')
  ) c(codigo, nombre);
  return n;
end $$;

create function public.abrir_caja(p_negocio uuid, p_sucursal uuid, p_base numeric) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
  if not privado.es_miembro(p_negocio) then raise exception 'Sin permiso'; end if;
  insert into public.turnos_caja (negocio_id, sucursal_id, usuario_id, base)
  values (p_negocio, p_sucursal, auth.uid(), p_base) returning id into t;
  return t;
end $$;

create function public.cerrar_caja(p_turno uuid, p_contado numeric) returns numeric
language plpgsql security definer set search_path = '' as $$
declare t public.turnos_caja; e numeric;
begin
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

-- p_items: [{"producto_id": "...", "cantidad": 2}]
create function public.registrar_venta(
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
    update public.existencias set cantidad = cantidad - r.cant
     where sucursal_id = p_sucursal and producto_id = p.id and cantidad >= r.cant;
    if not found then raise exception 'Stock insuficiente: %', p.nombre; end if;
    v_total := v_total + round(p.precio * r.cant, 2);
    v_iva   := v_iva + round(p.precio * r.cant * p.iva_pct / (100 + p.iva_pct), 2);
    v_costo := v_costo + round(p.costo_promedio * r.cant, 2);
    insert into pg_temp._l values (p.id, r.cant, p.precio, p.costo_promedio);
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

-- p_items: [{"producto_id": "...", "cantidad": 10, "costo": 5000}]  costo unitario SIN IVA
create function public.registrar_compra(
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
    if p.id is null then raise exception 'Producto no disponible'; end if;
    v_base := v_base + round(r.cant * r.costo, 2);
    v_iva  := v_iva + round(r.cant * r.costo * p.iva_pct / 100, 2);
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

create function public.registrar_gasto(p_negocio uuid, p_sucursal uuid, p_medio text, p_valor numeric, p_detalle text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare doc uuid; t uuid;
begin
  if not privado.es_miembro(p_negocio, array['dueno','admin']) then raise exception 'Sin permiso'; end if;
  if p_medio not in ('efectivo','banco') then raise exception 'Medio inválido'; end if;
  if p_medio = 'efectivo' then t := privado.turno_de(p_negocio, p_sucursal); end if;
  insert into public.documentos (negocio_id, sucursal_id, tipo, turno_id, medio, total, detalle, usuario_id)
  values (p_negocio, p_sucursal, 'gasto', t, p_medio, p_valor, p_detalle, auth.uid()) returning id into doc;
  perform privado.asentar(p_negocio, doc, 'Gasto: ' || coalesce(p_detalle, ''), jsonb_build_array(
    jsonb_build_array('5195', p_valor, 0),
    jsonb_build_array(case p_medio when 'efectivo' then '1105' else '1110' end, 0, p_valor)));
  return doc;
end $$;

-- Cobro a clientes o pago a proveedores
create function public.registrar_abono(p_documento uuid, p_medio text, p_valor numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.documentos; t uuid; cta text;
begin
  select * into d from public.documentos where id = p_documento for update;
  if d.id is null or not privado.es_miembro(d.negocio_id,
       case when d.tipo = 'venta' then array['dueno','admin','cajero'] else array['dueno','admin'] end) then
    raise exception 'Sin permiso'; end if;
  if p_valor is null or round(p_valor, 2) <= 0 or p_valor > d.saldo then raise exception 'Valor de abono inválido'; end if;
  if p_medio = 'efectivo' then t := privado.turno_de(d.negocio_id, d.sucursal_id); end if;
  insert into public.abonos (negocio_id, documento_id, turno_id, medio, valor, usuario_id)
  values (d.negocio_id, d.id, t, p_medio, p_valor, auth.uid());
  update public.documentos set saldo = saldo - round(p_valor, 2) where id = d.id;
  cta := case p_medio when 'efectivo' then '1105' else '1110' end;
  perform privado.asentar(d.negocio_id, d.id, 'Abono', case when d.tipo = 'venta'
    then jsonb_build_array(jsonb_build_array(cta, p_valor, 0), jsonb_build_array('1305', 0, p_valor))
    else jsonb_build_array(jsonb_build_array('2205', p_valor, 0), jsonb_build_array(cta, 0, p_valor)) end);
end $$;

-- ========== Reportes ==========
create view public.balance_comprobacion with (security_invoker = true) as
  select c.negocio_id, c.codigo, c.nombre,
         coalesce(sum(p.debito), 0) debitos, coalesce(sum(p.credito), 0) creditos,
         coalesce(sum(p.debito - p.credito), 0) saldo
  from public.cuentas c
  left join public.partidas p on p.negocio_id = c.negocio_id and p.cuenta = c.codigo
  group by c.negocio_id, c.codigo, c.nombre;

-- ========== Seguridad ==========
do $$
declare t text;
begin
  foreach t in array array['negocios','sucursales','miembros','productos','terceros','existencias',
      'turnos_caja','documentos','lineas','abonos','cuentas','asientos','partidas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
revoke all on public.balance_comprobacion from anon, authenticated;
grant select on public.balance_comprobacion to authenticated;

create policy leer on public.negocios for select to authenticated using (privado.es_miembro(id));
create policy leer on public.sucursales for select to authenticated using (privado.es_miembro(negocio_id));
create policy leer on public.miembros for select to authenticated
  using (usuario_id = (select auth.uid()) or privado.es_miembro(negocio_id, array['dueno','admin']));
create policy leer on public.productos for select to authenticated using (privado.es_miembro(negocio_id));
create policy leer on public.terceros for select to authenticated using (privado.es_miembro(negocio_id));
create policy leer on public.existencias for select to authenticated using (privado.es_miembro(negocio_id));
create policy leer on public.turnos_caja for select to authenticated using (privado.es_miembro(negocio_id));
create policy leer on public.documentos for select to authenticated using (privado.es_miembro(negocio_id));
create policy leer on public.lineas for select to authenticated using (privado.es_miembro(negocio_id));
create policy leer on public.abonos for select to authenticated using (privado.es_miembro(negocio_id));
create policy leer on public.cuentas for select to authenticated using (privado.es_miembro(negocio_id, array['dueno','admin']));
create policy leer on public.asientos for select to authenticated using (privado.es_miembro(negocio_id, array['dueno','admin']));
create policy leer on public.partidas for select to authenticated using (privado.es_miembro(negocio_id, array['dueno','admin']));

-- Catálogo y terceros se editan directamente (el costo solo cambia con compras)
grant insert (negocio_id, codigo, nombre, precio, iva_pct, stock_minimo, activo),
      update (codigo, nombre, precio, iva_pct, stock_minimo, activo) on public.productos to authenticated;
create policy crear on public.productos for insert to authenticated with check (privado.es_miembro(negocio_id, array['dueno','admin']));
create policy editar on public.productos for update to authenticated
  using (privado.es_miembro(negocio_id, array['dueno','admin'])) with check (privado.es_miembro(negocio_id, array['dueno','admin']));
grant insert (negocio_id, tipo, nombre, documento, telefono, cupo_credito),
      update (nombre, documento, telefono, cupo_credito) on public.terceros to authenticated;
create policy crear on public.terceros for insert to authenticated with check (privado.es_miembro(negocio_id, array['dueno','admin']));
create policy editar on public.terceros for update to authenticated
  using (privado.es_miembro(negocio_id, array['dueno','admin'])) with check (privado.es_miembro(negocio_id, array['dueno','admin']));

revoke execute on all functions in schema public from public, anon;
grant execute on function public.crear_negocio, public.abrir_caja, public.cerrar_caja, public.registrar_venta,
  public.registrar_compra, public.registrar_gasto, public.registrar_abono to authenticated;
revoke execute on all functions in schema privado from public;
grant execute on function privado.es_miembro to authenticated;
