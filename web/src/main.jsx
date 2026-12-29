import { createContext, StrictMode, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { createClient } from '@supabase/supabase-js'
import Plataforma from './Plataforma.jsx'
import './estilos.css'

const { VITE_SUPABASE_URL: URL_, VITE_SUPABASE_KEY: KEY } = import.meta.env
const sb = URL_ && KEY ? createClient(URL_, KEY) : null
const pesos = (n) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 2 }).format(n || 0)
const fechaLarga = new Intl.DateTimeFormat('es-CO', { dateStyle: 'full' })
const horaCorta = (value) => new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit' }).format(new Date(value))
const fechaHora = (value) => new Intl.DateTimeFormat('es-CO', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
// Mismo redondeo que la base de datos (precio a 2 decimales, cantidad a 3)
const importe = (precio, cantidad) => Math.round(Math.round(Number(precio || 0) * 100) * Math.round(Number(cantidad || 0) * 1000) / 1000) / 100
const sumar = (valores) => valores.reduce((s, v) => s + Math.round(v * 100), 0) / 100
const datos = async (q) => { const { data, error } = await q; if (error) throw error; return data }
const FILTROS_VENTAS_INICIALES = {
  sucursal: 'todas', cliente: 'todos', estado: 'todos', medio: 'todos',
  desde: '', hasta: '', horaDesde: '00:00', horaHasta: '23:59',
}
const FILTROS_MOVIMIENTOS_INICIALES = {
  tipo: 'todos', sucursal: 'todas', proveedor: 'todos', estado: 'todos', medio: 'todos',
  desde: '', hasta: '', horaDesde: '00:00', horaHasta: '23:59',
}
const FILTROS_LIBRO_INICIALES = {
  tipo: 'todos', sucursal: 'todas', cuenta: 'todas', desde: '', hasta: '',
  horaDesde: '00:00', horaHasta: '23:59',
}
const FILTROS_TURNOS_INICIALES = { sucursal: 'todas', estado: 'todos', desde: '', hasta: '' }
const FILTROS_ABONOS_INICIALES = {
  tipo: 'todos', sucursal: 'todas', tercero: 'todos', medio: 'todos',
  desde: '', hasta: '', horaDesde: '00:00', horaHasta: '23:59',
}
const FILTROS_CARTERA_INICIALES = {
  tercero: 'todos', sucursal: 'todas', medio: 'todos', desde: '', hasta: '',
}
function consultarVentasPOS(negocio, filtros) {
  let consulta = sb.from('documentos').select('*', { count: 'exact' })
    .eq('negocio_id', negocio).eq('tipo', 'venta')
  if (filtros.sucursal !== 'todas') consulta = consulta.eq('sucursal_id', filtros.sucursal)
  if (filtros.cliente === 'sin_cliente') consulta = consulta.is('tercero_id', null)
  else if (filtros.cliente !== 'todos') consulta = consulta.eq('tercero_id', filtros.cliente)
  if (filtros.estado === 'pendiente') consulta = consulta.gt('saldo', 0)
  else if (filtros.estado === 'pagada') consulta = consulta.eq('saldo', 0)
  if (filtros.medio !== 'todos') consulta = consulta.eq('medio', filtros.medio)
  if (filtros.desde) consulta = consulta.gte('fecha', new Date(`${filtros.desde}T00:00:00`).toISOString())
  if (filtros.hasta) {
    const limite = new Date(`${filtros.hasta}T00:00:00`)
    limite.setDate(limite.getDate() + 1)
    consulta = consulta.lt('fecha', limite.toISOString())
  }
  return consulta.order('fecha', { ascending: false }).order('id', { ascending: false })
}
function consultarMovimientosCompra(negocio, filtros) {
  let consulta = sb.from('documentos').select('*', { count: 'exact' }).eq('negocio_id', negocio)
  if (filtros.proveedor === 'sin_proveedor') consulta = consulta.eq('tipo', 'compra').is('tercero_id', null)
  else if (filtros.tipo === 'todos') consulta = consulta.in('tipo', ['compra', 'gasto'])
  else consulta = consulta.eq('tipo', filtros.tipo)
  if (filtros.sucursal !== 'todas') consulta = consulta.eq('sucursal_id', filtros.sucursal)
  if (filtros.proveedor !== 'todos' && filtros.proveedor !== 'sin_proveedor') consulta = consulta.eq('tercero_id', filtros.proveedor)
  if (filtros.estado === 'pendiente') consulta = consulta.gt('saldo', 0)
  else if (filtros.estado === 'pagado') consulta = consulta.eq('saldo', 0)
  if (filtros.medio !== 'todos') consulta = consulta.eq('medio', filtros.medio)
  if (filtros.desde) consulta = consulta.gte('fecha', new Date(`${filtros.desde}T00:00:00`).toISOString())
  if (filtros.hasta) {
    const limite = new Date(`${filtros.hasta}T00:00:00`)
    limite.setDate(limite.getDate() + 1)
    consulta = consulta.lt('fecha', limite.toISOString())
  }
  return consulta.order('fecha', { ascending: false }).order('id', { ascending: false })
}
function consultarAsientos(negocio, filtros) {
  let consulta = sb.from('asientos').select(
    'id, documento_id, concepto, fecha, partidas(id, cuenta, debito, credito), documentos(sucursal_id, tipo)',
    { count: 'exact' },
  ).eq('negocio_id', negocio)
  if (filtros.desde) consulta = consulta.gte('fecha', new Date(`${filtros.desde}T00:00:00`).toISOString())
  if (filtros.hasta) {
    const limite = new Date(`${filtros.hasta}T00:00:00`)
    limite.setDate(limite.getDate() + 1)
    consulta = consulta.lt('fecha', limite.toISOString())
  }
  return consulta.order('fecha', { ascending: false }).order('id', { ascending: false })
}
function consultarTurnos(negocio, filtros) {
  let consulta = sb.from('turnos_caja').select('*', { count: 'exact' }).eq('negocio_id', negocio)
  if (filtros.sucursal !== 'todas') consulta = consulta.eq('sucursal_id', filtros.sucursal)
  if (filtros.estado === 'abierto') consulta = consulta.is('cerrado_en', null)
  else if (filtros.estado === 'cerrado') consulta = consulta.not('cerrado_en', 'is', null)
  if (filtros.desde) consulta = consulta.gte('abierto_en', new Date(`${filtros.desde}T00:00:00`).toISOString())
  if (filtros.hasta) {
    const limite = new Date(`${filtros.hasta}T00:00:00`)
    limite.setDate(limite.getDate() + 1)
    consulta = consulta.lt('abierto_en', limite.toISOString())
  }
  return consulta.order('abierto_en', { ascending: false }).order('id', { ascending: false })
}
function consultarAbonos(negocio, filtros) {
  let consulta = sb.from('abonos').select(
    'id, documento_id, turno_id, medio, valor, fecha, documentos(id, tipo, tercero_id, sucursal_id, total, saldo)',
    { count: 'exact' },
  ).eq('negocio_id', negocio)
  if (filtros.medio !== 'todos') consulta = consulta.eq('medio', filtros.medio)
  if (filtros.desde) consulta = consulta.gte('fecha', new Date(`${filtros.desde}T00:00:00`).toISOString())
  if (filtros.hasta) {
    const limite = new Date(`${filtros.hasta}T00:00:00`)
    limite.setDate(limite.getDate() + 1)
    consulta = consulta.lt('fecha', limite.toISOString())
  }
  return consulta.order('fecha', { ascending: false }).order('id', { ascending: false })
}
const documentoDelAsiento = (asiento) => Array.isArray(asiento.documentos) ? asiento.documentos[0] : asiento.documentos
const documentoDelAbono = (abono) => Array.isArray(abono.documentos) ? abono.documentos[0] : abono.documentos
function LogoComprobante({ ctx }) {
  const [error, setError] = useState(false)
  const path = ctx.configuracion?.logo_path
  const url = path ? sb.storage.from('pos-logos').getPublicUrl(path).data.publicUrl : ''
  useEffect(() => setError(false), [url])
  return url && !error
    ? <img className="comprobante-logo-imagen" src={url} alt={`Logo de ${ctx.nombre}`} onError={() => setError(true)} />
    : <span className="comprobante-logo">P</span>
}
const tipoDelAsiento = (asiento) => asiento.concepto === 'Venta' ? 'venta'
  : asiento.concepto === 'Compra' ? 'compra'
    : asiento.concepto === 'Abono' ? 'abono'
      : asiento.concepto.startsWith('Gasto:') ? 'gasto' : 'otro'
const ICONOS = {
  Resumen: <><rect x="3" y="3" width="8" height="8" rx="2" /><rect x="13" y="3" width="8" height="5" rx="2" /><rect x="13" y="10" width="8" height="11" rx="2" /><rect x="3" y="13" width="8" height="8" rx="2" /></>,
  Venta: <><path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h8.9a2 2 0 0 0 2-1.6L22 8H6" /><circle cx="10" cy="20" r="1" /><circle cx="18" cy="20" r="1" /></>,
  POS: <><path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h8.9a2 2 0 0 0 2-1.6L22 8H6" /><circle cx="10" cy="20" r="1" /><circle cx="18" cy="20" r="1" /></>,
  Caja: <><rect x="3" y="6" width="18" height="14" rx="3" /><path d="M3 10h18M7 6V4h10v2M15 15h3" /><circle cx="8" cy="15" r="1" /></>,
  Productos: <><path d="m12 3 9 5-9 5-9-5 9-5Z" /><path d="m3 8 9 5 9-5M3 8v9l9 5 9-5V8M12 13v9" /></>,
  'Compras y gastos': <><path d="M4 7h15l-3-3M20 17H5l3 3" /><path d="M19 7a7 7 0 0 1 1 10M5 17A7 7 0 0 1 4 7" /></>,
  'Clientes y proveedores': <><path d="M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2" /><circle cx="9.5" cy="7" r="4" /><path d="M20 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" /></>,
  Contabilidad: <><path d="M4 19V5M4 19h17" /><rect x="7" y="12" width="3" height="4" rx="1" /><rect x="12" y="8" width="3" height="8" rx="1" /><rect x="17" y="4" width="3" height="12" rx="1" /></>,
  Configuración: <><path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z" /><path d="m19.4 15 .1.1 1.4 1.1-1.5 2.6-1.7-.6a8 8 0 0 1-1.5.9l-.3 1.8h-3l-.3-1.8a8 8 0 0 1-1.5-.9l-1.7.6-1.5-2.6 1.4-1.1a7 7 0 0 1 0-1.8l-1.4-1.1 1.5-2.6 1.7.6a8 8 0 0 1 1.5-.9l.3-1.8h3l.3 1.8a8 8 0 0 1 1.5.9l1.7-.6 1.5 2.6-1.4 1.1a7 7 0 0 1-.1 1.7Z" /></>,
  Cartera: <><path d="M5 3h10l4 4v14H5zM14 3v5h5M8 13h8M8 17h5" /></>,
  Actualizar: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.6 9A7 7 0 0 1 18 6l2 6M4 12l2 6a7 7 0 0 0 12.4-3" /></>,
  Ver: <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
  Editar: <><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" /></>,
  Imprimir: <><path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><path d="M6 14h12v7H6z" /><path d="M18 12h.01" /></>,
}
const CLASES_ICONO = { Resumen: 'resumen', Venta: 'venta', POS: 'venta', Caja: 'caja', Productos: 'productos', 'Compras y gastos': 'compras', 'Clientes y proveedores': 'clientes', Contabilidad: 'contabilidad', Configuración: 'configuracion' }
const Icono = ({ nombre, tamano = 18 }) => <svg aria-hidden="true" width={tamano} height={tamano} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{ICONOS[nombre]}</svg>
const DESCRIPCIONES = {
  Resumen: 'Indicadores y actividad reciente de tu negocio.',
  POS: 'Busca productos, arma el pedido y cobra desde el punto de venta.',
  Caja: 'Controla la apertura, el efectivo y el cierre de tu turno.',
  Productos: 'Administra precios, impuestos y existencias.',
  'Compras y gastos': 'Registra entradas de mercancía y gastos operativos.',
  'Clientes y proveedores': 'Consulta terceros y gestiona saldos pendientes.',
  Contabilidad: 'Consulta los movimientos resumidos por cuenta contable.',
  Configuración: 'Administra el negocio, las sucursales, el equipo y las preferencias.',
}
const SUBMODULOS_PRODUCTO = ['Inventario', 'Nuevo producto', 'Alertas']
const SUBMODULOS_POS = ['Nueva venta', 'Ventas POS']
const SUBMODULOS_COMPRAS = ['Registrar compra', 'Registrar gasto', 'Historial']
const SUBMODULOS_CONTABILIDAD = ['Balance de comprobación', 'Libro diario']
const SUBMODULOS_CAJA = ['Turno actual', 'Historial de turnos']
const SUBMODULOS_TERCEROS = ['Cartera', 'Directorio', 'Historial de abonos', 'Nuevo contacto']
const SUBMODULOS_CONFIGURACION = ['Negocio', 'Sucursales', 'Equipo', 'Preferencias']
const ContextoSoloLectura = createContext(false)
const DESCRIPCIONES_PRODUCTO = {
  Inventario: 'Consulta existencias, precios y referencias.',
  'Nuevo producto': 'Registra o actualiza los datos de tu catálogo.',
  Alertas: 'Revisa los productos que requieren atención.',
}
const DESCRIPCIONES_POS = {
  'Nueva venta': 'Busca productos, arma el pedido y cobra desde el punto de venta.',
  'Ventas POS': 'Consulta, imprime y corrige las ventas registradas en esta sucursal.',
}
const DESCRIPCIONES_COMPRAS = {
  'Registrar compra': 'Registra mercancía recibida y actualiza el inventario.',
  'Registrar gasto': 'Controla los egresos operativos del negocio.',
  Historial: 'Consulta, filtra e imprime soportes internos de compras y gastos.',
}
const DESCRIPCIONES_CONTABILIDAD = {
  'Balance de comprobación': 'Consulta débitos, créditos y saldos acumulados por cuenta.',
  'Libro diario': 'Revisa los asientos generados por ventas, compras, gastos y abonos.',
}
const DESCRIPCIONES_CAJA = {
  'Turno actual': 'Controla la apertura, el efectivo y el cierre del turno.',
  'Historial de turnos': 'Consulta cierres, diferencias y movimientos por sucursal.',
}
const DESCRIPCIONES_TERCEROS = {
  Cartera: 'Gestiona cuentas por cobrar, cuentas por pagar y sus abonos.',
  Directorio: 'Consulta y actualiza clientes y proveedores.',
  'Historial de abonos': 'Revisa los pagos y recaudos aplicados a documentos.',
  'Nuevo contacto': 'Registra un cliente o proveedor con sus datos comerciales.',
}
const DESCRIPCIONES_CONFIGURACION = {
  Negocio: 'Actualiza los datos de identificación del negocio.',
  Sucursales: 'Organiza las ubicaciones donde opera tu negocio.',
  Equipo: 'Invita cajeros y administra los roles del equipo.',
  Preferencias: 'Define impuestos predeterminados, pagos y comprobantes.',
}

// Envuelve un formulario: entrega sus valores, evita doble envío y muestra errores
function Form({ onEnviar, boton, children, deshabilitado = false, permitirSoloLectura = false }) {
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const soloLectura = useContext(ContextoSoloLectura) && !permitirSoloLectura
  const enviar = async (e) => {
    e.preventDefault()
    if (soloLectura) return
    const form = e.currentTarget
    setOcupado(true); setError('')
    try {
      const valores = {}
      for (const [nombre, valor] of new FormData(form)) {
        if (valor instanceof File && !valor.size) continue
        if (Object.prototype.hasOwnProperty.call(valores, nombre)) {
          valores[nombre] = Array.isArray(valores[nombre]) ? [...valores[nombre], valor] : [valores[nombre], valor]
        } else valores[nombre] = valor
      }
      await onEnviar(valores)
      form.reset()
    }
    catch (x) { setError(x.message) }
    finally { setOcupado(false) }
  }
  return <form className={soloLectura ? 'formulario-solo-lectura' : ''}
    data-permitir-solo-lectura={permitirSoloLectura || undefined}
    onSubmit={enviar}>{children}<button disabled={ocupado || deshabilitado || soloLectura}>{boton}</button>{error && <p className="error">{error}</p>}</form>
}
const Campo = ({ t, ...p }) => <label>{t}<input required {...p} /></label>
const TIPOS_FOLLETO = {
  pdf: 'application/pdf', csv: 'text/csv', zip: 'application/zip', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}
const UNIDADES = [
  { grupo: 'Unidades y empaque', opciones: ['unidad', 'pieza', 'docena', 'par', 'caja', 'paquete', 'bolsa', 'bulto', 'saco', 'rollo', 'botella', 'lata'] },
  { grupo: 'Peso', opciones: ['kg', 'g', 'lb', 'ton'] },
  { grupo: 'Volumen', opciones: ['L', 'ml', 'galón'] },
  { grupo: 'Longitud y área', opciones: ['m', 'cm', 'mm', 'm²'] },
  { grupo: 'Tiempo y servicios', opciones: ['servicio', 'hora', 'día'] },
]
const UNIDADES_VALIDAS = UNIDADES.flatMap(({ opciones }) => opciones)
function UnidadMedida({ valor }) {
  const unidadInicial = UNIDADES_VALIDAS.includes(valor) ? valor : 'otra'
  const [unidad, setUnidad] = useState(unidadInicial)
  return <>
    <label>Unidad de medida<select name="unidad" value={unidad} onChange={(e) => setUnidad(e.target.value)}>
      {UNIDADES.map(({ grupo, opciones }) => <optgroup key={grupo} label={grupo}>{opciones.map((opcion) => <option key={opcion} value={opcion}>{opcion}</option>)}</optgroup>)}
      <option value="otra">Otra unidad…</option>
    </select></label>
    {unidad === 'otra' && <label>Especifica la unidad<input name="unidad_personalizada" required defaultValue={UNIDADES_VALIDAS.includes(valor) ? '' : valor || ''} placeholder="Ej. bandeja, arroba, m³" /> </label>}
  </>
}
const ETIQUETAS_MEDIO = {
  efectivo: 'Efectivo',
  banco: 'Banco / transferencia',
  tarjeta_debito: 'Tarjeta débito',
  tarjeta_credito: 'Tarjeta crédito',
  transferencia: 'Transferencia bancaria',
  nequi: 'Nequi',
  daviplata: 'DaviPlata',
  pse: 'PSE',
  qr: 'Pago con código QR',
  credito: 'Crédito',
}
const MEDIOS_PAGO_CONFIGURACION = ['efectivo', 'banco', 'credito']
const MEDIOS_PAGO_POS = Object.keys(ETIQUETAS_MEDIO)
const etiquetaMedio = (medio) => ETIQUETAS_MEDIO[medio] || medio
const Medio = ({ credito, value, onChange, medios = ['efectivo', 'banco', 'credito'] }) => {
  const opciones = medios.filter((medio) => medio !== 'credito' || credito)
  if (value && !opciones.includes(value)) opciones.unshift(value)
  return <label>Medio de pago<select name="medio" {...(value ? { value, onChange } : {})}>
    {opciones.map((medio) => <option key={medio} value={medio}>{ETIQUETAS_MEDIO[medio] || medio}</option>)}
  </select></label>
}
const Tabla = ({ cab, filas }) => <div className="tabla"><table>
  <thead><tr>{cab.map((c) => <th key={c}>{c}</th>)}</tr></thead>
  <tbody>{filas.map((f, i) => <tr key={i}>{f.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
</table></div>

function ModalClienteRapido({ ctx, onClose, onCreado }) {
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const enviar = async (e) => {
    e.preventDefault()
    setOcupado(true); setError('')
    const form = e.currentTarget
    const valores = Object.fromEntries(new FormData(form))
    try {
      const id = await datos(sb.rpc('crear_cliente_rapido', {
        p_negocio: ctx.negocio, p_nombre: valores.nombre,
        p_documento: valores.documento || null, p_telefono: valores.telefono || null,
      }))
      await onCreado(id)
    } catch (x) { setError(x.message) }
    finally { setOcupado(false) }
  }
  return <div className="modal-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
    <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="cliente-modal-titulo">
      <div className="modal-cabecera"><div><span className="kicker">CLIENTE NUEVO</span><h2 id="cliente-modal-titulo">Crear cliente</h2></div><button type="button" className="modal-cerrar" aria-label="Cerrar" onClick={onClose}>×</button></div>
      <form className="modal-form" onSubmit={enviar}>
        <label>Nombre completo o razón social<input name="nombre" required autoFocus maxLength="160" /></label>
        <label>Documento (opcional)<input name="documento" maxLength="40" /></label>
        <label>Teléfono (opcional)<input name="telefono" type="tel" maxLength="40" /></label>
        {error && <p className="error">{error}</p>}
        <div className="modal-acciones"><button className="boton-secundario" type="button" onClick={onClose}>Cancelar</button><button disabled={ocupado}>{ocupado ? 'Guardando…' : 'Crear cliente'}</button></div>
      </form>
    </section>
  </div>
}

function ModalVenta({ detalle, productos, terceros, ctx, permitirEditar, onClose, onGuardar }) {
  const [editando, setEditando] = useState(Boolean(detalle.iniciarEdicion))
  const [lineas, setLineas] = useState([])
  const [medio, setMedio] = useState(detalle.documento.medio)
  const [cliente, setCliente] = useState(detalle.documento.tercero_id || '')
  const [efectivoRecibido, setEfectivoRecibido] = useState(detalle.documento.valor_recibido == null ? '' : String(detalle.documento.valor_recibido))
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => {
    setLineas(detalle.lineas.map((l) => ({
      producto_id: l.producto_id, nombre: l.producto_nombre,
      cantidad: Number(l.cantidad), precio: Number(l.valor_unitario),
    })))
    setEditando(Boolean(detalle.iniciarEdicion))
    setMedio(detalle.documento.medio)
    setCliente(detalle.documento.tercero_id || '')
    setEfectivoRecibido(detalle.documento.valor_recibido == null ? '' : String(detalle.documento.valor_recibido))
    setMotivo('')
    setError('')
  }, [detalle])
  useEffect(() => {
    if (!detalle.imprimir) return undefined
    const temporizador = window.setTimeout(() => window.print(), 100)
    return () => window.clearTimeout(temporizador)
  }, [detalle])
  const total = sumar(lineas.map((l) => importe(l.precio, l.cantidad)))
  const totalNeto = Number(detalle.documento.total) - Number(detalle.documento.iva || 0)
  const nombreSucursal = ctx.sucursales.find((s) => s.id === detalle.documento.sucursal_id)?.nombre || ctx.sucursalNombre
  const clienteActual = terceros.find((t) => t.id === detalle.documento.tercero_id)
  const cambiarLinea = (indice, cambio) => setLineas((actuales) => actuales.map((l, i) => i === indice ? { ...l, ...cambio } : l))
  const guardar = async (e) => {
    e.preventDefault(); setError(''); setOcupado(true)
    try {
      await onGuardar({ medio, cliente: cliente || null, motivo, items: lineas, recibido: efectivoRecibido })
      setEditando(false)
    } catch (x) { setError(x.message) }
    finally { setOcupado(false) }
  }
  return <div className="modal-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !ocupado) onClose() }}>
    <section className={`modal-card modal-venta${editando ? ' modal-editar' : ''}`} role="dialog" aria-modal="true" aria-labelledby="venta-modal-titulo">
      <div className="modal-cabecera no-imprimir"><div><span className="kicker">{editando ? 'CORRECCIÓN AUDITADA' : 'COMPROBANTE INTERNO'}</span><h2 id="venta-modal-titulo">{editando ? 'Editar venta' : 'Detalle de venta'}</h2></div><button type="button" className="modal-cerrar" aria-label="Cerrar" onClick={onClose}>×</button></div>
      {!editando ? <div className="comprobante-print">
        <header className="comprobante-encabezado">
          <LogoComprobante ctx={ctx} />
          <strong>{ctx.nombre}</strong>
          {ctx.nit && <small>NIT: {ctx.nit}</small>}
          <small>{nombreSucursal}</small>
        </header>
        <div className="comprobante-aviso">RECIBO DE VENTA POS · NO ES FACTURA ELECTRÓNICA DIAN</div>
        <div className="comprobante-documento"><strong>COMPROBANTE DE VENTA</strong><span>N.º POS-{String(detalle.documento.id).slice(0, 8).toUpperCase()}</span></div>
        <div className="comprobante-detalles">
          <div><span>Fecha</span><strong>{fechaHora(detalle.documento.fecha)}</strong></div>
          <div><span>Sucursal</span><strong>{nombreSucursal}</strong></div>
          <div><span>Cliente</span><strong>{clienteActual?.nombre || 'Cliente final'}</strong></div>
          {clienteActual?.documento && <div><span>NIT / documento</span><strong>{clienteActual.documento}</strong></div>}
          {clienteActual?.telefono && <div><span>Teléfono</span><strong>{clienteActual.telefono}</strong></div>}
        </div>
        <div className="comprobante-lineas"><div className="comprobante-fila comprobante-titulos"><span>Producto</span><span>Cant.</span><span>Precio</span><span>Total</span></div>
          {detalle.lineas.map((l) => {
            const producto = productos.find((p) => p.id === l.producto_id)
            return <div className="comprobante-fila" key={l.id}>
              <span><strong>{l.producto_nombre || producto?.nombre || 'Producto'}</strong><small>{l.producto_codigo || producto?.sku || producto?.codigo || ''}</small></span>
              <span>{Number(l.cantidad)}{l.producto_unidad ? ` ${l.producto_unidad}` : producto?.unidad ? ` ${producto.unidad}` : ''}</span>
              <span>{pesos(l.valor_unitario)}</span><b>{pesos(importe(l.valor_unitario, l.cantidad))}</b>
            </div>
          })}
        </div>
        <div className="comprobante-resumen">
          <div><span>Subtotal</span><strong>{pesos(totalNeto)}</strong></div>
          <div><span>Impuestos incluidos (IVA)</span><strong>{pesos(detalle.documento.iva)}</strong></div>
          <div className="comprobante-total"><span>{detalle.documento.medio === 'credito' ? 'Total de la venta' : 'Total'}</span><strong>{pesos(detalle.documento.total)}</strong></div>
        </div>
        <div className="comprobante-pago">
          <strong>FORMA DE PAGO: {etiquetaMedio(detalle.documento.medio).toUpperCase()}</strong>
          {detalle.documento.valor_recibido != null && <div><span>{detalle.documento.medio === 'efectivo' ? 'Efectivo recibido' : detalle.documento.medio === 'credito' ? 'Abono inicial' : 'Pago recibido'}</span><b>{pesos(detalle.documento.valor_recibido)}</b></div>}
          {detalle.documento.medio === 'efectivo' && detalle.documento.cambio != null && <div><span>Cambio</span><b>{pesos(detalle.documento.cambio)}</b></div>}
          {Number(detalle.documento.saldo) > 0 && <div className="comprobante-saldo"><span>Saldo pendiente</span><b>{pesos(detalle.documento.saldo)}</b></div>}
        </div>
        {detalle.documento.detalle && <div className="comprobante-observaciones"><strong>Observaciones</strong><span>{detalle.documento.detalle}</span></div>}
        <div className="comprobante-pie"><strong>{ctx.configuracion?.pie_comprobante || 'Gracias por tu compra.'}</strong><small>Documento interno de control comercial. No reemplaza factura electrónica DIAN.</small></div>
        <div className="modal-acciones no-imprimir">
          {permitirEditar && <button type="button" className="boton-secundario" onClick={() => { setEditando(true); setError('') }}>Editar venta</button>}
          <button type="button" className="boton-secundario" onClick={onClose}>Cerrar</button><button type="button" onClick={() => window.print()}>Imprimir comprobante</button>
        </div>
      </div> : <form className="modal-form" onSubmit={guardar}>
        <p className="mensaje mensaje-aviso">La corrección actualizará inventario, cartera, caja y contabilidad. El cambio quedará registrado con su motivo.</p>
        <div className="venta-edicion-campos"><label>Cliente<select value={cliente} onChange={(e) => setCliente(e.target.value)}><option value="">Consumidor final</option>{terceros.filter((t) => t.tipo === 'cliente').map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}</select></label>        <Medio credito medios={MEDIOS_PAGO_POS} value={medio} onChange={(e) => { setMedio(e.target.value); if (e.target.value === 'efectivo' && Number(efectivoRecibido) < total) setEfectivoRecibido(total.toFixed(2)) }} /></div>
        <label>Agregar producto<select value="" onChange={(e) => {
          const p = productos.find((x) => x.id === e.target.value)
          if (p) setLineas((actuales) => {
            const existe = actuales.some((l) => l.producto_id === p.id)
            return existe
              ? actuales.map((l) => l.producto_id === p.id ? { ...l, cantidad: Number(l.cantidad) + 1 } : l)
              : [...actuales, { producto_id: p.id, nombre: p.nombre, cantidad: 1, precio: Number(p.precio) }]
          })
        }}><option value="">Selecciona del catálogo…</option>{productos.filter((p) => p.activo && p.existencias?.some((x) => x.sucursal_id === detalle.documento.sucursal_id)).map((p) => <option key={p.id} value={p.id}>{p.nombre} · {pesos(p.precio)}</option>)}</select></label>
        <div className="venta-edicion-lineas">{lineas.map((l, i) => <div className="venta-edicion-linea" key={`${l.producto_id}-${i}`}>
          <strong>{l.nombre || productos.find((p) => p.id === l.producto_id)?.nombre || 'Producto'}</strong><label>Cantidad<input type="number" min="0.001" step="0.001" required value={l.cantidad} onChange={(e) => cambiarLinea(i, { cantidad: e.target.value })} /></label>
          <label>Precio unitario<input type="number" min="0" step="0.01" required value={l.precio} onChange={(e) => cambiarLinea(i, { precio: e.target.value })} /></label>
          <button type="button" className="pos-quitar" aria-label={`Quitar ${l.nombre}`} onClick={() => setLineas((actuales) => actuales.filter((_, indice) => indice !== i))}>×</button>
        </div>)}</div>
        <div className="venta-edicion-total"><span>Nuevo total</span><strong>{pesos(total)}</strong></div>
        {medio === 'efectivo' && <label>Efectivo recibido<input type="number" min={total} step="0.01" required value={efectivoRecibido} onChange={(e) => setEfectivoRecibido(e.target.value)} /><small>{Number(efectivoRecibido || 0) < total ? 'Faltante' : 'Cambio'}: {pesos(Math.abs(Number(efectivoRecibido || 0) - total))}</small></label>}
        <label>Motivo de la corrección<textarea required minLength="5" maxLength="500" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej. Se digitó una cantidad incorrecta" /></label>
        {error && <p className="error">{error}</p>}
        <div className="modal-acciones"><button type="button" className="boton-secundario" disabled={ocupado} onClick={() => setEditando(false)}>Volver</button><button disabled={ocupado || !lineas.length}>{ocupado ? 'Guardando…' : 'Guardar corrección'}</button></div>
      </form>}
    </section>
  </div>
}

function MenuAccionesDocumento({ permitirEditar = false, permitirImprimir = true, textoImprimir = 'Imprimir comprobante', onVer, onImprimir, onEditar }) {
  const contenedor = useRef(null)
  const lista = useRef(null)
  const [abierto, setAbierto] = useState(false)
  const [posicion, setPosicion] = useState({ top: 0, left: 0 })
  useEffect(() => {
    if (!abierto) return undefined
    const cerrarFuera = (e) => {
      if (!contenedor.current?.contains(e.target) && !lista.current?.contains(e.target)) setAbierto(false)
    }
    const cerrarEscape = (e) => { if (e.key === 'Escape') setAbierto(false) }
    document.addEventListener('pointerdown', cerrarFuera)
    document.addEventListener('keydown', cerrarEscape)
    return () => {
      document.removeEventListener('pointerdown', cerrarFuera)
      document.removeEventListener('keydown', cerrarEscape)
    }
  }, [abierto])
  const alternar = (e) => {
    if (abierto) { setAbierto(false); return }
    const rect = e.currentTarget.getBoundingClientRect()
    const ancho = 198
    const alto = permitirEditar ? 150 : 108
    const arriba = rect.bottom + alto + 8 <= window.innerHeight ? rect.bottom + 5 : Math.max(8, rect.top - alto - 5)
    setPosicion({ top: arriba, left: Math.max(8, Math.min(rect.right - ancho, window.innerWidth - ancho - 8)) })
    setAbierto(true)
  }
  const seleccionar = (accion) => { setAbierto(false); accion() }
  return <>
    <div className="menu-acciones-documento" ref={contenedor}>
    <button type="button" className="boton-menu-acciones" aria-haspopup="menu" aria-expanded={abierto} onClick={alternar}>
      Acciones <span aria-hidden="true">{abierto ? '⌃' : '⌄'}</span>
    </button>
    </div>
    {abierto && createPortal(<div className="menu-acciones-documento-lista" ref={lista} role="menu" style={{ top: posicion.top, left: posicion.left }}>
      <button type="button" role="menuitem" onClick={() => seleccionar(onVer)}><Icono nombre="Ver" tamano={15} />Ver</button>
      {permitirImprimir && <button type="button" role="menuitem" onClick={() => seleccionar(onImprimir)}><Icono nombre="Imprimir" tamano={15} />{textoImprimir}</button>}
      {permitirEditar && <button type="button" role="menuitem" onClick={() => seleccionar(onEditar)}><Icono nombre="Editar" tamano={15} />Editar</button>}
    </div>, document.body)}
  </>
}

function EnlaceFolleto({ folleto }) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let vigente = true
    sb.storage.from('pos-folletos').createSignedUrl(folleto.path, 600).then(({ data, error: fallo }) => {
      if (!vigente) return
      if (fallo) setError(fallo.message)
      else setUrl(data.signedUrl)
    })
    return () => { vigente = false }
  }, [folleto.path])
  return url ? <a href={url} target="_blank" rel="noreferrer">{folleto.name}</a>
    : <span className="campo-ayuda">{error ? 'No se pudo cargar el folleto' : `Preparando ${folleto.name}...`}</span>
}

