import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createClient } from '@supabase/supabase-js'
import './estilos.css'

const { VITE_SUPABASE_URL: URL_, VITE_SUPABASE_KEY: KEY } = import.meta.env
const sb = URL_ && KEY ? createClient(URL_, KEY) : null
const pesos = (n) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 2 }).format(n || 0)
const datos = async (q) => { const { data, error } = await q; if (error) throw error; return data }

// Envuelve un formulario: entrega sus valores, evita doble envío y muestra errores
function Form({ onEnviar, boton, children }) {
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const enviar = async (e) => {
    e.preventDefault()
    const form = e.currentTarget
    setOcupado(true); setError('')
    try { await onEnviar(Object.fromEntries(new FormData(form))); form.reset() }
    catch (x) { setError(x.message) }
    finally { setOcupado(false) }
  }
  return <form onSubmit={enviar}>{children}<button disabled={ocupado}>{boton}</button>{error && <p className="error">{error}</p>}</form>
}
const Campo = ({ t, ...p }) => <label>{t}<input required {...p} /></label>
const Medio = ({ credito }) => <label>Pago<select name="medio">
  <option value="efectivo">Efectivo</option><option value="banco">Banco / transferencia</option>
  {credito && <option value="credito">Crédito</option>}
</select></label>
const Tabla = ({ cab, filas }) => <div className="tabla"><table>
  <thead><tr>{cab.map((c) => <th key={c}>{c}</th>)}</tr></thead>
  <tbody>{filas.map((f, i) => <tr key={i}>{f.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
</table></div>

function Acceso() {
  const [nuevo, setNuevo] = useState(false)
  const [aviso, setAviso] = useState('')
  return <main className="centro">
    <h1>POS</h1>
    <Form boton={nuevo ? 'Crear cuenta' : 'Entrar'} onEnviar={async ({ email, password }) => {
      const cred = { email, password }
      const r = await datos(nuevo ? sb.auth.signUp(cred) : sb.auth.signInWithPassword(cred))
      if (nuevo && !r.session) setAviso('Revisa tu correo para confirmar la cuenta.')
    }}>
      <Campo t="Correo" name="email" type="email" />
      <Campo t="Contraseña" name="password" type="password" minLength={8} />
    </Form>
    {aviso && <p>{aviso}</p>}
    <button className="enlace" onClick={() => setNuevo(!nuevo)}>{nuevo ? 'Ya tengo cuenta' : 'Crear una cuenta'}</button>
  </main>
}

function Venta({ d, ctx, recargar }) {
  const [carrito, setCarrito] = useState({})
  const [busca, setBusca] = useState('')
  const [clave, setClave] = useState(() => crypto.randomUUID())
  const stock = (p) => Number(p.existencias.find((e) => e.sucursal_id === ctx.sucursal)?.cantidad ?? 0)
  const poner = (id, n) => {
    setClave(crypto.randomUUID())
    setCarrito((c) => { const s = { ...c, [id]: n }; if (!(n > 0)) delete s[id]; return s })
  }
  const lista = d.productos.filter((p) => p.activo && `${p.codigo} ${p.nombre}`.toLowerCase().includes(busca.toLowerCase()))
  const items = Object.entries(carrito).map(([id, n]) => ({ p: d.productos.find((p) => p.id === id), n }))
  const total = items.reduce((s, { p, n }) => s + p.precio * n, 0)
  // Un lector de código de barras escribe el código y pulsa Enter
  const escanear = (e) => {
    if (e.key !== 'Enter') return
    const p = d.productos.find((p) => p.activo && p.codigo === busca.trim())
    if (p) { poner(p.id, (carrito[p.id] || 0) + 1); setBusca('') }
  }
  return <div className="columnas">
    <section>
      <input autoFocus placeholder="Escanea o busca un producto" value={busca} onChange={(e) => setBusca(e.target.value)} onKeyDown={escanear} />
      <div className="productos">{lista.map((p) => <button key={p.id} disabled={stock(p) <= 0} onClick={() => poner(p.id, (carrito[p.id] || 0) + 1)}>
        <strong>{p.nombre}</strong><span>{pesos(p.precio)}</span><small>Stock: {stock(p)}</small>
      </button>)}</div>
    </section>
    <section className="panel">
      <h2>Venta</h2>
      {items.map(({ p, n }) => <div className="linea" key={p.id}>
        <span>{p.nombre}</span>
        <input type="number" min="0" step="any" value={n} onChange={(e) => poner(p.id, Number(e.target.value))} />
        <b>{pesos(p.precio * n)}</b>
      </div>)}
      <p className="total">{pesos(total)}</p>
      <Form boton="Cobrar" onEnviar={async ({ medio, cliente }) => {
        await datos(sb.rpc('registrar_venta', {
          p_negocio: ctx.negocio, p_sucursal: ctx.sucursal, p_medio: medio, p_cliente: cliente || null, p_clave: clave,
          p_items: items.map(({ p, n }) => ({ producto_id: p.id, cantidad: n })),
        }))
        setCarrito({}); setClave(crypto.randomUUID()); await recargar()
      }}>
        <Medio credito />
        <label>Cliente<select name="cliente"><option value="">Consumidor final</option>
          {d.terceros.filter((t) => t.tipo === 'cliente').map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
        </select></label>
      </Form>
    </section>
  </div>
}

function Caja({ d, ctx, recargar }) {
  const [resultado, setResultado] = useState('')
  return <section className="panel">
    <h2>Caja</h2>
    {d.turno
      ? <Form boton="Cerrar caja" onEnviar={async ({ contado }) => {
          const dif = await datos(sb.rpc('cerrar_caja', { p_turno: d.turno.id, p_contado: Number(contado) }))
          setResultado(Number(dif) === 0 ? 'Caja cuadrada.' : `${dif > 0 ? 'Sobrante' : 'Faltante'}: ${pesos(Math.abs(dif))}`)
          await recargar()
        }}><p>Base inicial: {pesos(d.turno.base)}</p><Campo t="Efectivo contado" name="contado" type="number" min="0" step="any" /></Form>
      : <Form boton="Abrir caja" onEnviar={async ({ base }) => {
          await datos(sb.rpc('abrir_caja', { p_negocio: ctx.negocio, p_sucursal: ctx.sucursal, p_base: Number(base) }))
          setResultado(''); await recargar()
        }}><Campo t="Base en efectivo" name="base" type="number" min="0" step="any" /></Form>}
    <p>{resultado}</p>
  </section>
}

function Productos({ d, ctx, recargar }) {
  return <div className="columnas">
    <section><Tabla cab={['Código', 'Nombre', 'Precio', 'IVA', 'Stock']} filas={d.productos.map((p) =>
      [p.codigo, p.nombre, pesos(p.precio), `${p.iva_pct}%`, p.existencias.reduce((s, e) => s + Number(e.cantidad), 0)])} /></section>
    <section className="panel"><h2>Nuevo producto</h2>
      <Form boton="Guardar" onEnviar={async (v) => { await datos(sb.from('productos').insert({ ...v, negocio_id: ctx.negocio })); await recargar() }}>
        <Campo t="Código" name="codigo" /><Campo t="Nombre" name="nombre" />
        <Campo t="Precio de venta (con IVA)" name="precio" type="number" min="0" step="any" />
        <Campo t="IVA %" name="iva_pct" type="number" min="0" max="100" defaultValue="19" />
      </Form>
    </section>
  </div>
}

function Compras({ d, ctx, recargar }) {
  return <div className="columnas">
    <section className="panel"><h2>Entrada de mercancía</h2>
      <Form boton="Registrar compra" onEnviar={async ({ producto, cantidad, costo, medio, proveedor }) => {
        await datos(sb.rpc('registrar_compra', { p_negocio: ctx.negocio, p_sucursal: ctx.sucursal, p_medio: medio,
          p_proveedor: proveedor || null, p_items: [{ producto_id: producto, cantidad: Number(cantidad), costo: Number(costo) }] }))
        await recargar()
      }}>
        <label>Producto<select name="producto" required>{d.productos.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></label>
        <Campo t="Cantidad" name="cantidad" type="number" min="0.001" step="any" />
        <Campo t="Costo unitario sin IVA" name="costo" type="number" min="0" step="any" />
        <Medio credito />
        <label>Proveedor<select name="proveedor"><option value="">Sin proveedor</option>
          {d.terceros.filter((t) => t.tipo === 'proveedor').map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
        </select></label>
      </Form>
    </section>
    <section className="panel"><h2>Gasto</h2>
      <Form boton="Registrar gasto" onEnviar={async ({ detalle, valor, medio }) => {
        await datos(sb.rpc('registrar_gasto', { p_negocio: ctx.negocio, p_sucursal: ctx.sucursal, p_medio: medio, p_valor: Number(valor), p_detalle: detalle }))
        await recargar()
      }}><Campo t="Detalle" name="detalle" /><Campo t="Valor" name="valor" type="number" min="1" step="any" /><Medio /></Form>
    </section>
  </div>
}

function Terceros({ d, ctx, recargar }) {
  const nombre = (id) => d.terceros.find((t) => t.id === id)?.nombre ?? ''
  return <div className="columnas">
    <section>
      <h2>Saldos pendientes</h2>
      {d.pendientes.map((doc) => <div className="panel" key={doc.id}>
        <p>{doc.tipo === 'venta' ? 'Por cobrar a' : 'Por pagar a'} <b>{nombre(doc.tercero_id)}</b>: {pesos(doc.saldo)}</p>
        <Form boton="Abonar" onEnviar={async ({ valor, medio }) => {
          await datos(sb.rpc('registrar_abono', { p_documento: doc.id, p_medio: medio, p_valor: Number(valor) })); await recargar()
        }}><Campo t="Valor" name="valor" type="number" min="1" max={doc.saldo} step="any" /><Medio /></Form>
      </div>)}
      <Tabla cab={['Nombre', 'Tipo', 'Documento', 'Teléfono']} filas={d.terceros.map((t) => [t.nombre, t.tipo, t.documento, t.telefono])} />
    </section>
    <section className="panel"><h2>Nuevo cliente o proveedor</h2>
      <Form boton="Guardar" onEnviar={async (v) => { await datos(sb.from('terceros').insert({ ...v, negocio_id: ctx.negocio })); await recargar() }}>
        <label>Tipo<select name="tipo"><option value="cliente">Cliente</option><option value="proveedor">Proveedor</option></select></label>
        <Campo t="Nombre" name="nombre" /><Campo t="NIT / cédula" name="documento" required={false} />
        <Campo t="Teléfono" name="telefono" required={false} /><Campo t="Cupo de crédito" name="cupo_credito" type="number" min="0" defaultValue="0" />
      </Form>
    </section>
  </div>
}

const Contabilidad = ({ d }) => <section><h2>Balance de comprobación</h2>
  <Tabla cab={['Cuenta', 'Nombre', 'Débitos', 'Créditos', 'Saldo']}
    filas={d.balance.map((c) => [c.codigo, c.nombre, pesos(c.debitos), pesos(c.creditos), pesos(c.saldo)])} /></section>

const VISTAS = { Venta, Caja, Productos, 'Compras y gastos': Compras, 'Clientes y proveedores': Terceros, Contabilidad }

function Panel({ usuario }) {
  const [ctx, setCtx] = useState()
  const [d, setD] = useState()
  const [vista, setVista] = useState('Venta')
  const [error, setError] = useState('')

  const iniciar = useCallback(async () => {
    const m = await datos(sb.from('miembros').select('negocio_id, rol').eq('usuario_id', usuario).limit(1))
    if (!m.length) return setCtx(null)
    const s = await datos(sb.from('sucursales').select('id').eq('negocio_id', m[0].negocio_id).limit(1))
    setCtx({ negocio: m[0].negocio_id, rol: m[0].rol, sucursal: s[0].id })
  }, [usuario])

  const recargar = useCallback(async () => {
    const de = (t, cols = '*') => sb.from(t).select(cols).eq('negocio_id', ctx.negocio)
    const [productos, terceros, turnos, pendientes, balance] = await Promise.all([
      datos(de('productos', '*, existencias(sucursal_id, cantidad)').order('nombre')),
      datos(de('terceros').order('nombre')),
      datos(de('turnos_caja').eq('sucursal_id', ctx.sucursal).eq('usuario_id', usuario).is('cerrado_en', null)),
      datos(de('documentos').gt('saldo', 0).order('fecha')),
      datos(de('balance_comprobacion').order('codigo')),
    ])
    setD({ productos, terceros, turno: turnos[0], pendientes, balance })
  }, [ctx, usuario])

  useEffect(() => { iniciar().catch((e) => setError(e.message)) }, [iniciar])
  useEffect(() => { if (ctx) recargar().catch((e) => setError(e.message)) }, [ctx, recargar])

  if (error) return <main className="centro"><p className="error">{error}</p></main>
  if (ctx === null) return <main className="centro"><h1>Tu negocio</h1>
    <Form boton="Crear negocio" onEnviar={async ({ nombre, nit }) => { await datos(sb.rpc('crear_negocio', { p_nombre: nombre, p_nit: nit || null })); await iniciar() }}>
      <Campo t="Nombre del negocio" name="nombre" /><Campo t="NIT (opcional)" name="nit" required={false} />
    </Form></main>
  if (!d) return <main className="centro">Cargando…</main>

  const nombres = Object.keys(VISTAS).filter((v) => ctx.rol !== 'cajero' || ['Venta', 'Caja'].includes(v))
  const Vista = VISTAS[vista]
  return <>
    <nav>{nombres.map((v) => <button key={v} className={v === vista ? 'activo' : ''} onClick={() => setVista(v)}>{v}</button>)}
      <button onClick={() => sb.auth.signOut()}>Salir</button></nav>
    <main>{!d.turno && vista === 'Venta' && <p className="error">Abre la caja antes de vender.</p>}<Vista d={d} ctx={ctx} recargar={recargar} /></main>
  </>
}

function App() {
  const [sesion, setSesion] = useState()
  useEffect(() => {
    if (!sb) return
    const { data } = sb.auth.onAuthStateChange((_e, s) => setSesion(s))
    return () => data.subscription.unsubscribe()
  }, [])
  if (!sb) return <main className="centro">Falta configurar VITE_SUPABASE_URL y VITE_SUPABASE_KEY.</main>
  if (sesion === undefined) return null
  return sesion ? <Panel key={sesion.user.id} usuario={sesion.user.id} /> : <Acceso />
}

createRoot(document.getElementById('raiz')).render(<StrictMode><App /></StrictMode>)
