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

alter function public.editar_venta(uuid, uuid, text, jsonb, text, numeric)
  rename to editar_venta_base;
revoke all on function public.editar_venta_base(uuid, uuid, text, jsonb, text, numeric)
  from public, anon, authenticated;

create function public.editar_venta(
  p_documento uuid, p_cliente uuid, p_medio text, p_items jsonb,
  p_motivo text, p_recibido numeric)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  resultado uuid;
  medio_contable text;
begin
  if p_medio not in (
    'efectivo', 'banco', 'tarjeta_debito', 'tarjeta_credito',
    'transferencia', 'nequi', 'daviplata', 'pse', 'qr', 'credito'
  ) then
    raise exception 'Medio de pago inválido';
  end if;

  medio_contable := case
    when p_medio = 'efectivo' then 'efectivo'
    when p_medio = 'credito' then 'credito'
    else 'banco'
  end;
  resultado := public.editar_venta_base(
    p_documento, p_cliente, medio_contable, p_items, p_motivo, p_recibido
  );

  update public.documentos set medio = p_medio where id = resultado;
  update public.facturas_auditoria
  set despues = jsonb_set(despues, '{documento,medio}', to_jsonb(p_medio), true)
  where id = (
    select id from public.facturas_auditoria
    where documento_id = resultado
    order by fecha desc, id desc
    limit 1
  );
  return resultado;
end $$;

revoke all on function public.editar_venta(uuid, uuid, text, jsonb, text, numeric)
  from public, anon;
grant execute on function public.editar_venta(uuid, uuid, text, jsonb, text, numeric)
  to authenticated;

notify pgrst, 'reload schema';
