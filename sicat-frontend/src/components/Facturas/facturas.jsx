import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import client from '../../api/client';
import Layout from '../layout/Layout';
import {
  Alert, ConfirmModal, CopyButton, Icon, Pagination, SortHeader,
} from './FacturasUi';
import { mostrarFechaCorta } from './facturasUtils';
import './facturas.css';
import FacturaFormModal from './FacturaFormModal';
import ComplementoMultiModal from './ComplementoMultiModal';
import {
  CancelarFacturaSatModal,
  DetalleFacturaModal,
  DetalleRepModal,
  TimbrarRepModal,
} from './FacturasModals';
import {
  MULTIPART,
  abrirDocumentoFactura,
  asArray,
  copiarUuid,
  errorDe,
  formatoMonedaDivisa,
} from './facturasHelpers';

const CHIPS_FACTURAS = (facturas) => {
  const ingresos = facturas.filter((f) => f.tipo_comprobante === 'I');
  return [
    ['ALL', 'Todas', facturas.length, 'facturas-chip--active'],
    ['PPD_OPEN', 'PPD por Pagar', ingresos.filter((f) => f.metodo_pago === 'PPD' && f.estado !== 'CANCELADO' && f.saldo > 0).length, 'facturas-chip--active-amber'],
    ['PPD_DONE', 'PPD Liquidadas', ingresos.filter((f) => f.metodo_pago === 'PPD' && f.estado !== 'CANCELADO' && f.saldo <= 0).length, 'facturas-chip--active'],
    ['PUE', 'PUE', ingresos.filter((f) => f.metodo_pago === 'PUE' && f.estado !== 'CANCELADO').length, 'facturas-chip--active'],
    ['NC', 'Notas Crédito (E)', facturas.filter((f) => f.tipo_comprobante === 'E').length, 'facturas-chip--active'],
    ['REP_PEND', 'Con REP pendiente', facturas.filter((f) => Number(f.reps_pendientes || 0) > 0).length, 'facturas-chip--active-amber'],
    ['CANCELLED', 'Canceladas', facturas.filter((f) => f.estado === 'CANCELADO').length, 'facturas-chip--active'],
  ];
};

const CHIPS_REPS = (complementos) => [
  ['ALL', 'Todos', complementos.length, 'facturas-chip--active'],
  ['PENDIENTE_REP', 'Pendientes de REP', complementos.filter((c) => c.estatus_rep === 'PENDIENTE_REP').length, 'facturas-chip--active-amber'],
  ['TIMBRADO', 'Timbrados', complementos.filter((c) => c.estatus_rep === 'TIMBRADO').length, 'facturas-chip--active'],
  ['CANCELADO', 'Cancelados', complementos.filter((c) => c.estatus_rep === 'CANCELADO').length, 'facturas-chip--active'],
];

const OPCIONES_ARCHIVOS = [
  ['ALL', 'Archivos: Todos'],
  ['BOTH', 'Completos (PDF + XML)'],
  ['INCOMPLETE', 'Falta PDF o XML'],
  ['PDF', 'Con archivo PDF'],
  ['XML', 'Con archivo XML'],
  ['NONE', 'Sin archivos adjuntos'],
];

function cumpleFiltroArchivos(tienePdf, tieneXml, filtro) {
  switch (filtro) {
    case 'BOTH': return tienePdf && tieneXml;
    case 'INCOMPLETE': return !tienePdf || !tieneXml;
    case 'PDF': return tienePdf;
    case 'XML': return tieneXml;
    case 'NONE': return !tienePdf && !tieneXml;
    default: return true;
  }
}

function descargarCsvFacturas(facturas) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = [
    'ID', 'Tipo', 'UUID Fiscal', 'Folio', 'Empresa', 'Proveedor', 'Productos', 'Fecha Emision',
    'Moneda', 'Tipo Cambio', 'Metodo Pago', 'Uso CFDI', 'Subtotal', 'Descuento',
    'IVA', 'IEPS', 'Retenciones', 'Total', 'Notas Credito', 'Pagado', 'Saldo', 'Estado',
  ];
  const rows = facturas.map((f) => [
    f.id_factura, f.tipo_comprobante, f.uuid_fiscal, f.folio || '', f.empresa || '',
    f.proveedor || '', f.productos_texto || '', String(f.fecha_emision || '').slice(0, 10), f.moneda,
    f.tipo_cambio, f.metodo_pago, f.uso_cfdi, f.monto_subtotal, f.monto_descuento,
    f.monto_iva, f.monto_ieps, f.monto_retenciones, f.total, f.monto_notas_credito,
    f.pagado, f.saldo, f.estado,
  ]);
  const csv = [headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), {
    href: url,
    download: `cfdis-sicat-${new Date().toISOString().slice(0, 10)}.csv`,
  });
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function textoProductosFactura(f) {
  if (f?.productos_texto) return f.productos_texto;
  if (!Array.isArray(f?.productos) || f.productos.length === 0) return '';
  return f.productos
    .map((p) => [p.nombre, p.marca, p.modelo].filter(Boolean).join(' '))
    .join(' · ');
}

