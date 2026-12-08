// src/components/Ticket/CrearTicket/CrearTicket.jsx
import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import client from '../../../api/client';
import './CrearTicket.css';

function fechaLocalIso(diasOffset = 0) {
    const d = new Date();
    d.setDate(d.getDate() + diasOffset);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function CrearTicket() {
    const navigate = useNavigate();
    const { usuario } = useAuth();
    const isAdmin = usuario?.rol === 'admin';

    const [departamentos, setDepartamentos] = useState([]);
    const [idDepartamento, setIdDepartamento] = useState('');
    const [miDepartamentoNombre, setMiDepartamentoNombre] = useState(usuario?.departamento || '');
    const [descripcion, setDescripcion] = useState('');
    const [urgente, setUrgente] = useState(false);
    const [fechaLimite, setFechaLimite] = useState(() => fechaLocalIso(3));
    const [loading, setLoading] = useState(false);
    const [loadingDeps, setLoadingDeps] = useState(true);
    const [message, setMessage] = useState({ type: '', text: '' });

    const [usuarioTicket, setUsuarioTicket] = useState(() => (isAdmin ? '' : String(usuario?.id_usuario ?? '')));
    const [usuarios, setUsuarios] = useState([]);
    const [loadingUsers, setLoadingUsers] = useState(false);
    const [isEdited, setIsEdited] = useState(false);
    const [oldFechaLimite, setOldFechaLimite] = useState(fechaLimite);

    const MAX_DESC = 500;

    const showMessage = useCallback((type, text) => {
        setMessage({ type, text });
    }, [])

    useEffect(() => {
        let mounted = true;

        async function init() {
            setLoadingDeps(true);
            try {
                // Cargar lista de departamentos
                const { data: deps } = await client.get('/departamentos');
                if (!mounted) return;
                setDepartamentos(Array.isArray(deps) ? deps : []);


                let depId = usuario?.id_departamento;
                let depNombre = usuario?.departamento;

                // Si falta en la sesión local, consultar /auth/me
                if (!depId || !depNombre) {
                    try {
                        const { data: me } = await client.get('/auth/me');
                        if (me?.id_departamento) depId = me.id_departamento;
                        if (me?.departamento) depNombre = me.departamento;
                    } catch {
                        // Ignorar fallo
                    }
                }

                if (!depNombre && depId && Array.isArray(deps)) {
                    const match = deps.find((d) => String(d.id_departamento) === String(depId));
                    if (match) depNombre = match.nombre;
                }

                if (mounted) {
                    if (depId) setIdDepartamento(String(depId));
                    if (depNombre) setMiDepartamentoNombre(depNombre);
                    if (!isAdmin && usuario?.id_usuario) {
                        setUsuarioTicket(String(usuario.id_usuario));
                    }
                }
            } catch (err) {
                if (mounted) {
                    const status = err.response?.status;
                    const serverError = err.response?.data?.error;
                    const errorText = typeof serverError === 'string' ? serverError : '';
                    let message = 'Error al cargar los departamentos';

                    if (!err.response) {
                        message = 'No se pudo conectar con el servidor. Verifica tu conexión a internet.';
                    } else if (errorText.includes('getaddrinfo')) {
                        message = 'El servidor no pudo conectar con un servicio externo. Inténtalo más tarde.';
                    } else if (errorText) {
                        message = errorText;
                    }
                    if (isAdmin) {
                        message += ` [${status ?? err.code} | ${errorText || err.message}]`;
                    }
                    showMessage('error', message);
                };
            } finally {
                if (mounted) setLoadingDeps(false);
            }
        }

        init();
        return () => {
            mounted = false;
        };
    }, [usuario]);

    const fetchUsuarios = async () => {
        setLoadingUsers(true);
        try {
            const { data } = await client.get('/usuarios');
            setUsuarios(Array.isArray(data) ? data : []);
        } catch (error) {
            const status = error.response?.status;
            const serverError = error.response?.data?.error;
            const errorText = typeof serverError === 'string' ? serverError : '';
            let message = 'Error al cargar los usuarios';
            if (!error.response) {
                message = 'No se pudo conectar con el servidor. Verifica tu conexión a internet.';
            } else if (errorText.includes('getaddrinfo')) {
                message = 'El servidor no pudo conectar con un servicio externo. Inténtalo más tarde.';
            }
            if (isAdmin) {
                message += ` [${status ?? error.code} | ${errorText || error.message}]`;
            }
            showMessage('error', message);
        } finally {
            setLoadingUsers(false);
        }
    }

    useEffect(() => {
        isAdmin ? queueMicrotask(() => fetchUsuarios()) : ''
    }, []);

    const isValid =
        (isAdmin ? (idDepartamento !== '' && usuarioTicket !== '') : (idDepartamento !== '' || miDepartamentoNombre !== '')) &&
        descripcion.trim().length >= 10 &&
        descripcion.length <= MAX_DESC &&
        fechaLimite !== '';

    const handleSubmit = async (e) => {
        e.preventDefault();
        showMessage('', '');
        if (isAdmin && (!idDepartamento || !usuarioTicket)) {
            showMessage('error', 'Selecciona el departamento y el usuario asignado al ticket.');
            return;
        }
        setLoading(true);
        try {
            const depAEnviar = isAdmin
                ? Number(idDepartamento)
                : Number(idDepartamento || usuario?.id_departamento);

            await client.post('/tickets', {
                id_departamento: depAEnviar,
                descripcion: descripcion.trim(),
                id_usuario: isAdmin ? Number(usuarioTicket) : Number(usuario?.id_usuario),
                urgente: Boolean(urgente),
                fecha_limite: fechaLimite,
            });

            showMessage('success', 'Ticket creado exitosamente.');
            setDescripcion('');
            setUrgente(false);
        } catch (err) {
            const status = err.response?.status;
            const serverError = err.response?.data?.error;
            const errorText = typeof serverError === 'string' ? serverError : '';
            let message = 'Error al crear el ticket';

            if (!err.response) {
                message = 'No se pudo conectar con el servidor. Verifica tu conexión a internet.';
            } else if (errorText.includes('getaddrinfo')) {
                message = 'El servidor no pudo conectar con un servicio externo. Inténtalo más tarde.';
            } else if (errorText) {
                message = errorText;
            }
            if (isAdmin) {
                message += ` [${status ?? err.code} | ${errorText || err.message}]`;
            }
            showMessage('error', message);
        } finally {
            setLoading(false);
        }
    };

    const alerta = message.text && (
        <div className={`ticket-alert ticket-alert--${message.type}`} role="alert">
            <div className="complementos-alert__content">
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
            <button type="button" className="ticket-alert__close" aria-label="Cerrar Alerta" onClick={() => setMessage({ type: '', text: '' })}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
            </button>
        </div>
    )

    const listaUsuarios = useMemo(() => {
        const lista = usuarios.filter((u) => {
            if (idDepartamento === '') return true;
            return String(u.id_departamento) === String(idDepartamento);
        }
        );
        return lista


    }, [usuarios, idDepartamento]);

    const handleUsuarioTicket = (value) => {
        if (!value) {
            setUsuarioTicket('');
            return;
        }
        setUsuarioTicket(String(value));
        const usuarioObj = usuarios.find((u) => String(u.id_usuario) === String(value));
        const departamento = departamentos.find((d) => String(d.id_departamento) === String(usuarioObj?.id_departamento));
        if (departamento?.id_departamento) {
            setIdDepartamento(String(departamento.id_departamento));
        }
    };

    const handleDepartamentoChange = (nextDep) => {
        setIdDepartamento(nextDep);
        if (nextDep && usuarioTicket) {
            const selUser = usuarios.find((u) => String(u.id_usuario) === String(usuarioTicket));
            if (selUser && String(selUser.id_departamento) !== String(nextDep)) {
                setUsuarioTicket('');
            }
        }
    };

    const handleDateChange = (e) => {
        if(e){
            setFechaLimite(e.target.value);
            setIsEdited(true);
            setOldFechaLimite(e.target.value);
        }
    }

    const handleUrgenteChange = (checked) => {
        setUrgente(checked);
        
        if(!isEdited && checked){
            setFechaLimite(fechaLocalIso(0));
        }
        if(!checked && !isEdited){
            setFechaLimite(fechaLocalIso(3));
        }

        if(!checked && isEdited){
            setFechaLimite(oldFechaLimite);
        }
        if(checked && isEdited){
            setOldFechaLimite(fechaLimite);
            setFechaLimite(fechaLocalIso(0));
        }
    }

    return (
        <div className="ticket-page">
            <div className="ticket-card">
                {/* ── Header ── */}
                <div className="ticket-header">
                    <div className="ticket-header__icon" aria-hidden="true">
                        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
                            <polyline points="14 2 14 8 20 8" />
                            <line x1="12" y1="18" x2="12" y2="12" />
                            <line x1="9" y1="15" x2="15" y2="15" />
                        </svg>
                    </div>
                    <h1 className="ticket-header__title">Crear Ticket</h1>
                    <p className="ticket-header__subtitle">Solicitud de soporte</p>
                </div>

                {/* ── Alerts ── */}
                {alerta}

                {/* ── Form ── */}
                <form onSubmit={handleSubmit} noValidate>
                    {/* Departamento: Si es administrador puede elegirlo, si no, se fija automáticamente al suyo */}
                    <div className="ticket-field">
                        <label htmlFor="ticket-dep" className="ticket-field__label">
                            {isAdmin ? 'Departamento de Origen' : 'Departamento Asignado'}
                        </label>
                        <div className="ticket-field__wrapper">
                            <span className="ticket-field__icon" aria-hidden="true">
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                                    <polyline points="9 22 9 12 15 12 15 22" />
                                </svg>
                            </span>

                            {isAdmin ? (
                                <>
                                    <select
                                        id="ticket-dep"
                                        className="ticket-field__select"
                                        value={idDepartamento}
                                        onChange={(e) => handleDepartamentoChange(e.target.value)}
                                        disabled={loadingDeps}
                                        required
                                    >
                                        <option value="">
                                            {loadingDeps ? 'Cargando departamentos…' : '-- Selecciona un departamento --'}
                                        </option>
                                        {departamentos.map((dep) => (
                                            <option key={dep.id_departamento} value={dep.id_departamento}>
                                                {dep.nombre} · {dep.empresa}
                                            </option>
                                        ))}
                                    </select>
                                    <span className="ticket-field__arrow" aria-hidden="true">
                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                            <polyline points="6 9 12 15 18 9" />
                                        </svg>
                                    </span>
                                </>
                            ) : (
                                <input
                                    type="text"
                                    className="ticket-field__select"
                                    value={miDepartamentoNombre || (loadingDeps ? 'Cargando departamento…' : 'Sin departamento asignado')}
                                    readOnly
                                    disabled
                                    style={{
                                        cursor: 'not-allowed',
                                        opacity: 0.9,
                                        background: 'rgba(255, 255, 255, 0.04)',
                                        borderColor: 'rgba(255, 255, 255, 0.08)'
                                    }}
                                />
                            )}
                        </div>
                        <span style={{ fontSize: '0.74rem', color: 'rgba(148, 163, 184, 0.7)', marginTop: '4px', display: 'block' }}>
                            {isAdmin
                                ? ''
                                : 'Tu ticket se asociará automáticamente al departamento de tu cuenta.'}
                        </span>
                    </div>

                    {isAdmin && (
                        <div className="ticket-field">
                            <label htmlFor="ticket-user" className="ticket-field__label">
                                Asignar ticket a usuario
                            </label>
                            <div className="ticket-field__wrapper">
                                <span className="ticket-field__icon" aria-hidden="true">
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                                        <g id="SVGRepo_iconCarrier">
                                            <path d="M5 21C5 17.134 8.13401 14 12 14C15.866 14 19 17.134 19 21M16 7C16 9.20914 14.2091 11 12 11C9.79086 11 8 9.20914 8 7C8 4.79086 9.79086 3 12 3C14.2091 3 16 4.79086 16 7Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                                        </g>
                                    </svg>
                                </span>

                                <select
                                    id="ticket-user"
                                    className="ticket-field__select"
                                    value={usuarioTicket}
                                    onChange={(e) => handleUsuarioTicket(e.target.value)}
                                    disabled={loadingUsers}
                                    required
                                >
                                    <option value="">
                                        {loadingUsers ? 'Cargando usuarios…' : '-- Selecciona un usuario --'}
                                    </option>

                                    {listaUsuarios.map((u) => (
                                        <option key={u.id_usuario} value={u.id_usuario}>
                                            {u.nombre}  {idDepartamento === '' ? `· ${u.departamento_nombre} · ${u.empresa_nombre}` : ''}
                                        </option>
                                    ))}
                                </select>
                                <span className="ticket-field__arrow" aria-hidden="true">
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <polyline points="6 9 12 15 18 9" />
                                    </svg>
                                </span>
                            </div>
                        </div>
                    )}


                    {/* Descripción del problema */}
                    <div className="ticket-field">
                        <label htmlFor="ticket-desc" className="ticket-field__label">
                            Descripción del problema
                        </label>
                        <div className="ticket-field__wrapper">
                            <span className="ticket-field__icon" style={{ alignSelf: 'flex-start', marginTop: '14px' }} aria-hidden="true">
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <line x1="17" y1="10" x2="3" y2="10" />
                                    <line x1="21" y1="6" x2="3" y2="6" />
                                    <line x1="21" y1="14" x2="3" y2="14" />
                                    <line x1="17" y1="18" x2="3" y2="18" />
                                </svg>
                            </span>
                            <textarea
                                id="ticket-desc"
                                className={`ticket-field__textarea ${descripcion.length < 10 ? 'ticket-field__textarea--invalid' : 'ticket-field__textarea--valid'}`}
                                value={descripcion}
                                onChange={(e) => {
                                    if (e.target.value.length <= MAX_DESC) {
                                        setDescripcion(e.target.value);
                                    }
                                }}
                                placeholder="Describe detalladamente el problema o la solicitud (mínimo 10 caracteres)…"
                                required
                            />
                        </div>
                        <div className="ticket-field__counter">
                            {descripcion.length} / {MAX_DESC}
                        </div>
                    </div>

                    <div className="ticket-field">
                        <label htmlFor="ticket-fecha-limite" className="ticket-field__label">
                            Fecha límite de solución
                        </label>
                        <input
                            id="ticket-fecha-limite"
                            type="date"
                            className="ticket-field__select"
                            value={fechaLimite}
                            min={fechaLocalIso(0)}
                            onChange={(e) => handleDateChange(e)}
                            required
                        />
                        <span style={{ fontSize: '0.74rem', color: 'rgba(148, 163, 184, 0.7)', marginTop: '4px', display: 'block' }}>
                            El ticket se marcará como vencido si no se soluciona antes de esta fecha.
                        </span>
                    </div>

                    {/* ── Botón / Selector de Urgente ── */}
                    <div className="ticket-field-urgente">
                        <label className="ticket-urgente-toggle">
                            <input
                                type="checkbox"
                                checked={urgente}
                                onChange={(e) => handleUrgenteChange(e.target.checked)}
                                className="ticket-urgente-checkbox"
                            />
                            <div className={`ticket-urgente-btn ${urgente ? 'ticket-urgente-btn--active' : ''}`}>
                                <div className="ticket-urgente-icon">
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                                    </svg>
                                </div>
                                <div className="ticket-urgente-texts">
                                    <span className="ticket-urgente-title">Prioridad Urgente</span>
                                    <span className="ticket-urgente-desc">
                                        {urgente
                                            ? 'Atención inmediata requerida'
                                            : 'Marcar el ticket como urgente para que sea atendido con prioridad'}
                                    </span>
                                </div>
                                <div className={`ticket-urgente-badge ${urgente ? 'ticket-urgente-badge--active' : ''}`}>
                                    {urgente ? 'URGENTE' : 'NORMAL'}
                                </div>
                            </div>
                        </label>
                    </div>

                    {/* Actions */}
                    <div className="ticket-actions">
                        <button
                            type="button"
                            className="ticket-btn ticket-btn--secondary"
                            onClick={() => navigate(-1)}
                            disabled={loading}
                        >
                            <span className="ticket-btn__content">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <line x1="19" y1="12" x2="5" y2="12" />
                                    <polyline points="12 19 5 12 12 5" />
                                </svg>
                                Volver
                            </span>
                        </button>
                        <button
                            type="submit"
                            className="ticket-btn ticket-btn--primary"
                            disabled={!isValid || loading}
                        >
                            <span className="ticket-btn__content">
                                {loading && <span className="ticket-spinner" aria-hidden="true" />}
                                {loading ? 'Enviando…' : 'Crear Ticket'}
                            </span>
                        </button>
                    </div>
                </form>
            </div >
        </div >
    );
}

export default CrearTicket;