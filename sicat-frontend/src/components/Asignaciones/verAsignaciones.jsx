import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import client from '../../api/client';
import { subscribeToEvents } from '../../api/events';
import Layout from '../layout/Layout';
import './verAsignaciones.css';

function SortHeader({ label, sortKey, sort, onSort, className }) {
    const active = sort.key === sortKey;
    const ariaSort = active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none';
    return (
        <th aria-sort={ariaSort} className={className}>
            <button type="button" className="va-sort" onClick={() => onSort(sortKey)}>
                {label}
                <span className="va-sort__arrow" aria-hidden="true">
                    {active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}
                </span>
            </button>
        </th>
    );
}

function normalizar(texto) {
    return String(texto ?? '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
}

function formatFecha(fecha) {
    if (!fecha) return '—';
    const d = new Date(fecha);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('es-MX', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
    });
}

function valorOrdenAsignacion(item, key) {
    switch (key) {
        case 'id':
            return Number(item.id_asignacion) || 0;
        case 'producto':
            return normalizar(item.producto || item.material_solicitado);
        case 'cantidad':
            return Number(item.cantidad) || 0;
        case 'departamento':
            return normalizar(item.departamento);
        case 'fecha_asignacion':
            return item.fecha_asignacion ? new Date(item.fecha_asignacion).getTime() : 0;
        case 'estatus':
            return normalizar(item.estatus);
        default:
            return item[key] ?? null;
    }
}

function valorOrdenPedido(item, key) {
    switch (key) {
        case 'id':
            return Number(item.id_pedido) || 0;
        case 'material':
            return normalizar(item.descripcion_material || item.producto);
        case 'cantidad':
            return Number(item.cantidad_solicitada) || 0;
        case 'departamento':
            return normalizar(item.departamento);
        case 'solicitante':
            return normalizar(item.solicitante_nombre);
        case 'fecha_solicitud':
            return item.fecha_solicitud ? new Date(item.fecha_solicitud).getTime() : 0;
        case 'urgente':
            return item.urgente ? 1 : 0;
        case 'estatus':
            return normalizar(item.estatus);
        default:
            return item[key] ?? null;
    }
}

function ordenarLista(lista, sort, obtenerValor) {
    const factor = sort.dir === 'asc' ? 1 : -1;
    return [...lista].sort((a, b) => {
        const va = obtenerValor(a, sort.key);
        const vb = obtenerValor(b, sort.key);
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        if (va < vb) return -1 * factor;
        if (va > vb) return 1 * factor;
        return 0;
    });
}

