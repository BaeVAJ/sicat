import { useState, useEffect, useMemo } from 'react';
import client from '../../api/client';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getInitials(name) {
    if (!name) return 'U';
    const parts = name.trim().split(/\s+/);
    return parts.length >= 2 ? (parts[0][0] + parts[1][0]).toUpperCase() : name.slice(0, 2).toUpperCase();
}

export default function NotificacionesModal({ onClose, usuarios, departamentoMap }) {
    const [loading, setLoading] = useState(true);
    const [activeTab, setActiveTab] = useState('USUARIOS');
    const [search, setSearch] = useState('');

    const [usuariosIds, setUsuariosIds] = useState(() => new Set());
    const [externos, setExternos] = useState([]);
    const [emailConfigurado, setEmailConfigurado] = useState(true);

    const [busyUsuarios, setBusyUsuarios] = useState(() => new Set());
    const [busyExternos, setBusyExternos] = useState(() => new Set());
    const [addingExterno, setAddingExterno] = useState(false);

    const [nuevoCorreo, setNuevoCorreo] = useState('');
    const [nuevoNombre, setNuevoNombre] = useState('');
    const [modalError, setModalError] = useState('');

    useEffect(() => {
        let cancelled = false;

        client.get('/notificaciones')
            .then(({ data }) => {
                if (cancelled) return;
                const ids = Array.isArray(data?.usuarios_ids)
                    ? data.usuarios_ids.map((id) => Number(id))
                    : [];
                setUsuariosIds(new Set(ids));
                setExternos(Array.isArray(data?.externos) ? data.externos : []);
                setEmailConfigurado(Boolean(data?.email_configurado));
            })
            .catch((err) => {
                if (cancelled) return;
                setModalError(
                    String(err.response?.data?.error || 'No se pudo cargar la configuración de notificaciones.')
                );
            })
            .finally(() => {
                if (!cancelled) {
                    setLoading(false);
                }
            });

        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                onClose();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onClose]);

    const usuariosFiltrados = useMemo(() => {
        const q = search.trim().toLowerCase();
        const lista = usuarios.filter((u) => {
            if (!q) return true;
            const depto = u.departamento_nombre || departamentoMap[u.id_departamento]?.nombre || '';
            return (
                (u.nombre || '').toLowerCase().includes(q) ||
                (u.correo || '').toLowerCase().includes(q) ||
                (u.rol || '').toLowerCase().includes(q) ||
                depto.toLowerCase().includes(q)
            );
        });

        return [...lista].sort((a, b) => {
            const aActivo = usuariosIds.has(Number(a.id_usuario));
            const bActivo = usuariosIds.has(Number(b.id_usuario));
            if (aActivo !== bActivo) return aActivo ? -1 : 1;
            return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
        });
    }, [usuarios, search, departamentoMap, usuariosIds]);

    const totalSuscritos = usuariosIds.size + externos.length;

    const handleToggleUsuario = async (user) => {
        const userId = Number(user.id_usuario);
        if (busyUsuarios.has(userId)) return;

        const siguienteEstado = !usuariosIds.has(userId);
        setModalError('');
        setBusyUsuarios((prev) => {
            const next = new Set(prev);
            next.add(userId);
            return next;
        });

        try {
            await client.put(`/notificaciones/usuarios/${userId}`, { activo: siguienteEstado });
            setUsuariosIds((prev) => {
                const next = new Set(prev);
                if (siguienteEstado) next.add(userId);
                else next.delete(userId);
                return next;
            });
        } catch (err) {
            setModalError(
                String(err.response?.data?.error || 'No se pudo actualizar el estado del usuario.')
            );
        } finally {
            setBusyUsuarios((prev) => {
                const next = new Set(prev);
                next.delete(userId);
                return next;
            });
        }
    };

    const handleAgregarExterno = async (e) => {
        e.preventDefault();
        setModalError('');

        const correoLimpio = nuevoCorreo.trim().toLowerCase();
        if (!correoLimpio) {
            setModalError('Ingresa un correo electrónico.');
            return;
        }
        if (correoLimpio.length > 254 || !EMAIL_REGEX.test(correoLimpio)) {
            setModalError('Ingresa un correo electrónico válido.');
            return;
        }

        const nombreLimpio = nuevoNombre.trim();
        if (nombreLimpio.length > 120) {
            setModalError('El nombre o etiqueta no puede exceder 120 caracteres.');
            return;
        }

        setAddingExterno(true);
        try {
            const { data } = await client.post('/notificaciones/externos', {
                correo: correoLimpio,
                nombre: nombreLimpio || null,
            });
            setExternos((prev) => [data, ...prev]);
            setNuevoCorreo('');
            setNuevoNombre('');
        } catch (err) {
            setModalError(
                String(err.response?.data?.error || 'No se pudo registrar el correo externo.')
            );
        } finally {
            setAddingExterno(false);
        }
    };

    const handleEliminarExterno = async (ext) => {
        const idNotif = Number(ext.id_notificacion);
        if (busyExternos.has(idNotif)) return;

        setModalError('');
        setBusyExternos((prev) => {
            const next = new Set(prev);
            next.add(idNotif);
            return next;
        });

        try {
            await client.delete(`/notificaciones/externos/${idNotif}`);
            setExternos((prev) => prev.filter((item) => Number(item.id_notificacion) !== idNotif));
        } catch (err) {
            setModalError(
                String(err.response?.data?.error || 'No se pudo quitar el correo externo.')
            );
        } finally {
            setBusyExternos((prev) => {
                const next = new Set(prev);
                next.delete(idNotif);
                return next;
            });
        }
    };

    return (
        <div className="usr-modal-bg" onClick={onClose}>
            <div className="usr-modal usr-modal--lg" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="usr-notif-title">
                <div className="usr-modal__head">
                    <div className="usr-modal__head-icon">
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                            <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                        </svg>
                    </div>
                    <div className="usr-notif-head-text">
                        <div className="usr-notif-head-row">
                            <h2 id="usr-notif-title" className="usr-modal__title">Notificaciones de Tickets</h2>
                            <span className="usr-notif-count-pill">
                                {totalSuscritos} {totalSuscritos === 1 ? 'destinatario' : 'destinatarios'}
                            </span>
                        </div>
                        <p className="usr-modal__sub">
                            Selecciona qué usuarios y correos externos recibirán un aviso automático al registrarse un nuevo ticket.
                        </p>
                    </div>
                    <button type="button" className="usr-modal__close" onClick={onClose} aria-label="Cerrar modal">×</button>
                </div>

                <div className="usr-notif-body">
                    {!loading && !emailConfigurado && (
                        <div className="usr-notif-banner" role="status">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                                <line x1="12" y1="9" x2="12" y2="13" />
                                <line x1="12" y1="17" x2="12.01" y2="17" />
                            </svg>
                            <span>
                                El envío automático está pendiente de configurar en el servidor: define las variables{' '}
                                <code>GAS_WEBHOOK_URL</code> y <code>GAS_WEBHOOK_SECRET</code>.
                            </span>
                        </div>
                    )}

                    {modalError && (
                        <div className="usr-form__alert" role="alert">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <circle cx="12" cy="12" r="10" />
                                <line x1="12" y1="8" x2="12" y2="12" />
                                <line x1="12" y1="16" x2="12.01" y2="16" />
                            </svg>
                            <span>{modalError}</span>
                        </div>
                    )}

                    <div className="usr-notif-tabs" role="tablist">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={activeTab === 'USUARIOS'}
                            className={`usr-notif-tab ${activeTab === 'USUARIOS' ? 'active' : ''}`}
                            onClick={() => setActiveTab('USUARIOS')}
                        >
                            <span>Usuarios del sistema</span>
                            <span className="usr-notif-tab__badge">{usuariosIds.size}</span>
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={activeTab === 'EXTERNOS'}
                            className={`usr-notif-tab ${activeTab === 'EXTERNOS' ? 'active' : ''}`}
                            onClick={() => setActiveTab('EXTERNOS')}
                        >
                            <span>Correos externos</span>
                            <span className="usr-notif-tab__badge">{externos.length}</span>
                        </button>
                    </div>

                    {loading ? (
                        <div className="usr-notif-loading">
                            <div className="usr-spin-dot"></div>
                            <span>Cargando destinatarios...</span>
                        </div>
                    ) : activeTab === 'USUARIOS' ? (
                        <div className="usr-notif-panel">
                            <div className="usr-search usr-notif-search">
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="usr-search__icon">
                                    <circle cx="11" cy="11" r="8" />
                                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                                </svg>
                                <input
                                    type="text"
                                    placeholder="Buscar usuario por nombre, correo o departamento..."
                                    value={search}
                                    onChange={(e) => setSearch(e.target.value)}
                                    className="usr-search__input"
                                />
                                {search && (
                                    <button type="button" className="usr-search__clear" onClick={() => setSearch('')}>×</button>
                                )}
                            </div>

                            {usuariosFiltrados.length === 0 ? (
                                <div className="usr-notif-empty">
                                    No se encontraron usuarios que coincidan con la búsqueda.
                                </div>
                            ) : (
                                <div className="usr-notif-list">
                                    {usuariosFiltrados.map((u) => {
                                        const userId = Number(u.id_usuario);
                                        const activo = usuariosIds.has(userId);
                                        const busy = busyUsuarios.has(userId);
                                        const depto = u.departamento_nombre || departamentoMap[u.id_departamento]?.nombre || 'Sin departamento';
                                        const estatus = u.estatus_empleado || 'activo';
                                        const noActivo = estatus !== 'activo';

                                        return (
                                            <div key={userId} className={`usr-notif-item ${activo ? 'is-active' : ''}`}>
                                                <div className={`usr-avatar usr-avatar--${u.rol || 'usuario'}`}>
                                                    {getInitials(u.nombre)}
                                                </div>
                                                <div className="usr-notif-item__info">
                                                    <div className="usr-notif-item__top">
                                                        <span className="usr-notif-item__name">{u.nombre}</span>
                                                        {noActivo && (
                                                            <span className={`usr-notif-status-tag usr-notif-status-tag--${estatus}`}>
                                                                {estatus} (pausado)
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="usr-notif-item__meta">
                                                        <span>{u.correo}</span>
                                                        <span>•</span>
                                                        <span>{depto}</span>
                                                    </div>
                                                </div>
                                                <label
                                                    className={`usr-switch ${busy ? 'is-busy' : ''}`}
                                                    title={activo ? 'Quitar de notificaciones' : 'Agregar a notificaciones'}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={activo}
                                                        disabled={busy}
                                                        onChange={() => void handleToggleUsuario(u)}
                                                        aria-label={`Notificar a ${u.nombre}`}
                                                    />
                                                    <span className="usr-switch__slider" />
                                                </label>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="usr-notif-panel">
                            <form className="usr-notif-ext-form" onSubmit={handleAgregarExterno}>
                                <input
                                    type="email"
                                    placeholder="correo-externo@ejemplo.com *"
                                    value={nuevoCorreo}
                                    onChange={(e) => setNuevoCorreo(e.target.value)}
                                    disabled={addingExterno}
                                    required
                                />
                                <input
                                    type="text"
                                    placeholder="Etiqueta / Nombre (opcional)"
                                    value={nuevoNombre}
                                    onChange={(e) => setNuevoNombre(e.target.value)}
                                    disabled={addingExterno}
                                    maxLength={120}
                                />
                                <button type="submit" className="usr-btn usr-btn--primary" disabled={addingExterno}>
                                    {addingExterno ? (
                                        <><div className="usr-spin-dot"></div><span>Agregando...</span></>
                                    ) : (
                                        <span>Agregar</span>
                                    )}
                                </button>
                            </form>

                            {externos.length === 0 ? (
                                <div className="usr-notif-empty">
                                    Aún no hay correos externos agregados. Usa el formulario superior para incluir uno.
                                </div>
                            ) : (
                                <div className="usr-notif-list">
                                    {externos.map((ext) => {
                                        const idNotif = Number(ext.id_notificacion);
                                        const busy = busyExternos.has(idNotif);
                                        return (
                                            <div key={idNotif} className="usr-notif-item is-active">
                                                <div className="usr-notif-ext-avatar" aria-hidden="true">
                                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                        <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
                                                        <polyline points="22,6 12,13 2,6" />
                                                    </svg>
                                                </div>
                                                <div className="usr-notif-item__info">
                                                    <div className="usr-notif-item__top">
                                                        <span className="usr-notif-item__name">
                                                            {ext.nombre || ext.correo}
                                                        </span>
                                                        <span className="usr-notif-ext-tag">Externo</span>
                                                    </div>
                                                    {ext.nombre && (
                                                        <div className="usr-notif-item__meta">
                                                            <span>{ext.correo}</span>
                                                        </div>
                                                    )}
                                                </div>
                                                <label
                                                    className={`usr-switch ${busy ? 'is-busy' : ''}`}
                                                    title="Desactivar para quitar de notificaciones"
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked
                                                        disabled={busy}
                                                        onChange={() => void handleEliminarExterno(ext)}
                                                        aria-label={`Quitar correo externo ${ext.correo}`}
                                                    />
                                                    <span className="usr-switch__slider" />
                                                </label>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                <div className="usr-notif-footer">
                    <button type="button" className="usr-btn usr-btn--secondary" onClick={onClose}>
                        Cerrar
                    </button>
                </div>
            </div>
        </div>
    );
}
