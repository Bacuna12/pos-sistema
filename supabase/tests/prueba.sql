-- Prueba de extremo a extremo. Requiere auth.users y auth.uid() (ya existen en Supabase local).
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);

do $$
declare n uuid; s uuid; prod uuid; cli uuid; v uuid; v_nequi uuid; k uuid := gen_random_uuid(); dif numeric;
begin
  n := public.crear_negocio('Tienda de prueba');
  select id into s from public.sucursales where negocio_id = n;
  insert into public.productos (negocio_id, codigo, nombre, precio) values (n, 'A1', 'Producto A', 11900) returning id into prod;
  insert into public.terceros (negocio_id, tipo, nombre, cupo_credito) values (n, 'cliente', 'Ana', 50000) returning id into cli;
  perform public.abrir_caja(n, s, 200000);
  perform public.registrar_compra(n, s, 'efectivo', jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 10, 'costo', 5000)));
  v := public.registrar_venta_con_recibido(n, s, 'efectivo',
    jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 2)),
    null, k, 23800);
  assert v = public.registrar_venta_con_recibido(n, s, 'efectivo',
    jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 2)),
    null, k, 23800), 'venta duplicada';
  assert not has_function_privilege('authenticated',
    'public.registrar_venta(uuid,uuid,text,jsonb,uuid,uuid)', 'execute'),
    'la venta debe pasar por el registro de efectivo recibido';
  v := public.registrar_venta_con_recibido(n, s, 'credito',
    jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 1)),
    cli, gen_random_uuid(), null);
  perform public.registrar_abono(v, 'efectivo', 5000);
  perform public.registrar_gasto(n, s, 'efectivo', 3000, 'Bolsas');

  v_nequi := public.registrar_venta_con_recibido(n, s, 'nequi',
    jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 1)),
    null, gen_random_uuid(), null);
  assert (select medio = 'nequi' and valor_recibido = 11900 and cambio = 0
          from public.documentos where id = v_nequi), 'medio Nequi y pago recibido';
  assert (select sum(debito - credito) from public.partidas
          where negocio_id = n and cuenta = '1305') = 6900, 'Nequi no debe sumar cartera';
  perform public.editar_venta(v_nequi, null, 'tarjeta_credito',
    jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 1, 'precio', 11900)),
    'Prueba de medio de pago', null);
  assert (select medio = 'tarjeta_credito' from public.documentos where id = v_nequi),
    'edición conserva el medio de pago';
  assert (select despues #>> '{documento,medio}' = 'tarjeta_credito'
          from public.facturas_auditoria where documento_id = v_nequi order by id desc limit 1),
    'auditoría conserva el medio de pago';
  assert (select count(*) = 1 and bool_and(a.fecha = d.fecha) from public.asientos a
          join public.documentos d on d.id = a.documento_id
          where d.id = v_nequi and a.concepto = 'Venta'), 'la corrección conserva la fecha contable';

  begin
    perform public.registrar_venta_con_recibido(n, s, 'efectivo',
      jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 1.0001)),
      null, gen_random_uuid(), 11900);
    raise exception 'permitió una cantidad con más de 3 decimales';
  exception when others then
    assert sqlerrm like 'Cada cantidad debe ser mayor que cero%', sqlerrm;
  end;

  begin
    perform public.registrar_compra(n, s, 'efectivo',
      jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 1.0001, 'costo', 5000)));
    raise exception 'permitió una cantidad de compra con más de 3 decimales';
  exception when others then
    assert sqlerrm like 'Cantidad o costo inválido%', sqlerrm;
  end;

  assert (select cantidad from public.existencias where producto_id = prod) = 6, 'stock';
  assert (select saldo from public.documentos where id = v) = 6900, 'cartera';
  assert (select sum(saldo) from public.balance_comprobacion where negocio_id = n) = 0, 'balance';
  assert (select saldo from public.balance_comprobacion where negocio_id = n and codigo = '4135') = -40000, 'ventas';
  assert (select saldo from public.balance_comprobacion where negocio_id = n and codigo = '6135') = 20000, 'costo';

  begin
    perform public.registrar_venta_con_recibido(n, s, 'efectivo',
      jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 100)),
      null, gen_random_uuid(), 1190000);
    raise exception 'permitió vender sin stock';
  exception when others then assert sqlerrm like 'Stock insuficiente%', sqlerrm;
  end;

  assert public.aceptar_invitacion_pendiente() is null, 'un miembro no debe quedar bloqueado';
  begin
    perform public.cerrar_caja(id, null) from public.turnos_caja where negocio_id = n;
    raise exception 'cerró sin efectivo contado';
  exception when others then assert sqlerrm like 'Indica el efectivo%', sqlerrm;
  end;

  select public.cerrar_caja(id, 166300) into dif from public.turnos_caja where negocio_id = n;
  -- 200000 - 59500 (compra) + 23800 + 5000 - 3000 = 166300
  assert dif = 0, 'arqueo ' || dif;
end $$;

set constraints all immediate;  -- ejecuta los controles de cuadre diferidos

-- Un asiento descuadrado debe rechazarse
reset role;
do $$
declare n uuid; a bigint;
begin
  select id into n from public.negocios limit 1;
  begin
    insert into public.asientos (negocio_id, concepto) values (n, 'malo') returning id into a;
    insert into public.partidas (negocio_id, asiento_id, cuenta, debito) values (n, a, '1105', 100);
    raise exception 'aceptó un asiento descuadrado';
  exception when others then assert sqlerrm like '%descuadrado', sqlerrm;
  end;
end $$;
set local role authenticated;

-- Otro usuario no ve nada del primer negocio
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
do $$ begin
  assert (select count(*) from public.negocios) = 0, 'fuga negocios';
  assert (select count(*) from public.documentos) = 0, 'fuga documentos';
  assert (select count(*) from public.balance_comprobacion) = 0, 'fuga balance';
end $$;
rollback;
\echo TODAS LAS PRUEBAS PASARON
