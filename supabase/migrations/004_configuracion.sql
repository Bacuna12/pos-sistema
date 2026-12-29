create table public.configuracion_negocio (
  negocio_id uuid primary key references public.negocios,
  iva_predeterminado numeric(5,2) not null default 19 check (iva_predeterminado between 0 and 100),
  medios_pago text[] not null default array['efectivo','banco','credito']
    check (cardinality(medios_pago) > 0
      and medios_pago <@ array['efectivo','banco','credito']::text[]
      and medios_pago && array['efectivo','banco']::text[]),
  pie_comprobante text not null default 'Gracias por tu compra.'
    check (char_length(pie_comprobante) <= 240)
);

insert into public.configuracion_negocio (negocio_id)
select id from public.negocios
on conflict (negocio_id) do nothing;

create function privado.inicializar_configuracion_negocio()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.configuracion_negocio (negocio_id) values (new.id)
    on conflict (negocio_id) do nothing;
  return new;
end $$;
create trigger crear_configuracion_negocio
  after insert on public.negocios
  for each row execute function privado.inicializar_configuracion_negocio();
revoke all on function privado.inicializar_configuracion_negocio() from public, anon, authenticated;

create table public.invitaciones_miembros (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.negocios,
  email text not null check (email = lower(btrim(email))),
  rol text not null check (rol in ('admin','cajero')),
  creado_por uuid references auth.users on delete set null,
  creado_en timestamptz not null default now(),
  aceptada_en timestamptz,
  unique (negocio_id, email)
);
create unique index invitaciones_email_pendiente
  on public.invitaciones_miembros (email) where aceptada_en is null;

alter table public.configuracion_negocio enable row level security;
alter table public.invitaciones_miembros enable row level security;
revoke all on public.configuracion_negocio, public.invitaciones_miembros from anon, authenticated;