function AvancePagoFactura({ f, esPpd, abierta }) {
  const cubierto = Number(f.pagado || 0) + Number(f.monto_notas_credito || 0);
  const pct = f.total > 0 ? Math.min(100, Math.round((cubierto / f.total) * 100)) : 0;

  return (
    <div className="facturas-progress-box facturas-progress-box--compact">
      <div className="facturas-progress-box__top">
        <span className="facturas-table__total">{formatoMonedaDivisa(f.total, f.moneda)}</span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
          {f.tipo_comprobante === 'I' && (
            <span className={`facturas-badge ${esPpd ? 'facturas-badge--ppd' : 'facturas-badge--pue'}`}>
              {f.metodo_pago}
            </span>
          )}
          {f.estado === 'CANCELADO' ? (
            <span className="facturas-badge proto-badge-cancelled">Cancelado</span>
          ) : f.tipo_comprobante === 'E' ? (
            <span className="facturas-badge proto-badge-nc">Nota Crédito</span>
          ) : esPpd ? (
            <span className={`facturas-badge ${abierta ? 'facturas-badge--warn' : 'facturas-badge--ok'}`}>
              {abierta ? `Saldo ${formatoMonedaDivisa(f.saldo, f.moneda)}` : 'Liquidado'}
            </span>
          ) : (
            <span className="facturas-badge facturas-badge--ok">Pagado</span>
          )}
        </div>
      </div>

      {esPpd && f.estado !== 'CANCELADO' && (
        <>
          <div className="facturas-progress-track">
            <div
              className={`facturas-progress-fill ${abierta ? 'facturas-progress-fill--partial' : 'facturas-progress-fill--done'}`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="facturas-progress-box__sub">
            <span>
              {Number(f.reps_pendientes || 0) > 0 ? (
                <span style={{ color: '#fcd34d' }}>{f.reps_pendientes} sin REP</span>
              ) : Number(f.monto_notas_credito || 0) > 0 ? (
                <span style={{ color: '#f9a8d4' }}>NC −{formatoMonedaDivisa(f.monto_notas_credito, f.moneda)}</span>
              ) : (
                `Pagado ${formatoMonedaDivisa(f.pagado, f.moneda)}`
              )}
            </span>
            <span>{pct}%</span>
          </div>
        </>
      )}
    </div>
  );
}

function DocumentosCell({ pdfUrl, xmlUrl, endpoint, onError, compact = false }) {
  const sizeCls = compact ? ' facturas-btn--xs' : '';
  return (
    <div className="facturas-actions-cluster">
      {pdfUrl && (
        <div className="facturas-doc-pill">
          <button
            type="button"
            className={`facturas-btn facturas-btn--pdf${sizeCls}`}
            onClick={() => void abrirDocumentoFactura(endpoint, 'pdf', onError)}
            title="Abrir PDF en nueva pestaña"
          >
            {!compact && <Icon name="file" size={13} round />}
            <span>PDF</span>
          </button>
        </div>
      )}
      {xmlUrl && (
        <div className="facturas-doc-pill">
          <button
            type="button"
            className={`facturas-btn facturas-btn--xml${sizeCls}`}
            onClick={() => void abrirDocumentoFactura(endpoint, 'xml', onError)}
            title="Descargar archivo XML"
          >
            {!compact && <Icon name="code" size={13} round />}
            <span>XML</span>
          </button>
        </div>
      )}
      {!pdfUrl && !xmlUrl && (
        <span className="facturas-badge facturas-badge--nopdf">Sin archivos</span>
      )}
    </div>
  );
}

export default function Facturas() {
  const { usuario } = useAuth();
  const isAdmin = usuario?.rol === 'admin';
  const [searchParams, setSearchParams] = useSearchParams();

  const [tab, setTab] = useState('FACTURAS');
  const [facturas, setFacturas] = useState([]);
  const [complementos, setComplementos] = useState([]);
  const [alertasRep, setAlertasRep] = useState([]);
  const [totalesPorMoneda, setTotalesPorMoneda] = useState([]);
  const [compras, setCompras] = useState([]);
  const [formasPago, setFormasPago] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Filtros, orden y paginación
  const [quickChip, setQuickChip] = useState('ALL');
  const [repChip, setRepChip] = useState('ALL');
  const [search, setSearch] = useState('');
  const [filterMoneda, setFilterMoneda] = useState('');
  const [filterEmpresa, setFilterEmpresa] = useState('');
  const [filterArchivos, setFilterArchivos] = useState('ALL');
  const [sort, setSort] = useState({ key: 'emision', dir: 'desc' });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [expanded, setExpanded] = useState(() => new Set());

  // Modales
  const [facturaModal, setFacturaModal] = useState(null); // null | { initialIdCompra }
  const [multiRepPreselect, setMultiRepPreselect] = useState(null);
  const [timbrarComp, setTimbrarComp] = useState(null);
  const [cancelarFact, setCancelarFact] = useState(null);
  const [detalleFact, setDetalleFact] = useState(null);
  const [detalleRep, setDetalleRep] = useState(null);
  const [confirmCancelRep, setConfirmCancelRep] = useState(null);
  const [confirmDeleteFact, setConfirmDeleteFact] = useState(null);
  const [modalError, setModalError] = useState('');

  const messageTimer = useRef(null);

  const notifySuccess = useCallback((text, timeout = 4500) => {
    setError('');
    setSuccess(text);
    clearTimeout(messageTimer.current);
    if (timeout > 0) messageTimer.current = setTimeout(() => setSuccess(''), timeout);
  }, []);

  useEffect(() => () => clearTimeout(messageTimer.current), []);

  const fetchDatos = useCallback(async () => {
    const [centroRes, catRes] = await Promise.all([
      client.get('/facturas/centro'),
      client.get('/facturas/catalogos'),
    ]);
    return {
      facturas: asArray(centroRes.data?.facturas),
      complementos: asArray(centroRes.data?.complementos),
      alertasRep: asArray(centroRes.data?.alertas_rep),
      totalesPorMoneda: asArray(centroRes.data?.totales_por_moneda),
      compras: asArray(catRes.data?.compras),
      formasPago: asArray(catRes.data?.formas_pago),
    };
  }, []);

  const aplicarDatos = useCallback((datos) => {
    setFacturas(datos.facturas);
    setComplementos(datos.complementos);
    setAlertasRep(datos.alertasRep);
    setTotalesPorMoneda(datos.totalesPorMoneda);
    setCompras(datos.compras);
    setFormasPago(datos.formasPago);
  }, []);

  const cargar = useCallback(async () => {
    setLoading(true);
    try {
      const datos = await fetchDatos();
      aplicarDatos(datos);
    } catch (err) {
      setError(errorDe(err, 'Error al cargar facturas y complementos'));
    } finally {
      setLoading(false);
    }
  }, [fetchDatos, aplicarDatos]);

  useEffect(() => {
    let cancelado = false;
    fetchDatos()
      .then((datos) => {
        if (!cancelado) aplicarDatos(datos);
      })
      .catch((err) => {
        if (!cancelado) setError(errorDe(err, 'Error al cargar facturas y complementos'));
      })
      .finally(() => {
        if (!cancelado) setLoading(false);
      });
    return () => {
      cancelado = true;
    };
  }, [fetchDatos, aplicarDatos]);

  // Enlaces profundos desde Compras e Inventario (?idCompra=X&pagoModalOpen=true | ?id_compra=X)
  useEffect(() => {
    const newFactura = searchParams.get('pagoModalOpen');
    const idCompraParam = searchParams.get('idCompra');
    const idCompraFactura = searchParams.get('id_compra');

    if (newFactura === 'true') {
      queueMicrotask(() => {
        if (isAdmin) {
          const parsedId = Number(idCompraParam);
          const initialIdCompra = Number.isInteger(parsedId) && parsedId > 0 ? parsedId : null;
          setDetalleFact(null);
          setModalError('');
          setFacturaModal({ initialIdCompra });
        }
        const next = new URLSearchParams(searchParams);
        next.delete('pagoModalOpen');
        next.delete('idCompra');
        setSearchParams(next, { replace: true });
      });
      return;
    }

    if (idCompraFactura && !loading) {
      const encontrada = facturas.find(
        (f) => Number(f.id_compra) === Number(idCompraFactura)
      );
      if (encontrada) {
        queueMicrotask(() => {
          setDetalleFact(encontrada);
          const next = new URLSearchParams(searchParams);
          next.delete('id_compra');
          setSearchParams(next, { replace: true });
        });
      }
    }
  }, [searchParams, setSearchParams, facturas, loading, isAdmin]);

  // Cierre con Escape del modal superior
  useEffect(() => {
    const capas = [
      [confirmDeleteFact, () => setConfirmDeleteFact(null)],
      [confirmCancelRep, () => setConfirmCancelRep(null)],
      [cancelarFact, () => setCancelarFact(null)],
      [timbrarComp, () => setTimbrarComp(null)],
      [multiRepPreselect !== null, () => setMultiRepPreselect(null)],
      [facturaModal, () => setFacturaModal(null)],
      [detalleRep, () => setDetalleRep(null)],
      [detalleFact, () => setDetalleFact(null)],
    ];
    const superior = capas.find(([abierto]) => abierto);
    if (!superior || busy) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') superior[1]();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmDeleteFact, confirmCancelRep, cancelarFact, timbrarComp, multiRepPreselect, facturaModal, detalleRep, detalleFact, busy]);

  const facturasPpdAbiertas = useMemo(
    () => facturas.filter((f) => f.tipo_comprobante === 'I' && f.metodo_pago === 'PPD' && f.estado !== 'CANCELADO' && f.saldo > 0),
    [facturas]
  );

  const monedasDisponibles = useMemo(
    () => Array.from(new Set([...facturas.map((f) => f.moneda), ...complementos.map((c) => c.moneda_pago)].filter(Boolean))).sort(),
    [facturas, complementos]
  );

  const empresasDisponibles = useMemo(
    () => Array.from(new Set(facturas.map((f) => f.empresa).filter(Boolean))).sort(),
    [facturas]
  );

  const productosPorFacturaId = useMemo(() => {
    const map = new Map();
    facturas.forEach((f) => {
      const txt = textoProductosFactura(f);
      if (txt) map.set(Number(f.id_factura), txt);
    });
    return map;
  }, [facturas]);

  const filtradasFacturas = useMemo(() => {
    const q = search.trim().toLowerCase();
    const res = facturas.filter((f) => {
      if (quickChip === 'PPD_OPEN' && !(f.tipo_comprobante === 'I' && f.metodo_pago === 'PPD' && f.estado !== 'CANCELADO' && f.saldo > 0)) return false;
      if (quickChip === 'PPD_DONE' && !(f.tipo_comprobante === 'I' && f.metodo_pago === 'PPD' && f.estado !== 'CANCELADO' && f.saldo <= 0)) return false;
      if (quickChip === 'PUE' && !(f.tipo_comprobante === 'I' && f.metodo_pago === 'PUE' && f.estado !== 'CANCELADO')) return false;
      if (quickChip === 'NC' && f.tipo_comprobante !== 'E') return false;
      if (quickChip === 'REP_PEND' && !(Number(f.reps_pendientes || 0) > 0)) return false;
      if (quickChip === 'CANCELLED' && f.estado !== 'CANCELADO') return false;

      if (filterMoneda && String(f.moneda || '').toUpperCase() !== filterMoneda) return false;
      if (filterEmpresa && f.empresa !== filterEmpresa) return false;
      if (!cumpleFiltroArchivos(Boolean(f.archivo_url), Boolean(f.archivo_xml_url), filterArchivos)) return false;

      if (!q) return true;
      const prodTxt = textoProductosFactura(f);
      return [f.uuid_fiscal, f.folio, f.empresa, f.proveedor, f.moneda, f.rfc_emisor, f.rfc_receptor, prodTxt]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });

    const mult = sort.dir === 'asc' ? 1 : -1;
    return [...res].sort((a, b) => {
      switch (sort.key) {
        case 'uuid_fiscal':
          return String(a.uuid_fiscal || '').localeCompare(String(b.uuid_fiscal || '')) * mult;
        case 'empresa':
          return String(a.empresa || '').localeCompare(String(b.empresa || '')) * mult;
        case 'metodo_pago':
          return String(a.metodo_pago || '').localeCompare(String(b.metodo_pago || '')) * mult;
        case 'total':
          return (Number(a.total || 0) - Number(b.total || 0)) * mult;
        default: {
          const da = Date.parse(a.fecha_emision || '') || 0;
          const db = Date.parse(b.fecha_emision || '') || 0;
          return (da - db) * mult;
        }
      }
    });
  }, [facturas, quickChip, filterMoneda, filterEmpresa, filterArchivos, search, sort]);

  const filtradosComplementos = useMemo(() => {
    const q = search.trim().toLowerCase();
    return complementos.filter((c) => {
      if (repChip !== 'ALL' && c.estatus_rep !== repChip) return false;
      if (filterMoneda && String(c.moneda_pago || '').toUpperCase() !== filterMoneda) return false;
      if (!cumpleFiltroArchivos(Boolean(c.url_pdf), Boolean(c.url_xml), filterArchivos)) return false;
      if (!q) return true;
      const docsText = (c.documentos || [])
        .map((d) => `${d.factura_folio || ''} ${d.uuid_fiscal || ''} ${productosPorFacturaId.get(Number(d.id_factura)) || ''}`)
        .join(' ');
      return [c.uuid_complemento, c.folio, c.moneda_pago, c.forma_pago, docsText]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [complementos, repChip, filterMoneda, filterArchivos, search, productosPorFacturaId]);

  const listaActiva = tab === 'FACTURAS' ? filtradasFacturas : filtradosComplementos;
  const resetKey = [tab, quickChip, repChip, search, filterMoneda, filterEmpresa, filterArchivos, sort.key, sort.dir, pageSize].join('|');
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (prevResetKey !== resetKey) {
    setPrevResetKey(resetKey);
    setPage(1);
  }

  const totalPages = Math.max(1, Math.ceil(listaActiva.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visibles = useMemo(
    () => listaActiva.slice((safePage - 1) * pageSize, safePage * pageSize),
    [listaActiva, safePage, pageSize]
  );

  const filtrosActivos =
    (tab === 'FACTURAS' ? quickChip !== 'ALL' : repChip !== 'ALL') ||
    Boolean(search.trim()) ||
    Boolean(filterMoneda) ||
    Boolean(filterEmpresa) ||
    filterArchivos !== 'ALL';

  const limpiarFiltros = () => {
    setQuickChip('ALL');
    setRepChip('ALL');
    setSearch('');
    setFilterMoneda('');
    setFilterEmpresa('');
    setFilterArchivos('ALL');
  };

  const toggleSort = (key) =>
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'empresa' ? 'asc' : 'desc' }
    );

  const toggleExpand = (id) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCrearFactura = async (fd) => {
    setBusy(true);
    setModalError('');
    try {
      await client.post('/facturas', fd, MULTIPART);
      setFacturaModal(null);
      notifySuccess('CFDI 4.0 registrado correctamente.');
      await cargar();
    } catch (err) {
      setModalError(errorDe(err, 'No se pudo guardar el CFDI'));
    } finally {
      setBusy(false);
    }
  };

  const handleCrearComplementoMulti = async (fd) => {
    setBusy(true);
    setModalError('');
    try {
      await client.post('/facturas/complementos', fd, MULTIPART);
      setMultiRepPreselect(null);
      notifySuccess('Pago / REP multi-factura registrado correctamente.');
      await cargar();
    } catch (err) {
      setModalError(errorDe(err, 'No se pudo registrar el complemento'));
    } finally {
      setBusy(false);
    }
  };

  const handleTimbrarRep = async (fd) => {
    if (!timbrarComp) return;
    setBusy(true);
    setModalError('');
    try {
      await client.patch(`/facturas/complementos/${timbrarComp.id_complemento}/timbrar`, fd, MULTIPART);
      setTimbrarComp(null);
      notifySuccess('Complemento actualizado a TIMBRADO.');
      await cargar();
    } catch (err) {
      setModalError(errorDe(err, 'No se pudo adjuntar el REP'));
    } finally {
      setBusy(false);
    }
  };

  const handleCancelarFacturaSat = async (payload) => {
    if (!cancelarFact) return;
    setBusy(true);
    setModalError('');
    try {
      await client.patch(`/facturas/${cancelarFact.id_factura}/cancelar`, payload);
      setCancelarFact(null);
      notifySuccess('CFDI cancelado con motivo SAT registrado.');
      await cargar();
    } catch (err) {
      setModalError(errorDe(err, 'No se pudo cancelar el CFDI'));
    } finally {
      setBusy(false);
    }
  };

  const handleCancelarRep = async () => {
    if (!confirmCancelRep) return;
    setBusy(true);
    try {
      await client.patch(`/facturas/complementos/${confirmCancelRep.id_complemento}/cancelar`);
      setConfirmCancelRep(null);
      notifySuccess('REP cancelado y saldos recalculados.');
      await cargar();
    } catch (err) {
      setError(errorDe(err, 'No se pudo cancelar el REP'));
    } finally {
      setBusy(false);
    }
  };

  const handleEliminarFactura = async () => {
    if (!confirmDeleteFact) return;
    setBusy(true);
    try {
      await client.delete(`/facturas/${confirmDeleteFact.id_factura}`);
      setConfirmDeleteFact(null);
      notifySuccess('CFDI eliminado.');
      await cargar();
    } catch (err) {
      setError(errorDe(err, 'No se pudo eliminar'));
    } finally {
      setBusy(false);
    }
  };

  const vencidosCount = alertasRep.filter((a) => a.situacion === 'VENCIDO').length;
  const hayRepVencido = vencidosCount > 0;
  const ingresosCount = facturas.filter((f) => f.tipo_comprobante === 'I').length;
  const ncCount = facturas.filter((f) => f.tipo_comprobante === 'E').length;
  const conExpedienteCompleto = facturas.filter((f) => Boolean(f.archivo_url) && Boolean(f.archivo_xml_url)).length;
  const sinExpedienteCompleto = Math.max(facturas.length - conExpedienteCompleto, 0);

  const ppdSaldoPreview = totalesPorMoneda
    .filter((t) => Number(t.ppd_abiertas) > 0)
    .map((t) => `${t.moneda}: ${formatoMonedaDivisa(t.saldo, t.moneda)}`)
    .join(' · ') || 'Sin saldos pendientes';

  const chipsVisibles = tab === 'FACTURAS' ? CHIPS_FACTURAS(facturas) : CHIPS_REPS(complementos);
  const chipActivo = tab === 'FACTURAS' ? quickChip : repChip;
  const seleccionarChip = (id) => {
    if (tab === 'FACTURAS') setQuickChip((prev) => (prev === id && id !== 'ALL' ? 'ALL' : id));
    else setRepChip((prev) => (prev === id && id !== 'ALL' ? 'ALL' : id));
  };

  return (
    <Layout>
      <div className="facturas-container">
        <div className="facturas-header">
          <div>
            <h1 className="facturas-header__title">
              <span className="facturas-header__icon-box"><Icon name="invoice" size={24} round /></span>
              Centro de Facturas y Pagos
            </h1>
            <p className="facturas-header__subtitle">
              Control CFDI 4.0 multi-moneda, complementos de pago REP 2.0 (1→N), Notas de Crédito y plazo SAT día 5
            </p>
          </div>
          <div className="facturas-header__actions">
            <button type="button" className="facturas-btn facturas-btn--secondary" onClick={cargar} disabled={loading}>
              <Icon name="refresh" size={15} round className={loading ? 'facturas-btn__spin' : ''} />
              <span>Refrescar</span>
            </button>
            <button
              type="button"
              className="facturas-btn facturas-btn--secondary"
              onClick={() => descargarCsvFacturas(filtradasFacturas)}
              disabled={loading || filtradasFacturas.length === 0}
            >
              <Icon name="download" size={15} strokeWidth={2.2} round />
              <span>Exportar CSV</span>
            </button>
            {isAdmin && (
              <>
                <button
                  type="button"
                  className="facturas-btn facturas-btn--violet"
                  onClick={() => { setModalError(''); setMultiRepPreselect([]); }}
                >
                  + Pago / REP (1 → N)
                </button>
                <button
                  type="button"
                  className="facturas-btn facturas-btn--primary"
                  onClick={() => { setModalError(''); setFacturaModal({ initialIdCompra: null }); }}
                >
                  <Icon name="plus" size={15} round />
                  <span>Nuevo CFDI 4.0</span>
                </button>
              </>
            )}
          </div>
        </div>

        {error && <Alert type="error" onClose={() => setError('')}>{error}</Alert>}
        {success && <Alert type="success" onClose={() => setSuccess('')}>{success}</Alert>}

        {!loading && (
          <section className="facturas-kpis" aria-label="Indicadores CFDI y REP">
            <button
              type="button"
              className={`facturas-kpi-card facturas-kpi-card--interactive${tab === 'FACTURAS' && quickChip === 'ALL' ? ' facturas-kpi-card--active' : ''}`}
              onClick={() => { setTab('FACTURAS'); setQuickChip('ALL'); setFilterArchivos('ALL'); }}
            >
              <div className="facturas-kpi-card__top">
                <span className="facturas-kpi-card__label">CFDIs Registrados</span>
                <span className="facturas-kpi-card__icon facturas-kpi-card__icon--blue"><Icon name="kpiInvoice" /></span>
              </div>
              <span className="facturas-kpi-card__val">{facturas.length} CFDI(s)</span>
              <span className="facturas-kpi-card__sub">
                <span>{ingresosCount} Ingresos · {ncCount} Notas Crédito</span>
                <span className="facturas-kpi-card__hint">Ver todos</span>
              </span>
            </button>

            <button
              type="button"
              className={`facturas-kpi-card facturas-kpi-card--interactive${tab === 'FACTURAS' && quickChip === 'PPD_OPEN' ? ' facturas-kpi-card--active-amber' : ''}`}
              onClick={() => { setTab('FACTURAS'); setQuickChip((p) => (p === 'PPD_OPEN' ? 'ALL' : 'PPD_OPEN')); }}
            >
              <div className="facturas-kpi-card__top">
                <span className="facturas-kpi-card__label">PPD por Liquidar</span>
                <span className="facturas-kpi-card__icon facturas-kpi-card__icon--amber"><Icon name="kpiDollar" /></span>
              </div>
              <span className={`facturas-kpi-card__val${facturasPpdAbiertas.length > 0 ? ' facturas-kpi-card__val--amber' : ''}`}>
                {facturasPpdAbiertas.length} abierta(s)
              </span>
              <span className="facturas-kpi-card__sub">
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ppdSaldoPreview}</span>
                <span className="facturas-kpi-card__hint">Filtrar PPD</span>
              </span>
            </button>

            <button
              type="button"
              className={`facturas-kpi-card facturas-kpi-card--interactive${tab === 'REPS' && repChip === 'PENDIENTE_REP' ? ' facturas-kpi-card--active-amber' : ''}`}
              onClick={() => { setTab('REPS'); setRepChip('PENDIENTE_REP'); }}
            >
              <div className="facturas-kpi-card__top">
                <span className="facturas-kpi-card__label">Control Plazo REP (Día 5)</span>
                <span className="facturas-kpi-card__icon facturas-kpi-card__icon--amber"><Icon name="kpiAlert" /></span>
              </div>
              <span className="facturas-kpi-card__val" style={{ color: hayRepVencido ? '#fca5a5' : alertasRep.length > 0 ? '#fcd34d' : '#34d399' }}>
                {alertasRep.length} pendiente(s)
              </span>
              <span className="facturas-kpi-card__sub">
                <span>{vencidosCount} vencidos · {alertasRep.length - vencidosCount} en tiempo</span>
                <span className="facturas-kpi-card__hint">Ir a REPs</span>
              </span>
            </button>

            <button
              type="button"
              className={`facturas-kpi-card facturas-kpi-card--interactive${tab === 'FACTURAS' && filterArchivos === 'INCOMPLETE' ? ' facturas-kpi-card--active-amber' : ''}`}
              onClick={() => {
                setTab('FACTURAS');
                setFilterArchivos((p) => (p === 'INCOMPLETE' ? 'ALL' : 'INCOMPLETE'));
              }}
            >
              <div className="facturas-kpi-card__top">
                <span className="facturas-kpi-card__label">Expediente Fiscal CFDI</span>
                <span className="facturas-kpi-card__icon facturas-kpi-card__icon--cyan"><Icon name="kpiFile" /></span>
              </div>
              <span className="facturas-kpi-card__val">{conExpedienteCompleto} con XML+PDF</span>
              <span className="facturas-kpi-card__sub">
                <span>{sinExpedienteCompleto} incompleta(s)</span>
                <span className="facturas-kpi-card__hint">Revisar</span>
              </span>
            </button>
          </section>
        )}

        {totalesPorMoneda.length > 0 && (
          <div className="proto-currency-grid">
            {totalesPorMoneda.map((t) => (
              <div key={t.moneda} className="proto-currency-card">
                <div className="proto-currency-card__head">
                  <span className="proto-currency-card__code">Totales en {t.moneda}</span>
                  <span className="facturas-badge facturas-badge--cfdi">{t.count} CFDI(s)</span>
                </div>
                <div className="proto-currency-card__metrics">
                  <div className="proto-currency-card__metric">
                    <span className="proto-currency-card__metric-label">Facturado</span>
                    <span className="proto-currency-card__metric-val">{formatoMonedaDivisa(t.facturado, t.moneda)}</span>
                  </div>
                  <div className="proto-currency-card__metric">
                    <span className="proto-currency-card__metric-label">Pagado REPs</span>
                    <span className="proto-currency-card__metric-val" style={{ color: '#6ee7b7' }}>
                      {formatoMonedaDivisa(t.pagado, t.moneda)}
                    </span>
                  </div>
                  <div className="proto-currency-card__metric">
                    <span className="proto-currency-card__metric-label">Saldo Pendiente</span>
                    <span className="proto-currency-card__metric-val" style={{ color: Number(t.saldo) > 0 ? '#fcd34d' : '#6ee7b7' }}>
                      {formatoMonedaDivisa(t.saldo, t.moneda)}
                    </span>
                  </div>
                  <div className="proto-currency-card__metric">
                    <span className="proto-currency-card__metric-label">PPD Abiertas</span>
                    <span className="proto-currency-card__metric-val">{t.ppd_abiertas} factura(s)</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {alertasRep.length > 0 && (
          <div className={`proto-deadline-banner${hayRepVencido ? ' is-overdue' : ''}`}>
            <div className="proto-deadline-banner__head">
              <span className="proto-deadline-banner__title">
                <Icon name="kpiAlert" size={17} round />
                {hayRepVencido
                  ? 'REPs fuera de plazo legal (día 5 natural del mes siguiente):'
                  : 'Pagos realizados pendientes de recibir Complemento (REP):'}
              </span>
              <span className="facturas-table__sub" style={{ color: 'inherit', opacity: 0.85 }}>
                Haz clic en un pago para adjuntar el REP timbrado o revisarlo
              </span>
            </div>
            <div className="proto-deadline-list">
              {alertasRep.map((a) => {
                const compObj = complementos.find((c) => Number(c.id_complemento) === Number(a.id_complemento));
                return (
                  <button
                    key={a.id_complemento}
                    type="button"
                    className={`proto-deadline-chip${a.situacion === 'VENCIDO' ? ' proto-deadline-chip--overdue' : ''}`}
                    onClick={() => {
                      if (isAdmin && compObj) {
                        setModalError('');
                        setTimbrarComp(compObj);
                      } else {
                        setTab('REPS');
                        setRepChip('PENDIENTE_REP');
                      }
                    }}
                  >
                    Pago #{a.id_complemento} ({formatoMonedaDivisa(a.monto_total, a.moneda_pago)}) · Límite {a.fecha_limite_rep} ·{' '}
                    {a.dias_restantes < 0
                      ? `Vencido hace ${Math.abs(a.dias_restantes)} día(s)`
                      : `${a.dias_restantes} día(s) restantes`}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <section className="facturas-filters-card" aria-label="Controles y filtros de facturas">
          <div className="proto-tabs-bar">
            <div className="proto-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'FACTURAS'}
                className={`proto-tab${tab === 'FACTURAS' ? ' is-active' : ''}`}
                onClick={() => setTab('FACTURAS')}
              >
                <span>CFDIs 4.0</span>
                <span className="proto-tab__count">{facturas.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'REPS'}
                className={`proto-tab${tab === 'REPS' ? ' is-active' : ''}`}
                onClick={() => setTab('REPS')}
              >
                <span>Pagos y REPs</span>
                <span className="proto-tab__count">{complementos.length}</span>
                {alertasRep.length > 0 && <span className="proto-tab__alert">{alertasRep.length} pend.</span>}
              </button>
            </div>
          </div>

          <div className="facturas-chips-row">
            <span className="facturas-chips-row__label">Vista rápida:</span>
            {chipsVisibles.map(([id, label, count, activeClass]) => (
              <button
                key={id}
                type="button"
                className={`facturas-chip${chipActivo === id ? ` ${activeClass}` : ''}`}
                onClick={() => seleccionarChip(id)}
              >
                {label} ({count})
              </button>
            ))}
          </div>

          <div className="proto-filters-grid-c">
            <div className="facturas-search-wrap">
              <Icon name="search" round className="facturas-search-icon" />
              <input
                type="text"
                className="facturas-search-input"
                aria-label="Buscar CFDIs o REPs"
                placeholder={
                  tab === 'FACTURAS'
                    ? 'Buscar por producto, marca, modelo, folio, UUID, empresa o proveedor...'
                    : 'Buscar por producto, UUID REP, folio, factura vinculada o forma de pago...'
                }
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button
                  type="button"
                  className="facturas-search-clear"
                  onClick={() => setSearch('')}
                  aria-label="Limpiar búsqueda"
                >
                  ✕
                </button>
              )}
            </div>

            <select
              className="facturas-select"
              aria-label="Filtrar por moneda"
              value={filterMoneda}
              onChange={(e) => setFilterMoneda(e.target.value)}
            >
              <option value="">Todas las monedas</option>
              {monedasDisponibles.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>

            {tab === 'FACTURAS' ? (
              <select
                className="facturas-select"
                aria-label="Filtrar por empresa"
                value={filterEmpresa}
                onChange={(e) => setFilterEmpresa(e.target.value)}
              >
                <option value="">Todas las empresas</option>
                {empresasDisponibles.map((emp) => (
                  <option key={emp} value={emp}>{emp}</option>
                ))}
              </select>
            ) : (
              <select
                className="facturas-select"
                aria-label="Filtrar por estatus REP"
                value={repChip}
                onChange={(e) => setRepChip(e.target.value)}
              >
                <option value="ALL">Todos los estatus REP</option>
                <option value="PENDIENTE_REP">Pendientes de REP</option>
                <option value="TIMBRADO">Timbrados</option>
                <option value="CANCELADO">Cancelados</option>
              </select>
            )}

            <select
              className="facturas-select"
              aria-label="Filtrar por archivos"
              value={filterArchivos}
              onChange={(e) => setFilterArchivos(e.target.value)}
            >
              {OPCIONES_ARCHIVOS.map(([val, lbl]) => (
                <option key={val} value={val}>{lbl}</option>
              ))}
            </select>
          </div>

          <div className="facturas-filters-footer">
            <span className="facturas-filters-footer__count" aria-live="polite">
              {tab === 'FACTURAS'
                ? `${filtradasFacturas.length} de ${facturas.length} CFDI(s)`
                : `${filtradosComplementos.length} de ${complementos.length} pago(s) / REP(s)`}
            </span>
            {filtrosActivos && (
              <button type="button" className="facturas-btn facturas-btn--secondary facturas-btn--xs" onClick={limpiarFiltros}>
                Limpiar filtros
              </button>
            )}
          </div>
        </section>

        {tab === 'FACTURAS' ? (
          <div className="facturas-table-wrap">
            <table className="facturas-table facturas-table--compact">
              <thead>
                <tr>
                  <SortHeader label="Folio / Fecha" sortKey="emision" sort={sort} onSort={toggleSort} />
                  <SortHeader label="Empresa / Productos" sortKey="empresa" sort={sort} onSort={toggleSort} />
                  <SortHeader label="Total y Estado" sortKey="total" sort={sort} onSort={toggleSort} />
                  <th className="facturas-hide-mobile">Docs</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {loading || visibles.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="proto-empty-cell">
                      {loading ? (
                        <>
                          <span className="facturas-btn__spin" style={{ display: 'inline-block', marginRight: '8px' }}>
                            <Icon name="refresh" size={18} round />
                          </span>
                          Cargando CFDIs y complementos de pago...
                        </>
                      ) : filtrosActivos
                        ? 'No se encontraron CFDIs con los filtros aplicados.'
                        : 'No hay CFDIs registrados todavía.'}
                    </td>
                  </tr>
                ) : (
                  visibles.map((f) => {
                    const esPpd = f.tipo_comprobante === 'I' && f.metodo_pago === 'PPD';
                    const abierta = esPpd && f.saldo > 0 && f.estado !== 'CANCELADO';
                    const isExp = esPpd && expanded.has(f.id_factura);
                    const cubierto = Number(f.pagado || 0) + Number(f.monto_notas_credito || 0);
                    const prods = Array.isArray(f.productos) ? f.productos : [];
                    const primerProd = prods[0] ? [prods[0].nombre, prods[0].marca].filter(Boolean).join(' ') : '';
                    const prodResumen = prods.length > 1 ? `${primerProd} (+${prods.length - 1})` : primerProd;
                    const prodTooltip = textoProductosFactura(f);

                    return (
                      <Fragment key={f.id_factura}>
                        <tr className={`${isExp ? 'facturas-row--expanded ' : ''}${f.estado === 'CANCELADO' ? 'proto-row-cancelled' : ''}`.trim() || undefined}>
                          <td>
                            <div className="facturas-table__uuid">
                              <span title={f.uuid_fiscal} style={{ color: '#f1f5f9', fontWeight: 600 }}>
                                {f.folio || `${f.uuid_fiscal.slice(0, 12)}...`}
                              </span>
                              <CopyButton onClick={() => void copiarUuid(f.uuid_fiscal, notifySuccess, setError)} />
                              {f.tipo_comprobante === 'E' && (
                                <span className="facturas-badge proto-badge-nc">NC</span>
                              )}
                            </div>
                            <div className="facturas-table__sub">
                              {mostrarFechaCorta(f.fecha_emision)}
                              {f.id_compra ? ` · Compra #${f.id_compra}` : ''}
                              {f.estado === 'CANCELADO' ? ' · Cancelado' : ''}
                            </div>
                          </td>

                          <td>
                            <div style={{ fontWeight: 600, color: '#f1f5f9' }}>
                              {f.empresa || 'Servicio / Nota Crédito'}
                              {(f.proveedor || f.rfc_emisor) && (
                                <span style={{ fontWeight: 400, color: 'rgba(148, 163, 184, 0.78)', fontSize: '0.8rem' }}>
                                  {' '}· {f.proveedor || f.rfc_emisor}
                                </span>
                              )}
                            </div>
                            {prodResumen ? (
                              <div className="facturas-prod-preview" title={prodTooltip}>
                                <span className="facturas-prod-preview__text">{prodResumen}</span>
                              </div>
                            ) : (
                              <div className="facturas-table__sub">Sin compra / productos vinculados</div>
                            )}
                          </td>

                          <td>
                            <AvancePagoFactura f={f} esPpd={esPpd} abierta={abierta} />
                          </td>

                          <td className="facturas-hide-mobile">
                            <DocumentosCell
                              pdfUrl={f.archivo_url}
                              xmlUrl={f.archivo_xml_url}
                              endpoint={`/facturas/${f.id_factura}/url`}
                              onError={setError}
                              compact
                            />
                          </td>

                          <td>
                            <div className="facturas-actions-cluster">
                              {abierta && isAdmin && (
                                <button
                                  type="button"
                                  className="facturas-btn facturas-btn--primary facturas-btn--sm"
                                  onClick={() => { setModalError(''); setMultiRepPreselect([f.id_factura]); }}
                                  disabled={busy}
                                >
                                  + Pagar
                                </button>
                              )}
                              {esPpd && (
                                <button
                                  type="button"
                                  className={`facturas-btn facturas-btn--sm ${isExp ? 'facturas-btn--violet' : 'facturas-btn--secondary'}`}
                                  onClick={() => toggleExpand(f.id_factura)}
                                  aria-expanded={isExp}
                                >
                                  Movs ({f.pagos.length + f.notas_credito.length}) {isExp ? '▴' : '▾'}
                                </button>
                              )}
                              <button
                                type="button"
                                className="facturas-btn facturas-btn--secondary facturas-btn--sm"
                                onClick={() => setDetalleFact(f)}
                              >
                                Detalle
                              </button>
                              {isAdmin && (
                                <button
                                  type="button"
                                  className="facturas-btn facturas-btn--danger facturas-btn--sm"
                                  title="Eliminar CFDI"
                                  aria-label="Eliminar CFDI"
                                  onClick={() => setConfirmDeleteFact(f)}
                                  disabled={busy}
                                >
                                  <Icon name="trash" size={13} round />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>

                        {isExp && (
                          <tr className="facturas-accordion-row">
                            <td colSpan="5">
                              <div className="facturas-accordion-panel">
                                <div className="facturas-accordion-panel__head">
                                  <div>
                                    <div className="facturas-accordion-panel__title">
                                      Movimientos PPD (REPs y Notas de Crédito) — {f.folio || f.uuid_fiscal.slice(0, 12)}
                                    </div>
                                    <div className="facturas-accordion-panel__summary">
                                      Total: <strong>{formatoMonedaDivisa(f.total, f.moneda)}</strong> · Cubierto:{' '}
                                      <strong>{formatoMonedaDivisa(cubierto, f.moneda)}</strong> · Saldo restante:{' '}
                                      <strong style={{ color: abierta ? '#fcd34d' : '#6ee7b7' }}>
                                        {formatoMonedaDivisa(f.saldo, f.moneda)}
                                      </strong>
                                    </div>
                                  </div>

                                  {abierta && isAdmin ? (
                                    <button
                                      type="button"
                                      className="facturas-btn facturas-btn--primary facturas-btn--sm"
                                      onClick={() => { setModalError(''); setMultiRepPreselect([f.id_factura]); }}
                                    >
                                      + Registrar Pago / REP (Saldo: {formatoMonedaDivisa(f.saldo, f.moneda)})
                                    </button>
                                  ) : (
                                    <span className={`facturas-badge ${f.estado === 'CANCELADO' ? 'proto-badge-cancelled' : 'facturas-badge--ok'}`}>
                                      {f.estado === 'CANCELADO' ? 'CFDI Cancelado' : 'Factura Liquidada'}
                                    </span>
                                  )}
                                </div>

                                <div className="facturas-subtable-wrap">
                                  <table className="facturas-subtable">
                                    <thead>
                                      <tr>
                                        <th>Estatus REP</th>
                                        <th>UUID / Folio</th>
                                        <th>Parc.</th>
                                        <th>Fecha Pago (Límite Día 5)</th>
                                        <th>Aplicado ({f.moneda})</th>
                                        <th>EquivDR / ObjImpDR</th>
                                        <th>Saldo Insoluto</th>
                                        <th>Acción</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {f.notas_credito.map((nc) => (
                                        <tr key={`nc-${nc.id_factura}`}>
                                          <td><span className="facturas-badge proto-badge-nc">Nota Crédito (E)</span></td>
                                          <td>{nc.folio || nc.uuid_fiscal.slice(0, 12)}</td>
                                          <td>—</td>
                                          <td>{mostrarFechaCorta(nc.fecha_emision)}</td>
                                          <td style={{ color: '#f9a8d4', fontWeight: 600 }}>
                                            −{formatoMonedaDivisa(nc.monto_total, nc.moneda)}
                                          </td>
                                          <td>—</td>
                                          <td>—</td>
                                          <td>
                                            <button
                                              type="button"
                                              className="facturas-btn facturas-btn--secondary facturas-btn--xs"
                                              onClick={() => setDetalleFact(nc)}
                                            >
                                              Ver NC
                                            </button>
                                          </td>
                                        </tr>
                                      ))}
                                      {f.pagos.map((p) => {
                                        const compRel = complementos.find((c) => Number(c.id_complemento) === Number(p.id_complemento));
                                        return (
                                          <tr key={`p-${p.id_docto}`} className={p.estatus_rep === 'CANCELADO' ? 'proto-row-cancelled' : undefined}>
                                            <td>
                                              <span className={`facturas-badge ${p.estatus_rep === 'TIMBRADO' ? 'facturas-badge--ok' : p.estatus_rep === 'PENDIENTE_REP' ? 'proto-badge-pend-rep' : 'proto-badge-cancelled'}`}>
                                                {p.estatus_rep}
                                              </span>
                                            </td>
                                            <td>{p.uuid_complemento ? p.uuid_complemento.slice(0, 12) : 'Sin UUID aún'}</td>
                                            <td>#{p.num_parcialidad}</td>
                                            <td>{mostrarFechaCorta(p.fecha_pago)} (lím. {String(p.fecha_limite_rep).slice(0, 10)})</td>
                                            <td style={{ color: '#34d399', fontWeight: 600 }}>{formatoMonedaDivisa(p.monto_pago, f.moneda)}</td>
                                            <td>Eq {p.equivalencia_dr} · {p.objeto_imp_dr}</td>
                                            <td>{formatoMonedaDivisa(p.saldo_insoluto, f.moneda)}</td>
                                            <td>
                                              <div className="facturas-actions-cluster">
                                                {isAdmin && p.estatus_rep === 'PENDIENTE_REP' && compRel && (
                                                  <button
                                                    type="button"
                                                    className="facturas-btn facturas-btn--primary facturas-btn--xs"
                                                    onClick={() => { setModalError(''); setTimbrarComp(compRel); }}
                                                  >
                                                    Adjuntar REP
                                                  </button>
                                                )}
                                                {compRel && (
                                                  <button
                                                    type="button"
                                                    className="facturas-btn facturas-btn--secondary facturas-btn--xs"
                                                    onClick={() => setDetalleRep(compRel)}
                                                  >
                                                    Ver REP
                                                  </button>
                                                )}
                                              </div>
                                            </td>
                                          </tr>
                                        );
                                      })}
                                      {f.pagos.length === 0 && f.notas_credito.length === 0 && (
                                        <tr>
                                          <td colSpan="8" style={{ textAlign: 'center', padding: '1.1rem', color: 'rgba(148,163,184,0.72)' }}>
                                            Aún no hay movimientos registrados para esta factura PPD.
                                          </td>
                                        </tr>
                                      )}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="facturas-table-wrap">
            <table className="facturas-table">
              <thead>
                <tr>
                  <th>Estatus / UUID REP</th>
                  <th>Fecha Pago / Límite Día 5</th>
                  <th>Monto (MonedaP)</th>
                  <th>Documentos Relacionados (1 → N)</th>
                  <th className="facturas-hide-mobile">Archivos</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {loading || visibles.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="proto-empty-cell">
                      {loading ? 'Cargando pagos y REPs...' : 'No hay pagos ni REPs que coincidan con el filtro.'}
                    </td>
                  </tr>
                ) : (
                  visibles.map((c) => (
                    <tr key={c.id_complemento} className={c.estatus_rep === 'CANCELADO' ? 'proto-row-cancelled' : undefined}>
                      <td>
                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                          <span className={`facturas-badge ${c.estatus_rep === 'TIMBRADO' ? 'facturas-badge--ok' : c.estatus_rep === 'PENDIENTE_REP' ? 'proto-badge-pend-rep' : 'proto-badge-cancelled'}`}>
                            {c.estatus_rep}
                          </span>
                          {c.folio && <span className="facturas-badge facturas-badge--cfdi">{c.folio}</span>}
                        </div>
                        <div className="facturas-table__uuid" style={{ marginTop: '4px' }}>
                          {c.uuid_complemento ? (
                            <>
                              <span title={c.uuid_complemento}>{c.uuid_complemento.slice(0, 14)}...</span>
                              <CopyButton onClick={() => void copiarUuid(c.uuid_complemento, notifySuccess, setError)} />
                            </>
                          ) : (
                            <span className="facturas-table__sub">Pendiente de timbrar por proveedor</span>
                          )}
                        </div>
                      </td>

                      <td>
                        <div>{mostrarFechaCorta(c.fecha_pago)}</div>
                        <div className="facturas-table__sub">
                          Límite Día 5: {String(c.fecha_limite_rep).slice(0, 10)}
                        </div>
                        {c.estatus_rep === 'PENDIENTE_REP' && c.situacion && (
                          <div className="facturas-table__sub" style={{ color: c.situacion === 'VENCIDO' ? '#fca5a5' : '#fcd34d' }}>
                            {c.dias_restantes < 0
                              ? `Vencido hace ${Math.abs(c.dias_restantes)} día(s)`
                              : `${c.dias_restantes} día(s) restantes`}
                          </div>
                        )}
                      </td>

                      <td>
                        <strong style={{ color: '#34d399' }}>{formatoMonedaDivisa(c.monto_total, c.moneda_pago)}</strong>
                        <div className="facturas-table__sub">
                          TC {c.tipo_cambio_pago} · {c.codigo_pago || ''} {c.forma_pago || '—'}
                        </div>
                      </td>

                      <td>
                        <div
                          className="proto-rep-docs-list"
                          title={c.documentos.map((d) => `${d.factura_folio || d.uuid_fiscal.slice(0, 8)} (#${d.num_parcialidad}): ${formatoMonedaDivisa(d.monto_pago, d.moneda_dr)}`).join(' · ')}
                        >
                          {c.documentos.slice(0, 2).map((d) => (
                            <span key={d.id_docto} className="proto-rep-doc-chip">
                              <span>{d.factura_folio || d.uuid_fiscal.slice(0, 8)}</span>
                              <span>(#{d.num_parcialidad})</span>
                              <strong>{formatoMonedaDivisa(d.monto_pago, d.moneda_dr)}</strong>
                            </span>
                          ))}
                          {c.documentos.length > 2 && (
                            <span className="proto-rep-doc-chip" style={{ color: '#93c5fd' }}>
                              +{c.documentos.length - 2} factura(s) más
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="facturas-hide-mobile">
                        <DocumentosCell
                          pdfUrl={c.url_pdf}
                          xmlUrl={c.url_xml}
                          endpoint={`/facturas/complementos/${c.id_complemento}/url`}
                          onError={setError}
                          compact
                        />
                      </td>

                      <td>
                        <div className="facturas-actions-cluster">
                          <button
                            type="button"
                            className="facturas-btn facturas-btn--secondary facturas-btn--sm"
                            onClick={() => setDetalleRep(c)}
                          >
                            Detalle
                          </button>
                          {isAdmin && c.estatus_rep === 'PENDIENTE_REP' && (
                            <button
                              type="button"
                              className="facturas-btn facturas-btn--primary facturas-btn--sm"
                              onClick={() => { setModalError(''); setTimbrarComp(c); }}
                            >
                              Adjuntar REP
                            </button>
                          )}
                          {isAdmin && c.estatus_rep !== 'CANCELADO' && (
                            <button
                              type="button"
                              className="facturas-btn facturas-btn--danger facturas-btn--sm"
                              onClick={() => setConfirmCancelRep(c)}
                              disabled={busy}
                            >
                              Cancelar
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        <Pagination
          page={safePage}
          totalPages={totalPages}
          pageSize={pageSize}
          total={listaActiva.length}
          onPage={setPage}
          onPageSize={setPageSize}
        />

        {facturaModal && (
          <FacturaFormModal
            initialIdCompra={facturaModal.initialIdCompra ?? null}
            compras={compras}
            facturasRelacionables={facturas}
            busy={busy}
            error={modalError}
            onClearError={() => setModalError('')}
            onClose={() => setFacturaModal(null)}
            onSubmit={handleCrearFactura}
            onError={setModalError}
          />
        )}

        {multiRepPreselect !== null && (
          <ComplementoMultiModal
            facturasPpd={facturasPpdAbiertas}
            formasPago={formasPago}
            preselectedIds={multiRepPreselect}
            busy={busy}
            error={modalError}
            onClearError={() => setModalError('')}
            onClose={() => setMultiRepPreselect(null)}
            onSubmit={handleCrearComplementoMulti}
            onError={setModalError}
          />
        )}

        {timbrarComp && (
          <TimbrarRepModal
            complemento={timbrarComp}
            busy={busy}
            error={modalError}
            onClearError={() => setModalError('')}
            onClose={() => setTimbrarComp(null)}
            onSubmit={handleTimbrarRep}
            onError={setModalError}
          />
        )}

        {cancelarFact && (
          <CancelarFacturaSatModal
            factura={cancelarFact}
            busy={busy}
            error={modalError}
            onClearError={() => setModalError('')}
            onClose={() => setCancelarFact(null)}
            onConfirm={handleCancelarFacturaSat}
          />
        )}

        {detalleFact && (
          <DetalleFacturaModal
            factura={detalleFact}
            isAdmin={isAdmin}
            busy={busy}
            onClose={() => setDetalleFact(null)}
            onCopy={(u) => void copiarUuid(u, notifySuccess, setError)}
            onOpenFile={(ep, tipo) => void abrirDocumentoFactura(ep, tipo, setError)}
            onPagar={(id) => { setModalError(''); setMultiRepPreselect([id]); }}
            onCancelarSat={(f) => { setModalError(''); setCancelarFact(f); }}
          />
        )}

        {detalleRep && (
          <DetalleRepModal
            complemento={detalleRep}
            isAdmin={isAdmin}
            busy={busy}
            onClose={() => setDetalleRep(null)}
            onCopy={(u) => void copiarUuid(u, notifySuccess, setError)}
            onOpenFile={(ep, tipo) => void abrirDocumentoFactura(ep, tipo, setError)}
            onTimbrar={(c) => { setModalError(''); setTimbrarComp(c); }}
          />
        )}

        {confirmCancelRep && (
          <ConfirmModal
            title="Cancelar Pago / REP"
            busy={busy}
            confirmLabel="Cancelar REP"
            busyLabel="Cancelando..."
            onCancel={() => setConfirmCancelRep(null)}
            onConfirm={handleCancelarRep}
          >
            ¿Cancelar este complemento y recalcular las parcialidades y saldos de todas las facturas vinculadas?
          </ConfirmModal>
        )}

        {confirmDeleteFact && (
          <ConfirmModal
            title="Eliminar CFDI"
            busy={busy}
            confirmLabel="Eliminar"
            busyLabel="Eliminando..."
            onCancel={() => setConfirmDeleteFact(null)}
            onConfirm={handleEliminarFactura}
          >
            ¿Eliminar el CFDI <strong>{confirmDeleteFact.folio || confirmDeleteFact.uuid_fiscal}</strong>?
          </ConfirmModal>
        )}
      </div>
    </Layout>
  );
}
