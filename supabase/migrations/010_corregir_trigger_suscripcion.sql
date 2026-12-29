create or replace function privado.controlar_escritura_suscripcion()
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

  if tg_table_name = 'turnos_caja' and tg_op = 'UPDATE' then
    if old.cerrado_en is null and new.cerrado_en is not null
       and (to_jsonb(new) - array['cerrado_en','contado','esperado'])
           = (to_jsonb(old) - array['cerrado_en','contado','esperado']) then
      return new;
    end if;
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
