import { useCallback, useEffect, useMemo, useState } from 'react'

const pesos = (valor) => new Intl.NumberFormat('es-CO', {
  style: 'currency', currency: 'COP', maximumFractionDigits: 0,
}).format(Number(valor) || 0)
const fecha = (valor) => valor
  ? new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium' }).format(new Date(valor))
  : 'Sin fecha'

function EstadoSuscripcion({ estado }) {
  const etiquetas = { prueba: 'Prueba gratis', activa: 'Activa', vencida: 'Vencida', suspendida: 'Suspendida' }
  return <span className={`plataforma-estado plataforma-estado-${estado || 'vencida'}`}>
    {etiquetas[estado] || 'Sin plan'}
  </span>
}

function EditorPlan({ plan, guardar, Form }) {
  const valoresClave = plan
    ? [plan.id, plan.nombre, plan.precio_mensual, plan.max_sucursales, plan.max_usuarios, plan.max_productos, plan.activo].join(':')
    : 'nuevo'
  return <Form key={valoresClave} boton={plan ? 'Guardar cambios' : 'Crear plan'} onEnviar={(valores) =>
    guardar({
      p_plan: plan?.id || null,
      p_nombre: valores.nombre,
      p_precio: Number(valores.precio),
      p_max_sucursales: Number(valores.sucursales),
      p_max_usuarios: Number(valores.usuarios),
      p_max_productos: Number(valores.productos),
      p_activo: valores.activo === 'true',
    })}>
    <label>Nombre del plan<input name="nombre" required maxLength="80" defaultValue={plan?.nombre || ''} placeholder="Ej. Emprendedor" /></label>
    <label>Precio mensual (COP)<input name="precio" required type="number" min="0" step="1000" defaultValue={plan?.precio_mensual ?? ''} /></label>
    <label>Sucursales<input name="sucursales" required type="number" min="1" step="1" defaultValue={plan?.max_sucursales ?? 2} /></label>
    <label>Usuarios, incluido el propietario<input name="usuarios" required type="number" min="1" step="1" defaultValue={plan?.max_usuarios ?? 2} /></label>
    <label>Productos<input name="productos" required type="number" min="1" step="1" defaultValue={plan?.max_productos ?? 1000} /></label>
    <label>Disponibilidad<select name="activo" defaultValue={plan?.activo === false ? 'false' : 'true'}>
      <option value="true">Activo</option><option value="false">Inactivo</option>
    </select></label>
  </Form>
}

