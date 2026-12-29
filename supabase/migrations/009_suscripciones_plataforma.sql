create table public.administradores_plataforma (
  usuario_id uuid primary key references auth.users on delete cascade,
  creado_en timestamptz not null default now()
);

create table public.planes_suscripcion (
  id uuid primary key default gen_random_uuid(),
  codigo text unique,
  nombre text not null check (btrim(nombre) <> '' and char_length(nombre) <= 80),
  precio_mensual numeric(14,2) not null check (precio_mensual >= 0),
  max_sucursales integer not null check (max_sucursales > 0),
  max_usuarios integer not null check (max_usuarios > 0),
  max_productos integer not null check (max_productos > 0),
  activo boolean not null default true,
  creado_en timestamptz not null default now()
);

create table public.suscripciones_negocio (
  negocio_id uuid primary key references public.negocios on delete cascade,
  plan_id uuid not null references public.planes_suscripcion,
  estado text not null check (estado in ('prueba','activa','suspendida')),
  prueba_vence_en timestamptz,
  periodo_desde timestamptz,
  periodo_hasta timestamptz,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  check (
    (estado = 'prueba' and prueba_vence_en is not null)
    or estado <> 'prueba'
  )
);

create table public.pagos_suscripcion (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.negocios,
  plan_id uuid not null references public.planes_suscripcion,
  valor numeric(14,2) not null check (valor > 0),
  meses integer not null check (meses between 1 and 12),
  referencia text check (char_length(referencia) <= 120),
  nota text check (char_length(nota) <= 500),
  registrado_por uuid not null references auth.users,
  pagado_en timestamptz not null default now()
);
create index pagos_suscripcion_negocio_fecha
  on public.pagos_suscripcion (negocio_id, pagado_en desc);

create table public.historial_plataforma (
  id bigint generated always as identity primary key,
  negocio_id uuid references public.negocios on delete set null,
  usuario_admin uuid not null references auth.users,
  accion text not null,
  detalles jsonb not null default '{}'::jsonb,
  creado_en timestamptz not null default now()
);

alter table public.administradores_plataforma enable row level security;
alter table public.planes_suscripcion enable row level security;
alter table public.suscripciones_negocio enable row level security;
alter table public.pagos_suscripcion enable row level security;
alter table public.historial_plataforma enable row level security;
revoke all on public.administradores_plataforma, public.planes_suscripcion,
  public.suscripciones_negocio, public.pagos_suscripcion, public.historial_plataforma
  from anon, authenticated;

insert into public.planes_suscripcion
  (codigo, nombre, precio_mensual, max_sucursales, max_usuarios, max_productos)
values ('basico', 'Básico', 50000, 2, 2, 1000)
on conflict (codigo) do update set
  nombre = excluded.nombre,
  precio_mensual = excluded.precio_mensual,
  max_sucursales = excluded.max_sucursales,
  max_usuarios = excluded.max_usuarios,
  max_productos = excluded.max_productos,
  activo = true;

insert into public.suscripciones_negocio
  (negocio_id, plan_id, estado, prueba_vence_en)
select n.id, p.id, 'prueba', now() + interval '7 days'
from public.negocios n
cross join public.planes_suscripcion p
where p.codigo = 'basico'
on conflict (negocio_id) do nothing;

create function privado.es_administrador_plataforma()
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.administradores_plataforma a where a.usuario_id = auth.uid()
  );
$$;
revoke all on function privado.es_administrador_plataforma() from public, anon, authenticated;

create function privado.suscripcion_vigente(p_negocio uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.suscripciones_negocio s
    where s.negocio_id = p_negocio
      and (
        (s.estado = 'prueba' and s.prueba_vence_en > now())
        or (s.estado = 'activa' and s.periodo_hasta > now())
      )
  );
$$;
revoke all on function privado.suscripcion_vigente(uuid) from public, anon, authenticated;