function Marca({ clara = false }) {
  return <div className={`marca${clara ? ' marca-clara' : ''}`}>
    <svg className="marca-simbolo" viewBox="0 0 40 40" aria-hidden="true">
      <rect className="marca-icono-fondo" width="40" height="40" rx="12" />
      <rect className="marca-icono-pantalla" x="8" y="7" width="24" height="20" rx="4" />
      <path className="marca-icono-barras" d="M13 22v-4m6 4v-8m6 8v-12" />
      <path className="marca-icono-base" d="M15 33h10m-5-6v6" />
    </svg>
    <span className="marca-nombre">TUPOS</span>
  </div>
}

function Acceso() {
  const [nuevo, setNuevo] = useState(false)
  const [aviso, setAviso] = useState('')
  return <main className="auth-layout">
    <aside className="auth-hero">
      <Marca clara />
      <div className="auth-hero-copy">
        <span className="etiqueta-hero">GESTIÓN COMERCIAL</span>
        <h1>Todo tu negocio,<br /><span>en un solo lugar.</span></h1>
        <p>Vende, controla tu inventario y mantén tus cuentas al día con una plataforma diseñada para crecer contigo.</p>
        <div className="beneficios">
          <div><span className="beneficio-check">✓</span><span>Ventas y caja en tiempo real</span></div>
          <div><span className="beneficio-check">✓</span><span>Inventario siempre bajo control</span></div>
          <div><span className="beneficio-check">✓</span><span>Información financiera organizada</span></div>
        </div>
      </div>
      <div className="auth-art" aria-hidden="true">
        <svg viewBox="0 0 330 220" fill="none">
          <rect x="62" y="36" width="221" height="148" rx="15" fill="#F6FBFA" />
          <rect x="76" y="51" width="193" height="14" rx="5" fill="#E5F0EE" />
          <circle cx="85" cy="58" r="3" fill="#76CDBD" /><circle cx="96" cy="58" r="3" fill="#A1D9CE" />
          <rect x="77" y="79" width="87" height="88" rx="9" fill="#EAF5F2" />
          <path d="M91 148V129M108 148V112M125 148V123M142 148V98" stroke="#14877A" strokeWidth="9" strokeLinecap="round" />
          <path d="m88 119 20-15 18 8 22-27" stroke="#67CBBB" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="149" cy="85" r="4" fill="#67CBBB" />
          <rect x="176" y="79" width="78" height="37" rx="8" fill="#F0F6F5" />
          <rect x="186" y="90" width="25" height="4" rx="2" fill="#A4BDB9" /><rect x="186" y="99" width="48" height="7" rx="3.5" fill="#176F66" />
          <rect x="176" y="126" width="78" height="41" rx="8" fill="#F0F6F5" />
          <rect x="186" y="137" width="30" height="4" rx="2" fill="#A4BDB9" /><rect x="186" y="146" width="54" height="7" rx="3.5" fill="#D2E6E2" />
          <rect x="42" y="113" width="76" height="55" rx="10" fill="#79DFCF" />
          <rect x="52" y="125" width="56" height="32" rx="5" fill="#DDF8F2" />
          <path d="M75 125v32M52 141h56" stroke="#79DFCF" strokeWidth="2" />
          <path d="m63 142 8-8 7 5 12-11" stroke="#0B776B" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="253" cy="48" r="19" fill="#86DCCD" fillOpacity=".2" /><path d="m247 48 4 4 8-9" stroke="#A0E9DB" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <div className="art-notificacion"><span><Icono nombre="Venta" tamano={15} /></span><div><strong>Venta completada</strong><small>Inventario actualizado</small></div><b>✓</b></div>
      </div>
      <span className="auth-legal">GESTIÓN SIMPLE. DECISIONES CLARAS.</span>
    </aside>
    <section className="auth-form-side">
      <div className="auth-form-card">
        <span className="auth-kicker">{nuevo ? 'COMIENZA HOY' : 'BIENVENIDO DE NUEVO'}</span>
        <h2>{nuevo ? 'Crea tu cuenta' : 'Inicia sesión'}</h2>
        <p className="auth-description">{nuevo ? 'Regístrate para comenzar a administrar tu negocio.' : 'Ingresa tus datos para continuar con tu negocio.'}</p>
        <Form boton={nuevo ? 'Crear cuenta' : 'Entrar a mi cuenta'} onEnviar={async ({ email, password }) => {
          const cred = { email, password }
          const r = await datos(nuevo ? sb.auth.signUp(cred) : sb.auth.signInWithPassword(cred))
          if (nuevo && !r.session) setAviso('Revisa tu correo para confirmar la cuenta.')
        }}>
          <Campo t="Correo electrónico" name="email" type="email" placeholder="nombre@empresa.com" autoComplete="email" />
          <Campo t="Contraseña" name="password" type="password" minLength={8} placeholder="Mínimo 8 caracteres" autoComplete={nuevo ? 'new-password' : 'current-password'} />
        </Form>
        {aviso && <p className="mensaje mensaje-exito">{aviso}</p>}
        <p className="auth-switch">{nuevo ? '¿Ya tienes cuenta?' : '¿Aún no tienes cuenta?'}
          <button className="enlace" onClick={() => { setNuevo(!nuevo); setAviso('') }}>{nuevo ? 'Inicia sesión' : 'Crear una cuenta'}</button>
        </p>
        <p className="auth-secure"><span>●</span> Acceso seguro y privado</p>
      </div>
    </section>
  </main>
}