function CuentaSuscripcion({ cuenta, planes, sb, datos, Form, alCambiar }) {
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const listaPlanes = planes.filter((plan) => plan.activo || plan.id === cuenta.plan_id)
  const vigencia = cuenta.estado === 'prueba'
    ? `Prueba hasta ${fecha(cuenta.prueba_vence_en)}`
    : cuenta.periodo_hasta ? `Vigencia hasta ${fecha(cuenta.periodo_hasta)}` : 'Sin periodo vigente'

  const ejecutar = async (accion, mensaje) => {
    setOcupado(true)
    setError('')
    try {
      await accion()
      await alCambiar(mensaje)
    } catch (x) {
      setError(x.message || 'No se pudo actualizar la suscripción.')
    } finally {
      setOcupado(false)
    }
  }

  return <article className="plataforma-cuenta">
    <div className="plataforma-cuenta-cabecera">
      <div className="plataforma-cuenta-identidad">
        <span className="plataforma-cuenta-avatar">{cuenta.nombre_negocio.slice(0, 1).toUpperCase()}</span>
        <div><h3>{cuenta.nombre_negocio}</h3><p>{cuenta.correo_propietario || 'Sin correo de propietario'}{cuenta.nit ? ` · NIT ${cuenta.nit}` : ''}</p></div>
      </div>
      <EstadoSuscripcion estado={cuenta.estado} />
    </div>
    <div className="plataforma-cuenta-resumen">
      <div><small>Plan actual</small><strong>{cuenta.plan_nombre || 'Sin plan'}</strong><span>{pesos(cuenta.precio_mensual)} / mes</span></div>
      <div><small>Vigencia</small><strong>{vigencia}</strong><span>Último pago: {cuenta.ultimo_pago_en ? `${fecha(cuenta.ultimo_pago_en)} · ${pesos(cuenta.ultimo_pago_valor)}` : 'Sin pagos registrados'}</span></div>
      <div><small>Uso actual / límite</small><strong>{cuenta.sucursales_actuales} / {cuenta.max_sucursales} sucursales</strong><span>{cuenta.usuarios_actuales} / {cuenta.max_usuarios} usuarios · {cuenta.productos_actuales} / {cuenta.max_productos} productos</span></div>
    </div>
    <div className="plataforma-cuenta-acciones">
      <Form boton="Asignar plan" deshabilitado={!listaPlanes.length} onEnviar={(valores) =>
        datos(sb.rpc('asignar_plan_plataforma', {
          p_negocio: cuenta.negocio_id, p_plan: valores.plan,
        })).then(() => alCambiar('Plan actualizado.'))}>
        <label>Cambiar plan<select name="plan" required defaultValue={cuenta.plan_id || ''}>
          {listaPlanes.map((plan) => <option key={plan.id} value={plan.id}>{plan.nombre} · {pesos(plan.precio_mensual)}/mes</option>)}
        </select></label>
      </Form>
      <Form boton="Registrar pago y renovar" onEnviar={(valores) =>
        datos(sb.rpc('registrar_pago_suscripcion_plataforma', {
          p_negocio: cuenta.negocio_id,
          p_valor: Number(valores.valor),
          p_meses: Number(valores.meses),
          p_referencia: valores.referencia || null,
          p_nota: valores.nota || null,
        })).then(() => alCambiar('Pago registrado y suscripción renovada.'))}>
        <label>Valor recibido (COP)<input name="valor" required type="number" min="1" step="1000" defaultValue={cuenta.precio_mensual || ''} /></label>
        <label>Meses<input name="meses" required type="number" min="1" max="12" defaultValue="1" /></label>
        <label>Referencia<input name="referencia" maxLength="120" placeholder="Transferencia, recibo..." /></label>
        <label>Nota<input name="nota" maxLength="500" placeholder="Opcional" /></label>
      </Form>
      <button className="plataforma-boton-estado" disabled={ocupado}
        onClick={() => ejecutar(() => datos(sb.rpc('gestionar_estado_suscripcion_plataforma', {
          p_negocio: cuenta.negocio_id,
          p_estado: cuenta.estado === 'suspendida' ? 'activa' : 'suspendida',
          p_nota: null,
        })), cuenta.estado === 'suspendida' ? 'Cuenta reactivada.' : 'Cuenta suspendida.')}>
        {cuenta.estado === 'suspendida' ? 'Reactivar cuenta' : 'Suspender cuenta'}
      </button>
    </div>
    {error && <p className="error">{error}</p>}
  </article>
}

