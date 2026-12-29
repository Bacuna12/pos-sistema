-- Prueba de extremo a extremo. Requiere auth.users y auth.uid() (ya existen en Supabase local).
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);

do $$
declare n uuid; s uuid; prod uuid; cli uuid; v uuid; k uuid := gen_random_uuid(); dif numeric;
begin
  n := public.crear_negocio('Tienda de prueba');
  select id into s from public.sucursales where negocio_id = n;
  insert into public.productos (negocio_id, codigo, nombre, precio) values (n, 'A1', 'Producto A', 11900) returning id into prod;
  insert into public.terceros (negocio_id, tipo, nombre, cupo_credito) values (n, 'cliente', 'Ana', 50000) returning id into cli;
  perform public.abrir_caja(n, s, 200000);
  perform public.registrar_compra(n, s, 'efectivo', jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 10, 'costo', 5000)));
  v := public.registrar_venta(n, s, 'efectivo', jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 2)), null, k);
  assert v = public.registrar_venta(n, s, 'efectivo', jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 2)), null, k), 'venta duplicada';
  v := public.registrar_venta(n, s, 'credito', jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 1)), cli);
  perform public.registrar_abono(v, 'efectivo', 5000);
  perform public.registrar_gasto(n, s, 'efectivo', 3000, 'Bolsas');

  assert (select cantidad from public.existencias where producto_id = prod) = 7, 'stock';
  assert (select saldo from public.documentos where id = v) = 6900, 'cartera';
  assert (select sum(saldo) from public.balance_comprobacion where negocio_id = n) = 0, 'balance';
  assert (select saldo from public.balance_comprobacion where negocio_id = n and codigo = '4135') = -30000, 'ventas';
  assert (select saldo from public.balance_comprobacion where negocio_id = n and codigo = '6135') = 15000, 'costo';

  begin
    perform public.registrar_venta(n, s, 'efectivo', jsonb_build_array(jsonb_build_object('producto_id', prod, 'cantidad', 100)));
    raise exception 'permitió vender sin stock';
  exception when others then assert sqlerrm like 'Stock insuficiente%', sqlerrm;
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