function VerAsignaciones() {
    const { usuario } = useAuth();
    const isAdmin = usuario?.rol === 'admin';
    const isGerente = usuario?.rol === 'gerente';

    const [asignaciones, setAsignaciones] = useState([]);
    const [pedidos, setPedidos] = useState([]);
    const [vista, setVista] = useState('ASIGNACIONES'); // ASIGNACIONES | PEDIDOS

    const [search, setSearch] = useState('');
    const [estadoFilterAsignaciones, setEstadoFilterAsignaciones] = useState('ALL');
    const [estadoFilterPedidos, setEstadoFilterPedidos] = useState('ALL');

    const [sortAsignaciones, setSortAsignaciones] = useState({ key: 'fecha_asignacion', dir: 'desc' });
    const [sortPedidos, setSortPedidos] = useState({ key: 'fecha_solicitud', dir: 'desc' });

    const [loading, setLoading] = useState(true);
    const [actionLoading, setActionLoading] = useState(false);
    const [message, setMessage] = useState({ type: '', text: '' });

    // Modal de detalles (sirve para asignación o pedido)
    const [detalle, setDetalle] = useState(null); // { tipo: 'ASIGNACION' | 'PEDIDO', item }
    // Modal de confirmación para cancelar solicitud pendiente
    const [pedidoACancelar, setPedidoACancelar] = useState(null);

    const showMessage = useCallback((type, text) => {
        setMessage({ type, text });
    }, []);

    const fetchData = useCallback(async () => {
        if (!usuario) return;
        setLoading(true);
        try {
            const [resAsig, resPed] = await Promise.all([
                client.get('/asignaciones/mis-asignaciones'),
                client.get('/pedidos/mis-pedidos'),
            ]);
            setAsignaciones(Array.isArray(resAsig.data) ? resAsig.data : []);
            setPedidos(Array.isArray(resPed.data) ? resPed.data : []);
        } catch (err) {
            let errorMessage = 'Error al obtener las asignaciones y solicitudes';
            if (err.response?.data?.error) {
                errorMessage = isAdmin
                    ? `${errorMessage} [${err.response.status} | ${err.response.data.error}]`
                    : err.response.data.error;
            }
            showMessage('error', errorMessage);
        } finally {
            setLoading(false);
        }
    }, [usuario, isAdmin, showMessage]);

    useEffect(() => {
        if (!usuario) return undefined;
        queueMicrotask(() => {
            void fetchData();
        });
        return subscribeToEvents((type) => {
            if (type.startsWith('assignment.') || type.startsWith('material-request.')) {
                void fetchData();
            }
        });
    }, [usuario, fetchData]);

    const toggleSortAsignaciones = useCallback((key) => {
        setSortAsignaciones((prev) =>
            prev.key === key
                ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
                : { key, dir: key === 'producto' || key === 'departamento' ? 'asc' : 'desc' }
        );
    }, []);

    const toggleSortPedidos = useCallback((key) => {
        setSortPedidos((prev) =>
            prev.key === key
                ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
                : { key, dir: key === 'material' || key === 'departamento' ? 'asc' : 'desc' }
        );
    }, []);

    const filteredAsignaciones = useMemo(() => {
        const q = normalizar(search.trim());
        const lista = asignaciones.filter((a) => {
            if (estadoFilterAsignaciones === 'ACTIVO' && a.estatus !== 'ACTIVO') return false;
            if (estadoFilterAsignaciones === 'DEVUELTO' && a.estatus !== 'DEVUELTO') return false;
            if (estadoFilterAsignaciones === 'NO_DEVOLVIBLE' && a.es_devolvible) return false;

            if (!q) return true;
            return (
                normalizar(a.producto).includes(q) ||
                normalizar(a.marca).includes(q) ||
                normalizar(a.modelo).includes(q) ||
                normalizar(a.material_solicitado).includes(q) ||
                normalizar(a.condicion).includes(q) ||
                normalizar(a.departamento).includes(q) ||
                String(a.id_asignacion || '').includes(q)
            );
        });
        return ordenarLista(lista, sortAsignaciones, valorOrdenAsignacion);
    }, [asignaciones, search, estadoFilterAsignaciones, sortAsignaciones]);

    const filteredPedidos = useMemo(() => {
        const q = normalizar(search.trim());
        const lista = pedidos.filter((p) => {
            if (estadoFilterPedidos === 'PENDIENTE' && p.estatus !== 'PENDIENTE') return false;
            if (estadoFilterPedidos === 'ENTREGADO' && p.estatus !== 'ENTREGADO') return false;
            if (estadoFilterPedidos === 'URGENTE' && !p.urgente) return false;

            if (!q) return true;
            return (
                normalizar(p.descripcion_material).includes(q) ||
                normalizar(p.producto).includes(q) ||
                normalizar(p.departamento).includes(q) ||
                normalizar(p.solicitante_nombre).includes(q) ||
                String(p.id_pedido || '').includes(q)
            );
        });
        return ordenarLista(lista, sortPedidos, valorOrdenPedido);
    }, [pedidos, search, estadoFilterPedidos, sortPedidos]);

    const kpis = useMemo(() => {
        if (vista === 'ASIGNACIONES') {
            const total = asignaciones.length;
            const activas = asignaciones.filter((a) => a.estatus === 'ACTIVO').length;
            const devueltas = asignaciones.filter((a) => a.estatus === 'DEVUELTO').length;
            return [
                { label: 'Total asignaciones', value: total, tone: 'blue' },
                { label: 'Activas', value: activas, tone: 'green' },
                { label: 'Devueltas', value: devueltas, tone: 'amber' },
            ];
        }
        const total = pedidos.length;
        const atendidos = pedidos.filter((p) => p.estatus === 'ENTREGADO').length;
        const pendientes = pedidos.filter((p) => p.estatus === 'PENDIENTE').length;
        return [
            { label: 'Total pedidos', value: total, tone: 'blue' },
            { label: 'Entregados', value: atendidos, tone: 'green' },
            { label: 'Pendientes', value: pendientes, tone: 'amber' },
        ];
    }, [vista, asignaciones, pedidos]);

    const hayFiltrosActivos =
        search.trim() !== '' ||
        (vista === 'ASIGNACIONES'
            ? estadoFilterAsignaciones !== 'ALL'
            : estadoFilterPedidos !== 'ALL');

    const limpiarFiltros = () => {
        setSearch('');
        if (vista === 'ASIGNACIONES') {
            setEstadoFilterAsignaciones('ALL');
        } else {
            setEstadoFilterPedidos('ALL');
        }
    };

    const confirmarCancelacionPedido = async () => {
        if (!pedidoACancelar) return;
        setActionLoading(true);
        showMessage('', '');
        try {
            await client.delete(`/pedidos/${pedidoACancelar.id_pedido}`);
            setPedidos((prev) => prev.filter((p) => p.id_pedido !== pedidoACancelar.id_pedido));
            if (detalle?.tipo === 'PEDIDO' && detalle.item.id_pedido === pedidoACancelar.id_pedido) {
                setDetalle(null);
            }
            showMessage('success', `Solicitud #${pedidoACancelar.id_pedido} cancelada correctamente.`);
            setPedidoACancelar(null);
        } catch (err) {
            showMessage('error', err.response?.data?.error || 'No se pudo cancelar la solicitud.');
        } finally {
            setActionLoading(false);
        }
    };

    const subtitulo = isAdmin
        ? 'Consulta global de asignaciones y solicitudes de material'
        : isGerente
            ? `Historial de asignaciones y solicitudes del departamento ${usuario?.departamento || ''}`.trim()
            : `Tus solicitudes de material y el historial de asignaciones de ${usuario?.departamento || 'tu departamento'}`;

    const alerta = message.text && (
        <div className={`va-alert va-alert--${message.type}`} role="alert">
            <div className="va-alert__content">
                {message.type === 'error' ? (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
                        stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="12" cy="12" r="10" />
                        <line x1="15" y1="9" x2="9" y2="15" />
                        <line x1="9" y1="9" x2="15" y2="15" />
                    </svg>
                ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
                        stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                        <polyline points="22 4 12 14.01 9 11.01" />
                    </svg>
                )}
                <span>{message.text}</span>
            </div>
            <button
                type="button"
                className="va-alert__close"
                aria-label="Cerrar alerta"
                onClick={() => setMessage({ type: '', text: '' })}
            >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
            </button>
        </div>
    );

    return (
        <Layout>
            <div className="pedidos-container">
                {/* ── Header ── */}
                <div className="pedidos-header">
                    <div className="pedidos-header--title">
                        <span className="pedidos-icon" aria-hidden="true">
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                                <path d="M15.5777 3.38197L17.5777 4.43152C19.7294 5.56066 20.8052 6.12523 21.4026 7.13974C22 8.15425 22 9.41667 22 11.9415V12.0585C22 14.5833 22 15.8458 21.4026 16.8603C20.8052 17.8748 19.7294 18.4393 17.5777 19.5685L15.5777 20.618C13.8221 21.5393 12.9443 22 12 22C11.0557 22 10.1779 21.5393 8.42229 20.618L6.42229 19.5685C4.27063 18.4393 3.19479 17.8748 2.5974 16.8603C2 15.8458 2 14.5833 2 12.0585V11.9415C2 9.41667 2 8.15425 2.5974 7.13974C3.19479 6.12523 4.27063 5.56066 6.42229 4.43152L8.42229 3.38197C10.1779 2.46066 11.0557 2 12 2C12.9443 2 13.8221 2.46066 15.5777 3.38197Z" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                                <path opacity="0.55" d="M21 7.5L17 9.5M12 12L3 7.5M12 12V21.5M12 12C12 12 14.7426 10.6287 16.5 9.75C16.6953 9.65237 17 9.5 17 9.5M17 9.5V13M17 9.5L7.5 4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                            </svg>
                        </span>
                        <div>
                            <h1 className="pedidos-title">Asignaciones y Pedidos</h1>
                            <p className="pedidos-subtitle">{subtitulo}</p>
                        </div>
                    </div>

                    <div className="pedidos-header--actions">
                        <button
                            type="button"
                            className="pedidos-btn pedidos-btn--reload"
                            onClick={fetchData}
                            disabled={loading}
                            title="Actualizar datos"
                        >
                            <svg
                                width="15"
                                height="15"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                className={loading ? 'va-spin' : ''}
                            >
                                <polyline points="23 4 23 10 17 10" />
                                <polyline points="1 20 1 14 7 14" />
                                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                            </svg>
                            <span>Actualizar</span>
                        </button>

                        <Link to="/solicitar-material" className="pedidos-btn pedidos-btn--primary">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                                <line x1="12" y1="5" x2="12" y2="19" />
                                <line x1="5" y1="12" x2="19" y2="12" />
                            </svg>
                            <span>Nueva solicitud</span>
                        </Link>
                    </div>
                </div>

                {/* ── KPIs ── */}
                <div className="pedidos-kpis">
                    {kpis.map((kpi) => (
                        <div key={kpi.label} className={`pedidos-kpi pedidos-kpi--${kpi.tone}`}>
                            <span className={`pedidos-kpi__icon pedidos-kpi__icon--${kpi.tone}`} aria-hidden="true">
                                {kpi.tone === 'blue' && (
                                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                                        <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
                                        <line x1="12" y1="22.08" x2="12" y2="12" />
                                    </svg>
                                )}
                                {kpi.tone === 'green' && (
                                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                                        <polyline points="22 4 12 14.01 9 11.01" />
                                    </svg>
                                )}
                                {kpi.tone === 'amber' && (
                                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <circle cx="12" cy="12" r="10" />
                                        <polyline points="12 6 12 12 16 14" />
                                    </svg>
                                )}
                            </span>
                            <div className="pedidos-kpi--info">
                                <span className="pedidos-kpi__value">{kpi.value}</span>
                                <span className="pedidos-kpi__label">{kpi.label}</span>
                            </div>
                        </div>
                    ))}
                </div>

                {/* ── Pestañas ── */}
                <div className="pedidos-pills" role="tablist" aria-label="Vistas de asignaciones y pedidos">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={vista === 'ASIGNACIONES'}
                        className={`pedidos-pill ${vista === 'ASIGNACIONES' ? 'pedidos-pill--active' : ''}`}
                        onClick={() => setVista('ASIGNACIONES')}
                    >
                        <span>Asignaciones</span>
                        <span className="pedidos-pill__count">{asignaciones.length}</span>
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={vista === 'PEDIDOS'}
                        className={`pedidos-pill ${vista === 'PEDIDOS' ? 'pedidos-pill--active' : ''}`}
                        onClick={() => setVista('PEDIDOS')}
                    >
                        <span>Pedidos</span>
                        <span className="pedidos-pill__count">{pedidos.length}</span>
                    </button>
                </div>

                {alerta}

                {/* ── Toolbar ── */}
                <div className="pedidos-toolbar">
                    <input
                        type="text"
                        placeholder={
                            vista === 'ASIGNACIONES'
                                ? 'Buscar por producto, marca, condición o #ID…'
                                : 'Buscar por material, solicitante o #ID…'
                        }
                        className="pedidos-input"
                        disabled={loading}
                        onChange={(e) => setSearch(e.target.value)}
                        value={search}
                    />
                    <div className="pedidos-actions">
                        {vista === 'ASIGNACIONES' ? (
                            <select
                                className="pedidos-select"
                                value={estadoFilterAsignaciones}
                                onChange={(e) => setEstadoFilterAsignaciones(e.target.value)}
                                aria-label="Filtrar asignaciones por estado"
                            >
                                <option value="ALL">Todos los estados</option>
                                <option value="ACTIVO">Activas</option>
                                <option value="DEVUELTO">Devueltas</option>
                                <option value="NO_DEVOLVIBLE">No devolvibles</option>
                            </select>
                        ) : (
                            <select
                                className="pedidos-select"
                                value={estadoFilterPedidos}
                                onChange={(e) => setEstadoFilterPedidos(e.target.value)}
                                aria-label="Filtrar pedidos por estado"
                            >
                                <option value="ALL">Todos los estados</option>
                                <option value="PENDIENTE">Pendientes</option>
                                <option value="ENTREGADO">Entregados</option>
                                <option value="URGENTE">Urgentes</option>
                            </select>
                        )}

                        {hayFiltrosActivos && (
                            <button
                                type="button"
                                className="pedidos-btn pedidos-btn--clear"
                                onClick={limpiarFiltros}
                            >
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <line x1="18" y1="6" x2="6" y2="18" />
                                    <line x1="6" y1="6" x2="18" y2="18" />
                                </svg>
                                <span>Limpiar</span>
                            </button>
                        )}
                    </div>
                </div>

                {/* ── Tabla ── */}
                {loading ? (
                    <div className="va-state-box">
                        <div className="va-spinner" />
                        <span>Cargando {vista === 'ASIGNACIONES' ? 'asignaciones' : 'solicitudes'}…</span>
                    </div>
                ) : vista === 'ASIGNACIONES' ? (
                    filteredAsignaciones.length === 0 ? (
                        <div className="va-state-box">
                            <span>No hay asignaciones registradas para mostrar.</span>
                        </div>
                    ) : (
                        <div className="pedidos-table-wrapper">
                            <table className="pedidos-table--table">
                                <thead>
                                    <tr>
                                        <SortHeader label="ID" sortKey="id" sort={sortAsignaciones} onSort={toggleSortAsignaciones} className="va-hide-mobile" />
                                        <SortHeader label="Producto" sortKey="producto" sort={sortAsignaciones} onSort={toggleSortAsignaciones} />
                                        {isAdmin && (
                                            <SortHeader label="Departamento" sortKey="departamento" sort={sortAsignaciones} onSort={toggleSortAsignaciones} className="va-hide-mobile" />
                                        )}
                                        <SortHeader label="Cantidad" sortKey="cantidad" sort={sortAsignaciones} onSort={toggleSortAsignaciones} className="va-hide-mobile" />
                                        <SortHeader label="Fecha de asignación" sortKey="fecha_asignacion" sort={sortAsignaciones} onSort={toggleSortAsignaciones} className="va-hide-mobile" />
                                        <th className="va-hide-mobile">Devolvible</th>
                                        <SortHeader label="Estado" sortKey="estatus" sort={sortAsignaciones} onSort={toggleSortAsignaciones} />
                                        <th>Acciones</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredAsignaciones.map((a) => (
                                        <tr key={a.id_asignacion}>
                                            <td className="va-id va-hide-mobile">#{a.id_asignacion}</td>
                                            <td>
                                                <div className="va-cell-title">{a.producto || a.material_solicitado || 'Material'}</div>
                                                {(a.marca || a.modelo) && (
                                                    <div className="va-cell-sub">
                                                        {[a.marca, a.modelo].filter(Boolean).join(' · ')}
                                                    </div>
                                                )}
                                            </td>
                                            {isAdmin && (
                                                <td className="va-hide-mobile">{a.departamento || '—'}</td>
                                            )}
                                            <td className="va-hide-mobile">{a.cantidad ?? 1}</td>
                                            <td className="va-hide-mobile">{formatFecha(a.fecha_asignacion)}</td>
                                            <td className="va-hide-mobile">
                                                <span className={`va-badge ${a.es_devolvible ? 'va-badge--info' : 'va-badge--muted'}`}>
                                                    {a.es_devolvible ? 'Sí' : 'No'}
                                                </span>
                                            </td>
                                            <td>
                                                <span className={`va-badge ${a.estatus === 'ACTIVO' ? 'va-badge--green' : 'va-badge--amber'}`}>
                                                    {a.estatus === 'ACTIVO' ? 'Activo' : 'Devuelto'}
                                                </span>
                                            </td>
                                            <td>
                                                <button
                                                    type="button"
                                                    className="pedidos-btn pedidos-btn--detail"
                                                    onClick={() => setDetalle({ tipo: 'ASIGNACION', item: a })}
                                                >
                                                    Ver detalles
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )
                ) : filteredPedidos.length === 0 ? (
                    <div className="va-state-box">
                        <span>No tienes solicitudes de material registradas.</span>
                        <Link to="/solicitar-material" className="pedidos-btn pedidos-btn--primary">
                            Crear nueva solicitud
                        </Link>
                    </div>
                ) : (
                    <div className="pedidos-table-wrapper">
                        <table className="pedidos-table--table">
                            <thead>
                                <tr>
                                    <SortHeader label="ID" sortKey="id" sort={sortPedidos} onSort={toggleSortPedidos} className="va-hide-mobile" />
                                    <SortHeader label="Material solicitado" sortKey="material" sort={sortPedidos} onSort={toggleSortPedidos} />
                                    {(isAdmin || isGerente) && (
                                        <SortHeader label="Solicitante" sortKey="solicitante" sort={sortPedidos} onSort={toggleSortPedidos} className="va-hide-mobile" />
                                    )}
                                    {isAdmin && (
                                        <SortHeader label="Departamento" sortKey="departamento" sort={sortPedidos} onSort={toggleSortPedidos} className="va-hide-mobile" />
                                    )}
                                    <SortHeader label="Cantidad" sortKey="cantidad" sort={sortPedidos} onSort={toggleSortPedidos} className="va-hide-mobile" />
                                    <SortHeader label="Fecha de solicitud" sortKey="fecha_solicitud" sort={sortPedidos} onSort={toggleSortPedidos} className="va-hide-mobile" />
                                    <SortHeader label="Prioridad" sortKey="urgente" sort={sortPedidos} onSort={toggleSortPedidos} className="va-hide-mobile" />
                                    <SortHeader label="Estado" sortKey="estatus" sort={sortPedidos} onSort={toggleSortPedidos} />
                                    <th>Acciones</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredPedidos.map((p) => (
                                    <tr key={p.id_pedido}>
                                        <td className="va-id va-hide-mobile">#{p.id_pedido}</td>
                                        <td>
                                            <div className="va-cell-title">{p.descripcion_material || p.producto || 'Sin descripción'}</div>
                                            {p.urgente && (
                                                <span className="va-badge va-badge--red va-show-mobile">Urgente</span>
                                            )}
                                        </td>
                                        {(isAdmin || isGerente) && (
                                            <td className="va-hide-mobile">{p.solicitante_nombre || '—'}</td>
                                        )}
                                        {isAdmin && (
                                            <td className="va-hide-mobile">{p.departamento || '—'}</td>
                                        )}
                                        <td className="va-hide-mobile">{p.cantidad_solicitada ?? 1}</td>
                                        <td className="va-hide-mobile">{formatFecha(p.fecha_solicitud)}</td>
                                        <td className="va-hide-mobile">
                                            <span className={`va-badge ${p.urgente ? 'va-badge--red' : 'va-badge--muted'}`}>
                                                {p.urgente ? 'Urgente' : 'Normal'}
                                            </span>
                                        </td>
                                        <td>
                                            <span className={`va-badge ${p.estatus === 'ENTREGADO' ? 'va-badge--green' : 'va-badge--amber'}`}>
                                                {p.estatus === 'ENTREGADO' ? 'Entregado' : 'Pendiente'}
                                            </span>
                                        </td>
                                        <td>
                                            <div className="va-row-actions">
                                                <button
                                                    type="button"
                                                    className="pedidos-btn pedidos-btn--detail"
                                                    onClick={() => setDetalle({ tipo: 'PEDIDO', item: p })}
                                                >
                                                    Ver detalles
                                                </button>
                                                {p.estatus === 'PENDIENTE' && (
                                                    <button
                                                        type="button"
                                                        className="pedidos-btn pedidos-btn--danger"
                                                        onClick={() => setPedidoACancelar(p)}
                                                        disabled={actionLoading}
                                                    >
                                                        Cancelar
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}

                {/* ── Modal de Detalles ── */}
                {detalle && (
                    <div className="va-modal-overlay" onClick={() => setDetalle(null)}>
                        <div className="va-modal" onClick={(e) => e.stopPropagation()}>
                            <div className="va-modal__header">
                                <div className="va-modal__title-group">
                                    <h2 className="va-modal__title">
                                        {detalle.tipo === 'ASIGNACION'
                                            ? `Asignación #${detalle.item.id_asignacion}`
                                            : `Solicitud #${detalle.item.id_pedido}`}
                                    </h2>
                                    {detalle.tipo === 'PEDIDO' && detalle.item.urgente && (
                                        <span className="va-badge va-badge--red">Urgente</span>
                                    )}
                                    <span
                                        className={`va-badge ${
                                            detalle.item.estatus === 'ACTIVO' || detalle.item.estatus === 'ENTREGADO'
                                                ? 'va-badge--green'
                                                : 'va-badge--amber'
                                        }`}
                                    >
                                        {detalle.item.estatus === 'ACTIVO'
                                            ? 'Activo'
                                            : detalle.item.estatus === 'DEVUELTO'
                                                ? 'Devuelto'
                                                : detalle.item.estatus === 'ENTREGADO'
                                                    ? 'Entregado'
                                                    : 'Pendiente'}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    className="va-modal__close"
                                    onClick={() => setDetalle(null)}
                                    aria-label="Cerrar detalles"
                                >
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <line x1="18" y1="6" x2="6" y2="18" />
                                        <line x1="6" y1="6" x2="18" y2="18" />
                                    </svg>
                                </button>
                            </div>

                            <div className="va-modal__body">
                                {detalle.tipo === 'ASIGNACION' ? (
                                    <>
                                        <div className="va-detail-row">
                                            <span className="va-detail-label">Producto</span>
                                            <span className="va-detail-value">
                                                {detalle.item.producto || detalle.item.material_solicitado || '—'}
                                            </span>
                                        </div>
                                        {(detalle.item.marca || detalle.item.modelo) && (
                                            <div className="va-detail-row">
                                                <span className="va-detail-label">Marca / Modelo</span>
                                                <span className="va-detail-value">
                                                    {[detalle.item.marca, detalle.item.modelo].filter(Boolean).join(' · ')}
                                                </span>
                                            </div>
                                        )}
                                        <div className="va-detail-row">
                                            <span className="va-detail-label">Departamento</span>
                                            <span className="va-detail-value">{detalle.item.departamento || '—'}</span>
                                        </div>
                                        <div className="va-detail-row">
                                            <span className="va-detail-label">Cantidad</span>
                                            <span className="va-detail-value">{detalle.item.cantidad ?? 1}</span>
                                        </div>
                                        <div className="va-detail-row">
                                            <span className="va-detail-label">Fecha de asignación</span>
                                            <span className="va-detail-value">{formatFecha(detalle.item.fecha_asignacion)}</span>
                                        </div>
                                        <div className="va-detail-row">
                                            <span className="va-detail-label">Fecha de devolución</span>
                                            <span className="va-detail-value">{formatFecha(detalle.item.fecha_devolucion)}</span>
                                        </div>
                                        <div className="va-detail-row">
                                            <span className="va-detail-label">Devolvible</span>
                                            <span className="va-detail-value">{detalle.item.es_devolvible ? 'Sí' : 'No'}</span>
                                        </div>
                                        {detalle.item.id_pedido && (
                                            <div className="va-detail-row">
                                                <span className="va-detail-label">Solicitud origen</span>
                                                <span className="va-detail-value">#{detalle.item.id_pedido}</span>
                                            </div>
                                        )}
                                        <div className="va-detail-group">
                                            <span className="va-detail-label">Condición / Observaciones</span>
                                            <div className="va-detail-box">
                                                {detalle.item.condicion || 'Sin observaciones registradas'}
                                            </div>
                                        </div>
                                    </>
                                ) : (
                                    <>
                                        <div className="va-detail-row">
                                            <span className="va-detail-label">Departamento</span>
                                            <span className="va-detail-value">{detalle.item.departamento || '—'}</span>
                                        </div>
                                        {detalle.item.solicitante_nombre && (
                                            <div className="va-detail-row">
                                                <span className="va-detail-label">Solicitante</span>
                                                <span className="va-detail-value">
                                                    {detalle.item.solicitante_nombre}
                                                    {detalle.item.solicitante_correo ? ` (${detalle.item.solicitante_correo})` : ''}
                                                </span>
                                            </div>
                                        )}
                                        <div className="va-detail-row">
                                            <span className="va-detail-label">Cantidad solicitada</span>
                                            <span className="va-detail-value">{detalle.item.cantidad_solicitada ?? 1}</span>
                                        </div>
                                        <div className="va-detail-row">
                                            <span className="va-detail-label">Fecha de solicitud</span>
                                            <span className="va-detail-value">{formatFecha(detalle.item.fecha_solicitud)}</span>
                                        </div>
                                        <div className="va-detail-row">
                                            <span className="va-detail-label">Prioridad</span>
                                            <span className="va-detail-value">{detalle.item.urgente ? 'Urgente' : 'Normal'}</span>
                                        </div>
                                        <div className="va-detail-group">
                                            <span className="va-detail-label">Material solicitado</span>
                                            <div className="va-detail-box">
                                                {detalle.item.descripcion_material || detalle.item.producto || 'Sin descripción'}
                                            </div>
                                        </div>
                                    </>
                                )}
                            </div>

                            <div className="va-modal__footer">
                                {detalle.tipo === 'PEDIDO' && detalle.item.estatus === 'PENDIENTE' && (
                                    <button
                                        type="button"
                                        className="pedidos-btn pedidos-btn--danger"
                                        onClick={() => setPedidoACancelar(detalle.item)}
                                        disabled={actionLoading}
                                    >
                                        Cancelar solicitud
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="pedidos-btn pedidos-btn--reload"
                                    onClick={() => setDetalle(null)}
                                >
                                    Cerrar
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* ── Modal de Confirmación de Cancelación ── */}
                {pedidoACancelar && (
                    <div className="va-modal-overlay" onClick={() => !actionLoading && setPedidoACancelar(null)}>
                        <div className="va-modal va-modal--sm" onClick={(e) => e.stopPropagation()}>
                            <div className="va-modal__header">
                                <h2 className="va-modal__title">Cancelar solicitud #{pedidoACancelar.id_pedido}</h2>
                                <button
                                    type="button"
                                    className="va-modal__close"
                                    onClick={() => setPedidoACancelar(null)}
                                    disabled={actionLoading}
                                    aria-label="Cerrar confirmación"
                                >
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <line x1="18" y1="6" x2="6" y2="18" />
                                        <line x1="6" y1="6" x2="18" y2="18" />
                                    </svg>
                                </button>
                            </div>
                            <div className="va-modal__body">
                                <p className="va-confirm-text">
                                    ¿Seguro que deseas cancelar y eliminar la solicitud de{' '}
                                    <strong>{pedidoACancelar.descripcion_material || 'material'}</strong>{' '}
                                    (cantidad: {pedidoACancelar.cantidad_solicitada ?? 1})? Esta acción no se puede deshacer.
                                </p>
                            </div>
                            <div className="va-modal__footer">
                                <button
                                    type="button"
                                    className="pedidos-btn pedidos-btn--reload"
                                    onClick={() => setPedidoACancelar(null)}
                                    disabled={actionLoading}
                                >
                                    Volver
                                </button>
                                <button
                                    type="button"
                                    className="pedidos-btn pedidos-btn--danger-solid"
                                    onClick={confirmarCancelacionPedido}
                                    disabled={actionLoading}
                                >
                                    {actionLoading ? 'Cancelando…' : 'Sí, cancelar solicitud'}
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </Layout>
    );
}

export default VerAsignaciones;