function Venta({ d, ctx, recargar, submoduloPOS }) {
  const [carrito, setCarrito] = useState({})
  const [busca, setBusca] = useState('')
  const [categoria, setCategoria] = useState('Todas')
  const [medioPago, setMedioPago] = useState('efectivo')
  const [efectivoRecibido, setEfectivoRecibido] = useState('')
  const [clave, setClave] = useState(() => crypto.randomUUID())
  const [mensajePOS, setMensajePOS] = useState('')
  const [clienteSeleccionado, setClienteSeleccionado] = useState('')
  const [altaCliente, setAltaCliente] = useState(false)
  const [detalleVenta, setDetalleVenta] = useState(null)
  const [cargandoVenta, setCargandoVenta] = useState(false)
  const [ventasPOS, setVentasPOS] = useState([])
  const [totalVentasPOS, setTotalVentasPOS] = useState(0)
  const [hayMasVentas, setHayMasVentas] = useState(false)
  const [cargandoVentasPOS, setCargandoVentasPOS] = useState(false)
  const [errorVentasPOS, setErrorVentasPOS] = useState('')
  const [buscaVentasPOS, setBuscaVentasPOS] = useState('')
  const [filtrosVentasPOS, setFiltrosVentasPOS] = useState(FILTROS_VENTAS_INICIALES)
  const mediosPago = ctx.configuracion?.medios_pago || ['efectivo', 'banco', 'credito']
  const mediosPOS = MEDIOS_PAGO_POS.filter((medio) => medio !== 'credito' || mediosPago.includes('credito'))
  useEffect(() => {
    if (medioPago === 'credito' && !mediosPago.includes('credito')) setMedioPago('efectivo')
  }, [mediosPago, medioPago])
  const cambiarFiltroVentas = (campo, valor) => setFiltrosVentasPOS((actuales) => ({ ...actuales, [campo]: valor }))
  const stock = (p) => Number(p.existencias.find((e) => e.sucursal_id === ctx.sucursal)?.cantidad ?? 0)
  const enSucursal = (p) => p.existencias.some((e) => e.sucursal_id === ctx.sucursal)
  const disponible = (p) => enSucursal(p) && (!p.administra_stock || stock(p) > 0)
  const poner = (id, n) => {
    const producto = d.productos.find((p) => p.id === id)
    const cantidad = Math.round(Number(n) * 1000) / 1000
    if (!producto) return
    if (cantidad > 0 && producto.administra_stock && cantidad > stock(producto)) {
      setMensajePOS(`Solo hay ${stock(producto)} ${producto.unidad || 'unidades'} disponibles de ${producto.nombre}.`)
      return
    }
    setMensajePOS('')
    setClave(crypto.randomUUID())
    setCarrito((c) => { const s = { ...c, [id]: cantidad }; if (!(cantidad > 0)) delete s[id]; return s })
  }
  // Mientras se escribe (vacío, "0", "0.") la línea no se borra del carrito
  const escribirCantidad = (id, texto) => {
    if (Number(texto) > 0) return poner(id, texto)
    setClave(crypto.randomUUID())
    setCarrito((c) => ({ ...c, [id]: texto }))
  }
  const categorias = ['Todas', ...new Set(d.productos.filter((p) => p.activo && p.categoria).map((p) => p.categoria))]
  const lista = d.productos.filter((p) => p.activo
    && (categoria === 'Todas' || p.categoria === categoria)
    && `${p.codigo} ${p.sku || ''} ${p.nombre} ${p.marca || ''}`.toLowerCase().includes(busca.toLowerCase()))
  const items = Object.entries(carrito).map(([id, n]) => ({ p: d.productos.find((p) => p.id === id), n })).filter(({ p }) => p)
  const cantidadProductos = items.reduce((s, { n }) => s + Number(n), 0)
  const total = sumar(items.map(({ p, n }) => importe(p.precio, n)))
  const iva = sumar(items.map(({ p, n }) => Math.round(importe(p.precio, n) * p.iva_pct / (100 + Number(p.iva_pct)) * 100) / 100))
  const subtotal = total - iva
  useEffect(() => { setEfectivoRecibido(total > 0 ? total.toFixed(2) : '') }, [total])
  useEffect(() => {
    if (submoduloPOS !== 'Ventas POS') return undefined
    let vigente = true
    const cargar = async () => {
      setCargandoVentasPOS(true); setErrorVentasPOS('')
      setVentasPOS([]); setTotalVentasPOS(0); setHayMasVentas(false)
      try {
        const { data, error, count } = await consultarVentasPOS(ctx.negocio, filtrosVentasPOS).range(0, 29)
        if (error) throw error
        if (!vigente) return
        const filas = data || []
        setVentasPOS(filas); setTotalVentasPOS(count ?? filas.length); setHayMasVentas(filas.length < (count ?? filas.length))
      } catch (e) {
        if (vigente) setErrorVentasPOS(e.message)
      } finally {
        if (vigente) setCargandoVentasPOS(false)
      }
    }
    cargar()
    return () => { vigente = false }
  }, [submoduloPOS, ctx.negocio, filtrosVentasPOS, d])
  const escanear = (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const codigo = busca.trim().toLowerCase()
    const p = d.productos.find((p) => p.activo
      && [p.codigo, p.sku].some((valor) => valor?.toLowerCase() === codigo))
    if (!p) { setMensajePOS(`No se encontró el producto con código “${busca.trim()}”.`); return }
    if (!disponible(p)) { setMensajePOS(`${p.nombre} no está disponible en esta sucursal.`); return }
    poner(p.id, Number(carrito[p.id] || 0) + 1)
    setBusca('')
  }
  const abrirVenta = async (venta, iniciarEdicion = false, imprimir = false) => {
    setCargandoVenta(true); setMensajePOS('')
    try {
      const documento = typeof venta === 'string'
        ? await datos(sb.from('documentos').select('*').eq('negocio_id', ctx.negocio).eq('id', venta).single())
        : venta
      const lineas = await datos(sb.from('lineas').select('*').eq('negocio_id', ctx.negocio).eq('documento_id', documento.id).order('id'))
      if (!lineas.length) throw new Error('Esta venta no tiene productos asociados, por eso no se puede generar el comprobante. Verifica el registro de sus líneas en Supabase.')
      setDetalleVenta({ documento, lineas, iniciarEdicion, imprimir })
    } catch (e) { setMensajePOS(e.message) }
    finally { setCargandoVenta(false) }
  }
  const guardarEdicion = async ({ medio, cliente, motivo, items, recibido }) => {
    const id = detalleVenta.documento.id
    await datos(sb.rpc('editar_venta', {
      p_documento: id, p_cliente: cliente, p_medio: medio, p_motivo: motivo,
      p_recibido: medio === 'efectivo' ? Number(recibido) : null,
      p_items: items.map((l) => ({ producto_id: l.producto_id, cantidad: Number(l.cantidad), precio: Number(l.precio) })),
    }))
    await recargar()
    const documento = await datos(sb.from('documentos').select('*').eq('negocio_id', ctx.negocio).eq('id', id).single())
    const lineas = await datos(sb.from('lineas').select('*').eq('negocio_id', ctx.negocio).eq('documento_id', id).order('id'))
    setVentasPOS((actuales) => actuales.map((venta) => venta.id === id ? documento : venta))
    setDetalleVenta({ documento, lineas })
  }
  const cargarMasVentas = async () => {
    setCargandoVentasPOS(true); setErrorVentasPOS('')
    try {
      const inicio = ventasPOS.length
      const nuevas = await datos(consultarVentasPOS(ctx.negocio, filtrosVentasPOS).range(inicio, inicio + 29))
      setVentasPOS((actuales) => [...actuales, ...nuevas])
      setHayMasVentas(inicio + nuevas.length < totalVentasPOS)
    } catch (e) { setErrorVentasPOS(e.message) }
    finally { setCargandoVentasPOS(false) }
  }
  const ventasFiltradas = ventasPOS.filter((venta) => {
    const cliente = d.terceros.find((t) => t.id === venta.tercero_id)
    const texto = `${String(venta.id).slice(0, 8)} ${venta.id} ${cliente?.nombre || ''} ${cliente?.documento || ''}`.toLowerCase()
    const fecha = new Date(venta.fecha)
    const hora = `${String(fecha.getHours()).padStart(2, '0')}:${String(fecha.getMinutes()).padStart(2, '0')}`
    const dentroHorario = filtrosVentasPOS.horaDesde <= filtrosVentasPOS.horaHasta
      ? hora >= filtrosVentasPOS.horaDesde && hora <= filtrosVentasPOS.horaHasta
      : hora >= filtrosVentasPOS.horaDesde || hora <= filtrosVentasPOS.horaHasta
    return texto.includes(buscaVentasPOS.trim().toLowerCase())
      && dentroHorario
  })
  const sucursalSeleccionada = ctx.sucursales.find((sucursal) => sucursal.id === filtrosVentasPOS.sucursal)
  return <div className="pos-layout">
    {submoduloPOS === 'Nueva venta' && <>
    <section className="panel panel-catalogo pos-catalogo">
      <div className="section-heading"><div><span className="kicker">PUNTO DE VENTA</span><h2>Busca y agrega productos</h2></div><span className="contador">{lista.length} encontrados</span></div>
      <div className="buscador pos-buscador"><span>⌕</span><input autoFocus placeholder="Busca por nombre o escanea código / SKU y pulsa Enter" value={busca} onChange={(e) => { setBusca(e.target.value); setMensajePOS('') }} onKeyDown={escanear} /></div>
      <div className="pos-categorias" aria-label="Filtrar por categoría">{categorias.map((c) =>
        <button type="button" key={c} className={categoria === c ? 'pos-categoria activa' : 'pos-categoria'} onClick={() => setCategoria(c)}>{c}</button>
      )}</div>
      {mensajePOS && <p className="mensaje mensaje-aviso" role="status">{mensajePOS}</p>}
      {lista.length ? <div className="productos pos-productos">{lista.map((p) => {
        const stockDisponible = stock(p)
        const cantidadCarrito = Number(carrito[p.id] || 0)
        const puedeAgregar = disponible(p) && (!p.administra_stock || cantidadCarrito < stockDisponible)
        return <button className="producto-pos" key={p.id} disabled={!puedeAgregar} onClick={() => poner(p.id, cantidadCarrito + 1)}>
          <span className="producto-pos-imagen">{p.imagen_url ? <img src={p.imagen_url} alt="" /> : <Icono nombre="Productos" tamano={20} />}</span>
          <span className="producto-codigo">{p.sku || p.codigo}</span><strong>{p.nombre}</strong>
          {p.categoria && <small className="producto-pos-categoria">{p.categoria}</small>}
          <span className="producto-precio">{pesos(p.precio)}</span>
          <small>{!enSucursal(p) ? 'No disponible en esta sucursal' : p.administra_stock ? `Disponible: ${stockDisponible} ${p.unidad || 'uds.'}` : 'Stock no controlado'}</small>
          <span className={`producto-pos-agregar${cantidadCarrito ? ' agregado' : ''}`}>{cantidadCarrito ? `En pedido: ${cantidadCarrito} · + Agregar` : '+ Agregar'}</span>
        </button>
      })}</div> : <div className="estado-vacio"><span><Icono nombre="Productos" tamano={21} /></span><strong>No hay productos para mostrar</strong><small>Prueba otra búsqueda o categoría.</small></div>}
      {items.length > 0 && <button type="button" className="pos-ir-carrito"
        aria-label={`Ver carrito con ${cantidadProductos} unidades, total ${pesos(total)}`}
        onClick={() => document.getElementById('pos-carrito')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
        <span><strong>Ver carrito</strong><small>{cantidadProductos} {cantidadProductos === 1 ? 'unidad' : 'unidades'} en el pedido</small></span>
        <b>{pesos(total)}</b><span aria-hidden="true">↓</span>
      </button>}
    </section>
    <section className="panel panel-pos-carrito" id="pos-carrito">
      <div className="section-heading"><div><span className="kicker">PEDIDO ACTUAL</span><h2>Carrito</h2></div><span className="contador">{cantidadProductos} unidades</span></div>
      <div className="pos-carrito-acciones"><span>{items.length} referencias</span><button type="button" className="boton-texto" disabled={!items.length} onClick={() => { setCarrito({}); setClave(crypto.randomUUID()); setMensajePOS('') }}>Vaciar carrito</button></div>
      {items.length === 0 && <div className="carrito-vacio"><span>＋</span><strong>Tu pedido está vacío</strong><small>Agrega artículos del catálogo para iniciar la venta.</small></div>}
      {items.map(({ p, n }) => <article className="pos-linea" key={p.id}>
        <div className="pos-linea-info"><strong>{p.nombre}</strong><small>{p.codigo} · {pesos(p.precio)} / {p.unidad || 'unidad'}</small></div>
        <div className="pos-cantidad">
          <button type="button" aria-label={`Restar ${p.nombre}`} onClick={() => poner(p.id, Number(n) - 1)}>−</button>
          <input aria-label={`Cantidad de ${p.nombre}`} type="number" min="0.001" step="0.001" value={n} onChange={(e) => escribirCantidad(p.id, e.target.value)} />
          <button type="button" aria-label={`Agregar ${p.nombre}`} disabled={p.administra_stock && Number(n) >= stock(p)} onClick={() => poner(p.id, Number(n) + 1)}>+</button>
        </div>
        <b className="pos-linea-total">{pesos(importe(p.precio, n))}</b>
        <button className="pos-quitar" type="button" aria-label={`Quitar ${p.nombre}`} onClick={() => poner(p.id, 0)}>×</button>
      </article>)}
      {items.length > 0 && <div className="pos-totales">
        <div><span>Subtotal</span><b>{pesos(subtotal)}</b></div>
        <div><span>IVA incluido</span><b>{pesos(iva)}</b></div>
        <div className="pos-total-final"><strong>Total a pagar</strong><strong>{pesos(total)}</strong></div>
      </div>}
      {!d.turno && <p className="pos-caja-note">Abre un turno de caja para habilitar el cobro de la venta.</p>}
      <Form boton={items.length ? `Cobrar ${pesos(total)}` : 'Selecciona productos para cobrar'} deshabilitado={!items.length || !d.turno} onEnviar={async ({ medio, cliente, recibido }) => {
        if (medio === 'credito' && !cliente) throw new Error('Selecciona un cliente para registrar una venta a crédito.')
        if (medio === 'efectivo' && Number(recibido) < total) throw new Error('El efectivo recibido debe cubrir el total de la venta.')
        if (items.some(({ n }) => !(Number(n) > 0))) throw new Error('Cada producto del carrito necesita una cantidad mayor que cero.')
        if (items.some(({ n }) => Number(n) !== Number(Number(n).toFixed(3)))) throw new Error('Cada cantidad admite máximo 3 decimales.')
        let ventaId
        try {
          ventaId = await datos(sb.rpc('registrar_venta_con_recibido', {
            p_negocio: ctx.negocio, p_sucursal: ctx.sucursal, p_medio: medio, p_cliente: cliente || null, p_clave: clave,
            p_recibido: medio === 'efectivo' ? Number(recibido) : null,
            p_items: items.map(({ p, n }) => ({ producto_id: p.id, cantidad: n })),
          }))
        } catch (e) {
          if (e.code === 'PGRST202' || /registrar_venta_con_recibido.*schema cache/i.test(e.message || '')) {
            throw new Error('Supabase no encuentra la función de venta. Revisa que las migraciones 003, 006 y 007 estén aplicadas en el orden indicado en README.md; después ejecuta NOTIFY pgrst, \'reload schema\'; en SQL Editor.')
          }
          throw e
        }
        setCarrito({}); setMedioPago('efectivo'); setEfectivoRecibido(''); setClienteSeleccionado(''); setClave(crypto.randomUUID())
        await abrirVenta(ventaId, false, true)
        await recargar()
      }}>
        <Medio credito medios={mediosPOS} value={medioPago} onChange={(e) => setMedioPago(e.target.value)} />
        {medioPago === 'efectivo' && <div className="pos-efectivo">
          <label>Efectivo recibido<input name="recibido" type="number" min={total} step="0.01" required value={efectivoRecibido} onChange={(e) => setEfectivoRecibido(e.target.value)} /></label>
          <div><span>{Number(efectivoRecibido || 0) < total ? 'Faltante' : 'Cambio'}</span><strong>{pesos(Math.abs(Number(efectivoRecibido || 0) - total))}</strong></div>
        </div>}
        <label>Cliente{medioPago === 'credito' && <small className="campo-ayuda">Obligatorio para ventas a crédito</small>}<select name="cliente" value={clienteSeleccionado} onChange={(e) => setClienteSeleccionado(e.target.value)} required={medioPago === 'credito'}>
          <option value="">Consumidor final</option>
          {d.terceros.filter((t) => t.tipo === 'cliente').map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
        </select></label>
        <button type="button" className="boton-texto pos-crear-cliente" onClick={() => setAltaCliente(true)}>＋ Crear cliente sin salir del POS</button>
      </Form>
    </section>
    </>}
    {submoduloPOS === 'Ventas POS' && <section className="panel pos-historial">
      <div className="section-heading"><div><span className="kicker">HISTORIAL DEL PUNTO DE VENTA</span><h2>Todas las ventas POS</h2><p className="texto-ayuda">Ventas registradas en {sucursalSeleccionada?.nombre || 'todas las sucursales'}.</p></div><span className="contador">{cargandoVentasPOS ? 'Cargando…' : `${ventasPOS.length} de ${totalVentasPOS} cargadas`}</span></div>
      <div className="pos-historial-controles">
        <label className="buscador pos-historial-buscar"><span>⌕</span><input aria-label="Buscar ventas cargadas" value={buscaVentasPOS} onChange={(e) => setBuscaVentasPOS(e.target.value)} placeholder="Buscar por comprobante, cliente o documento" /></label>
        <label>Sucursal<select disabled={cargandoVentasPOS} value={filtrosVentasPOS.sucursal} onChange={(e) => cambiarFiltroVentas('sucursal', e.target.value)}>
          <option value="todas">Todas las sucursales</option>{ctx.sucursales.map((sucursal) => <option key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</option>)}
        </select></label>
        <label>Cliente<select disabled={cargandoVentasPOS} value={filtrosVentasPOS.cliente} onChange={(e) => cambiarFiltroVentas('cliente', e.target.value)}>
          <option value="todos">Todos los clientes</option><option value="sin_cliente">Cliente final</option>
          {d.terceros.filter((tercero) => tercero.tipo === 'cliente').map((tercero) => <option key={tercero.id} value={tercero.id}>{tercero.nombre}</option>)}
        </select></label>
        <label>Estado de pago<select disabled={cargandoVentasPOS} value={filtrosVentasPOS.estado} onChange={(e) => cambiarFiltroVentas('estado', e.target.value)}>
          <option value="todos">Todos los estados</option><option value="pagada">Pagada</option><option value="pendiente">Saldo pendiente</option>
        </select></label>
        <label>Rango de fechas<span className="pos-filtro-rango">
          <input aria-label="Fecha inicial" type="date" max={filtrosVentasPOS.hasta || undefined} disabled={cargandoVentasPOS} value={filtrosVentasPOS.desde}
            onChange={(e) => setFiltrosVentasPOS((actuales) => ({ ...actuales, desde: e.target.value, hasta: actuales.hasta && e.target.value > actuales.hasta ? e.target.value : actuales.hasta }))} />
          <input aria-label="Fecha final" type="date" min={filtrosVentasPOS.desde || undefined} disabled={cargandoVentasPOS} value={filtrosVentasPOS.hasta}
            onChange={(e) => cambiarFiltroVentas('hasta', e.target.value)} />
        </span></label>
        <label>Medio de pago<select disabled={cargandoVentasPOS} value={filtrosVentasPOS.medio} onChange={(e) => cambiarFiltroVentas('medio', e.target.value)}>
          <option value="todos">Todos los medios</option>{MEDIOS_PAGO_POS.map((medio) => <option key={medio} value={medio}>{etiquetaMedio(medio)}</option>)}
        </select></label>
        <label>Intervalo de tiempo<span className="pos-filtro-rango">
          <input aria-label="Hora inicial" type="time" value={filtrosVentasPOS.horaDesde} onChange={(e) => cambiarFiltroVentas('horaDesde', e.target.value)} />
          <input aria-label="Hora final" type="time" value={filtrosVentasPOS.horaHasta} onChange={(e) => cambiarFiltroVentas('horaHasta', e.target.value)} />
        </span></label>
        <button type="button" className="boton-texto pos-limpiar-filtros" disabled={cargandoVentasPOS} onClick={() => { setFiltrosVentasPOS(FILTROS_VENTAS_INICIALES); setBuscaVentasPOS('') }}>Limpiar filtros</button>
      </div>
      <p className="pos-historial-ayuda">Sucursal, cliente, estado, medio y fechas consultan todas las ventas coincidentes. La búsqueda y el horario se aplican a las ventas cargadas.</p>
      {errorVentasPOS && <p className="mensaje error" role="alert">{errorVentasPOS}</p>}
      {cargandoVenta && <p className="campo-ayuda">Cargando comprobante…</p>}
      {cargandoVentasPOS && <p className="campo-ayuda">Cargando ventas…</p>}
      {ventasFiltradas.length ? <Tabla cab={['Comprobante', 'Fecha', 'Cliente', 'Medio', 'Total', 'Estado', 'Acciones']} filas={ventasFiltradas.map((venta) => [
        `POS-${String(venta.id).slice(0, 8).toUpperCase()}`,
        fechaHora(venta.fecha),
        d.terceros.find((t) => t.id === venta.tercero_id)?.nombre || 'Cliente final',
        etiquetaMedio(venta.medio),
        pesos(venta.total),
        Number(venta.saldo) > 0 ? `Pendiente · ${pesos(venta.saldo)}` : 'Pagada',
        <MenuAccionesDocumento permitirEditar={['dueno', 'admin'].includes(ctx.rol)}
          onVer={() => abrirVenta(venta)} onImprimir={() => abrirVenta(venta, false, true)}
          onEditar={() => abrirVenta(venta, true)} />,
      ])} /> : !cargandoVentasPOS && !errorVentasPOS && <div className="estado-vacio"><span><Icono nombre="Cartera" tamano={21} /></span><strong>{ventasPOS.length ? 'No hay coincidencias' : 'Aún no hay ventas POS'}</strong><small>{ventasPOS.length ? 'Cambia el texto o el medio de pago para ampliar la búsqueda.' : 'Las ventas de esta sucursal aparecerán aquí.'}</small></div>}
      {hayMasVentas && <div className="pos-cargar-mas"><button type="button" className="boton-secundario" disabled={cargandoVentasPOS} onClick={cargarMasVentas}>{cargandoVentasPOS ? 'Cargando…' : 'Cargar más ventas'}</button></div>}
    </section>}
    {altaCliente && <ModalClienteRapido ctx={ctx} onClose={() => setAltaCliente(false)} onCreado={async (id) => {
      await recargar(); setClienteSeleccionado(id); setAltaCliente(false)
    }} />}
    {detalleVenta && <ModalVenta detalle={detalleVenta} productos={d.productos} terceros={d.terceros} ctx={ctx}
      permitirEditar={['dueno', 'admin'].includes(ctx.rol)} onClose={() => setDetalleVenta(null)} onGuardar={guardarEdicion} />}
  </div>
}

function resumenEfectivoTurno(turno, documentos, abonos) {
  const documentosEfectivo = documentos.filter((documento) => documento.medio === 'efectivo')
  const abonosEfectivo = abonos.filter((abono) => abono.medio === 'efectivo')
  const ventas = documentosEfectivo.filter((documento) => documento.tipo === 'venta').reduce((total, documento) => total + Number(documento.total), 0)
  const salidas = documentosEfectivo.filter((documento) => documento.tipo !== 'venta').reduce((total, documento) => total + Number(documento.total), 0)
  const recaudos = abonosEfectivo.filter((abono) => documentoDelAbono(abono)?.tipo === 'venta').reduce((total, abono) => total + Number(abono.valor), 0)
  const pagos = abonosEfectivo.filter((abono) => documentoDelAbono(abono)?.tipo !== 'venta').reduce((total, abono) => total + Number(abono.valor), 0)
  const entradas = ventas + recaudos
  const salidasTotales = salidas + pagos
  return { ventas, salidas, recaudos, pagos, entradas, salidasTotales, esperado: Number(turno.base) + entradas - salidasTotales }
}

function ModalTurno({ detalle, ctx, terceros, onClose }) {
  const { turno, documentos, abonos } = detalle
  const resumen = resumenEfectivoTurno(turno, documentos, abonos)
  const movimientos = [
    ...documentos.map((documento) => ({
      id: `doc-${documento.id}`, fecha: documento.fecha, medio: documento.medio, valor: Number(documento.total),
      concepto: documento.tipo === 'venta' ? 'Venta' : documento.tipo === 'compra' ? 'Compra' : `Gasto · ${documento.detalle || 'Operativo'}`,
      tercero: terceros.find((persona) => persona.id === documento.tercero_id)?.nombre || '',
      impacto: documento.medio !== 'efectivo' ? 0 : documento.tipo === 'venta' ? Number(documento.total) : -Number(documento.total),
    })),
    ...abonos.map((abono) => {
      const documento = documentoDelAbono(abono)
      return {
        id: `abono-${abono.id}`, fecha: abono.fecha, medio: abono.medio, valor: Number(abono.valor),
        concepto: documento?.tipo === 'venta' ? 'Abono recibido' : 'Pago a proveedor',
        tercero: terceros.find((persona) => persona.id === documento?.tercero_id)?.nombre || '',
        impacto: abono.medio !== 'efectivo' ? 0 : documento?.tipo === 'venta' ? Number(abono.valor) : -Number(abono.valor),
      }
    }),
  ].sort((a, b) => new Date(b.fecha) - new Date(a.fecha))
  useEffect(() => {
    if (!detalle.imprimir) return undefined
    const temporizador = window.setTimeout(() => window.print(), 100)
    return () => window.clearTimeout(temporizador)
  }, [detalle])
  const diferencia = Number(turno.contado ?? resumen.esperado) - Number(turno.esperado ?? resumen.esperado)
  return <div className="modal-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
    <section className="modal-card modal-venta" role="dialog" aria-modal="true" aria-labelledby="turno-detalle-titulo">
      <div className="modal-cabecera no-imprimir"><div><span className="kicker">INFORME DE CAJA</span><h2 id="turno-detalle-titulo">Detalle del turno</h2></div><button type="button" className="modal-cerrar" aria-label="Cerrar" onClick={onClose}>×</button></div>
      <div className="comprobante-print">
        <header className="comprobante-encabezado"><LogoComprobante ctx={ctx} /><strong>{ctx.nombre}</strong>{ctx.nit && <small>NIT: {ctx.nit}</small>}<small>{ctx.sucursales.find((sucursal) => sucursal.id === turno.sucursal_id)?.nombre || 'Sucursal'}</small></header>
        <div className="comprobante-aviso">{turno.cerrado_en ? 'CIERRE DE TURNO · SOPORTE INTERNO' : 'TURNO ABIERTO · CORTE PARCIAL'}</div>
        <div className="comprobante-detalles">
          <div><span>Turno</span><strong>{String(turno.id).slice(0, 8).toUpperCase()}</strong></div>
          <div><span>Apertura</span><strong>{fechaHora(turno.abierto_en)}</strong></div>
          {turno.cerrado_en && <div><span>Cierre</span><strong>{fechaHora(turno.cerrado_en)}</strong></div>}
          <div><span>Estado</span><strong>{turno.cerrado_en ? 'Cerrado' : 'Abierto'}</strong></div>
        </div>
        <div className="comprobante-resumen">
          <div><span>Base inicial</span><strong>{pesos(turno.base)}</strong></div>
          <div><span>Ventas en efectivo</span><strong>{pesos(resumen.ventas)}</strong></div>
          <div><span>Recaudos de cartera</span><strong>{pesos(resumen.recaudos)}</strong></div>
          <div><span>Salidas en efectivo</span><strong>{pesos(resumen.salidas)}</strong></div>
          <div><span>Pagos a proveedores</span><strong>{pesos(resumen.pagos)}</strong></div>
          <div className="comprobante-total"><span>Efectivo esperado</span><strong>{pesos(turno.esperado ?? resumen.esperado)}</strong></div>
          {turno.cerrado_en && <div><span>Efectivo contado</span><strong>{pesos(turno.contado)}</strong></div>}
          {turno.cerrado_en && <div><span>{diferencia >= 0 ? 'Sobrante' : 'Faltante'}</span><strong>{pesos(Math.abs(diferencia))}</strong></div>}
        </div>
        <div className="comprobante-lineas">
          <div className="comprobante-fila comprobante-titulos"><span>Movimiento</span><span>Medio</span><span>Valor</span><span>Efectivo</span></div>
          {movimientos.map((movimiento) => <div className="comprobante-fila" key={movimiento.id}>
            <span><strong>{movimiento.concepto}</strong><small>{movimiento.tercero || fechaHora(movimiento.fecha)}</small></span>
            <span>{etiquetaMedio(movimiento.medio)}</span><span>{pesos(movimiento.valor)}</span>
            <b>{movimiento.impacto ? `${movimiento.impacto > 0 ? '+' : '−'} ${pesos(Math.abs(movimiento.impacto))}` : '—'}</b>
          </div>)}
          {!movimientos.length && <p className="texto-ayuda">Este turno no registra movimientos.</p>}
        </div>
        <div className="modal-acciones no-imprimir"><button type="button" className="boton-secundario" onClick={onClose}>Cerrar</button><button type="button" onClick={() => window.print()}>Imprimir informe</button></div>
      </div>
    </section>
  </div>
}

function Caja({ d, ctx, recargar, submoduloCaja, setSubmoduloCaja }) {
  const [resultado, setResultado] = useState('')
  const [filtros, setFiltros] = useState(FILTROS_TURNOS_INICIALES)
  const [turnos, setTurnos] = useState([])
  const [totalTurnos, setTotalTurnos] = useState(0)
  const [hayMasTurnos, setHayMasTurnos] = useState(false)
  const [cargandoTurnos, setCargandoTurnos] = useState(false)
  const [errorTurnos, setErrorTurnos] = useState('')
  const [buscaTurnos, setBuscaTurnos] = useState('')
  const [detalleTurno, setDetalleTurno] = useState(null)
  const [cargandoDetalle, setCargandoDetalle] = useState(false)
  const cambiarFiltro = (campo, valor) => setFiltros((actuales) => ({ ...actuales, [campo]: valor }))
  const resumen = d.turno ? resumenEfectivoTurno(d.turno, d.movimientosCaja, d.abonosCaja) : null
  const movimientosActuales = [
    ...d.movimientosCaja.map((documento) => ({
      id: `doc-${documento.id}`, fecha: documento.fecha, medio: documento.medio,
      concepto: documento.tipo === 'venta' ? 'Venta' : documento.tipo === 'compra' ? 'Compra' : `Gasto · ${documento.detalle || 'Operativo'}`,
      impacto: documento.medio !== 'efectivo' ? 0 : documento.tipo === 'venta' ? Number(documento.total) : -Number(documento.total),
    })),
    ...d.abonosCaja.map((abono) => {
      const documento = documentoDelAbono(abono)
      return {
        id: `abono-${abono.id}`, fecha: abono.fecha, medio: abono.medio,
        concepto: documento?.tipo === 'venta' ? 'Abono recibido' : 'Pago a proveedor',
        impacto: abono.medio !== 'efectivo' ? 0 : documento?.tipo === 'venta' ? Number(abono.valor) : -Number(abono.valor),
      }
    }),
  ].sort((a, b) => new Date(b.fecha) - new Date(a.fecha))
  useEffect(() => {
    if (submoduloCaja !== 'Historial de turnos') return undefined
    let vigente = true
    const cargar = async () => {
      setCargandoTurnos(true); setErrorTurnos('')
      setTurnos([]); setTotalTurnos(0); setHayMasTurnos(false)
      try {
        const { data, error, count } = await consultarTurnos(ctx.negocio, filtros).range(0, 29)
        if (error) throw error
        if (!vigente) return
        const filas = data || []
        setTurnos(filas); setTotalTurnos(count ?? filas.length); setHayMasTurnos(filas.length < (count ?? filas.length))
      } catch (e) {
        if (vigente) setErrorTurnos(e.message)
      } finally {
        if (vigente) setCargandoTurnos(false)
      }
    }
    cargar()
    return () => { vigente = false }
  }, [submoduloCaja, ctx.negocio, filtros, d])
  const cargarMasTurnos = async () => {
    setCargandoTurnos(true); setErrorTurnos('')
    try {
      const inicio = turnos.length
      const nuevos = await datos(consultarTurnos(ctx.negocio, filtros).range(inicio, inicio + 29))
      setTurnos((actuales) => [...actuales, ...nuevos])
      setHayMasTurnos(inicio + nuevos.length < totalTurnos)
    } catch (e) { setErrorTurnos(e.message) }
    finally { setCargandoTurnos(false) }
  }
  const abrirTurno = async (turno, imprimir = false) => {
    setCargandoDetalle(true); setErrorTurnos('')
    try {
      const [documentos, abonos] = await Promise.all([
        datos(sb.from('documentos').select('id, tipo, total, medio, fecha, detalle, tercero_id, saldo, sucursal_id').eq('negocio_id', ctx.negocio).eq('turno_id', turno.id).order('fecha')),
        datos(sb.from('abonos').select('id, documento_id, valor, medio, fecha, documentos(tipo, tercero_id, sucursal_id)').eq('negocio_id', ctx.negocio).eq('turno_id', turno.id).order('fecha')),
      ])
      setDetalleTurno({ turno, documentos, abonos, imprimir })
    } catch (e) { setErrorTurnos(e.message) }
    finally { setCargandoDetalle(false) }
  }
  const turnosFiltrados = turnos.filter((turno) => {
    const diferencia = Math.abs(Number(turno.contado || 0) - Number(turno.esperado || 0))
    const estadoCoincide = filtros.estado !== 'diferencia' || (turno.cerrado_en && diferencia >= 0.01)
    return estadoCoincide && String(turno.id).toLowerCase().includes(buscaTurnos.trim().toLowerCase())
  })
  return <div className={submoduloCaja === 'Historial de turnos' ? 'pos-layout' : 'compras-submodulo'}>
    {submoduloCaja === 'Turno actual' && <section className="panel panel-formulario">
      <div className="section-heading"><div><span className="kicker">OPERACIÓN DE CAJA</span><h2>{d.turno ? 'Turno en curso' : 'Abrir un turno'}</h2><p className="texto-ayuda">{ctx.sucursalNombre} · controla entradas, salidas y arqueo de efectivo.</p></div>
        <span className={`estado-pill ${d.turno ? 'estado-abierto' : 'estado-cerrado'}`}><span />{d.turno ? 'Caja abierta' : 'Caja cerrada'}</span></div>
      {d.turno
        ? <Form boton="Cerrar caja" permitirSoloLectura onEnviar={async ({ contado }) => {
            const dif = await datos(sb.rpc('cerrar_caja', { p_turno: d.turno.id, p_contado: Number(contado) }))
            setResultado(Number(dif) === 0 ? 'Caja cuadrada.' : `${dif > 0 ? 'Sobrante' : 'Faltante'}: ${pesos(Math.abs(dif))}`)
            await recargar()
          }}>
            <div className="caja-resumen">
              <div className="dato-destacado"><span>Base inicial</span><strong>{pesos(d.turno.base)}</strong></div>
              <div className="dato-destacado"><span>Entradas de efectivo</span><strong>{pesos(resumen.entradas)}</strong></div>
              <div className="dato-destacado"><span>Salidas de efectivo</span><strong>{pesos(resumen.salidasTotales)}</strong></div>
              <div className="dato-destacado dato-esperado"><span>Efectivo esperado</span><strong>{pesos(resumen.esperado)}</strong></div>
            </div>
            <div className="caja-flujos">
              <div><span>Entradas</span><div><i style={{ width: `${resumen.entradas ? 100 : 0}%` }} /></div><b>{pesos(resumen.entradas)}</b></div>
              <div><span>Salidas</span><div><i className="caja-flujo-salida" style={{ width: `${resumen.salidasTotales / Math.max(resumen.entradas, resumen.salidasTotales, 1) * 100}%` }} /></div><b>{pesos(resumen.salidasTotales)}</b></div>
            </div>
            <p className="texto-ayuda">Turno abierto a las {horaCorta(d.turno.abierto_en)}. El efectivo esperado se calcula con las ventas, compras, gastos y abonos en efectivo.</p>
            <Campo t="Efectivo contado al cierre" name="contado" type="number" min="0" step="0.01" defaultValue={resumen.esperado.toFixed(2)} />
          </Form>
        : <Form boton="Abrir caja" onEnviar={async ({ base }) => {
            await datos(sb.rpc('abrir_caja', { p_negocio: ctx.negocio, p_sucursal: ctx.sucursal, p_base: Number(base) }))
            setResultado(''); await recargar()
          }}><p className="texto-ayuda">Registra el fondo inicial disponible en caja antes de empezar a vender.</p><Campo t="Base inicial en efectivo" name="base" type="number" min="0" step="0.01" /></Form>}
      {resultado && <p className="mensaje mensaje-exito">{resultado}</p>}
      {d.turno && <div className="caja-movimientos"><div className="section-heading"><div><span className="kicker">ACTIVIDAD DEL TURNO</span><h3>Movimientos recientes</h3></div><button type="button" className="boton-texto" onClick={() => setSubmoduloCaja('Historial de turnos')}>Ver historial</button></div>
        {movimientosActuales.length ? <Tabla cab={['Fecha', 'Movimiento', 'Medio', 'Impacto en efectivo']} filas={movimientosActuales.slice(0, 12).map((movimiento) => [
          fechaHora(movimiento.fecha), movimiento.concepto, etiquetaMedio(movimiento.medio),
          movimiento.impacto ? <strong className={movimiento.impacto > 0 ? 'caja-entrada' : 'caja-salida'}>{movimiento.impacto > 0 ? '+' : '−'} {pesos(Math.abs(movimiento.impacto))}</strong> : 'Sin impacto en efectivo',
        ])} /> : <div className="estado-vacio"><strong>Sin movimientos en este turno</strong><small>Las ventas y operaciones de caja aparecerán aquí.</small></div>}
      </div>}
    </section>}
    {submoduloCaja === 'Historial de turnos' && <section className="panel pos-historial">
      <div className="section-heading"><div><span className="kicker">CONTROL Y ARQUEOS</span><h2>Historial de turnos</h2><p className="texto-ayuda">Consulta aperturas, cierres y diferencias de efectivo.</p></div><span className="contador">{cargandoTurnos ? 'Cargando…' : `${turnos.length} de ${totalTurnos} turnos cargados`}</span></div>
      <div className="pos-historial-controles">
        <label className="buscador pos-historial-buscar"><span>⌕</span><input aria-label="Buscar turnos cargados" value={buscaTurnos} onChange={(e) => setBuscaTurnos(e.target.value)} placeholder="Buscar por código de turno" /></label>
        <label>Sucursal<select disabled={cargandoTurnos} value={filtros.sucursal} onChange={(e) => cambiarFiltro('sucursal', e.target.value)}>
          <option value="todas">Todas las sucursales</option>{ctx.sucursales.map((sucursal) => <option key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</option>)}
        </select></label>
        <label>Estado<select disabled={cargandoTurnos} value={filtros.estado} onChange={(e) => cambiarFiltro('estado', e.target.value)}>
          <option value="todos">Todos los turnos</option><option value="abierto">Abiertos</option><option value="cerrado">Cerrados</option><option value="diferencia">Con diferencia</option>
        </select></label>
        <label>Rango de fechas<span className="pos-filtro-rango">
          <input aria-label="Fecha inicial" type="date" max={filtros.hasta || undefined} disabled={cargandoTurnos} value={filtros.desde}
            onChange={(e) => setFiltros((actuales) => ({ ...actuales, desde: e.target.value, hasta: actuales.hasta && e.target.value > actuales.hasta ? e.target.value : actuales.hasta }))} />
          <input aria-label="Fecha final" type="date" min={filtros.desde || undefined} disabled={cargandoTurnos} value={filtros.hasta} onChange={(e) => cambiarFiltro('hasta', e.target.value)} />
        </span></label>
        <button type="button" className="boton-texto pos-limpiar-filtros" disabled={cargandoTurnos} onClick={() => { setFiltros(FILTROS_TURNOS_INICIALES); setBuscaTurnos('') }}>Limpiar filtros</button>
      </div>
      <p className="pos-historial-ayuda">Los turnos se consultan por fecha y sucursal; la búsqueda y el filtro de diferencias se aplican a los turnos cargados.</p>
      {errorTurnos && <p className="mensaje error" role="alert">{errorTurnos}</p>}
      {cargandoDetalle && <p className="campo-ayuda">Cargando movimientos del turno…</p>}
      {cargandoTurnos && <p className="campo-ayuda">Cargando turnos…</p>}
      {turnosFiltrados.length ? <Tabla cab={['Turno', 'Sucursal', 'Apertura', 'Cierre', 'Base', 'Esperado', 'Contado', 'Diferencia', 'Estado', 'Acciones']} filas={turnosFiltrados.map((turno) => {
        const diferencia = Number(turno.contado || 0) - Number(turno.esperado || 0)
        return [`CAJ-${String(turno.id).slice(0, 8).toUpperCase()}`, ctx.sucursales.find((sucursal) => sucursal.id === turno.sucursal_id)?.nombre || '—',
          fechaHora(turno.abierto_en), turno.cerrado_en ? fechaHora(turno.cerrado_en) : '—', pesos(turno.base),
          turno.esperado == null ? '—' : pesos(turno.esperado), turno.contado == null ? '—' : pesos(turno.contado),
          turno.cerrado_en ? <span className={Math.abs(diferencia) >= 0.01 ? 'texto-alerta' : 'caja-entrada'}>{diferencia > 0 ? 'Sobrante ' : diferencia < 0 ? 'Faltante ' : ''}{pesos(Math.abs(diferencia))}</span> : '—',
          <span className={`estado-producto ${turno.cerrado_en ? 'producto-inactivo' : 'producto-activo'}`}>{turno.cerrado_en ? 'Cerrado' : 'Abierto'}</span>,
          <MenuAccionesDocumento textoImprimir="Imprimir informe" onVer={() => abrirTurno(turno)} onImprimir={() => abrirTurno(turno, true)} />,
        ]
      })} /> : !cargandoTurnos && !errorTurnos && <div className="estado-vacio"><span><Icono nombre="Caja" tamano={21} /></span><strong>{turnos.length ? 'No hay coincidencias' : 'Sin turnos registrados'}</strong><small>{turnos.length ? 'Cambia la búsqueda o los filtros.' : 'Los turnos de caja aparecerán aquí.'}</small></div>}
      {hayMasTurnos && <div className="pos-cargar-mas"><button type="button" className="boton-secundario" disabled={cargandoTurnos} onClick={cargarMasTurnos}>{cargandoTurnos ? 'Cargando…' : 'Cargar más turnos'}</button></div>}
    </section>}
    {detalleTurno && <ModalTurno detalle={detalleTurno} ctx={ctx} terceros={d.terceros} onClose={() => setDetalleTurno(null)} />}
  </div>
}

function Productos({ d, ctx, recargar, submodulo, setSubmodulo, reiniciarFormulario }) {
  const [busca, setBusca] = useState('')
  const [editando, setEditando] = useState(null)
  const [aviso, setAviso] = useState('')
  const [imagenLocal, setImagenLocal] = useState('')
  const [imagenTemporal, setImagenTemporal] = useState(null)
  useEffect(() => {
    setEditando(null); setImagenTemporal(null); setAviso('')
  }, [reiniciarFormulario])
  useEffect(() => {
    if (!imagenTemporal) { setImagenLocal(editando?.imagen_url || ''); return }
    const url = URL.createObjectURL(imagenTemporal)
    setImagenLocal(url)
    return () => URL.revokeObjectURL(url)
  }, [editando, imagenTemporal])
  const productos = d.productos.filter((p) => `${p.codigo} ${p.sku || ''} ${p.nombre} ${p.marca || ''} ${p.categoria || ''}`.toLowerCase().includes(busca.toLowerCase()))
  const stockSucursal = (p) => Number(p.existencias.find((e) => e.sucursal_id === ctx.sucursal)?.cantidad ?? 0)
  const enSucursal = (p) => p.existencias.some((e) => e.sucursal_id === ctx.sucursal)
  const stockBajoEn = (p) => p.activo && p.administra_stock && enSucursal(p) && stockSucursal(p) <= Number(p.stock_minimo)
  const bajos = d.productos.filter(stockBajoEn).length
  const ultimaVenta = new Map(d.ultimasVentas.map((r) => [r.producto_id, r.ultima_venta]))
  const lentos = d.productos.filter((p) => {
    const cantidad = stockSucursal(p)
    const fechaActividad = ultimaVenta.get(p.id) || p.creado_en
    const diasSinVenta = Math.floor((Date.now() - new Date(fechaActividad).getTime()) / 86400000)
    return p.activo && p.administra_stock && cantidad > 0 && diasSinVenta >= Number(p.alerta_rotacion_dias || 90)
  })
  const alertas = [...new Set([...d.productos.filter(stockBajoEn), ...lentos])]
  const iniciarProducto = (producto = null) => {
    setAviso('')
    setImagenTemporal(null)
    setEditando(producto)
    setSubmodulo('Nuevo producto')
  }
  const opciones = (campo) => [...new Set(d.productos.map((p) => p[campo]).filter(Boolean))]
  const subirArchivo = async (bucket, path, file) => {
    const { error } = await sb.storage.from(bucket).upload(path, file, { contentType: file.type, upsert: false })
    if (error) throw error
    return path
  }
  const rutaArchivo = (negocio, producto, archivo) => {
    const nombre = archivo.name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100)
    return `${negocio}/${producto}/${crypto.randomUUID()}-${nombre || 'archivo'}`
  }
  return <div className="productos-modulo">
    {submodulo === 'Inventario' && <section className="panel">
      <div className="section-heading"><div><span className="kicker">INVENTARIO</span><h2>Catálogo de productos</h2></div><div className="productos-acciones"><span className="contador">{productos.length} resultados</span><button className="boton-principal" type="button" onClick={() => iniciarProducto()}>＋ Nuevo producto</button></div></div>
      <div className="resumen-mini"><div><span>Productos activos</span><b>{d.productos.filter((p) => p.activo).length}</b></div><div><span>Stock bajo o agotado</span><b className={bajos ? 'texto-alerta' : ''}>{bajos}</b></div></div>
      <div className="buscador"><span>⌕</span><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nombre, código, SKU, marca o categoría" /></div>
      <Tabla cab={['Producto', 'Código / SKU', 'Categoría', 'Precio', 'Stock · ' + ctx.sucursalNombre, 'Estado', 'Acción']} filas={productos.map((p) => {
        const cantidad = stockSucursal(p)
        const stockBajo = stockBajoEn(p)
        return [<span className="producto-tabla">{p.imagen_url ? <img src={p.imagen_url} alt="" /> : <span className="producto-tabla-icono"><Icono nombre="Productos" tamano={16} /></span>}<span><strong>{p.nombre}</strong><small>{p.marca || p.unidad || 'Sin marca'}</small></span></span>,
          <span>{p.codigo}{p.sku && <small className="codigo-secundario">SKU {p.sku}</small>}</span>, p.categoria || '—', pesos(p.precio),
          <span className={`${stockBajo ? 'stock-bajo' : 'stock-normal'}${stockBajo && p.alerta_stock_color ? ' stock-color-alerta' : ''}`}>{p.administra_stock ? `${cantidad} ${p.unidad || 'uds.'}${stockBajo ? ' · Bajo' : ''}` : 'No controlado'}</span>,
          <span className={`estado-producto ${p.activo ? 'producto-activo' : 'producto-inactivo'}`}>{p.activo ? 'Activo' : 'Inactivo'}</span>,
          <button className="accion-tabla" type="button" onClick={() => iniciarProducto(p)}>Editar</button>]
      })} />
      {productos.length === 0 && <div className="estado-vacio"><span><Icono nombre="Productos" tamano={21} /></span><strong>No encontramos productos</strong><small>Prueba con otro nombre o código.</small></div>}
    </section>}
    {submodulo === 'Nuevo producto' && <section className="panel panel-formulario">
      <div className="section-heading"><div><span className="kicker">{editando ? 'EDICIÓN' : 'CATÁLOGO'}</span><h2>{editando ? 'Editar producto' : 'Nuevo producto'}</h2></div>
        {editando && <button className="boton-texto" type="button" onClick={() => { setEditando(null); setImagenTemporal(null); setAviso(''); setSubmodulo('Inventario') }}>Cancelar</button>}</div>
      {aviso && <p className="mensaje mensaje-aviso">{aviso}</p>}
      <Form key={editando?.id || 'nuevo'} boton={editando ? 'Guardar cambios' : 'Crear producto'} onEnviar={async (v) => {
        const id = editando?.id || crypto.randomUUID()
        const imagen = v.imagen instanceof File && v.imagen.size ? v.imagen : null
        const quitarImagen = v.eliminar_imagen === 'on'
        const folletosExistentes = editando?.folletos || []
        const quitarFolletos = Array.isArray(v.quitar_folleto) ? v.quitar_folleto : v.quitar_folleto ? [v.quitar_folleto] : []
        const folletosConservados = folletosExistentes.filter((f) => !quitarFolletos.includes(f.path))
        const archivosNuevos = Array.isArray(v.folletos) ? v.folletos : v.folletos ? [v.folletos] : []
        const subidos = []
        let imagenPath = editando?.imagen_path || null
        let imagenUrl = editando?.imagen_url || null
        let folletos = folletosConservados
        const sucursales = Array.isArray(v.sucursales) ? v.sucursales : v.sucursales ? [v.sucursales] : []
        if (!sucursales.length) throw new Error('Selecciona al menos una sucursal.')
        try {
          if (imagen) {
            if (!['image/jpeg', 'image/png', 'image/webp'].includes(imagen.type)) throw new Error('La imagen debe ser JPG, PNG o WebP.')
            imagenPath = rutaArchivo(ctx.negocio, id, imagen)
            await subirArchivo('pos-productos', imagenPath, imagen)
            subidos.push(['pos-productos', imagenPath])
            imagenUrl = sb.storage.from('pos-productos').getPublicUrl(imagenPath).data.publicUrl
          } else if (quitarImagen) {
            imagenPath = null
            imagenUrl = null
          }
          for (const archivo of archivosNuevos) {
            const tipo = TIPOS_FOLLETO[archivo.name.split('.').pop().toLowerCase()]
            if (!tipo) throw new Error(`Formato de folleto no permitido: ${archivo.name}`)
            const path = rutaArchivo(ctx.negocio, id, archivo)
            await subirArchivo('pos-folletos', path, new File([archivo], archivo.name, { type: tipo }))
            subidos.push(['pos-folletos', path])
            folletos = [...folletos, { name: archivo.name, path, size: archivo.size, type: tipo }]
          }
          const p_datos = {
            codigo: v.codigo, sku: v.sku, tipo_codigo_barras: v.tipo_codigo_barras, nombre: v.nombre,
            unidad: v.unidad === 'otra' ? v.unidad_personalizada : v.unidad, marca: v.marca, categoria: v.categoria, subcategoria: v.subcategoria,
            subtipo: v.subtipo, precio: Number(v.precio), iva_pct: Number(v.iva_pct),
            stock_minimo: Number(v.stock_minimo || 0), activo: v.activo === 'true',
            administra_stock: v.administra_stock === 'on', alerta_stock_color: v.alerta_stock_color === 'on',
            alerta_rotacion_dias: Number(v.alerta_rotacion_dias || 90), descripcion: v.descripcion,
            imagen_path: imagenPath, imagen_url: imagenUrl, folletos,
          }
          await datos(sb.rpc('guardar_producto_catalogo', {
            p_negocio: ctx.negocio, p_producto: id, p_datos, p_sucursales: sucursales,
          }))
        } catch (error) {
          if (subidos.length) {
            const porBucket = subidos.reduce((grupos, item) => {
              grupos[item[0]] = [...(grupos[item[0]] || []), item]
              return grupos
            }, {})
            const fallos = await Promise.all(Object.entries(porBucket).map(async ([bucket, files]) => {
              const { error: fallo } = await sb.storage.from(bucket).remove(files.map(([, path]) => path))
              return fallo
            }))
            const falloLimpieza = fallos.find(Boolean)
            if (falloLimpieza) throw new Error(`${error.message} No se pudieron eliminar los archivos temporales: ${falloLimpieza.message}`)
          }
          throw error
        }
        const archivosAnteriores = []
        if (editando?.imagen_path && (imagen || quitarImagen)) archivosAnteriores.push(['pos-productos', editando.imagen_path])
        for (const f of folletosExistentes) if (quitarFolletos.includes(f.path)) archivosAnteriores.push(['pos-folletos', f.path])
        const limpieza = await Promise.all(['pos-productos', 'pos-folletos'].map(async (bucket) => {
          const paths = archivosAnteriores.filter(([b]) => b === bucket).map(([, path]) => path)
          if (!paths.length) return null
          const { error } = await sb.storage.from(bucket).remove(paths)
          return error
        }))
        const falloLimpieza = limpieza.find(Boolean)
        if (falloLimpieza) setAviso(`Producto guardado, pero no se pudieron eliminar archivos anteriores: ${falloLimpieza.message}`)
        setEditando(null); setImagenTemporal(null); setSubmodulo('Inventario'); await recargar()
      }}>
        <div className="catalogo-grupo"><div className="catalogo-titulo"><span>01</span><div><strong>Identificación</strong><small>Datos para encontrar y facturar el producto.</small></div></div>
          <div className="catalogo-campos">
            <Campo t="Código de barras o referencia" name="codigo" defaultValue={editando?.codigo} />
            <label>Tipo de código<select name="tipo_codigo_barras" defaultValue={editando?.tipo_codigo_barras || 'code128'}><option value="code128">Code 128</option><option value="ean13">EAN-13</option><option value="ean8">EAN-8</option><option value="upca">UPC-A</option><option value="qr">Código QR</option></select></label>
            <label>SKU / referencia interna<input name="sku" defaultValue={editando?.sku || ''} placeholder="Ej. CAM-001" /></label>
            <Campo t="Nombre del producto" name="nombre" defaultValue={editando?.nombre} />
            <UnidadMedida valor={editando?.unidad || 'unidad'} />
            <label>Marca<input name="marca" list="marcas-producto" defaultValue={editando?.marca || ''} /><datalist id="marcas-producto">{opciones('marca').map((m) => <option key={m} value={m} />)}</datalist></label>
            <label>Categoría<input name="categoria" list="categorias-producto" defaultValue={editando?.categoria || ''} /><datalist id="categorias-producto">{opciones('categoria').map((c) => <option key={c} value={c} />)}</datalist></label>
            <label>Subcategoría<input name="subcategoria" defaultValue={editando?.subcategoria || ''} /></label>
            <label>Tipo / subtipo<input name="subtipo" defaultValue={editando?.subtipo || ''} placeholder="Producto, servicio, combo..." /></label>
          </div>
        </div>
        <div className="catalogo-grupo"><div className="catalogo-titulo"><span>02</span><div><strong>Precio e inventario</strong><small>Controla impuestos, existencias y alertas.</small></div></div>
          <div className="catalogo-campos">
            <Campo t="Precio de venta (IVA incluido)" name="precio" type="number" min="0" step="0.01" defaultValue={editando?.precio} />
            <Campo t="IVA (%)" name="iva_pct" type="number" min="0" max="100" step="0.01" defaultValue={editando?.iva_pct ?? ctx.configuracion?.iva_predeterminado ?? 19} />
            <Campo t="Stock mínimo" name="stock_minimo" type="number" min="0" step="0.001" defaultValue={editando?.stock_minimo ?? 0} />
            <Campo t="Alerta de rotación (días)" name="alerta_rotacion_dias" type="number" min="1" max="3650" defaultValue={editando?.alerta_rotacion_dias ?? 90} />
            <label className="catalogo-check"><input type="checkbox" name="administra_stock" defaultChecked={editando ? editando.administra_stock : true} /><span><strong>Administrar stock</strong><small>Desactívalo para servicios o artículos sin inventario.</small></span></label>
            <label className="catalogo-check"><input type="checkbox" name="alerta_stock_color" defaultChecked={editando?.alerta_stock_color || false} /><span><strong>Resaltar alerta de stock</strong><small>Marca este producto cuando alcance el mínimo.</small></span></label>
            <label>Estado del producto<select name="activo" defaultValue={editando?.activo === false ? 'false' : 'true'}><option value="true">Activo</option><option value="false">Inactivo</option></select></label>
          </div>
        </div>
        <div className="catalogo-grupo"><div className="catalogo-titulo"><span>03</span><div><strong>Disponibilidad por sucursal</strong><small>El producto solo podrá venderse en las sedes seleccionadas.</small></div></div>
          <div className="sucursales-producto">{ctx.sucursales.map((s) => {
            const existencia = editando?.existencias.find((e) => e.sucursal_id === s.id)
            const bloqueada = Number(existencia?.cantidad || 0) > 0
            return <label className="catalogo-check" key={s.id}>{bloqueada && <input type="hidden" name="sucursales" value={s.id} />}<input type="checkbox" name="sucursales" value={s.id} defaultChecked={editando ? Boolean(existencia) : true} disabled={bloqueada} /><span><strong>{s.nombre}</strong><small>{bloqueada ? `Tiene ${existencia.cantidad} ${editando.unidad || 'uds.'}; no se puede quitar.` : 'Sucursal habilitada'}</small></span></label>
          })}</div>
        </div>
        <div className="catalogo-grupo"><div className="catalogo-titulo"><span>04</span><div><strong>Descripción y archivos</strong><small>Agrega información e imágenes para tu catálogo.</small></div></div>
          <div className="catalogo-campos">
            <label className="catalogo-wide">Descripción<textarea name="descripcion" rows="3" defaultValue={editando?.descripcion || ''} placeholder="Detalles, características o notas del producto" /></label>
            <div className="catalogo-wide archivo-producto"><label>Imagen principal (JPG, PNG o WebP · máximo 5 MB)<input type="file" name="imagen" accept="image/jpeg,image/png,image/webp" onChange={(e) => {
              const file = e.target.files[0]
              if (file) setImagenTemporal(file)
            }} /></label>
              {imagenLocal && <div className="imagen-preview"><img src={imagenLocal} alt="Vista previa del producto" />{editando?.imagen_path && <label className="catalogo-check"><input type="checkbox" name="eliminar_imagen" /><span><strong>Quitar imagen actual</strong></span></label>}</div>}
            </div>
            <label className="catalogo-wide">Folletos y documentos (PDF, CSV, ZIP o Word · máximo 5 MB por archivo)<input type="file" name="folletos" accept=".pdf,.csv,.zip,.doc,.docx" multiple /></label>
            {editando?.folletos?.length > 0 && <div className="catalogo-wide folletos-actuales"><strong>Archivos guardados</strong>{editando.folletos.map((f) => <div key={f.path}><EnlaceFolleto folleto={f} /><label className="catalogo-check"><input type="checkbox" name="quitar_folleto" value={f.path} /><span>Quitar</span></label></div>)}</div>}
          </div>
        </div>
      </Form>
    </section>}
    {submodulo === 'Alertas' && <section className="panel">
      <div className="section-heading"><div><span className="kicker">SEGUIMIENTO</span><h2>Alertas de inventario</h2><p className="texto-ayuda">Existencias bajo el mínimo y productos inventariables sin ventas durante el periodo configurado.</p></div><span className="contador">{alertas.length} productos</span></div>
      {alertas.length ? <div className="alertas-productos">{alertas.map((p) => {
        const cantidad = stockSucursal(p)
        const razones = []
        if (stockBajoEn(p)) razones.push(`Stock bajo · mínimo ${p.stock_minimo}`)
        if (lentos.includes(p)) razones.push(`Sin ventas por ${p.alerta_rotacion_dias || 90}+ días`)
        return <article className="alerta-producto" key={p.id}>
          {p.imagen_url ? <img src={p.imagen_url} alt="" /> : <span className="producto-tabla-icono"><Icono nombre="Productos" tamano={16} /></span>}
          <div><strong>{p.nombre}</strong><small>{p.codigo}{p.categoria ? ` · ${p.categoria}` : ''}</small><span>{razones.join(' · ')}</span></div>
          <b>{cantidad} {p.unidad || 'uds.'}</b><button className="accion-tabla" type="button" onClick={() => iniciarProducto(p)}>Editar</button>
        </article>
      })}</div> : <div className="estado-vacio"><span><Icono nombre="Productos" tamano={21} /></span><strong>Sin alertas por ahora</strong><small>No hay productos por debajo del mínimo ni con rotación lenta en esta sucursal.</small></div>}
    </section>}
  </div>
}

function ModalMovimiento({ detalle, productos, terceros, ctx, onClose }) {
  const compra = detalle.documento.tipo === 'compra'
  const tercero = terceros.find((persona) => persona.id === detalle.documento.tercero_id)
  const sucursal = ctx.sucursales.find((s) => s.id === detalle.documento.sucursal_id)
  useEffect(() => {
    if (!detalle.imprimir) return undefined
    const temporizador = window.setTimeout(() => window.print(), 100)
    return () => window.clearTimeout(temporizador)
  }, [detalle])
  return <div className="modal-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
    <section className="modal-card modal-venta" role="dialog" aria-modal="true" aria-labelledby="movimiento-titulo">
      <div className="modal-cabecera no-imprimir"><div><span className="kicker">SOPORTE INTERNO · {compra ? 'COMPRA' : 'GASTO'}</span><h2 id="movimiento-titulo">Detalle del movimiento</h2></div><button type="button" className="modal-cerrar" aria-label="Cerrar" onClick={onClose}>×</button></div>
      <div className="comprobante-print">
        <header className="comprobante-encabezado"><LogoComprobante ctx={ctx} /><strong>{ctx.nombre}</strong>{ctx.nit && <small>NIT: {ctx.nit}</small>}<small>{sucursal?.nombre || 'Sucursal'}</small></header>
        <div className="comprobante-aviso">{compra ? 'SOPORTE INTERNO DE COMPRA · CONSERVA LA FACTURA DEL PROVEEDOR' : 'SOPORTE INTERNO DE GASTO · NO ES FACTURA ELECTRÓNICA'}</div>
        <div className="comprobante-documento"><strong>{compra ? 'COMPRA' : 'GASTO'}</strong><span>N.º {String(detalle.documento.id).slice(0, 8).toUpperCase()}</span></div>
        <div className="comprobante-detalles">
          <div><span>Fecha</span><strong>{fechaHora(detalle.documento.fecha)}</strong></div>
          <div><span>Sucursal</span><strong>{sucursal?.nombre || '—'}</strong></div>
          <div><span>{compra ? 'Proveedor' : 'Concepto'}</span><strong>{compra ? tercero?.nombre || 'Sin proveedor' : detalle.documento.detalle || 'Gasto operativo'}</strong></div>
          {tercero?.documento && <div><span>Documento proveedor</span><strong>{tercero.documento}</strong></div>}
          <div><span>Medio de pago</span><strong>{etiquetaMedio(detalle.documento.medio)}</strong></div>
        </div>
        {compra && <div className="comprobante-lineas">
          <div className="comprobante-fila comprobante-titulos"><span>Producto</span><span>Cant.</span><span>Costo</span><span>Total</span></div>
          {detalle.lineas.map((linea) => {
            const producto = productos.find((p) => p.id === linea.producto_id)
            return <div className="comprobante-fila" key={linea.id}>
              <span><strong>{producto?.nombre || 'Producto'}</strong><small>{producto?.codigo || producto?.sku || ''}</small></span>
              <span>{Number(linea.cantidad)}{producto?.unidad ? ` ${producto.unidad}` : ''}</span>
              <span>{pesos(linea.valor_unitario)}</span><b>{pesos(importe(linea.valor_unitario, linea.cantidad))}</b>
            </div>
          })}
          {!detalle.lineas.length && <p className="texto-ayuda">Esta compra no tiene productos asociados.</p>}
        </div>}
        <div className="comprobante-resumen">
          {compra && <><div><span>Subtotal</span><strong>{pesos(Number(detalle.documento.total) - Number(detalle.documento.iva || 0))}</strong></div><div><span>IVA</span><strong>{pesos(detalle.documento.iva)}</strong></div></>}
          <div className="comprobante-total"><span>Total</span><strong>{pesos(detalle.documento.total)}</strong></div>
          {Number(detalle.documento.saldo) > 0 && <div><span>Saldo pendiente</span><strong>{pesos(detalle.documento.saldo)}</strong></div>}
        </div>
        <div className="comprobante-pie"><strong>Soporte interno de control</strong><small>{compra ? 'Este soporte no reemplaza la factura emitida por el proveedor.' : 'Conserva este soporte junto con los documentos del gasto.'}</small></div>
        <div className="modal-acciones no-imprimir"><button type="button" className="boton-secundario" onClick={onClose}>Cerrar</button><button type="button" onClick={() => window.print()}>Imprimir soporte</button></div>
      </div>
    </section>
  </div>
}

function Compras({ d, ctx, recargar, submoduloCompra }) {
  const productosActivos = d.productos.filter((p) => p.activo && p.administra_stock)
  const [lineas, setLineas] = useState([{ producto: productosActivos[0]?.id ?? '', cantidad: '1', costo: '' }])
  const [filtrosMovimientos, setFiltrosMovimientos] = useState(FILTROS_MOVIMIENTOS_INICIALES)
  const [movimientos, setMovimientos] = useState([])
  const [totalMovimientos, setTotalMovimientos] = useState(0)
  const [hayMasMovimientos, setHayMasMovimientos] = useState(false)
  const [cargandoMovimientos, setCargandoMovimientos] = useState(false)
  const [errorMovimientos, setErrorMovimientos] = useState('')
  const [buscaMovimientos, setBuscaMovimientos] = useState('')
  const [detalleMovimiento, setDetalleMovimiento] = useState(null)
  const [cargandoDetalle, setCargandoDetalle] = useState(false)
  const terceros = (id) => d.terceros.find((t) => t.id === id)?.nombre ?? 'Sin proveedor'
  const cambiarFiltro = (campo, valor) => setFiltrosMovimientos((actuales) => ({ ...actuales, [campo]: valor }))
  useEffect(() => {
    if (submoduloCompra !== 'Historial') return undefined
    let vigente = true
    const cargar = async () => {
      setCargandoMovimientos(true); setErrorMovimientos('')
      setMovimientos([]); setTotalMovimientos(0); setHayMasMovimientos(false)
      try {
        const { data, error, count } = await consultarMovimientosCompra(ctx.negocio, filtrosMovimientos).range(0, 29)
        if (error) throw error
        if (!vigente) return
        const filas = data || []
        setMovimientos(filas); setTotalMovimientos(count ?? filas.length); setHayMasMovimientos(filas.length < (count ?? filas.length))
      } catch (e) {
        if (vigente) setErrorMovimientos(e.message)
      } finally {
        if (vigente) setCargandoMovimientos(false)
      }
    }
    cargar()
    return () => { vigente = false }
  }, [submoduloCompra, ctx.negocio, filtrosMovimientos, d])
  const cargarMasMovimientos = async () => {
    setCargandoMovimientos(true); setErrorMovimientos('')
    try {
      const inicio = movimientos.length
      const nuevas = await datos(consultarMovimientosCompra(ctx.negocio, filtrosMovimientos).range(inicio, inicio + 29))
      setMovimientos((actuales) => [...actuales, ...nuevas])
      setHayMasMovimientos(inicio + nuevas.length < totalMovimientos)
    } catch (e) { setErrorMovimientos(e.message) }
    finally { setCargandoMovimientos(false) }
  }
  const abrirMovimiento = async (documento, imprimir = false) => {
    setCargandoDetalle(true); setErrorMovimientos('')
    try {
      const lineasDocumento = documento.tipo === 'compra'
        ? await datos(sb.from('lineas').select('*').eq('negocio_id', ctx.negocio).eq('documento_id', documento.id).order('id'))
        : []
      setDetalleMovimiento({ documento, lineas: lineasDocumento, imprimir })
    } catch (e) { setErrorMovimientos(e.message) }
    finally { setCargandoDetalle(false) }
  }
  const movimientosFiltrados = movimientos.filter((documento) => {
    const proveedor = d.terceros.find((t) => t.id === documento.tercero_id)
    const texto = `${String(documento.id).slice(0, 8)} ${documento.id} ${proveedor?.nombre || ''} ${proveedor?.documento || ''} ${documento.detalle || ''}`.toLowerCase()
    const fecha = new Date(documento.fecha)
    const hora = `${String(fecha.getHours()).padStart(2, '0')}:${String(fecha.getMinutes()).padStart(2, '0')}`
    const dentroHorario = filtrosMovimientos.horaDesde <= filtrosMovimientos.horaHasta
      ? hora >= filtrosMovimientos.horaDesde && hora <= filtrosMovimientos.horaHasta
      : hora >= filtrosMovimientos.horaDesde || hora <= filtrosMovimientos.horaHasta
    return texto.includes(buscaMovimientos.trim().toLowerCase()) && dentroHorario
  })
  const importeEstimado = lineas.reduce((total, linea) => {
    const producto = d.productos.find((p) => p.id === linea.producto)
    return total + Number(linea.cantidad || 0) * Number(linea.costo || 0) * (1 + Number(producto?.iva_pct || 0) / 100)
  }, 0)
  const cambiarLinea = (indice, campo, valor) => setLineas((actuales) => actuales.map((linea, i) => i === indice ? { ...linea, [campo]: valor } : linea))
  return <div className={submoduloCompra === 'Historial' ? 'pos-layout' : 'compras-submodulo'}>
    {submoduloCompra === 'Registrar compra' && <section className="panel panel-formulario"><div className="section-heading"><div><span className="kicker">ABASTECIMIENTO</span><h2>Registrar compra</h2><p className="texto-ayuda">Agrega los productos recibidos y actualiza el inventario de esta sucursal.</p></div></div>
      {productosActivos.length === 0 ? <div className="estado-vacio"><span><Icono nombre="Productos" tamano={21} /></span><strong>No hay productos inventariables activos</strong><small>Activa un producto con “Administrar stock” para registrar entradas.</small></div> :
      <Form boton="Registrar entrada" deshabilitado={!productosActivos.length} onEnviar={async (valores) => {
        const p_items = lineas.map((_, i) => ({
          producto_id: valores[`producto_${i}`],
          cantidad: Number(valores[`cantidad_${i}`]),
          costo: Number(valores[`costo_${i}`]),
        }))
        await datos(sb.rpc('registrar_compra', { p_negocio: ctx.negocio, p_sucursal: ctx.sucursal, p_medio: valores.medio,
          p_proveedor: valores.proveedor || null, p_items }))
        setLineas([{ producto: productosActivos[0]?.id ?? '', cantidad: '1', costo: '' }])
        await recargar()
      }}>
        <div className="compra-lineas">
          <div className="compra-cabecera"><span>PRODUCTO</span><span>CANTIDAD</span><span>COSTO UNITARIO · SIN IVA</span><span /></div>
          {lineas.map((linea, i) => <div className="compra-linea" key={i}>
            <label><span className="solo-movil">Producto</span><select name={`producto_${i}`} required value={linea.producto} onChange={(e) => cambiarLinea(i, 'producto', e.target.value)}>
              {productosActivos.map((p) => <option key={p.id} value={p.id}>{p.codigo} · {p.nombre}</option>)}
            </select></label>
            <label><span className="solo-movil">Cantidad</span><input name={`cantidad_${i}`} type="number" min="0.001" step="0.001" required value={linea.cantidad} onChange={(e) => cambiarLinea(i, 'cantidad', e.target.value)} /></label>
            <label><span className="solo-movil">Costo unitario</span><input name={`costo_${i}`} type="number" min="0" step="0.01" required value={linea.costo} onChange={(e) => cambiarLinea(i, 'costo', e.target.value)} placeholder="0" /></label>
            <button className="quitar-linea" type="button" disabled={lineas.length === 1} aria-label="Quitar producto" onClick={() => setLineas((actuales) => actuales.filter((_, indice) => indice !== i))}>×</button>
          </div>)}
          <button className="boton-texto boton-agregar-linea" type="button" onClick={() => setLineas((actuales) => [...actuales, { producto: productosActivos[0]?.id ?? '', cantidad: '1', costo: '' }])}>＋ Agregar otro producto</button>
        </div>
        <div className="compra-opciones">
        <Medio credito medios={ctx.configuracion?.medios_pago} />
        <label>Proveedor<select name="proveedor"><option value="">Sin proveedor</option>
          {d.terceros.filter((t) => t.tipo === 'proveedor').map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
        </select></label>
        </div>
        <div className="total-row compra-total"><span>Total estimado con IVA</span><p className="total">{pesos(importeEstimado)}</p></div>
      </Form>}
    </section>}
    {submoduloCompra === 'Registrar gasto' && <section className="panel panel-formulario"><div className="section-heading"><div><span className="kicker">EGRESOS</span><h2>Registrar un gasto</h2><p className="texto-ayuda">Registra el concepto, valor y medio de pago del egreso.</p></div></div>
      <Form boton="Guardar gasto" onEnviar={async ({ detalle, valor, medio }) => {
        await datos(sb.rpc('registrar_gasto', { p_negocio: ctx.negocio, p_sucursal: ctx.sucursal, p_medio: medio, p_valor: Number(valor), p_detalle: detalle }))
        await recargar()
      }}><Campo t="Detalle" name="detalle" /><Campo t="Valor" name="valor" type="number" min="1" step="any" /><Medio medios={ctx.configuracion?.medios_pago} /></Form>
    </section>}
    {submoduloCompra === 'Historial' && <section className="panel pos-historial">
      <div className="section-heading"><div><span className="kicker">CONTROL DE EGRESOS</span><h2>Historial de compras y gastos</h2><p className="texto-ayuda">Consulta documentos y soportes por sucursal, proveedor, pago y fecha.</p></div><span className="contador">{cargandoMovimientos ? 'Cargando…' : `${movimientos.length} de ${totalMovimientos} cargados`}</span></div>
      <div className="pos-historial-controles">
        <label className="buscador pos-historial-buscar"><span>⌕</span><input aria-label="Buscar movimientos cargados" value={buscaMovimientos} onChange={(e) => setBuscaMovimientos(e.target.value)} placeholder="Buscar por número, proveedor o concepto del gasto" /></label>
        <label>Tipo de movimiento<select disabled={cargandoMovimientos} value={filtrosMovimientos.tipo} onChange={(e) => {
          const tipo = e.target.value
          setFiltrosMovimientos((actuales) => ({ ...actuales, tipo, proveedor: tipo === 'gasto' && actuales.proveedor === 'sin_proveedor' ? 'todos' : actuales.proveedor }))
        }}>
          <option value="todos">Compras y gastos</option><option value="compra">Compras</option><option value="gasto">Gastos</option>
        </select></label>
        <label>Sucursal<select disabled={cargandoMovimientos} value={filtrosMovimientos.sucursal} onChange={(e) => cambiarFiltro('sucursal', e.target.value)}>
          <option value="todas">Todas las sucursales</option>{ctx.sucursales.map((sucursal) => <option key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</option>)}
        </select></label>
        <label>Proveedor<select disabled={cargandoMovimientos} value={filtrosMovimientos.proveedor} onChange={(e) => {
          const proveedor = e.target.value
          setFiltrosMovimientos((actuales) => ({ ...actuales, proveedor, tipo: proveedor === 'sin_proveedor' ? 'compra' : actuales.tipo }))
        }}>
          <option value="todos">Todos los proveedores</option><option value="sin_proveedor">Compras sin proveedor</option>
          {d.terceros.filter((tercero) => tercero.tipo === 'proveedor').map((tercero) => <option key={tercero.id} value={tercero.id}>{tercero.nombre}</option>)}
        </select></label>
        <label>Estado de pago<select disabled={cargandoMovimientos} value={filtrosMovimientos.estado} onChange={(e) => cambiarFiltro('estado', e.target.value)}>
          <option value="todos">Todos los estados</option><option value="pagado">Pagado / registrado</option><option value="pendiente">Saldo pendiente</option>
        </select></label>
        <label>Rango de fechas<span className="pos-filtro-rango">
          <input aria-label="Fecha inicial" type="date" max={filtrosMovimientos.hasta || undefined} disabled={cargandoMovimientos} value={filtrosMovimientos.desde}
            onChange={(e) => setFiltrosMovimientos((actuales) => ({ ...actuales, desde: e.target.value, hasta: actuales.hasta && e.target.value > actuales.hasta ? e.target.value : actuales.hasta }))} />
          <input aria-label="Fecha final" type="date" min={filtrosMovimientos.desde || undefined} disabled={cargandoMovimientos} value={filtrosMovimientos.hasta}
            onChange={(e) => cambiarFiltro('hasta', e.target.value)} />
        </span></label>
        <label>Medio de pago<select disabled={cargandoMovimientos} value={filtrosMovimientos.medio} onChange={(e) => cambiarFiltro('medio', e.target.value)}>
          <option value="todos">Todos los medios</option><option value="efectivo">Efectivo</option><option value="banco">Banco / transferencia</option><option value="credito">Crédito</option>
        </select></label>
        <label>Intervalo de tiempo<span className="pos-filtro-rango">
          <input aria-label="Hora inicial" type="time" value={filtrosMovimientos.horaDesde} onChange={(e) => cambiarFiltro('horaDesde', e.target.value)} />
          <input aria-label="Hora final" type="time" value={filtrosMovimientos.horaHasta} onChange={(e) => cambiarFiltro('horaHasta', e.target.value)} />
        </span></label>
        <button type="button" className="boton-texto pos-limpiar-filtros" disabled={cargandoMovimientos} onClick={() => { setFiltrosMovimientos(FILTROS_MOVIMIENTOS_INICIALES); setBuscaMovimientos('') }}>Limpiar filtros</button>
      </div>
      <p className="pos-historial-ayuda">Los filtros principales consultan todos los movimientos coincidentes. La búsqueda y el horario se aplican a los registros cargados.</p>
      {errorMovimientos && <p className="mensaje error" role="alert">{errorMovimientos}</p>}
      {cargandoDetalle && <p className="campo-ayuda">Cargando soporte del movimiento…</p>}
      {cargandoMovimientos && <p className="campo-ayuda">Cargando compras y gastos…</p>}
      {movimientosFiltrados.length ? <Tabla cab={['Comprobante', 'Fecha', 'Tipo', 'Sucursal', 'Proveedor / concepto', 'Medio', 'Total', 'Estado', 'Acciones']} filas={movimientosFiltrados.map((documento) => [
        `${documento.tipo === 'compra' ? 'COM' : 'GAS'}-${String(documento.id).slice(0, 8).toUpperCase()}`,
        fechaHora(documento.fecha),
        documento.tipo === 'compra' ? 'Compra' : 'Gasto',
        ctx.sucursales.find((sucursal) => sucursal.id === documento.sucursal_id)?.nombre || '—',
        documento.tipo === 'compra' ? terceros(documento.tercero_id) : documento.detalle || 'Gasto operativo',
        etiquetaMedio(documento.medio),
        pesos(documento.total),
        Number(documento.saldo) > 0 ? `Pendiente · ${pesos(documento.saldo)}` : documento.tipo === 'gasto' ? 'Registrado' : 'Pagado',
        <MenuAccionesDocumento textoImprimir="Imprimir soporte" onVer={() => abrirMovimiento(documento)} onImprimir={() => abrirMovimiento(documento, true)} />,
      ])} /> : !cargandoMovimientos && !errorMovimientos && <div className="estado-vacio"><span><Icono nombre="Compras y gastos" tamano={21} /></span><strong>{movimientos.length ? 'No hay coincidencias' : 'Aún no hay movimientos'}</strong><small>{movimientos.length ? 'Cambia los filtros o amplía la búsqueda.' : 'Las compras y los gastos registrados aparecerán aquí.'}</small></div>}
      {hayMasMovimientos && <div className="pos-cargar-mas"><button type="button" className="boton-secundario" disabled={cargandoMovimientos} onClick={cargarMasMovimientos}>{cargandoMovimientos ? 'Cargando…' : 'Cargar más movimientos'}</button></div>}
    </section>}
    {detalleMovimiento && <ModalMovimiento detalle={detalleMovimiento} productos={d.productos} terceros={d.terceros} ctx={ctx} onClose={() => setDetalleMovimiento(null)} />}
  </div>
}

function ModalTercero({ tercero, pendientes, onClose }) {
  const saldo = pendientes.filter((documento) => documento.tercero_id === tercero.id)
    .reduce((total, documento) => total + Number(documento.saldo), 0)
  const documentosPendientes = pendientes.filter((documento) => documento.tercero_id === tercero.id).length
  return <div className="modal-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
    <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="tercero-titulo">
      <div className="modal-cabecera"><div><span className="kicker">DIRECTORIO COMERCIAL</span><h2 id="tercero-titulo">{tercero.nombre}</h2></div><button type="button" className="modal-cerrar" aria-label="Cerrar" onClick={onClose}>×</button></div>
      <div className="tercero-detalle">
        <span className={`estado-producto ${tercero.tipo === 'cliente' ? 'producto-activo' : 'producto-proveedor'}`}>{tercero.tipo === 'cliente' ? 'Cliente' : 'Proveedor'}</span>
        <div><small>Documento</small><strong>{tercero.documento || 'No registrado'}</strong></div>
        <div><small>Teléfono</small><strong>{tercero.telefono || 'No registrado'}</strong></div>
        {tercero.tipo === 'cliente' && <div><small>Cupo de crédito</small><strong>{pesos(tercero.cupo_credito)}</strong></div>}
        <div><small>Saldo pendiente</small><strong>{pesos(saldo)} · {documentosPendientes} documentos</strong></div>
      </div>
      <div className="modal-acciones"><button type="button" onClick={onClose}>Cerrar</button></div>
    </section>
  </div>
}

function ModalAbono({ abono, terceros, ctx, onClose }) {
  const documento = documentoDelAbono(abono)
  const tercero = terceros.find((persona) => persona.id === documento?.tercero_id)
  const sucursal = ctx.sucursales.find((item) => item.id === documento?.sucursal_id)
  useEffect(() => {
    if (!abono.imprimir) return undefined
    const temporizador = window.setTimeout(() => window.print(), 100)
    return () => window.clearTimeout(temporizador)
  }, [abono])
  return <div className="modal-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
    <section className="modal-card modal-venta" role="dialog" aria-modal="true" aria-labelledby="abono-titulo">
      <div className="modal-cabecera no-imprimir"><div><span className="kicker">CARTERA</span><h2 id="abono-titulo">Detalle del abono</h2></div><button type="button" className="modal-cerrar" aria-label="Cerrar" onClick={onClose}>×</button></div>
      <div className="comprobante-print">
        <header className="comprobante-encabezado"><LogoComprobante ctx={ctx} /><strong>{ctx.nombre}</strong>{ctx.nit && <small>NIT: {ctx.nit}</small>}<small>{sucursal?.nombre || 'Sucursal'}</small></header>
        <div className="comprobante-aviso">SOPORTE INTERNO DE PAGO · NO ES FACTURA</div>
        <div className="comprobante-documento"><strong>{documento?.tipo === 'venta' ? 'RECAUDO DE CLIENTE' : 'PAGO A PROVEEDOR'}</strong><span>Abono n.º {abono.id}</span></div>
        <div className="comprobante-detalles">
          <div><span>Fecha</span><strong>{fechaHora(abono.fecha)}</strong></div>
          <div><span>Contacto</span><strong>{tercero?.nombre || 'Contacto'}</strong></div>
          <div><span>Documento relacionado</span><strong>{documento?.id ? String(documento.id).slice(0, 8).toUpperCase() : String(abono.documento_id).slice(0, 8).toUpperCase()}</strong></div>
          <div><span>Medio</span><strong>{abono.medio === 'banco' ? 'Banco / transferencia' : 'Efectivo'}</strong></div>
        </div>
        <div className="comprobante-resumen"><div className="comprobante-total"><span>Valor del abono</span><strong>{pesos(abono.valor)}</strong></div>
          {documento?.saldo != null && <div><span>Saldo actual del documento</span><strong>{pesos(documento.saldo)}</strong></div>}
        </div>
        <div className="comprobante-pie"><strong>Soporte de cartera</strong><small>Conserva este comprobante junto con el documento relacionado.</small></div>
        <div className="modal-acciones no-imprimir"><button type="button" className="boton-secundario" onClick={onClose}>Cerrar</button><button type="button" onClick={() => window.print()}>Imprimir soporte</button></div>
      </div>
    </section>
  </div>
}

function Terceros({ d, ctx, recargar, submoduloTerceros, setSubmoduloTerceros }) {
  const [tipoDirectorio, setTipoDirectorio] = useState('todos')
  const [tipoSaldo, setTipoSaldo] = useState('venta')
  const [buscaDirectorio, setBuscaDirectorio] = useState('')
  const [buscaCartera, setBuscaCartera] = useState('')
  const [terceroEditando, setTerceroEditando] = useState(null)
  const [terceroDetalle, setTerceroDetalle] = useState(null)
  const [filtrosCartera, setFiltrosCartera] = useState(FILTROS_CARTERA_INICIALES)
  const [filtrosAbonos, setFiltrosAbonos] = useState(FILTROS_ABONOS_INICIALES)
  const [abonos, setAbonos] = useState([])
  const [totalAbonos, setTotalAbonos] = useState(0)
  const [hayMasAbonos, setHayMasAbonos] = useState(false)
  const [cargandoAbonos, setCargandoAbonos] = useState(false)
  const [errorAbonos, setErrorAbonos] = useState('')
  const [buscaAbonos, setBuscaAbonos] = useState('')
  const [detalleAbono, setDetalleAbono] = useState(null)
  const cambiarFiltroCartera = (campo, valor) => setFiltrosCartera((actuales) => ({ ...actuales, [campo]: valor }))
  const cambiarFiltroAbonos = (campo, valor) => setFiltrosAbonos((actuales) => ({ ...actuales, [campo]: valor }))
  const nombre = (id) => d.terceros.find((t) => t.id === id)?.nombre ?? ''
  const directorio = d.terceros.filter((tercero) => (tipoDirectorio === 'todos' || tercero.tipo === tipoDirectorio)
    && `${tercero.nombre} ${tercero.documento || ''} ${tercero.telefono || ''}`.toLowerCase().includes(buscaDirectorio.trim().toLowerCase()))
  const documentosCobrar = d.pendientes.filter((doc) => doc.tipo === 'venta')
  const documentosPagar = d.pendientes.filter((doc) => doc.tipo === 'compra')
  const saldoCobrar = documentosCobrar.reduce((total, doc) => total + Number(doc.saldo), 0)
  const saldoPagar = documentosPagar.reduce((total, doc) => total + Number(doc.saldo), 0)
  const pendientesFiltrados = d.pendientes.filter((doc) => {
    const persona = d.terceros.find((tercero) => tercero.id === doc.tercero_id)
    const texto = `${doc.id} ${persona?.nombre || ''} ${persona?.documento || ''}`.toLowerCase()
    const fecha = new Date(doc.fecha)
    const desde = filtrosCartera.desde ? new Date(`${filtrosCartera.desde}T00:00:00`) : null
    const hasta = filtrosCartera.hasta ? new Date(`${filtrosCartera.hasta}T23:59:59.999`) : null
    return doc.tipo === tipoSaldo
      && (filtrosCartera.tercero === 'todos' || doc.tercero_id === filtrosCartera.tercero)
      && (filtrosCartera.sucursal === 'todas' || doc.sucursal_id === filtrosCartera.sucursal)
      && (filtrosCartera.medio === 'todos' || doc.medio === filtrosCartera.medio)
      && (!desde || fecha >= desde) && (!hasta || fecha <= hasta)
      && texto.includes(buscaCartera.trim().toLowerCase())
  })
  useEffect(() => {
    if (submoduloTerceros !== 'Historial de abonos') return undefined
    let vigente = true
    const cargar = async () => {
      setCargandoAbonos(true); setErrorAbonos('')
      setAbonos([]); setTotalAbonos(0); setHayMasAbonos(false)
      try {
        const { data, error, count } = await consultarAbonos(ctx.negocio, filtrosAbonos).range(0, 29)
        if (error) throw error
        if (!vigente) return
        const filas = data || []
        setAbonos(filas); setTotalAbonos(count ?? filas.length); setHayMasAbonos(filas.length < (count ?? filas.length))
      } catch (e) {
        if (vigente) setErrorAbonos(e.message)
      } finally {
        if (vigente) setCargandoAbonos(false)
      }
    }
    cargar()
    return () => { vigente = false }
  }, [submoduloTerceros, ctx.negocio, filtrosAbonos.desde, filtrosAbonos.hasta, filtrosAbonos.medio, d])
  const cargarMasAbonos = async () => {
    setCargandoAbonos(true); setErrorAbonos('')
    try {
      const inicio = abonos.length
      const nuevos = await datos(consultarAbonos(ctx.negocio, filtrosAbonos).range(inicio, inicio + 29))
      setAbonos((actuales) => [...actuales, ...nuevos])
      setHayMasAbonos(inicio + nuevos.length < totalAbonos)
    } catch (e) { setErrorAbonos(e.message) }
    finally { setCargandoAbonos(false) }
  }
  const abonosFiltrados = abonos.filter((abono) => {
    const documento = documentoDelAbono(abono)
    const tercero = d.terceros.find((persona) => persona.id === documento?.tercero_id)
    const fecha = new Date(abono.fecha)
    const hora = `${String(fecha.getHours()).padStart(2, '0')}:${String(fecha.getMinutes()).padStart(2, '0')}`
    const dentroHorario = filtrosAbonos.horaDesde <= filtrosAbonos.horaHasta
      ? hora >= filtrosAbonos.horaDesde && hora <= filtrosAbonos.horaHasta
      : hora >= filtrosAbonos.horaDesde || hora <= filtrosAbonos.horaHasta
    const texto = `${abono.id} ${abono.documento_id} ${tercero?.nombre || ''} ${tercero?.documento || ''}`.toLowerCase()
    return (filtrosAbonos.tipo === 'todos' || documento?.tipo === filtrosAbonos.tipo)
      && (filtrosAbonos.sucursal === 'todas' || documento?.sucursal_id === filtrosAbonos.sucursal)
      && (filtrosAbonos.tercero === 'todos' || documento?.tercero_id === filtrosAbonos.tercero)
      && dentroHorario && texto.includes(buscaAbonos.trim().toLowerCase())
  })
  const miembrosClientes = d.terceros.filter((tercero) => tercero.tipo === 'cliente')
  const miembrosProveedores = d.terceros.filter((tercero) => tercero.tipo === 'proveedor')
  const submoduloHistorial = submoduloTerceros === 'Historial de abonos'
  return <div className={submoduloHistorial ? 'pos-layout' : 'compras-submodulo'}>
    {submoduloTerceros === 'Cartera' && <section className="panel">
      <div className="section-heading"><div><span className="kicker">CARTERA COMERCIAL</span><h2>Cuentas por cobrar y pagar</h2><p className="texto-ayuda">Aplica abonos a los documentos de crédito pendientes.</p></div><span className="contador">{pendientesFiltrados.length} documentos</span></div>
      <div className="resumen-mini resumen-cartera"><div><span>Por cobrar</span><b>{pesos(saldoCobrar)}</b><small>{documentosCobrar.length} documentos</small></div><div><span>Por pagar</span><b>{pesos(saldoPagar)}</b><small>{documentosPagar.length} documentos</small></div></div>
      <div className="pestanas">
        <button className={tipoSaldo === 'venta' ? 'seleccionada' : ''} onClick={() => { setTipoSaldo('venta'); cambiarFiltroCartera('tercero', 'todos') }}>Por cobrar <span>{documentosCobrar.length}</span></button>
        <button className={tipoSaldo === 'compra' ? 'seleccionada' : ''} onClick={() => { setTipoSaldo('compra'); cambiarFiltroCartera('tercero', 'todos') }}>Por pagar <span>{documentosPagar.length}</span></button>
        <strong>{pesos(tipoSaldo === 'venta' ? saldoCobrar : saldoPagar)}</strong>
      </div>
      <div className="pos-historial-controles">
        <label className="buscador pos-historial-buscar"><span>⌕</span><input aria-label="Buscar documentos de cartera" value={buscaCartera} onChange={(e) => setBuscaCartera(e.target.value)} placeholder="Buscar por documento o contacto" /></label>
        <label>{tipoSaldo === 'venta' ? 'Cliente' : 'Proveedor'}<select value={filtrosCartera.tercero} onChange={(e) => cambiarFiltroCartera('tercero', e.target.value)}>
          <option value="todos">Todos</option>{(tipoSaldo === 'venta' ? miembrosClientes : miembrosProveedores).map((tercero) => <option key={tercero.id} value={tercero.id}>{tercero.nombre}</option>)}
        </select></label>
        <label>Sucursal<select value={filtrosCartera.sucursal} onChange={(e) => cambiarFiltroCartera('sucursal', e.target.value)}>
          <option value="todas">Todas las sucursales</option>{ctx.sucursales.map((sucursal) => <option key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</option>)}
        </select></label>
        <label>Medio original<select value={filtrosCartera.medio} onChange={(e) => cambiarFiltroCartera('medio', e.target.value)}>
          <option value="todos">Todos</option><option value="credito">Crédito</option><option value="efectivo">Efectivo</option><option value="banco">Banco</option>
        </select></label>
        <label>Rango de fechas<span className="pos-filtro-rango">
          <input aria-label="Fecha inicial" type="date" max={filtrosCartera.hasta || undefined} value={filtrosCartera.desde}
            onChange={(e) => setFiltrosCartera((actuales) => ({ ...actuales, desde: e.target.value, hasta: actuales.hasta && e.target.value > actuales.hasta ? e.target.value : actuales.hasta }))} />
          <input aria-label="Fecha final" type="date" min={filtrosCartera.desde || undefined} value={filtrosCartera.hasta} onChange={(e) => cambiarFiltroCartera('hasta', e.target.value)} />
        </span></label>
        <button type="button" className="boton-texto pos-limpiar-filtros" onClick={() => { setFiltrosCartera(FILTROS_CARTERA_INICIALES); setBuscaCartera('') }}>Limpiar filtros</button>
      </div>
      {pendientesFiltrados.map((doc) => <article className="saldo-documento" key={doc.id}>
        <div className="saldo-documento-info"><span className={`estado-producto ${doc.tipo === 'venta' ? 'producto-activo' : 'producto-proveedor'}`}>{doc.tipo === 'venta' ? 'Cuenta por cobrar' : 'Cuenta por pagar'}</span>
          <strong>{nombre(doc.tercero_id) || (doc.tipo === 'venta' ? 'Cliente' : 'Proveedor')}</strong><small>{fechaHora(doc.fecha)} · {ctx.sucursales.find((sucursal) => sucursal.id === doc.sucursal_id)?.nombre || 'Sucursal'} · {doc.medio === 'credito' ? 'Crédito' : doc.medio}</small>
        </div>
        <strong className="saldo-valor">{pesos(doc.saldo)}</strong>
        <Form boton="Registrar abono" onEnviar={async ({ valor, medio }) => {
          await datos(sb.rpc('registrar_abono', { p_documento: doc.id, p_medio: medio, p_valor: Number(valor) })); await recargar()
        }}><Campo t="Valor del abono" name="valor" type="number" min="0.01" max={doc.saldo} step="0.01" /><Medio medios={ctx.configuracion?.medios_pago} /></Form>
      </article>)}
      {pendientesFiltrados.length === 0 && <div className="estado-vacio"><span><Icono nombre="Cartera" tamano={21} /></span><strong>{d.pendientes.length ? 'No hay coincidencias' : 'Sin cuentas pendientes'}</strong><small>{d.pendientes.length ? 'Cambia los filtros o amplía la búsqueda.' : 'Los documentos a crédito aparecerán aquí.'}</small></div>}
    </section>}
    {submoduloTerceros === 'Directorio' && <section className="panel">
      <div className="section-heading"><div><span className="kicker">DIRECTORIO COMERCIAL</span><h2>Clientes y proveedores</h2><p className="texto-ayuda">Consulta contactos y administra sus datos comerciales.</p></div><div className="productos-acciones"><span className="contador">{directorio.length} de {d.terceros.length} contactos</span><button className="boton-principal" type="button" onClick={() => { setTerceroEditando(null); setSubmoduloTerceros('Nuevo contacto') }}>＋ Nuevo contacto</button></div></div>
      <div className="resumen-mini resumen-terceros"><div><span>Clientes</span><b>{miembrosClientes.length}</b></div><div><span>Proveedores</span><b>{miembrosProveedores.length}</b></div><div><span>Cuentas por cobrar</span><b>{pesos(saldoCobrar)}</b></div></div>
      <div className="pos-historial-controles directorio-filtros">
        <label className="buscador pos-historial-buscar"><span>⌕</span><input aria-label="Buscar contactos" value={buscaDirectorio} onChange={(e) => setBuscaDirectorio(e.target.value)} placeholder="Buscar por nombre, NIT o teléfono" /></label>
        <label>Tipo de contacto<select value={tipoDirectorio} onChange={(e) => setTipoDirectorio(e.target.value)}>
          <option value="todos">Todos los contactos</option><option value="cliente">Clientes</option><option value="proveedor">Proveedores</option>
        </select></label>
      </div>
      <Tabla cab={['Contacto', 'Tipo', 'Documento', 'Teléfono', 'Cupo de crédito', 'Acciones']} filas={directorio.map((tercero) => [
        tercero.nombre, <span className={`estado-producto ${tercero.tipo === 'cliente' ? 'producto-activo' : 'producto-proveedor'}`}>{tercero.tipo === 'cliente' ? 'Cliente' : 'Proveedor'}</span>,
        tercero.documento || '—', tercero.telefono || '—', tercero.tipo === 'cliente' ? pesos(tercero.cupo_credito) : '—',
        <MenuAccionesDocumento permitirImprimir={false} permitirEditar={['dueno', 'admin'].includes(ctx.rol)}
          onVer={() => setTerceroDetalle(tercero)} onEditar={() => { setTerceroEditando(tercero); setSubmoduloTerceros('Nuevo contacto') }} />,
      ])} />
      {directorio.length === 0 && <p className="tabla-vacia">No hay contactos que coincidan con la búsqueda.</p>}
    </section>}
    {submoduloTerceros === 'Nuevo contacto' && <section className="panel panel-formulario">
      <div className="section-heading"><div><span className="kicker">DIRECTORIO COMERCIAL</span><h2>{terceroEditando ? 'Editar contacto' : 'Nuevo contacto'}</h2><p className="texto-ayuda">Registra los datos de identificación y las condiciones comerciales.</p></div>
        {terceroEditando && <button className="boton-texto" type="button" onClick={() => { setTerceroEditando(null); setSubmoduloTerceros('Directorio') }}>Cancelar edición</button>}</div>
      <Form key={terceroEditando?.id || 'nuevo-tercero'} boton={terceroEditando ? 'Guardar cambios' : 'Guardar contacto'} onEnviar={async (valores) => {
        const datosContacto = { nombre: valores.nombre, documento: valores.documento || null, telefono: valores.telefono || null, cupo_credito: Number(valores.cupo_credito || 0) }
        if (terceroEditando) await datos(sb.from('terceros').update(datosContacto).eq('negocio_id', ctx.negocio).eq('id', terceroEditando.id))
        else await datos(sb.from('terceros').insert({ ...datosContacto, tipo: valores.tipo, negocio_id: ctx.negocio }))
        await recargar()
        setTerceroEditando(null); setSubmoduloTerceros('Directorio')
      }}>
        <label>Tipo de contacto<select name="tipo" defaultValue={terceroEditando?.tipo || 'cliente'} disabled={Boolean(terceroEditando)}><option value="cliente">Cliente</option><option value="proveedor">Proveedor</option></select></label>
        <Campo t="Nombre o razón social" name="nombre" defaultValue={terceroEditando?.nombre || ''} />
        <Campo t="NIT / cédula" name="documento" required={false} defaultValue={terceroEditando?.documento || ''} />
        <Campo t="Teléfono de contacto" name="telefono" required={false} defaultValue={terceroEditando?.telefono || ''} />
        <Campo t="Cupo de crédito" name="cupo_credito" type="number" min="0" step="0.01" defaultValue={terceroEditando?.cupo_credito || 0} />
        <p className="texto-ayuda">El cupo de crédito se aplica a clientes; el saldo de proveedores se gestiona desde cuentas por pagar.</p>
      </Form>
    </section>}
    {submoduloHistorial && <section className="panel pos-historial">
      <div className="section-heading"><div><span className="kicker">MOVIMIENTOS DE CARTERA</span><h2>Historial de abonos</h2><p className="texto-ayuda">Revisa pagos recibidos y abonos a proveedores.</p></div><span className="contador">{cargandoAbonos ? 'Cargando…' : `${abonos.length} de ${totalAbonos} abonos cargados`}</span></div>
      <div className="pos-historial-controles">
        <label className="buscador pos-historial-buscar"><span>⌕</span><input aria-label="Buscar abonos" value={buscaAbonos} onChange={(e) => setBuscaAbonos(e.target.value)} placeholder="Buscar por contacto, documento o abono" /></label>
        <label>Tipo<select disabled={cargandoAbonos} value={filtrosAbonos.tipo} onChange={(e) => cambiarFiltroAbonos('tipo', e.target.value)}>
          <option value="todos">Recaudos y pagos</option><option value="venta">Recaudos de clientes</option><option value="compra">Pagos a proveedores</option>
        </select></label>
        <label>Contacto<select disabled={cargandoAbonos} value={filtrosAbonos.tercero} onChange={(e) => cambiarFiltroAbonos('tercero', e.target.value)}>
          <option value="todos">Todos</option>{d.terceros.map((tercero) => <option key={tercero.id} value={tercero.id}>{tercero.nombre}</option>)}
        </select></label>
        <label>Sucursal<select disabled={cargandoAbonos} value={filtrosAbonos.sucursal} onChange={(e) => cambiarFiltroAbonos('sucursal', e.target.value)}>
          <option value="todas">Todas</option>{ctx.sucursales.map((sucursal) => <option key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</option>)}
        </select></label>
        <label>Medio<select disabled={cargandoAbonos} value={filtrosAbonos.medio} onChange={(e) => cambiarFiltroAbonos('medio', e.target.value)}>
          <option value="todos">Todos</option><option value="efectivo">Efectivo</option><option value="banco">Banco / transferencia</option>
        </select></label>
        <label>Rango de fechas<span className="pos-filtro-rango">
          <input aria-label="Fecha inicial" type="date" max={filtrosAbonos.hasta || undefined} disabled={cargandoAbonos} value={filtrosAbonos.desde}
            onChange={(e) => setFiltrosAbonos((actuales) => ({ ...actuales, desde: e.target.value, hasta: actuales.hasta && e.target.value > actuales.hasta ? e.target.value : actuales.hasta }))} />
          <input aria-label="Fecha final" type="date" min={filtrosAbonos.desde || undefined} disabled={cargandoAbonos} value={filtrosAbonos.hasta} onChange={(e) => cambiarFiltroAbonos('hasta', e.target.value)} />
        </span></label>
        <label>Intervalo de tiempo<span className="pos-filtro-rango">
          <input aria-label="Hora inicial" type="time" value={filtrosAbonos.horaDesde} onChange={(e) => cambiarFiltroAbonos('horaDesde', e.target.value)} />
          <input aria-label="Hora final" type="time" value={filtrosAbonos.horaHasta} onChange={(e) => cambiarFiltroAbonos('horaHasta', e.target.value)} />
        </span></label>
        <button type="button" className="boton-texto pos-limpiar-filtros" disabled={cargandoAbonos} onClick={() => { setFiltrosAbonos(FILTROS_ABONOS_INICIALES); setBuscaAbonos('') }}>Limpiar filtros</button>
      </div>
      <p className="pos-historial-ayuda">Fechas y medio consultan el historial completo. Contacto, sucursal, tipo y horario filtran los registros cargados.</p>
      {errorAbonos && <p className="mensaje error" role="alert">{errorAbonos}</p>}
      {cargandoAbonos && <p className="campo-ayuda">Cargando abonos…</p>}
      {abonosFiltrados.length ? <Tabla cab={['Abono', 'Fecha', 'Tipo', 'Contacto', 'Documento', 'Sucursal', 'Medio', 'Valor', 'Acciones']} filas={abonosFiltrados.map((abono) => {
        const documento = documentoDelAbono(abono)
        const tercero = d.terceros.find((persona) => persona.id === documento?.tercero_id)
        return [`ABO-${abono.id}`, fechaHora(abono.fecha), documento?.tipo === 'venta' ? 'Recaudo' : 'Pago proveedor',
          tercero?.nombre || 'Contacto', documento?.id ? String(documento.id).slice(0, 8).toUpperCase() : String(abono.documento_id).slice(0, 8).toUpperCase(),
          ctx.sucursales.find((sucursal) => sucursal.id === documento?.sucursal_id)?.nombre || '—',
          abono.medio === 'banco' ? 'Banco' : 'Efectivo', pesos(abono.valor),
          <MenuAccionesDocumento textoImprimir="Imprimir soporte" onVer={() => setDetalleAbono({ ...abono, imprimir: false })} onImprimir={() => setDetalleAbono({ ...abono, imprimir: true })} />,
        ]
      })} /> : !cargandoAbonos && !errorAbonos && <div className="estado-vacio"><span><Icono nombre="Cartera" tamano={21} /></span><strong>{abonos.length ? 'No hay coincidencias' : 'Aún no hay abonos'}</strong><small>{abonos.length ? 'Cambia los filtros o amplía la búsqueda.' : 'Los pagos de cartera aparecerán aquí.'}</small></div>}
      {hayMasAbonos && <div className="pos-cargar-mas"><button type="button" className="boton-secundario" disabled={cargandoAbonos} onClick={cargarMasAbonos}>{cargandoAbonos ? 'Cargando…' : 'Cargar más abonos'}</button></div>}
    </section>}
    {terceroDetalle && <ModalTercero tercero={terceroDetalle} pendientes={d.pendientes} onClose={() => setTerceroDetalle(null)} />}
    {detalleAbono && <ModalAbono abono={detalleAbono} terceros={d.terceros} ctx={ctx} onClose={() => setDetalleAbono(null)} />}
  </div>
}

function Configuracion({ ctx, usuario, submoduloConfiguracion, recargarContexto }) {
  const [sucursalEditando, setSucursalEditando] = useState(null)
  const [logoArchivo, setLogoArchivo] = useState(null)
  const [logoVistaPrevia, setLogoVistaPrevia] = useState('')
  const [procesandoLogo, setProcesandoLogo] = useState(false)
  const [mensajeLogo, setMensajeLogo] = useState('')
  const [equipo, setEquipo] = useState([])
  const [cargandoEquipo, setCargandoEquipo] = useState(false)
  const [errorEquipo, setErrorEquipo] = useState('')
  const [mensajeEquipo, setMensajeEquipo] = useState('')
  useEffect(() => {
    if (!logoArchivo) { setLogoVistaPrevia(''); return undefined }
    const url = URL.createObjectURL(logoArchivo)
    setLogoVistaPrevia(url)
    return () => URL.revokeObjectURL(url)
  }, [logoArchivo])
  const logoActual = ctx.configuracion.logo_path
    ? sb.storage.from('pos-logos').getPublicUrl(ctx.configuracion.logo_path).data.publicUrl : ''
  const cargarEquipo = async () => {
    setCargandoEquipo(true); setErrorEquipo('')
    try {
      const filas = await datos(sb.rpc('listar_equipo_negocio', { p_negocio: ctx.negocio }))
      setEquipo(filas || [])
    } catch (e) { setErrorEquipo(e.message) }
    finally { setCargandoEquipo(false) }
  }
  useEffect(() => {
    if (submoduloConfiguracion === 'Equipo') cargarEquipo()
  }, [submoduloConfiguracion, ctx.negocio])

  const guardarInvitacion = async ({ email, rol }) => {
    await datos(sb.rpc('invitar_miembro', { p_negocio: ctx.negocio, p_email: email, p_rol: rol }))
    setMensajeEquipo(`Invitación pendiente para ${email.trim()}. La persona debe crear su cuenta con ese mismo correo.`)
    await cargarEquipo()
  }
  const cambiarRol = async (miembro, rol) => {
    setErrorEquipo('')
    try {
      await datos(sb.rpc('cambiar_rol_miembro', { p_negocio: ctx.negocio, p_usuario: miembro.usuario_id, p_rol: rol }))
      await cargarEquipo()
    } catch (e) { setErrorEquipo(e.message) }
  }
  const quitarMiembro = async (miembro) => {
    if (!window.confirm(`¿Quitar a ${miembro.email} del equipo?`)) return
    setErrorEquipo('')
    try {
      await datos(sb.rpc('eliminar_miembro', { p_negocio: ctx.negocio, p_usuario: miembro.usuario_id }))
      await cargarEquipo()
    } catch (e) { setErrorEquipo(e.message) }
  }
  const cancelarInvitacion = async (miembro) => {
    if (!window.confirm(`¿Cancelar la invitación de ${miembro.email}?`)) return
    setErrorEquipo('')
    try {
      await datos(sb.rpc('cancelar_invitacion_miembro', { p_negocio: ctx.negocio, p_invitacion: miembro.invitacion_id }))
      await cargarEquipo()
    } catch (e) { setErrorEquipo(e.message) }
  }
  const subirLogo = async ({ logo }) => {
    if (!(logo instanceof File) || !logo.size) throw new Error('Selecciona una imagen para el logo.')
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(logo.type)) throw new Error('Usa una imagen PNG, JPG o WebP.')
    if (logo.size > 2 * 1024 * 1024) throw new Error('El logo debe pesar máximo 2 MB.')
    const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[logo.type]
    const ruta = `${ctx.negocio}/${crypto.randomUUID()}.${extension}`
    const anterior = ctx.configuracion.logo_path
    const { error: errorSubida } = await sb.storage.from('pos-logos').upload(ruta, logo, {
      contentType: logo.type, cacheControl: '3600', upsert: false,
    })
    if (errorSubida) throw errorSubida
    try {
      await datos(sb.rpc('guardar_logo_negocio', { p_negocio: ctx.negocio, p_logo_path: ruta }))
    } catch (e) {
      const { error: errorLimpieza } = await sb.storage.from('pos-logos').remove([ruta])
      if (errorLimpieza) throw new Error(`${e.message}. No se pudo limpiar la imagen que quedó sin guardar.`)
      throw e
    }
    setLogoArchivo(null)
    setMensajeLogo('Logo actualizado.')
    await recargarContexto()
    if (anterior) {
      const { error: errorLimpieza } = await sb.storage.from('pos-logos').remove([anterior])
      if (errorLimpieza) setMensajeLogo('Logo actualizado. No se pudo borrar la imagen anterior del almacenamiento.')
    }
  }
  const quitarLogo = async () => {
    if (!ctx.configuracion.logo_path || !window.confirm('¿Quitar el logo del negocio?')) return
    setProcesandoLogo(true); setMensajeLogo('')
    try {
      const anterior = ctx.configuracion.logo_path
      await datos(sb.rpc('guardar_logo_negocio', { p_negocio: ctx.negocio, p_logo_path: null }))
      await recargarContexto()
      const { error: errorLimpieza } = await sb.storage.from('pos-logos').remove([anterior])
      setMensajeLogo(errorLimpieza ? 'Logo quitado. No se pudo borrar la imagen anterior del almacenamiento.' : 'Logo quitado.')
    } catch (e) { setMensajeLogo(e.message) }
    finally { setProcesandoLogo(false) }
  }

  return <div className="configuracion-layout">
    {submoduloConfiguracion === 'Negocio' && <section className="panel panel-formulario">
      <div className="section-heading"><div><span className="kicker">IDENTIDAD COMERCIAL</span><h2>Datos del negocio</h2><p className="texto-ayuda">Esta información identifica tu empresa en los comprobantes internos.</p></div></div>
      <Form key={`${ctx.nombre}-${ctx.nit || ''}`} boton="Guardar datos" onEnviar={async ({ nombre, nit }) => {
        await datos(sb.rpc('actualizar_datos_negocio', { p_negocio: ctx.negocio, p_nombre: nombre, p_nit: nit || null }))
        await recargarContexto()
      }}>
        <Campo t="Nombre o razón social" name="nombre" maxLength="160" defaultValue={ctx.nombre} />
        <Campo t="NIT" name="nit" required={false} maxLength="40" defaultValue={ctx.nit || ''} />
      </Form>
      <div className="configuracion-logo">
        <div><span className="kicker">IMAGEN DE MARCA</span><h3>Logo del negocio</h3><p className="texto-ayuda">Se mostrará en los comprobantes impresos. PNG, JPG o WebP; máximo 2 MB.</p></div>
        <div className="configuracion-logo-vista">{(logoVistaPrevia || logoActual) ? <img src={logoVistaPrevia || logoActual} alt="Vista previa del logo del negocio" /> : <span>P</span>}</div>
        <Form key={ctx.configuracion.logo_path || 'sin-logo'} boton={logoArchivo ? 'Guardar logo' : 'Seleccionar una imagen'} deshabilitado={!logoArchivo} onEnviar={subirLogo}>
          <label>Archivo del logo<input type="file" name="logo" accept="image/png,image/jpeg,image/webp" onChange={(e) => { setLogoArchivo(e.target.files?.[0] || null); setMensajeLogo('') }} /></label>
        </Form>
        {ctx.configuracion.logo_path && <button type="button" className="boton-texto" disabled={procesandoLogo} onClick={quitarLogo}>{procesandoLogo ? 'Quitando…' : 'Quitar logo'}</button>}
        {mensajeLogo && <p className="mensaje mensaje-exito" role="status">{mensajeLogo}</p>}
      </div>
    </section>}

    {submoduloConfiguracion === 'Sucursales' && <section className="panel">
      <div className="section-heading"><div><span className="kicker">PUNTOS DE OPERACIÓN</span><h2>Sucursales</h2><p className="texto-ayuda">No se pueden eliminar sucursales con historial; puedes cambiar su nombre.</p></div><span className="contador">{ctx.sucursales.length} sucursales</span></div>
      <div className="configuracion-sucursales">{ctx.sucursales.map((sucursal) => <article className="configuracion-sucursal" key={sucursal.id}>
        <div><strong>{sucursal.nombre}</strong><small>{sucursal.id === ctx.sucursal ? 'Sucursal activa en esta sesión' : 'Disponible para operar'}</small></div>
        <button type="button" className="boton-secundario" onClick={() => setSucursalEditando({ id: sucursal.id, nombre: sucursal.nombre })}>Editar nombre</button>
      </article>)}</div>
      <div className="configuracion-sucursal-form">
        <h3>{sucursalEditando ? 'Editar sucursal' : 'Agregar sucursal'}</h3>
        <Form key={sucursalEditando?.id || 'nueva-sucursal'} boton={sucursalEditando ? 'Guardar cambios' : 'Crear sucursal'} onEnviar={async ({ nombre }) => {
          await datos(sb.rpc('guardar_sucursal', { p_negocio: ctx.negocio, p_nombre: nombre, p_sucursal: sucursalEditando?.id || null }))
          setSucursalEditando(null)
          await recargarContexto()
        }}>
          <Campo t="Nombre de la sucursal" name="nombre" maxLength="120" defaultValue={sucursalEditando?.nombre || ''} />
          {sucursalEditando && <button type="button" className="boton-texto" onClick={() => setSucursalEditando(null)}>Cancelar edición</button>}
        </Form>
      </div>
    </section>}

    {submoduloConfiguracion === 'Equipo' && <section className="panel">
      <div className="section-heading"><div><span className="kicker">USUARIOS Y ACCESOS</span><h2>Equipo del negocio</h2><p className="texto-ayuda">Invita cajeros por correo. La invitación se acepta cuando la persona se registra o inicia sesión con ese correo. Los roles aplican a todo el negocio; la sucursal activa se elige por sesión.</p></div><span className="contador">{equipo.filter((miembro) => miembro.estado === 'activo').length} usuarios</span></div>
      <div className="configuracion-invitacion">
        <h3>Invitar a una persona</h3>
        <Form key={equipo.length} boton="Crear invitación" onEnviar={guardarInvitacion}>
          <Campo t="Correo electrónico" name="email" type="email" maxLength="254" placeholder="cajero@empresa.com" />
          <label>Rol<select name="rol" defaultValue="cajero"><option value="cajero">Cajero</option>{ctx.rol === 'dueno' && <option value="admin">Administrador</option>}</select></label>
        </Form>
        <p className="texto-ayuda">No se envía un correo automático; comparte el aviso con la persona invitada. Solo el propietario puede invitar administradores.</p>
      </div>
      {mensajeEquipo && <p className="mensaje mensaje-exito">{mensajeEquipo}</p>}
      {errorEquipo && <p className="mensaje error" role="alert">{errorEquipo}</p>}
      {cargandoEquipo ? <p className="campo-ayuda">Cargando equipo…</p> : <Tabla cab={['Correo', 'Rol', 'Estado', 'Acciones']} filas={equipo.map((miembro) => {
        const esPropietario = miembro.rol === 'dueno'
        const esPropio = miembro.usuario_id === usuario
        const puedeEditarRol = ctx.rol === 'dueno' && !esPropietario && !esPropio
        const puedeQuitar = !esPropietario && !esPropio && (ctx.rol === 'dueno' || miembro.rol === 'cajero')
        return [miembro.email, puedeEditarRol
          ? <select aria-label={`Rol de ${miembro.email}`} value={miembro.rol} onChange={(e) => cambiarRol(miembro, e.target.value)}><option value="cajero">Cajero</option><option value="admin">Administrador</option></select>
          : miembro.rol === 'dueno' ? 'Propietario' : miembro.rol === 'admin' ? 'Administrador' : 'Cajero',
        miembro.estado === 'activo' ? 'Activo' : 'Invitación pendiente',
        miembro.estado === 'pendiente'
          ? <button type="button" className="boton-texto" onClick={() => cancelarInvitacion(miembro)}>Cancelar invitación</button>
          : puedeQuitar ? <button type="button" className="boton-texto" onClick={() => quitarMiembro(miembro)}>Quitar acceso</button> : '—']
      })} />}
    </section>}

    {submoduloConfiguracion === 'Preferencias' && <section className="panel panel-formulario">
      <div className="section-heading"><div><span className="kicker">REGLAS DEL NEGOCIO</span><h2>Preferencias operativas</h2><p className="texto-ayuda">El IVA se usa como valor inicial al crear productos; cada producto conserva su propia tarifa.</p></div></div>
      <Form key={`${ctx.configuracion.iva_predeterminado}-${ctx.configuracion.medios_pago.join(',')}-${ctx.configuracion.pie_comprobante}`} boton="Guardar preferencias" onEnviar={async (valores) => {
        const medios = Array.isArray(valores.medios_pago) ? valores.medios_pago : valores.medios_pago ? [valores.medios_pago] : []
        if (!medios.some((medio) => ['efectivo', 'banco'].includes(medio))) throw new Error('Mantén habilitado efectivo o banco para registrar pagos.')
        await datos(sb.rpc('guardar_preferencias_negocio', {
          p_negocio: ctx.negocio, p_iva: Number(valores.iva_predeterminado),
          p_medios: medios, p_pie: valores.pie_comprobante,
        }))
        await recargarContexto()
      }}>
        <Campo t="IVA predeterminado para productos (%)" name="iva_predeterminado" type="number" min="0" max="100" step="0.01" defaultValue={ctx.configuracion.iva_predeterminado} />
        <fieldset className="configuracion-medios"><legend>Medios de pago disponibles</legend>
          {MEDIOS_PAGO_CONFIGURACION.map((medio) => <label key={medio}><input type="checkbox" name="medios_pago" value={medio} defaultChecked={ctx.configuracion.medios_pago.includes(medio)} />{etiquetaMedio(medio)}</label>)}
          <small>Debe quedar habilitado al menos efectivo o banco. Los créditos pueden desactivarse sin afectar documentos existentes.</small>
        </fieldset>
        <Campo t="Mensaje al pie del comprobante de venta" name="pie_comprobante" maxLength="240" defaultValue={ctx.configuracion.pie_comprobante} />
      </Form>
    </section>}
  </div>
}

function ModalAsiento({ detalle, ctx, cuentas, onClose }) {
  const asiento = detalle.asiento
  const documento = documentoDelAsiento(asiento)
  const sucursal = ctx.sucursales.find((s) => s.id === documento?.sucursal_id)
  const partidas = asiento.partidas || []
  const debitos = partidas.reduce((total, partida) => total + Number(partida.debito), 0)
  const creditos = partidas.reduce((total, partida) => total + Number(partida.credito), 0)
  useEffect(() => {
    if (!detalle.imprimir) return undefined
    const temporizador = window.setTimeout(() => window.print(), 100)
    return () => window.clearTimeout(temporizador)
  }, [detalle])
  return <div className="modal-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
    <section className="modal-card modal-venta" role="dialog" aria-modal="true" aria-labelledby="asiento-titulo">
      <div className="modal-cabecera no-imprimir"><div><span className="kicker">LIBRO DIARIO</span><h2 id="asiento-titulo">Detalle del asiento</h2></div><button type="button" className="modal-cerrar" aria-label="Cerrar" onClick={onClose}>×</button></div>
      <div className="comprobante-print">
        <header className="comprobante-encabezado"><LogoComprobante ctx={ctx} /><strong>{ctx.nombre}</strong>{ctx.nit && <small>NIT: {ctx.nit}</small>}<small>{sucursal?.nombre || 'Todas las sucursales'}</small></header>
        <div className="comprobante-aviso">ASIENTO CONTABLE INTERNO · NO MODIFICABLE DESDE ESTE REPORTE</div>
        <div className="comprobante-documento"><strong>{asiento.concepto}</strong><span>Asiento n.º {asiento.id}{asiento.documento_id ? ` · Ref. ${String(asiento.documento_id).slice(0, 8).toUpperCase()}` : ''}</span></div>
        <div className="comprobante-detalles"><div><span>Fecha</span><strong>{fechaHora(asiento.fecha)}</strong></div>
          {documento && <div><span>Tipo de documento</span><strong>{documento.tipo}</strong></div>}
        </div>
        <div className="comprobante-lineas">
          <div className="comprobante-fila comprobante-titulos"><span>Cuenta</span><span /><span>Débito</span><span>Crédito</span></div>
          {partidas.map((partida) => <div className="comprobante-fila" key={partida.id}>
            <span><strong>{partida.cuenta}</strong><small>{cuentas.find((cuenta) => cuenta.codigo === partida.cuenta)?.nombre || 'Cuenta contable'}</small></span>
            <span />
            <span>{Number(partida.debito) ? pesos(partida.debito) : '—'}</span>
            <b>{Number(partida.credito) ? pesos(partida.credito) : '—'}</b>
          </div>)}
        </div>
        <div className="comprobante-resumen"><div><span>Total débitos</span><strong>{pesos(debitos)}</strong></div><div className="comprobante-total"><span>Total créditos</span><strong>{pesos(creditos)}</strong></div></div>
        <div className="comprobante-pie"><strong>{Math.abs(debitos - creditos) < 0.01 ? 'Asiento cuadrado' : 'Revisar diferencia del asiento'}</strong><small>Reporte de control contable. No altera el registro original.</small></div>
        <div className="modal-acciones no-imprimir"><button type="button" className="boton-secundario" onClick={onClose}>Cerrar</button><button type="button" onClick={() => window.print()}>Imprimir asiento</button></div>
      </div>
    </section>
  </div>
}

function Contabilidad({ d, ctx, submoduloContabilidad }) {
  const [buscaCuentas, setBuscaCuentas] = useState('')
  const [buscaLibro, setBuscaLibro] = useState('')
  const [filtros, setFiltros] = useState(FILTROS_LIBRO_INICIALES)
  const [asientos, setAsientos] = useState([])
  const [totalAsientos, setTotalAsientos] = useState(0)
  const [hayMasAsientos, setHayMasAsientos] = useState(false)
  const [cargandoAsientos, setCargandoAsientos] = useState(false)
  const [errorAsientos, setErrorAsientos] = useState('')
  const [detalleAsiento, setDetalleAsiento] = useState(null)
  const cambiarFiltro = (campo, valor) => setFiltros((actuales) => ({ ...actuales, [campo]: valor }))
  useEffect(() => {
    if (submoduloContabilidad !== 'Libro diario') return undefined
    let vigente = true
    const cargar = async () => {
      setCargandoAsientos(true); setErrorAsientos('')
      setAsientos([]); setTotalAsientos(0); setHayMasAsientos(false)
      try {
        const { data, error, count } = await consultarAsientos(ctx.negocio, filtros).range(0, 29)
        if (error) throw error
        if (!vigente) return
        const filas = data || []
        setAsientos(filas); setTotalAsientos(count ?? filas.length); setHayMasAsientos(filas.length < (count ?? filas.length))
      } catch (e) {
        if (vigente) setErrorAsientos(e.message)
      } finally {
        if (vigente) setCargandoAsientos(false)
      }
    }
    cargar()
    return () => { vigente = false }
  }, [submoduloContabilidad, ctx.negocio, filtros.desde, filtros.hasta, d])
  const cargarMasAsientos = async () => {
    setCargandoAsientos(true); setErrorAsientos('')
    try {
      const inicio = asientos.length
      const nuevos = await datos(consultarAsientos(ctx.negocio, filtros).range(inicio, inicio + 29))
      setAsientos((actuales) => [...actuales, ...nuevos])
      setHayMasAsientos(inicio + nuevos.length < totalAsientos)
    } catch (e) { setErrorAsientos(e.message) }
    finally { setCargandoAsientos(false) }
  }
  const asientosFiltrados = asientos.filter((asiento) => {
    const documento = documentoDelAsiento(asiento)
    const partidas = asiento.partidas || []
    const cuentasTexto = partidas.map((partida) => {
      const cuenta = d.balance.find((item) => item.codigo === partida.cuenta)
      return `${partida.cuenta} ${cuenta?.nombre || ''}`
    }).join(' ')
    const tipo = tipoDelAsiento(asiento)
    const fecha = new Date(asiento.fecha)
    const hora = `${String(fecha.getHours()).padStart(2, '0')}:${String(fecha.getMinutes()).padStart(2, '0')}`
    const dentroHorario = filtros.horaDesde <= filtros.horaHasta
      ? hora >= filtros.horaDesde && hora <= filtros.horaHasta
      : hora >= filtros.horaDesde || hora <= filtros.horaHasta
    const texto = `${asiento.id} ${asiento.documento_id || ''} ${asiento.concepto} ${cuentasTexto}`.toLowerCase()
    return (filtros.tipo === 'todos' || tipo === filtros.tipo)
      && (filtros.sucursal === 'todas' || documento?.sucursal_id === filtros.sucursal)
      && (filtros.cuenta === 'todas' || partidas.some((partida) => partida.cuenta === filtros.cuenta))
      && dentroHorario
      && texto.includes(buscaLibro.trim().toLowerCase())
  })
  const cuentas = d.balance.filter((c) => `${c.codigo} ${c.nombre}`.toLowerCase().includes(buscaCuentas.toLowerCase()))
  const debitos = d.balance.reduce((s, c) => s + Number(c.debitos), 0)
  const creditos = d.balance.reduce((s, c) => s + Number(c.creditos), 0)
  const diferencia = Math.abs(debitos - creditos)
  const coloresSaldo = ['#118778', '#e1a136', '#6483d8', '#ce6f55', '#8063bb', '#6d9c61']
  const cuentasActividad = d.balance.filter((cuenta) => Number(cuenta.debitos) + Number(cuenta.creditos) > 0)
    .sort((a, b) => Number(b.debitos) + Number(b.creditos) - Number(a.debitos) - Number(a.creditos)).slice(0, 6)
  const maxActividad = Math.max(1, ...cuentasActividad.map((cuenta) => Number(cuenta.debitos) + Number(cuenta.creditos)))
  const cuentasSaldo = d.balance.filter((cuenta) => Math.abs(Number(cuenta.saldo)) > 0)
    .sort((a, b) => Math.abs(Number(b.saldo)) - Math.abs(Number(a.saldo)))
  const cuentasSaldoTop = cuentasSaldo.slice(0, 5).map((cuenta, indice) => ({
    ...cuenta, valor: Math.abs(Number(cuenta.saldo)), color: coloresSaldo[indice % coloresSaldo.length],
  }))
  const otrosSaldo = cuentasSaldo.slice(5).reduce((total, cuenta) => total + Math.abs(Number(cuenta.saldo)), 0)
  if (otrosSaldo > 0) cuentasSaldoTop.push({ codigo: 'OTRAS', nombre: 'Otras cuentas', valor: otrosSaldo, color: coloresSaldo[5] })
  const totalSaldoAbsoluto = cuentasSaldoTop.reduce((total, cuenta) => total + cuenta.valor, 0)
  const longitudAro = 2 * Math.PI * 55
  let desplazamientoAro = 0
  if (submoduloContabilidad === 'Libro diario') return <>
    <section className="panel pos-historial">
      <div className="section-heading"><div><span className="kicker">REGISTRO CONTABLE</span><h2>Libro diario</h2><p className="texto-ayuda">Asientos generados automáticamente por las operaciones del negocio.</p></div><span className="contador">{cargandoAsientos ? 'Cargando…' : `${asientos.length} de ${totalAsientos} asientos cargados`}</span></div>
      <div className="pos-historial-controles">
        <label className="buscador pos-historial-buscar"><span>⌕</span><input aria-label="Buscar asientos" value={buscaLibro} onChange={(e) => setBuscaLibro(e.target.value)} placeholder="Buscar por concepto, asiento o cuenta" /></label>
        <label>Tipo de movimiento<select disabled={cargandoAsientos} value={filtros.tipo} onChange={(e) => cambiarFiltro('tipo', e.target.value)}>
          <option value="todos">Todos los movimientos</option><option value="venta">Ventas</option><option value="compra">Compras</option><option value="gasto">Gastos</option><option value="abono">Abonos</option><option value="otro">Otros</option>
        </select></label>
        <label>Sucursal<select disabled={cargandoAsientos} value={filtros.sucursal} onChange={(e) => cambiarFiltro('sucursal', e.target.value)}>
          <option value="todas">Todas las sucursales</option>{ctx.sucursales.map((sucursal) => <option key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</option>)}
        </select></label>
        <label>Cuenta contable<select disabled={cargandoAsientos} value={filtros.cuenta} onChange={(e) => cambiarFiltro('cuenta', e.target.value)}>
          <option value="todas">Todas las cuentas</option>{d.balance.map((cuenta) => <option key={cuenta.codigo} value={cuenta.codigo}>{cuenta.codigo} · {cuenta.nombre}</option>)}
        </select></label>
        <label>Rango de fechas<span className="pos-filtro-rango">
          <input aria-label="Fecha inicial" type="date" max={filtros.hasta || undefined} disabled={cargandoAsientos} value={filtros.desde}
            onChange={(e) => setFiltros((actuales) => ({ ...actuales, desde: e.target.value, hasta: actuales.hasta && e.target.value > actuales.hasta ? e.target.value : actuales.hasta }))} />
          <input aria-label="Fecha final" type="date" min={filtros.desde || undefined} disabled={cargandoAsientos} value={filtros.hasta}
            onChange={(e) => cambiarFiltro('hasta', e.target.value)} />
        </span></label>
        <label>Intervalo de tiempo<span className="pos-filtro-rango">
          <input aria-label="Hora inicial" type="time" value={filtros.horaDesde} onChange={(e) => cambiarFiltro('horaDesde', e.target.value)} />
          <input aria-label="Hora final" type="time" value={filtros.horaHasta} onChange={(e) => cambiarFiltro('horaHasta', e.target.value)} />
        </span></label>
        <button type="button" className="boton-texto pos-limpiar-filtros" disabled={cargandoAsientos} onClick={() => { setFiltros(FILTROS_LIBRO_INICIALES); setBuscaLibro('') }}>Limpiar filtros</button>
      </div>
      <p className="pos-historial-ayuda">El rango de fechas consulta el libro completo. La sucursal, cuenta, tipo, búsqueda y horario filtran los asientos cargados.</p>
      {errorAsientos && <p className="mensaje error" role="alert">{errorAsientos}</p>}
      {cargandoAsientos && <p className="campo-ayuda">Cargando asientos…</p>}
      {asientosFiltrados.length ? <Tabla cab={['Asiento', 'Fecha', 'Concepto', 'Sucursal', 'Débitos', 'Créditos', 'Acciones']} filas={asientosFiltrados.map((asiento) => {
        const partidas = asiento.partidas || []
        const doc = documentoDelAsiento(asiento)
        const totalDebe = partidas.reduce((total, partida) => total + Number(partida.debito), 0)
        const totalHaber = partidas.reduce((total, partida) => total + Number(partida.credito), 0)
        return [`ASI-${asiento.id}`, fechaHora(asiento.fecha), asiento.concepto, ctx.sucursales.find((s) => s.id === doc?.sucursal_id)?.nombre || '—',
          pesos(totalDebe), pesos(totalHaber),
          <MenuAccionesDocumento textoImprimir="Imprimir asiento" onVer={() => setDetalleAsiento({ asiento, imprimir: false })} onImprimir={() => setDetalleAsiento({ asiento, imprimir: true })} />,
        ]
      })} /> : !cargandoAsientos && !errorAsientos && <div className="estado-vacio"><span><Icono nombre="Contabilidad" tamano={21} /></span><strong>{asientos.length ? 'No hay coincidencias' : 'No hay asientos en este periodo'}</strong><small>{asientos.length ? 'Cambia el texto o los filtros para ampliar la búsqueda.' : 'Los movimientos contables aparecerán aquí cuando registres operaciones.'}</small></div>}
      {hayMasAsientos && <div className="pos-cargar-mas"><button type="button" className="boton-secundario" disabled={cargandoAsientos} onClick={cargarMasAsientos}>{cargandoAsientos ? 'Cargando…' : 'Cargar más asientos'}</button></div>}
    </section>
    {detalleAsiento && <ModalAsiento detalle={detalleAsiento} ctx={ctx} cuentas={d.balance} onClose={() => setDetalleAsiento(null)} />}
  </>
  return <section className="panel">
    <div className="section-heading"><div><span className="kicker">INFORMACIÓN FINANCIERA</span><h2>Balance de comprobación</h2></div>
      <span className={`estado-pill ${diferencia < 0.01 ? 'estado-abierto' : 'estado-cerrado'}`}><span />{diferencia < 0.01 ? 'Balanceado' : 'Revisar diferencia'}</span></div>
    <p className="texto-ayuda">Saldos acumulados por cuenta del plan contable configurado para el negocio.</p>
    <div className="resumen-mini resumen-contable"><div><span>Total débitos</span><b>{pesos(debitos)}</b></div><div><span>Total créditos</span><b>{pesos(creditos)}</b></div><div><span>Diferencia</span><b className={diferencia >= 0.01 ? 'texto-alerta' : ''}>{pesos(diferencia)}</b></div></div>
    <div className="contabilidad-graficas">
      <article className="contabilidad-grafico">
        <div className="contabilidad-grafico-titulo"><div><span className="kicker">ACTIVIDAD ACUMULADA</span><h3>Movimiento por cuenta</h3><p>Débitos y créditos de las cuentas con mayor actividad histórica.</p></div></div>
        <div className="contabilidad-leyenda"><span><i className="leyenda-debito" />Débitos</span><span><i className="leyenda-credito" />Créditos</span></div>
        {cuentasActividad.length ? <div className="contabilidad-barras">
          {cuentasActividad.map((cuenta) => <div className="contabilidad-cuenta-barras" key={cuenta.codigo}>
            <div className="contabilidad-cuenta-nombre"><strong>{cuenta.codigo}</strong><span title={cuenta.nombre}>{cuenta.nombre}</span></div>
            <div className="contabilidad-doble-barra">
              <div><i>Debe</i><span className="contabilidad-barra-fondo"><span className="contabilidad-barra-debito" style={{ width: `${Number(cuenta.debitos) / maxActividad * 100}%` }} /></span><b>{pesos(cuenta.debitos)}</b></div>
              <div><i>Haber</i><span className="contabilidad-barra-fondo"><span className="contabilidad-barra-credito" style={{ width: `${Number(cuenta.creditos) / maxActividad * 100}%` }} /></span><b>{pesos(cuenta.creditos)}</b></div>
            </div>
          </div>)}
        </div> : <div className="contabilidad-grafica-vacia">Los gráficos aparecerán cuando existan movimientos contables.</div>}
      </article>
      <article className="contabilidad-grafico">
        <div className="contabilidad-grafico-titulo"><div><span className="kicker">POSICIÓN CONTABLE</span><h3>Composición del saldo</h3><p>Magnitud del saldo neto por cuenta; deudor o acreedor.</p></div></div>
        {totalSaldoAbsoluto > 0 ? <div className="contabilidad-donut-layout">
          <div className="contabilidad-donut">
            <svg viewBox="0 0 140 140" role="img" aria-label="Composición de saldos contables">
              <circle cx="70" cy="70" r="55" fill="none" stroke="#edf2f1" strokeWidth="18" />
              {cuentasSaldoTop.map((cuenta) => {
                const longitud = cuenta.valor / totalSaldoAbsoluto * longitudAro
                const circulo = <circle key={cuenta.codigo} cx="70" cy="70" r="55" fill="none" stroke={cuenta.color} strokeWidth="18"
                  strokeDasharray={`${longitud} ${longitudAro - longitud}`} strokeDashoffset={-desplazamientoAro}
                  transform="rotate(-90 70 70)" />
                desplazamientoAro += longitud
                return circulo
              })}
            </svg>
            <div className="contabilidad-donut-centro"><small>Saldos absolutos</small><strong>{pesos(totalSaldoAbsoluto)}</strong></div>
          </div>
          <div className="contabilidad-leyenda-saldos">{cuentasSaldoTop.map((cuenta) => <div key={cuenta.codigo}>
            <i style={{ background: cuenta.color }} /><span><strong>{cuenta.codigo} · {cuenta.nombre}</strong><small>{cuenta.codigo === 'OTRAS' ? 'Saldos combinados' : Number(cuenta.saldo) >= 0 ? 'Saldo deudor' : 'Saldo acreedor'}</small></span><b>{pesos(cuenta.valor)}</b>
          </div>)}</div>
        </div> : <div className="contabilidad-grafica-vacia">No hay saldos netos para representar.</div>}
      </article>
    </div>
    <div className="buscador"><span>⌕</span><input value={buscaCuentas} onChange={(e) => setBuscaCuentas(e.target.value)} placeholder="Buscar por código o nombre de cuenta" /></div>
    <Tabla cab={['Código', 'Cuenta contable', 'Débitos', 'Créditos', 'Saldo']} filas={cuentas.map((c) =>
      [c.codigo, c.nombre, pesos(c.debitos), pesos(c.creditos), pesos(c.saldo)])} />
    {cuentas.length === 0 && <p className="tabla-vacia">No hay cuentas que coincidan con la búsqueda.</p>}
  </section>
}

function Resumen({ d, ctx }) {
  const ventas = d.ventasHoy.reduce((s, doc) => s + Number(doc.total), 0)
  const porCobrar = d.pendientes.filter((doc) => doc.tipo === 'venta').reduce((s, doc) => s + Number(doc.saldo), 0)
  const ultimaVenta = new Map(d.ultimasVentas.map((r) => [r.producto_id, r.ultima_venta]))
  const productosBajos = d.productos.filter((p) => {
    const cantidad = Number(p.existencias.find((e) => e.sucursal_id === ctx.sucursal)?.cantidad ?? 0)
    return p.activo && p.administra_stock && p.existencias.some((e) => e.sucursal_id === ctx.sucursal) && cantidad <= Number(p.stock_minimo)
  })
  const productosLentos = d.productos.filter((p) => {
    const cantidad = Number(p.existencias.find((e) => e.sucursal_id === ctx.sucursal)?.cantidad ?? 0)
    const fechaActividad = ultimaVenta.get(p.id) || p.creado_en
    const diasSinVenta = Math.floor((Date.now() - new Date(fechaActividad).getTime()) / 86400000)
    return p.activo && p.administra_stock && cantidad > 0 && diasSinVenta >= Number(p.alerta_rotacion_dias || 90)
  })
  const alertas = [...new Set([...productosBajos, ...productosLentos])].map((p) => {
    const cantidad = Number(p.existencias.find((e) => e.sucursal_id === ctx.sucursal)?.cantidad ?? 0)
    const razones = []
    if (productosBajos.includes(p)) razones.push('Stock bajo')
    if (productosLentos.includes(p)) razones.push(`Sin ventas por ${p.alerta_rotacion_dias || 90}+ días`)
    return { producto: p, cantidad, razones }
  })
  const cliente = (id) => d.terceros.find((t) => t.id === id)?.nombre ?? 'Consumidor final'
  return <div className="resumen">
    <section className="metricas">
      <article className="metrica"><span className="metrica-icono metrica-ventas"><Icono nombre="Venta" tamano={18} /></span><div><span>Ventas de hoy</span><strong>{pesos(ventas)}</strong><small>{d.ventasHoy.length} transacciones registradas</small></div></article>
      <article className="metrica"><span className="metrica-icono metrica-caja"><Icono nombre="Caja" tamano={18} /></span><div><span>Estado de caja</span><strong>{d.turno ? 'Abierta' : 'Cerrada'}</strong><small>{d.turno ? 'Turno operativo en curso' : 'Abre caja para comenzar a vender'}</small></div></article>
      <article className="metrica"><span className="metrica-icono metrica-productos"><Icono nombre="Productos" tamano={18} /></span><div><span>Productos activos</span><strong>{d.productos.filter((p) => p.activo).length}</strong><small>{productosBajos.length} stock bajo · {productosLentos.length} rotación lenta</small></div></article>
      <article className="metrica"><span className="metrica-icono metrica-cartera"><Icono nombre="Cartera" tamano={18} /></span><div><span>Cartera por cobrar</span><strong>{pesos(porCobrar)}</strong><small>{d.pendientes.filter((doc) => doc.tipo === 'venta').length} cuentas pendientes</small></div></article>
    </section>
    <div className="columnas resumen-columnas">
      <section className="panel">
        <div className="section-heading"><div><span className="kicker">ACTIVIDAD</span><h2>Ventas de hoy</h2></div><span className="contador">{d.ventasHoy.length} registradas</span></div>
        <Tabla cab={['Hora', 'Cliente', 'Pago', 'Total']} filas={d.ventasHoy.slice(0, 8).map((doc) =>
          [horaCorta(doc.fecha), cliente(doc.tercero_id), etiquetaMedio(doc.medio), pesos(doc.total)])} />
        {d.ventasHoy.length === 0 && <div className="estado-vacio"><span><Icono nombre="Venta" tamano={21} /></span><strong>Aún no hay ventas registradas</strong><small>Las ventas de hoy aparecerán aquí.</small></div>}
      </section>
      <section className="panel">
        <div className="section-heading"><div><span className="kicker">INVENTARIO</span><h2>Alertas de inventario</h2></div><span className="contador">{alertas.length} productos</span></div>
        {alertas.length ? <div className="lista-stock">{alertas.slice(0, 8).map(({ producto: p, cantidad, razones }) =>
          <div className="stock-item" key={p.id}><span className={`stock-indicador${p.alerta_stock_color && razones.includes('Stock bajo') ? ' stock-indicador-rojo' : ''}`} /><div><strong>{p.nombre}</strong><small>{razones.join(' · ')} · Código {p.codigo}</small></div><b>{cantidad} {p.unidad || 'uds.'}</b></div>
        )}</div> : <div className="estado-vacio"><span><Icono nombre="Productos" tamano={21} /></span><strong>Inventario al día</strong><small>No hay existencias bajas ni productos con rotación lenta.</small></div>}
      </section>
    </div>
  </div>
}

const VISTAS = { Resumen, POS: Venta, Caja, Productos, 'Compras y gastos': Compras, 'Clientes y proveedores': Terceros, Contabilidad, Configuración: Configuracion }

function Panel({ usuario, esAdminPlataforma = false, onVolverAdmin }) {
  const [ctx, setCtx] = useState()
  const [d, setD] = useState()
  const [vista, setVista] = useState('Resumen')
  const [productosMenuAbierto, setProductosMenuAbierto] = useState(false)
  const [posMenuAbierto, setPosMenuAbierto] = useState(false)
  const [comprasMenuAbierto, setComprasMenuAbierto] = useState(false)
  const [contabilidadMenuAbierto, setContabilidadMenuAbierto] = useState(false)
  const [cajaMenuAbierto, setCajaMenuAbierto] = useState(false)
  const [tercerosMenuAbierto, setTercerosMenuAbierto] = useState(false)
  const [configuracionMenuAbierto, setConfiguracionMenuAbierto] = useState(false)
  const [submoduloProducto, setSubmoduloProducto] = useState('Inventario')
  const [submoduloPOS, setSubmoduloPOS] = useState('Nueva venta')
  const [submoduloCompra, setSubmoduloCompra] = useState('Registrar compra')
  const [submoduloContabilidad, setSubmoduloContabilidad] = useState('Balance de comprobación')
  const [submoduloCaja, setSubmoduloCaja] = useState('Turno actual')
  const [submoduloTerceros, setSubmoduloTerceros] = useState('Cartera')
  const [submoduloConfiguracion, setSubmoduloConfiguracion] = useState('Negocio')
  const [reiniciarFormularioProducto, setReiniciarFormularioProducto] = useState(0)
  const [error, setError] = useState('')

  const iniciar = useCallback(async () => {
    await datos(sb.rpc('aceptar_invitacion_pendiente'))
    const m = await datos(sb.from('miembros').select('negocio_id, rol').eq('usuario_id', usuario).limit(1))
    if (!m.length) return setCtx(null)
    const [negocio, sucursales, configuraciones, logoPath, suscripciones] = await Promise.all([
      datos(sb.from('negocios').select('nombre, nit').eq('id', m[0].negocio_id).single()),
      datos(sb.from('sucursales').select('id, nombre').eq('negocio_id', m[0].negocio_id).order('nombre')),
      datos(sb.rpc('obtener_configuracion_negocio', { p_negocio: m[0].negocio_id })),
      datos(sb.rpc('obtener_logo_negocio', { p_negocio: m[0].negocio_id })),
      datos(sb.rpc('obtener_suscripcion_negocio', { p_negocio: m[0].negocio_id })),
    ])
    if (!sucursales.length) throw new Error('El negocio no tiene una sucursal configurada.')
    if (!suscripciones?.length) throw new Error('El negocio aún no tiene una suscripción asignada.')
    const configuracion = { ...(configuraciones?.[0] || { iva_predeterminado: 19, medios_pago: ['efectivo', 'banco', 'credito'], pie_comprobante: 'Gracias por tu compra.' }), logo_path: logoPath || null }
    setCtx((actual) => {
      const sucursalActiva = sucursales.find((sucursal) => sucursal.id === actual?.sucursal) || sucursales[0]
      return { negocio: m[0].negocio_id, nombre: negocio.nombre, nit: negocio.nit, rol: m[0].rol, sucursal: sucursalActiva.id, sucursalNombre: sucursalActiva.nombre, sucursales, configuracion, suscripcion: suscripciones[0] }
    })
  }, [usuario])

  const recargar = useCallback(async () => {
    const de = (t, cols = '*') => sb.from(t).select(cols).eq('negocio_id', ctx.negocio)
    const inicioHoy = new Date()
    inicioHoy.setHours(0, 0, 0, 0)
    const [productos, terceros, turnos, pendientes, balance, ventasHoy, documentosRecientes, ultimasVentas] = await Promise.all([
      datos(de('productos', '*, existencias(sucursal_id, cantidad)').order('nombre')),
      datos(de('terceros').order('nombre')),
      datos(de('turnos_caja').eq('sucursal_id', ctx.sucursal).eq('usuario_id', usuario).is('cerrado_en', null)),
      datos(de('documentos').gt('saldo', 0).order('fecha')),
      datos(de('balance_comprobacion').order('codigo')),
      datos(de('documentos', 'id, total, fecha, medio, tercero_id').eq('sucursal_id', ctx.sucursal).eq('tipo', 'venta').gte('fecha', inicioHoy.toISOString()).order('fecha', { ascending: false })),
      datos(de('documentos', 'id, tipo, total, iva, saldo, detalle, medio, fecha, tercero_id').eq('sucursal_id', ctx.sucursal).order('fecha', { ascending: false }).limit(30)),
      datos(sb.rpc('productos_ultima_venta', { p_negocio: ctx.negocio, p_sucursal: ctx.sucursal })),
    ])
    const turno = turnos[0]
    const [movimientosCaja, abonosCaja] = turno ? await Promise.all([
      datos(de('documentos', 'id, tipo, total, medio, fecha, detalle, tercero_id, saldo, sucursal_id').eq('turno_id', turno.id)),
      datos(sb.from('abonos').select('id, documento_id, valor, medio, fecha, documentos(tipo, tercero_id, sucursal_id)').eq('negocio_id', ctx.negocio).eq('turno_id', turno.id)),
    ]) : [[], []]
    setD({ productos, terceros, turno, pendientes, balance, ventasHoy, documentosRecientes, ultimasVentas, movimientosCaja, abonosCaja })
  }, [ctx, usuario])

  useEffect(() => { iniciar().catch((e) => setError(e.message)) }, [iniciar])
  useEffect(() => { if (ctx) recargar().catch((e) => setError(e.message)) }, [ctx, recargar])
  useEffect(() => {
    if (!ctx?.negocio) return
    const revisarSuscripcion = () => datos(sb.rpc('obtener_suscripcion_negocio', { p_negocio: ctx.negocio }))
      .then((suscripciones) => {
        if (!suscripciones?.length) throw new Error('El negocio aún no tiene una suscripción asignada.')
        const suscripcion = suscripciones[0]
        setCtx((actual) => {
          const cambio = actual && Object.keys(suscripcion)
            .some((clave) => actual.suscripcion?.[clave] !== suscripcion[clave])
          return cambio ? { ...actual, suscripcion } : actual
        })
      })
      .catch((e) => setError(e.message))
    const temporizador = window.setInterval(revisarSuscripcion, 60000)
    return () => window.clearInterval(temporizador)
  }, [ctx?.negocio])

  if (error) return <main className="estado-pantalla"><div className="estado-card"><span className="estado-icono">!</span><span className="kicker">NO SE PUDO CARGAR EL SISTEMA</span><h1>Ocurrió un problema</h1><p>{error}</p><button onClick={() => { setError(''); iniciar().catch((e) => setError(e.message)) }}>Intentar de nuevo</button></div></main>
  if (ctx === null) return <main className="auth-layout">
    <aside className="auth-hero"><Marca clara />
      <div className="auth-hero-copy"><span className="etiqueta-hero">CONFIGURACIÓN INICIAL</span><h1>Tu negocio<br /><span>empieza aquí.</span></h1><p>Registra los datos principales para configurar tu espacio de trabajo.</p></div>
      <span className="auth-legal">GESTIÓN SIMPLE. DECISIONES CLARAS.</span></aside>
    <section className="auth-form-side"><div className="auth-form-card"><span className="auth-kicker">PRIMER PASO</span><h2>Configura tu negocio</h2><p className="auth-description">Esta información identifica tu cuenta en el sistema.</p>
      <Form boton="Crear mi negocio" onEnviar={async ({ nombre, nit }) => { await datos(sb.rpc('crear_negocio', { p_nombre: nombre, p_nit: nit || null })); await iniciar() }}>
        <Campo t="Nombre del negocio" name="nombre" placeholder="Ej. Mi tienda" /><Campo t="NIT (opcional)" name="nit" required={false} placeholder="Número de identificación tributaria" />
      </Form>
      {esAdminPlataforma && <button type="button" className="enlace" onClick={onVolverAdmin}>Volver a administración de plataforma</button>}
    </div></section>
  </main>
  if (!d) return <main className="estado-pantalla"><div className="cargando"><span className="spinner" />Preparando tu espacio de trabajo…</div></main>

  const nombres = Object.keys(VISTAS).filter((v) => ctx.rol !== 'cajero' || ['POS', 'Caja'].includes(v))
  const vistaActual = ctx.rol === 'cajero' && vista === 'Resumen' ? 'POS' : vista
  const Vista = VISTAS[vistaActual]
  const tituloActual = vistaActual === 'Productos' ? submoduloProducto : vistaActual === 'POS' ? submoduloPOS
    : vistaActual === 'Compras y gastos' ? submoduloCompra
      : vistaActual === 'Contabilidad' ? submoduloContabilidad
        : vistaActual === 'Caja' ? submoduloCaja
          : vistaActual === 'Clientes y proveedores' ? submoduloTerceros
            : vistaActual === 'Configuración' ? submoduloConfiguracion : vistaActual
  const descripcionActual = vistaActual === 'Productos' ? DESCRIPCIONES_PRODUCTO[submoduloProducto]
    : vistaActual === 'POS' ? DESCRIPCIONES_POS[submoduloPOS]
      : vistaActual === 'Compras y gastos' ? DESCRIPCIONES_COMPRAS[submoduloCompra]
        : vistaActual === 'Contabilidad' ? DESCRIPCIONES_CONTABILIDAD[submoduloContabilidad]
          : vistaActual === 'Caja' ? DESCRIPCIONES_CAJA[submoduloCaja]
            : vistaActual === 'Clientes y proveedores' ? DESCRIPCIONES_TERCEROS[submoduloTerceros]
              : vistaActual === 'Configuración' ? DESCRIPCIONES_CONFIGURACION[submoduloConfiguracion] : DESCRIPCIONES[vistaActual]
  const soloLectura = ['vencida', 'suspendida'].includes(ctx.suscripcion.estado)
  const bloquearEnvio = (e) => {
    if (soloLectura && !e.target.hasAttribute('data-permitir-solo-lectura')) {
      e.preventDefault()
      e.stopPropagation()
    }
  }
  return <ContextoSoloLectura.Provider value={soloLectura}><div className="app-shell" onSubmitCapture={bloquearEnvio}>
    <aside className="sidebar">
      <Marca />
      <div className="negocio-resumen"><span className="negocio-avatar">{ctx.nombre.charAt(0).toUpperCase()}</span><div><strong>{ctx.nombre}</strong><small>{ctx.sucursalNombre}</small></div><span className="chevron">⌄</span></div>
      <span className="nav-label">MENÚ PRINCIPAL</span>
      <nav className="side-nav">{nombres.map((v) => {
        if (['Productos', 'POS', 'Compras y gastos', 'Contabilidad', 'Caja', 'Clientes y proveedores', 'Configuración'].includes(v)) {
          const esPOS = v === 'POS'
          const esProducto = v === 'Productos'
          const esCompra = v === 'Compras y gastos'
          const esContabilidad = v === 'Contabilidad'
          const esCaja = v === 'Caja'
          const esTerceros = v === 'Clientes y proveedores'
          const esConfiguracion = v === 'Configuración'
          const menuId = esPOS ? 'pos' : esProducto ? 'productos' : esCompra ? 'compras' : esContabilidad ? 'contabilidad' : esCaja ? 'caja' : esTerceros ? 'terceros' : 'configuracion'
          const abierto = esPOS ? posMenuAbierto : esProducto ? productosMenuAbierto : esCompra ? comprasMenuAbierto
            : esContabilidad ? contabilidadMenuAbierto : esCaja ? cajaMenuAbierto : esTerceros ? tercerosMenuAbierto : configuracionMenuAbierto
          const opciones = esPOS ? SUBMODULOS_POS : esProducto ? SUBMODULOS_PRODUCTO : esCompra ? SUBMODULOS_COMPRAS
            : esContabilidad ? SUBMODULOS_CONTABILIDAD : esCaja ? SUBMODULOS_CAJA : esTerceros ? SUBMODULOS_TERCEROS : SUBMODULOS_CONFIGURACION
          const submoduloActual = esPOS ? submoduloPOS : esProducto ? submoduloProducto : esCompra ? submoduloCompra
            : esContabilidad ? submoduloContabilidad : esCaja ? submoduloCaja : esTerceros ? submoduloTerceros : submoduloConfiguracion
          const abrirMenu = (valor) => {
            setPosMenuAbierto(esPOS && valor)
            setProductosMenuAbierto(esProducto && valor)
            setComprasMenuAbierto(esCompra && valor)
            setContabilidadMenuAbierto(esContabilidad && valor)
            setCajaMenuAbierto(esCaja && valor)
            setTercerosMenuAbierto(esTerceros && valor)
            setConfiguracionMenuAbierto(esConfiguracion && valor)
          }
          return <div className="side-nav-group" key={v}>
            <button type="button" className={vistaActual === v ? 'activo' : ''} aria-expanded={abierto}
              aria-controls={abierto ? `submenu-${menuId}` : undefined} onClick={() => { setVista(v); abrirMenu(!abierto) }}>
              <span className={`nav-icon nav-icon-${CLASES_ICONO[v]}`}><Icono nombre={v} tamano={16} /></span><span>{v}</span>
              {vistaActual === v && <span className="nav-marker" />}<span className="nav-chevron" aria-hidden="true">{abierto ? '⌃' : '⌄'}</span>
            </button>
            {abierto && <div className="side-subnav" id={`submenu-${menuId}`} aria-label={`Submenú de ${v}`}>
              {opciones.map((nombre) => <button type="button" key={nombre}
                className={vistaActual === v && submoduloActual === nombre ? 'seleccionado' : ''}
                aria-current={vistaActual === v && submoduloActual === nombre ? 'page' : undefined}
                onClick={() => {
                  setVista(v)
                  if (esPOS) setSubmoduloPOS(nombre)
                  else if (esProducto) {
                    setSubmoduloProducto(nombre)
                    setReiniciarFormularioProducto((revision) => revision + 1)
                  } else if (esCompra) setSubmoduloCompra(nombre)
                  else if (esContabilidad) setSubmoduloContabilidad(nombre)
                  else if (esCaja) setSubmoduloCaja(nombre)
                  else if (esTerceros) setSubmoduloTerceros(nombre)
                  else setSubmoduloConfiguracion(nombre)
                  abrirMenu(true)
                }}>
                <span className="subnav-indicador" />{nombre}
              </button>)}
            </div>}
          </div>
        }
        return <button type="button" key={v} className={v === vistaActual ? 'activo' : ''}
          onClick={() => { setVista(v); setProductosMenuAbierto(false); setPosMenuAbierto(false); setComprasMenuAbierto(false); setContabilidadMenuAbierto(false); setCajaMenuAbierto(false); setTercerosMenuAbierto(false); setConfiguracionMenuAbierto(false) }}>
          <span className={`nav-icon nav-icon-${CLASES_ICONO[v]}`}><Icono nombre={v} tamano={16} /></span><span>{v}</span>{v === vistaActual && <span className="nav-marker" />}
        </button>
      })}</nav>
      <div className="sidebar-bottom"><div className="usuario-resumen"><span className="usuario-avatar">{usuario.slice(0, 1).toUpperCase()}</span><div><strong>Mi cuenta</strong><small>{ctx.rol === 'dueno' ? 'Propietario' : ctx.rol === 'admin' ? 'Administrador' : 'Cajero'}</small></div></div>
        {esAdminPlataforma && <button className="boton-secundario" onClick={onVolverAdmin}>Administración de TUPOS</button>}
        <button className="salir" onClick={() => sb.auth.signOut()}><span>↪</span> Cerrar sesión</button></div>
    </aside>
    <div className="contenido-app">
      <header className="topbar"><div><span className="fecha">{fechaLarga.format(new Date())}</span><h1>{tituloActual}</h1><p>{descripcionActual}</p></div>
        {ctx.sucursales.length > 1 && <label className="selector-sucursal">Sucursal<select aria-label="Sucursal activa" value={ctx.sucursal} onChange={(e) => {
          const sucursal = ctx.sucursales.find((item) => item.id === e.target.value)
          if (sucursal) setCtx((actual) => ({ ...actual, sucursal: sucursal.id, sucursalNombre: sucursal.nombre }))
        }}>{ctx.sucursales.map((sucursal) => <option key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</option>)}</select></label>}
        <div className="topbar-acciones"><span className={`estado-pill ${d.turno ? 'estado-abierto' : 'estado-cerrado'}`}><span />{d.turno ? 'Turno abierto' : 'Sin turno abierto'}</span><button className="boton-secundario boton-actualizar" onClick={() => recargar().catch((e) => setError(e.message))}><Icono nombre="Actualizar" tamano={14} /> Actualizar</button></div>
      </header>
      <main className="contenido-principal">
        {ctx.suscripcion.estado === 'prueba' && <p className="banner-suscripcion"><strong>Prueba gratis:</strong> plan {ctx.suscripcion.plan_nombre} hasta {fechaHora(ctx.suscripcion.prueba_vence_en)}.</p>}
        {soloLectura && <p className="banner-alerta"><strong>{ctx.suscripcion.estado === 'suspendida' ? 'Cuenta suspendida.' : 'Suscripción vencida.'}</strong> El POS está en modo de solo lectura. Contacta al administrador de TUPOS para renovar.</p>}
        {!d.turno && vistaActual === 'POS' && submoduloPOS === 'Nueva venta' && <p className="banner-alerta"><strong>La caja está cerrada.</strong> Abre un turno para habilitar el cobro de ventas.</p>}
        <Vista d={d} ctx={ctx} recargar={recargar} submodulo={submoduloProducto} setSubmodulo={setSubmoduloProducto}
          reiniciarFormulario={reiniciarFormularioProducto} submoduloPOS={submoduloPOS} submoduloCompra={submoduloCompra}
          submoduloContabilidad={submoduloContabilidad} submoduloCaja={submoduloCaja} setSubmoduloCaja={setSubmoduloCaja}
          submoduloTerceros={submoduloTerceros} setSubmoduloTerceros={setSubmoduloTerceros}
          submoduloConfiguracion={submoduloConfiguracion} usuario={usuario} recargarContexto={iniciar} />
      </main>
      <footer className="pie-app"><span>TUPOS</span><span>{ctx.nombre} · {ctx.sucursalNombre}</span></footer>
    </div>
  </div></ContextoSoloLectura.Provider>
}

function App() {
  const [sesion, setSesion] = useState()
  const [administrador, setAdministrador] = useState()
  const [vistaAdmin, setVistaAdmin] = useState(true)
  const [errorAdmin, setErrorAdmin] = useState('')
  useEffect(() => {
    if (!sb) return
    const { data } = sb.auth.onAuthStateChange((_e, s) => setSesion(s))
    return () => data.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    if (sesion === undefined) return
    setVistaAdmin(true)
    if (!sesion) {
      setAdministrador(false)
      setErrorAdmin('')
      return
    }
    let vigente = true
    setAdministrador(undefined)
    setErrorAdmin('')
    sb.rpc('es_administrador_plataforma').then(({ data, error: errorConsulta }) => {
      if (!vigente) return
      if (errorConsulta) {
        setErrorAdmin(errorConsulta.message)
        setAdministrador(false)
        return
      }
      setAdministrador(Boolean(data))
    }).catch((e) => {
      if (!vigente) return
      setErrorAdmin(e.message || 'No se pudo validar el acceso de plataforma.')
      setAdministrador(false)
    })
    return () => { vigente = false }
  }, [sesion?.user.id])
  if (!sb) return <main className="estado-pantalla"><div className="estado-card"><span className="estado-icono">!</span><span className="kicker">CONFIGURACIÓN REQUERIDA</span><h1>Conecta tu proyecto</h1><p>Configura <code>VITE_SUPABASE_URL</code> y <code>VITE_SUPABASE_KEY</code> en <code>web/.env</code>, y reinicia el servidor.</p></div></main>
  if (sesion === undefined) return null
  if (!sesion) return <Acceso />
  if (administrador === undefined) return <main className="estado-pantalla"><div className="cargando"><span className="spinner" />Validando permisos…</div></main>
  if (errorAdmin) return <main className="estado-pantalla"><div className="estado-card"><span className="estado-icono">!</span><span className="kicker">NO SE PUDO VALIDAR EL ACCESO</span><h1>Administración no disponible</h1><p>{errorAdmin}</p><p>Comprueba que la migración de suscripciones de Supabase esté aplicada y vuelve a intentarlo.</p><button onClick={() => sb.auth.signOut()}>Cerrar sesión</button></div></main>
  if (administrador && vistaAdmin) return <Plataforma sb={sb} datos={datos} Marca={Marca} Form={Form}
    onAbrirPOS={() => setVistaAdmin(false)} onCerrarSesion={() => sb.auth.signOut()} />
  return <Panel key={`${sesion.user.id}-${vistaAdmin}`} usuario={sesion.user.id}
    esAdminPlataforma={administrador} onVolverAdmin={() => setVistaAdmin(true)} />
}

createRoot(document.getElementById('raiz')).render(<StrictMode><App /></StrictMode>)