create function privado.exigir_suscripcion_vigente(p_negocio uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.suscripciones_negocio;
begin
  select * into s from public.suscripciones_negocio
  where negocio_id = p_negocio;
  if s.negocio_id is null then
    raise exception 'Este negocio no tiene un plan asignado. Contacta al administrador de TUPOS.';
  end if;
  if s.estado = 'suspendida' then
    raise exception 'La cuenta está suspendida. Contacta al administrador de TUPOS para reactivarla.';
  end if;
  if s.estado = 'prueba' and s.prueba_vence_en <= now() then
    raise exception 'El periodo de prueba terminó. Contacta al administrador de TUPOS para renovar.';
  end if;
  if s.estado = 'activa' and (s.periodo_hasta is null or s.periodo_hasta <= now()) then
    raise exception 'La suscripción venció. Contacta al administrador de TUPOS para renovar.';
  end if;
end $$;
revoke all on function privado.exigir_suscripcion_vigente(uuid) from public, anon, authenticated;

create function privado.iniciar_prueba_suscripcion()
returns trigger language plpgsql security definer set search_path = '' as $$
declare p uuid;
begin
  select id into p from public.planes_suscripcion where codigo = 'basico' and activo;
  if p is null then raise exception 'No hay un plan inicial disponible para crear el negocio'; end if;
  insert into public.suscripciones_negocio (negocio_id, plan_id, estado, prueba_vence_en)
    values (new.id, p, 'prueba', now() + interval '7 days');
  return new;
end $$;
revoke all on function privado.iniciar_prueba_suscripcion() from public, anon, authenticated;
-- Run before the existing business-configuration trigger, whose insert is also subscription-guarded.
create trigger a_iniciar_prueba_suscripcion
  after insert on public.negocios
  for each row execute function privado.iniciar_prueba_suscripcion();

create function privado.controlar_escritura_suscripcion()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  n uuid;
  v_limite integer;
  v_actual integer;
begin
  if tg_table_name = 'negocios' then
    if tg_op = 'DELETE' then n := old.id; else n := new.id; end if;
  else
    if tg_op = 'DELETE' then n := old.negocio_id; else n := new.negocio_id; end if;
  end if;

  if tg_table_name = 'turnos_caja' and tg_op = 'UPDATE'
     and old.cerrado_en is null and new.cerrado_en is not null
     and (to_jsonb(new) - array['cerrado_en','contado','esperado'])
         = (to_jsonb(old) - array['cerrado_en','contado','esperado']) then
    return new;
  end if;

  perform privado.exigir_suscripcion_vigente(n);

  if tg_table_name in ('sucursales','miembros','invitaciones_miembros','productos')
     and tg_op = 'INSERT' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(n::text, 0));
  end if;

  if tg_table_name = 'sucursales' and tg_op = 'INSERT' then
    select p.max_sucursales into v_limite
    from public.suscripciones_negocio s
    join public.planes_suscripcion p on p.id = s.plan_id
    where s.negocio_id = n;
    select count(*) into v_actual from public.sucursales where negocio_id = n;
    if v_actual >= v_limite then
      raise exception 'El plan permite máximo % sucursales. Cambia el plan para agregar otra.', v_limite;
    end if;
  elsif tg_table_name = 'miembros' and tg_op = 'INSERT' then
    select p.max_usuarios into v_limite
    from public.suscripciones_negocio s
    join public.planes_suscripcion p on p.id = s.plan_id
    where s.negocio_id = n;
    select count(*) into v_actual from public.miembros where negocio_id = n;
    if v_actual >= v_limite then
      raise exception 'El plan permite máximo % usuarios, incluyendo al propietario.', v_limite;
    end if;
  elsif tg_table_name = 'invitaciones_miembros' and tg_op = 'INSERT' then
    select p.max_usuarios into v_limite
    from public.suscripciones_negocio s
    join public.planes_suscripcion p on p.id = s.plan_id
    where s.negocio_id = n;
    select count(*) into v_actual from public.miembros where negocio_id = n;
    v_actual := v_actual + (
      select count(*) from public.invitaciones_miembros
      where negocio_id = n and aceptada_en is null
    );
    if v_actual >= v_limite then
      raise exception 'El plan permite máximo % usuarios, incluyendo invitaciones pendientes.', v_limite;
    end if;
  elsif tg_table_name = 'productos' and tg_op = 'INSERT' then
    select p.max_productos into v_limite
    from public.suscripciones_negocio s
    join public.planes_suscripcion p on p.id = s.plan_id
    where s.negocio_id = n;
    select count(*) into v_actual from public.productos where negocio_id = n;
    if v_actual >= v_limite then
      raise exception 'El plan permite máximo % productos.', v_limite;
    end if;
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function privado.controlar_escritura_suscripcion() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array[
    'sucursales','miembros','productos','terceros','existencias','turnos_caja',
    'documentos','lineas','abonos','cuentas','asientos','partidas',
    'configuracion_negocio','invitaciones_miembros','facturas_auditoria'
  ] loop
    execute format(
      'create trigger controlar_suscripcion before insert or update or delete on public.%I '
      'for each row execute function privado.controlar_escritura_suscripcion()', t
    );
  end loop;