create function public.obtener_configuracion_negocio(p_negocio uuid)
returns table (iva_predeterminado numeric, medios_pago text[], pie_comprobante text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not privado.es_miembro(p_negocio) then raise exception 'Sin permiso'; end if;
  return query select c.iva_predeterminado, c.medios_pago, c.pie_comprobante
    from public.configuracion_negocio c where c.negocio_id = p_negocio;
end $$;

create function public.actualizar_datos_negocio(p_negocio uuid, p_nombre text, p_nit text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not privado.es_miembro(p_negocio, array['dueno','admin']) then raise exception 'Sin permiso'; end if;
  if p_nombre is null or btrim(p_nombre) = '' or char_length(btrim(p_nombre)) > 160 then
    raise exception 'El nombre del negocio es obligatorio y debe tener máximo 160 caracteres';
  end if;
  update public.negocios set nombre = btrim(p_nombre), nit = nullif(btrim(p_nit), '')
    where id = p_negocio;
end $$;

create function public.guardar_sucursal(p_negocio uuid, p_nombre text, p_sucursal uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare resultado uuid;
begin
  if not privado.es_miembro(p_negocio, array['dueno','admin']) then raise exception 'Sin permiso'; end if;
  if p_nombre is null or btrim(p_nombre) = '' or char_length(btrim(p_nombre)) > 120 then
    raise exception 'El nombre de la sucursal es obligatorio y debe tener máximo 120 caracteres';
  end if;
  if p_sucursal is null then
    insert into public.sucursales (negocio_id, nombre) values (p_negocio, btrim(p_nombre))
      returning id into resultado;
  else
    update public.sucursales set nombre = btrim(p_nombre)
      where id = p_sucursal and negocio_id = p_negocio returning id into resultado;
    if resultado is null then raise exception 'No se encontró la sucursal'; end if;
  end if;
  return resultado;
end $$;

create function public.guardar_preferencias_negocio(
  p_negocio uuid, p_iva numeric, p_medios text[], p_pie text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not privado.es_miembro(p_negocio, array['dueno','admin']) then raise exception 'Sin permiso'; end if;
  if p_iva is null or p_iva < 0 or p_iva > 100 then raise exception 'El IVA debe estar entre 0 y 100'; end if;
  if p_medios is null or cardinality(p_medios) = 0
     or not (p_medios <@ array['efectivo','banco','credito']::text[])
     or not (p_medios && array['efectivo','banco']::text[]) then
    raise exception 'Selecciona al menos un medio de pago válido, incluyendo efectivo o banco';
  end if;
  if p_pie is null or char_length(p_pie) > 240 then raise exception 'El mensaje del comprobante admite máximo 240 caracteres'; end if;
  insert into public.configuracion_negocio (negocio_id, iva_predeterminado, medios_pago, pie_comprobante)
    values (p_negocio, p_iva, p_medios, btrim(p_pie))
    on conflict (negocio_id) do update set iva_predeterminado = excluded.iva_predeterminado,
      medios_pago = excluded.medios_pago, pie_comprobante = excluded.pie_comprobante;
end $$;

create function public.listar_equipo_negocio(p_negocio uuid)
returns table (usuario_id uuid, email text, rol text, estado text, invitacion_id uuid, creado_en timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not privado.es_miembro(p_negocio, array['dueno','admin']) then raise exception 'Sin permiso'; end if;
  return query
    select q.usuario_id, q.email, q.rol, q.estado, q.invitacion_id, q.creado_en
    from (
      select m.usuario_id, u.email::text, m.rol, 'activo'::text, null::uuid, null::timestamptz
        from public.miembros m join auth.users u on u.id = m.usuario_id
        where m.negocio_id = p_negocio
      union all
      select null::uuid, i.email, i.rol, 'pendiente'::text, i.id, i.creado_en
        from public.invitaciones_miembros i
        where i.negocio_id = p_negocio and i.aceptada_en is null
    ) q(usuario_id, email, rol, estado, invitacion_id, creado_en)
    order by q.estado, q.email;
end $$;

create function public.invitar_miembro(p_negocio uuid, p_email text, p_rol text default 'cajero')
returns uuid language plpgsql security definer set search_path = '' as $$
declare correo text := lower(btrim(p_email)); resultado uuid;
begin
  if not privado.es_miembro(p_negocio, array['dueno','admin']) then raise exception 'Sin permiso'; end if;
  if p_rol not in ('admin','cajero') then raise exception 'Rol de invitación inválido'; end if;
  if auth.uid() is not null and not privado.es_miembro(p_negocio, array['dueno'])
     and p_rol <> 'cajero' then raise exception 'Solo el propietario puede invitar administradores'; end if;
  if correo is null or correo = '' or correo !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    raise exception 'Escribe un correo electrónico válido';
  end if;
  if exists (select 1 from public.miembros m join auth.users u on u.id = m.usuario_id
      where lower(u.email) = correo) then
    raise exception 'Este correo ya está vinculado a una cuenta de negocio';
  end if;
  if exists (select 1 from public.invitaciones_miembros i
      where i.email = correo and i.aceptada_en is null and i.negocio_id <> p_negocio) then
    raise exception 'Este correo ya tiene una invitación pendiente en otro negocio';
  end if;
  insert into public.invitaciones_miembros (negocio_id, email, rol, creado_por)
    values (p_negocio, correo, p_rol, auth.uid())
    on conflict (negocio_id, email) do update set rol = excluded.rol,
      creado_por = excluded.creado_por, creado_en = now(), aceptada_en = null
    returning id into resultado;
  return resultado;
end $$;

create function public.aceptar_invitacion_pendiente()
returns uuid language plpgsql security definer set search_path = '' as $$
declare correo text; confirmado timestamptz; negocio uuid; rol_miembro text;
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  select lower(u.email), u.email_confirmed_at into correo, confirmado
    from auth.users u where u.id = auth.uid();
  if correo is null then raise exception 'La cuenta no tiene un correo electrónico'; end if;
  select i.negocio_id, i.rol into negocio, rol_miembro
    from public.invitaciones_miembros i where i.email = correo and i.aceptada_en is null
    for update;
  if negocio is null then return null; end if;
  if confirmado is null then raise exception 'Confirma tu correo antes de aceptar la invitación'; end if;
  if exists (select 1 from public.miembros m where m.usuario_id = auth.uid()) then
    raise exception 'Esta cuenta ya está vinculada a un negocio';
  end if;
  insert into public.miembros (negocio_id, usuario_id, rol) values (negocio, auth.uid(), rol_miembro);
  update public.invitaciones_miembros set aceptada_en = now()
    where email = correo and aceptada_en is null;
  return negocio;
end $$;

create function public.cancelar_invitacion_miembro(p_negocio uuid, p_invitacion uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not privado.es_miembro(p_negocio, array['dueno','admin']) then raise exception 'Sin permiso'; end if;
  delete from public.invitaciones_miembros where negocio_id = p_negocio and id = p_invitacion
    and aceptada_en is null;
end $$;

create function public.cambiar_rol_miembro(p_negocio uuid, p_usuario uuid, p_rol text)
returns void language plpgsql security definer set search_path = '' as $$
declare rol_actual text;
begin
  if not privado.es_miembro(p_negocio, array['dueno']) then raise exception 'Solo el propietario puede cambiar roles'; end if;
  if p_rol not in ('admin','cajero') or p_usuario = auth.uid() then raise exception 'Rol o usuario inválido'; end if;
  select m.rol into rol_actual from public.miembros m where m.negocio_id = p_negocio
    and m.usuario_id = p_usuario for update;
  if rol_actual is null or rol_actual = 'dueno' then raise exception 'No se puede modificar ese usuario'; end if;
  update public.miembros set rol = p_rol where negocio_id = p_negocio and usuario_id = p_usuario;
end $$;

create function public.eliminar_miembro(p_negocio uuid, p_usuario uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare rol_actual text;
begin
  if not privado.es_miembro(p_negocio, array['dueno','admin']) then raise exception 'Sin permiso'; end if;
  if p_usuario = auth.uid() then raise exception 'No puedes quitarte a ti mismo del negocio'; end if;
  select m.rol into rol_actual from public.miembros m where m.negocio_id = p_negocio
    and m.usuario_id = p_usuario for update;
  if rol_actual is null or rol_actual = 'dueno' then raise exception 'No se puede quitar ese usuario'; end if;
  if not privado.es_miembro(p_negocio, array['dueno']) and rol_actual <> 'cajero' then
    raise exception 'Solo el propietario puede quitar administradores';
  end if;
  delete from public.miembros where negocio_id = p_negocio and usuario_id = p_usuario;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.obtener_configuracion_negocio(uuid),
  public.actualizar_datos_negocio(uuid,text,text), public.guardar_sucursal(uuid,text,uuid),
  public.guardar_preferencias_negocio(uuid,numeric,text[],text), public.listar_equipo_negocio(uuid),
  public.invitar_miembro(uuid,text,text), public.aceptar_invitacion_pendiente(),
  public.cancelar_invitacion_miembro(uuid,uuid), public.cambiar_rol_miembro(uuid,uuid,text),
  public.eliminar_miembro(uuid,uuid) to authenticated;