export default function Plataforma({ sb, datos, Marca, Form, onAbrirPOS, onCerrarSesion }) {
  const [pestana, setPestana] = useState('Cuentas')
  const [cuentas, setCuentas] = useState([])
  const [planes, setPlanes] = useState([])
  const [busqueda, setBusqueda] = useState('')
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [cargando, setCargando] = useState(true)
  const [nuevoPlan, setNuevoPlan] = useState(false)

  const cargar = useCallback(async () => {
    setCargando(true)
    setError('')
    try {
      const [cuentasActuales, planesActuales] = await Promise.all([
        datos(sb.rpc('listar_cuentas_plataforma')),
        datos(sb.rpc('listar_planes_plataforma')),
      ])
      setCuentas(cuentasActuales || [])
      setPlanes(planesActuales || [])
    } catch (x) {
      setError(x.message || 'No se pudo cargar la administración de TUPOS.')
    } finally {
      setCargando(false)
    }
  }, [sb, datos])

  useEffect(() => { cargar() }, [cargar])

  const guardarPlan = async (valores) => {
    await datos(sb.rpc('guardar_plan_plataforma', valores))
    setNuevoPlan(false)
    await cargar()
    setAviso('Plan guardado.')
  }

  const cuentasFiltradas = useMemo(() => {
    const texto = busqueda.trim().toLocaleLowerCase('es')
    if (!texto) return cuentas
    return cuentas.filter((cuenta) => [
      cuenta.nombre_negocio, cuenta.correo_propietario, cuenta.nit, cuenta.plan_nombre,
    ].some((valor) => String(valor || '').toLocaleLowerCase('es').includes(texto)))
  }, [busqueda, cuentas])

  const conteo = useMemo(() => ({
    total: cuentas.length,
    prueba: cuentas.filter((cuenta) => cuenta.estado === 'prueba').length,
    activas: cuentas.filter((cuenta) => cuenta.estado === 'activa').length,
    pendientes: cuentas.filter((cuenta) => ['vencida', 'suspendida'].includes(cuenta.estado)).length,
  }), [cuentas])

  const cambioCuenta = async (mensaje) => {
    await cargar()
    setAviso(mensaje)
  }

  return <main className="plataforma-shell">
    <header className="plataforma-topbar">
      <div><Marca /><span>ADMINISTRACIÓN DE PLATAFORMA</span></div>
      <div className="plataforma-topbar-acciones">
        <button className="boton-secundario" onClick={onAbrirPOS}>Abrir POS</button>
        <button className="boton-secundario" onClick={onCerrarSesion}>Cerrar sesión</button>
      </div>
    </header>
    <div className="plataforma-contenido">
      <div className="plataforma-titulo"><div><span className="kicker">GESTIÓN DE SUSCRIPCIONES</span><h1>Administración TUPOS</h1><p>Controla planes, cuentas y renovaciones manuales.</p></div>
        <button className="boton-secundario boton-actualizar" onClick={() => cargar()}>Actualizar datos</button>
      </div>
      <section className="plataforma-metricas">
        <article><small>Negocios</small><strong>{conteo.total}</strong></article>
        <article><small>En prueba</small><strong>{conteo.prueba}</strong></article>
        <article><small>Activas</small><strong>{conteo.activas}</strong></article>
        <article><small>Vencidas o suspendidas</small><strong>{conteo.pendientes}</strong></article>
      </section>
      <nav className="plataforma-pestanas" aria-label="Secciones de administración">
        {['Cuentas', 'Planes'].map((nombre) => <button key={nombre} className={pestana === nombre ? 'seleccionada' : ''}
          onClick={() => { setPestana(nombre); setAviso(''); setError('') }}>{nombre}</button>)}
      </nav>
      {error && <p className="mensaje mensaje-error">{error}</p>}
      {aviso && <p className="mensaje mensaje-exito">{aviso}</p>}
      {cargando ? <div className="plataforma-cargando">Cargando datos de suscripción…</div> : pestana === 'Cuentas'
        ? <section className="plataforma-cuentas">
          <div className="plataforma-lista-heading"><div><h2>Cuentas de negocio</h2><p>Las cuentas vencidas o suspendidas conservan acceso de solo lectura.</p></div>
            <input aria-label="Buscar cuentas" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar negocio, correo o NIT" />
          </div>
          {cuentasFiltradas.length
            ? cuentasFiltradas.map((cuenta) => <CuentaSuscripcion key={cuenta.negocio_id} cuenta={cuenta}
              planes={planes} sb={sb} datos={datos} Form={Form} alCambiar={cambioCuenta} />)
            : <div className="plataforma-vacio">No hay cuentas que coincidan con la búsqueda.</div>}
        </section>
        : <section className="plataforma-planes">
          <div className="plataforma-lista-heading"><div><h2>Planes disponibles</h2><p>Define precio mensual y límites de uso por cuenta.</p></div>
            <button className="boton-principal" onClick={() => setNuevoPlan((actual) => !actual)}>{nuevoPlan ? 'Cancelar' : 'Crear plan'}</button>
          </div>
          {nuevoPlan && <article className="plataforma-plan-card"><h3>Nuevo plan</h3><EditorPlan Form={Form} guardar={guardarPlan} /></article>}
          <div className="plataforma-plan-grid">{planes.map((plan) =>
            <article className="plataforma-plan-card" key={plan.id}>
              <div className="plataforma-plan-heading"><div><h3>{plan.nombre}</h3>
                <span className={`plataforma-estado ${plan.activo ? 'plataforma-estado-activa' : 'plataforma-estado-vencida'}`}>{plan.activo ? 'Activo' : 'Inactivo'}</span>
              </div>
                <strong>{pesos(plan.precio_mensual)}<small> / mes</small></strong></div>
              <EditorPlan plan={plan} Form={Form} guardar={guardarPlan} />
            </article>)}</div>
        </section>}
      <footer className="plataforma-pie">Prueba inicial de 7 días · Pagos registrados manualmente en COP</footer>
    </div>
  </main>
}