end $$;

create trigger controlar_suscripcion_negocio
  before update or delete on public.negocios
  for each row execute function privado.controlar_escritura_suscripcion();

create function public.es_administrador_plataforma()
returns boolean language sql stable security definer set search_path = '' as $$
  select privado.es_administrador_plataforma();
$$;

create function public.negocio_puede_escribir(p_negocio uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select privado.es_miembro(p_negocio) and privado.suscripcion_vigente(p_negocio);
$$;

create function public.obtener_suscripcion_negocio(p_negocio uuid)
returns table (
  plan_nombre text, precio_mensual numeric, estado text, prueba_vence_en timestamptz,
  periodo_hasta timestamptz, max_sucursales integer, max_usuarios integer, max_productos integer
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not privado.es_miembro(p_negocio) and not privado.es_administrador_plataforma() then
    raise exception 'Sin permiso';
  end if;
  return query
    select p.nombre, p.precio_mensual,
      case
        when s.estado = 'suspendida' then 'suspendida'
        when s.estado = 'prueba' and s.prueba_vence_en <= now() then 'vencida'
        when s.estado = 'activa' and (s.periodo_hasta is null or s.periodo_hasta <= now()) then 'vencida'
        else s.estado
      end,
      s.prueba_vence_en, s.periodo_hasta,
      p.max_sucursales, p.max_usuarios, p.max_productos
    from public.suscripciones_negocio s
    join public.planes_suscripcion p on p.id = s.plan_id
    where s.negocio_id = p_negocio;
end $$;

create function public.listar_planes_plataforma()
returns table (
  id uuid, codigo text, nombre text, precio_mensual numeric, max_sucursales integer,
  max_usuarios integer, max_productos integer, activo boolean
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not privado.es_administrador_plataforma() then raise exception 'Sin permiso'; end if;
  return query select p.id, p.codigo, p.nombre, p.precio_mensual,
    p.max_sucursales, p.max_usuarios, p.max_productos, p.activo
  from public.planes_suscripcion p order by p.precio_mensual, p.nombre;
end $$;

create function public.guardar_plan_plataforma(
  p_plan uuid, p_nombre text, p_precio numeric,
  p_max_sucursales integer, p_max_usuarios integer, p_max_productos integer, p_activo boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare resultado uuid; codigo text;
begin
  if not privado.es_administrador_plataforma() then raise exception 'Sin permiso'; end if;
  if nullif(btrim(p_nombre), '') is null or char_length(btrim(p_nombre)) > 80
     or p_precio is null or p_precio < 0 or p_precio <> round(p_precio, 2)
     or p_max_sucursales is null or p_max_sucursales < 1
     or p_max_usuarios is null or p_max_usuarios < 1
     or p_max_productos is null or p_max_productos < 1
     or p_activo is null then
    raise exception 'Revisa el nombre, precio, límites y estado del plan';
  end if;
  if p_plan is null then
    insert into public.planes_suscripcion
      (nombre, precio_mensual, max_sucursales, max_usuarios, max_productos, activo)
    values (btrim(p_nombre), p_precio, p_max_sucursales, p_max_usuarios, p_max_productos, p_activo)
    returning id into resultado;
  else
    select p.codigo into codigo from public.planes_suscripcion p where p.id = p_plan for update;
    if codigo is null and not exists (select 1 from public.planes_suscripcion where id = p_plan) then
      raise exception 'No se encontró el plan';
    end if;
    if codigo = 'basico' and not p_activo then
      raise exception 'El plan Básico es el plan inicial y no se puede desactivar';
    end if;
    update public.planes_suscripcion set
      nombre = btrim(p_nombre), precio_mensual = p_precio,
      max_sucursales = p_max_sucursales, max_usuarios = p_max_usuarios,
      max_productos = p_max_productos, activo = p_activo
    where id = p_plan returning id into resultado;
  end if;
  insert into public.historial_plataforma (usuario_admin, accion, detalles)
    values (auth.uid(), case when p_plan is null then 'crear_plan' else 'actualizar_plan' end,
      jsonb_build_object('plan_id', resultado, 'nombre', btrim(p_nombre)));
  return resultado;
end $$;

create function public.listar_cuentas_plataforma()
returns table (
  negocio_id uuid, nombre_negocio text, nit text, correo_propietario text,
  plan_id uuid, plan_nombre text, precio_mensual numeric, max_sucursales integer,
  max_usuarios integer, max_productos integer, sucursales_actuales bigint,
  usuarios_actuales bigint, productos_actuales bigint, estado text,
  prueba_vence_en timestamptz, periodo_hasta timestamptz,
  ultimo_pago_en timestamptz, ultimo_pago_valor numeric, creado_en timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not privado.es_administrador_plataforma() then raise exception 'Sin permiso'; end if;
  return query
    select n.id, n.nombre, n.nit, propietario.email::text, p.id, p.nombre,
      p.precio_mensual, p.max_sucursales, p.max_usuarios, p.max_productos,
      sucursales.cantidad, usuarios.cantidad, productos.cantidad,
      case
        when s.estado = 'suspendida' then 'suspendida'
        when s.estado = 'prueba' and s.prueba_vence_en <= now() then 'vencida'
        when s.estado = 'activa' and (s.periodo_hasta is null or s.periodo_hasta <= now()) then 'vencida'
        else s.estado
      end,
      s.prueba_vence_en, s.periodo_hasta, pago.pagado_en, pago.valor, n.creado_en
    from public.negocios n
    left join public.suscripciones_negocio s on s.negocio_id = n.id
    left join public.planes_suscripcion p on p.id = s.plan_id
    left join public.miembros m on m.negocio_id = n.id and m.rol = 'dueno'
    left join auth.users propietario on propietario.id = m.usuario_id
    left join lateral (select count(*) cantidad from public.sucursales x where x.negocio_id = n.id) sucursales on true
    left join lateral (select count(*) cantidad from public.miembros x where x.negocio_id = n.id) usuarios on true
    left join lateral (select count(*) cantidad from public.productos x where x.negocio_id = n.id) productos on true
    left join lateral (
      select ps.pagado_en, ps.valor from public.pagos_suscripcion ps
      where ps.negocio_id = n.id order by ps.pagado_en desc limit 1
    ) pago on true
    order by n.creado_en desc;
end $$;

create function public.asignar_plan_plataforma(p_negocio uuid, p_plan uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare plan_anterior uuid;
begin
  if not privado.es_administrador_plataforma() then raise exception 'Sin permiso'; end if;
  if not exists (select 1 from public.planes_suscripcion where id = p_plan and activo) then
    raise exception 'Selecciona un plan activo';
  end if;
  select plan_id into plan_anterior from public.suscripciones_negocio
  where negocio_id = p_negocio for update;
  if plan_anterior is null then raise exception 'El negocio no tiene una suscripción'; end if;
  update public.suscripciones_negocio set plan_id = p_plan, actualizado_en = now()
    where negocio_id = p_negocio;
  insert into public.historial_plataforma (negocio_id, usuario_admin, accion, detalles)
    values (p_negocio, auth.uid(), 'asignar_plan',
      jsonb_build_object('plan_anterior', plan_anterior, 'plan_nuevo', p_plan));
end $$;

create function public.gestionar_estado_suscripcion_plataforma(
  p_negocio uuid, p_estado text, p_nota text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare anterior text; estado_nuevo text; prueba_hasta timestamptz; periodo_hasta timestamptz;
begin
  if not privado.es_administrador_plataforma() then raise exception 'Sin permiso'; end if;
  if p_estado not in ('activa','suspendida') or char_length(coalesce(p_nota, '')) > 500 then
    raise exception 'Estado o nota inválidos';
  end if;
  select estado, prueba_vence_en, periodo_hasta
    into anterior, prueba_hasta, periodo_hasta
  from public.suscripciones_negocio where negocio_id = p_negocio for update;
  if anterior is null then raise exception 'El negocio no tiene una suscripción'; end if;
  estado_nuevo := p_estado;
  if p_estado = 'activa' and periodo_hasta is null and prueba_hasta > now() then
    estado_nuevo := 'prueba';
  end if;
  update public.suscripciones_negocio set estado = estado_nuevo, actualizado_en = now()
    where negocio_id = p_negocio;
  insert into public.historial_plataforma (negocio_id, usuario_admin, accion, detalles)
    values (p_negocio, auth.uid(), 'cambiar_estado_suscripcion',
      jsonb_build_object('estado_anterior', anterior, 'estado_nuevo', estado_nuevo, 'nota', nullif(btrim(p_nota), '')));
end $$;

create function public.registrar_pago_suscripcion_plataforma(
  p_negocio uuid, p_valor numeric, p_meses integer, p_referencia text default null, p_nota text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare s public.suscripciones_negocio; inicio timestamptz; fin timestamptz;
begin
  if not privado.es_administrador_plataforma() then raise exception 'Sin permiso'; end if;
  if p_valor is null or p_valor <= 0 or p_valor <> round(p_valor, 2)
     or p_meses is null or p_meses not between 1 and 12
     or char_length(coalesce(p_referencia, '')) > 120
     or char_length(coalesce(p_nota, '')) > 500 then
    raise exception 'Revisa el valor, meses, referencia y nota del pago';
  end if;
  select * into s from public.suscripciones_negocio
  where negocio_id = p_negocio for update;
  if s.negocio_id is null then raise exception 'El negocio no tiene una suscripción'; end if;
  inicio := case when s.periodo_hasta > now() then s.periodo_hasta else now() end;
  fin := inicio + (p_meses * interval '1 month');
  insert into public.pagos_suscripcion
    (negocio_id, plan_id, valor, meses, referencia, nota, registrado_por)
  values (p_negocio, s.plan_id, p_valor, p_meses,
    nullif(btrim(p_referencia), ''), nullif(btrim(p_nota), ''), auth.uid());
  update public.suscripciones_negocio set estado = 'activa',
    prueba_vence_en = null, periodo_desde = inicio, periodo_hasta = fin, actualizado_en = now()
  where negocio_id = p_negocio;
  insert into public.historial_plataforma (negocio_id, usuario_admin, accion, detalles)
    values (p_negocio, auth.uid(), 'registrar_pago',
      jsonb_build_object('valor', p_valor, 'meses', p_meses, 'periodo_hasta', fin));
end $$;

revoke all on function public.es_administrador_plataforma(),
  public.negocio_puede_escribir(uuid), public.obtener_suscripcion_negocio(uuid),
  public.listar_planes_plataforma(), public.guardar_plan_plataforma(uuid,text,numeric,integer,integer,integer,boolean),
  public.listar_cuentas_plataforma(), public.asignar_plan_plataforma(uuid,uuid),
  public.gestionar_estado_suscripcion_plataforma(uuid,text,text),
  public.registrar_pago_suscripcion_plataforma(uuid,numeric,integer,text,text) from public, anon;
grant execute on function public.es_administrador_plataforma(),
  public.negocio_puede_escribir(uuid), public.obtener_suscripcion_negocio(uuid),
  public.listar_planes_plataforma(), public.guardar_plan_plataforma(uuid,text,numeric,integer,integer,integer,boolean),
  public.listar_cuentas_plataforma(), public.asignar_plan_plataforma(uuid,uuid),
  public.gestionar_estado_suscripcion_plataforma(uuid,text,text),
  public.registrar_pago_suscripcion_plataforma(uuid,numeric,integer,text,text) to authenticated;

drop policy if exists "POS product images upload" on storage.objects;
create policy "POS product images upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'pos-productos'
    and privado.es_miembro(split_part(name, '/', 1)::uuid, array['dueno','admin'])
    and public.negocio_puede_escribir(split_part(name, '/', 1)::uuid));
drop policy if exists "POS product images delete" on storage.objects;
create policy "POS product images delete" on storage.objects for delete to authenticated
  using (bucket_id = 'pos-productos'
    and privado.es_miembro(split_part(name, '/', 1)::uuid, array['dueno','admin'])
    and public.negocio_puede_escribir(split_part(name, '/', 1)::uuid));
drop policy if exists "POS business logos upload" on storage.objects;
create policy "POS business logos upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'pos-logos'
    and privado.es_miembro(split_part(name, '/', 1)::uuid, array['dueno','admin'])
    and public.negocio_puede_escribir(split_part(name, '/', 1)::uuid));
drop policy if exists "POS business logos delete" on storage.objects;
create policy "POS business logos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'pos-logos'
    and privado.es_miembro(split_part(name, '/', 1)::uuid, array['dueno','admin'])
    and public.negocio_puede_escribir(split_part(name, '/', 1)::uuid));
drop policy if exists "POS brochures upload" on storage.objects;
create policy "POS brochures upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'pos-folletos'
    and privado.es_miembro(split_part(name, '/', 1)::uuid, array['dueno','admin'])
    and public.negocio_puede_escribir(split_part(name, '/', 1)::uuid));
drop policy if exists "POS brochures delete" on storage.objects;
create policy "POS brochures delete" on storage.objects for delete to authenticated
  using (bucket_id = 'pos-folletos'
    and privado.es_miembro(split_part(name, '/', 1)::uuid, array['dueno','admin'])
    and public.negocio_puede_escribir(split_part(name, '/', 1)::uuid));

notify pgrst, 'reload schema';
