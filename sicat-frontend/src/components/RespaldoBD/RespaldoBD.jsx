import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import client from '../../api/client';
import Layout from '../layout/Layout';
import './RespaldoBD.css';

const COMANDO_RESTAURACION = 'psql "TU_DATABASE_URL" -v ON_ERROR_STOP=1 -f sicat_respaldo.sql';

function RespaldoBD() {
  const [resumen, setResumen] = useState(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [soloEstructura, setSoloEstructura] = useState(false);
  const [incluirSesiones, setIncluirSesiones] = useState(false);
  const [incluirPush, setIncluirPush] = useState(false);
  const [search, setSearch] = useState('');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });
  const copyTimerRef = useRef(null);

  const showMessage = useCallback((type, text) => {
    setMessage({ type, text });
  }, []);

  const fetchResumen = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/respaldos/resumen');
      setResumen(data);
    } catch (err) {
      showMessage(
        'error',
        err.response?.data?.error || 'No se pudo obtener el estado de la base de datos.'
      );
    } finally {
      setLoading(false);
    }
  }, [showMessage]);

  useEffect(() => {
    queueMicrotask(() => {
      void fetchResumen();
    });
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, [fetchResumen]);

  const tablasFiltradas = useMemo(() => {
    const lista = resumen?.tablas || [];
    const q = search.trim().toLowerCase();
    if (!q) return lista;
    return lista.filter((t) => String(t.tabla || '').toLowerCase().includes(q));
  }, [resumen, search]);

  const handleDescargar = async () => {
    setDownloading(true);
    showMessage('', '');
    try {
      const res = await client.get('/respaldos/descargar', {
        params: {
          solo_estructura: soloEstructura,
          incluir_sesiones: soloEstructura ? false : incluirSesiones,
          incluir_push: soloEstructura ? false : incluirPush,
        },
        responseType: 'blob',
      });

      const disposition = res.headers?.['content-disposition'] || '';
      const match = disposition.match(/filename="?([^";\n]+)"?/i);
      const filename = match?.[1] || `sicat_respaldo_${new Date().toISOString().slice(0, 10)}.sql`;

      const blob = new Blob([res.data], { type: 'application/sql;charset=utf-8' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);

      showMessage('success', `Respaldo "${filename}" generado y descargado correctamente.`);
    } catch (err) {
      let msg = 'No se pudo descargar el respaldo SQL.';
      if (err.response?.data instanceof Blob) {
        try {
          const text = await err.response.data.text();
          const parsed = JSON.parse(text);
          if (parsed?.error) msg = parsed.error;
        } catch {
          // Mantener mensaje por defecto si no es JSON
        }
      } else if (err.response?.data?.error) {
        msg = err.response.data.error;
      }
      showMessage('error', msg);
    } finally {
      setDownloading(false);
    }
  };

  const handleCopyCommand = async () => {
    try {
      await navigator.clipboard.writeText(COMANDO_RESTAURACION);
      setCopiedCmd(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      showMessage('error', 'No se pudo copiar el comando al portapapeles.');
    }
  };

  return (
    <Layout>
      <div className="rbd-container">
        <header className="rbd-header">
          <div>
            <h1 className="rbd-header__title">
              <span className="rbd-header__icon-box" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <ellipse cx="12" cy="5" rx="9" ry="3" />
                  <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
                  <path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3" />
                </svg>
              </span>
              Respaldo de Base de Datos
            </h1>
            <p className="rbd-header__subtitle">
              {resumen?.pg_version
                ? `PostgreSQL ${resumen.pg_version} · Esquema public (CFDI 4.0 / REP 2.0 y Push)`
                : 'Esquema public (CFDI 4.0 / REP 2.0 y Push)'}
            </p>
          </div>

          <div className="rbd-header__actions">
            <button
              type="button"
              className="rbd-btn rbd-btn--secondary"
              onClick={() => void fetchResumen()}
              disabled={loading || downloading}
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
                className={loading ? 'rbd-spin' : ''}
              >
                <polyline points="23 4 23 10 17 10" />
                <polyline points="1 20 1 14 7 14" />
                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
              </svg>
              <span>Actualizar</span>
            </button>

            <button
              type="button"
              className="rbd-btn rbd-btn--primary"
              onClick={handleDescargar}
              disabled={downloading || loading}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span>{downloading ? 'Generando SQL…' : 'Descargar respaldo (.sql)'}</span>
            </button>
          </div>
        </header>

        {message.text && (
          <div className={`rbd-alert rbd-alert--${message.type}`} role="alert">
            <div className="rbd-alert__content">
              {message.type === 'error' ? (
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="15" y1="9" x2="9" y2="15" />
                  <line x1="9" y1="9" x2="15" y2="15" />
                </svg>
              ) : (
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                  <polyline points="22 4 12 14.01 9 11.01" />
                </svg>
              )}
              <span>{message.text}</span>
            </div>
            <button
              type="button"
              className="rbd-alert__close"
              aria-label="Cerrar alerta"
              onClick={() => showMessage('', '')}
            >
              ✕
            </button>
          </div>
        )}
        <section className="rbd-kpis" aria-label="Resumen de la base de datos">
          <div className="rbd-kpi">
            <div className="rbd-kpi__icon-box rbd-kpi__icon-box--cyan" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <ellipse cx="12" cy="5" rx="9" ry="3" />
                <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
              </svg>
            </div>
            <div className="rbd-kpi__content">
              <div className="rbd-kpi__label">Tamaño public</div>
              <div className="rbd-kpi__value">{loading ? '…' : (resumen?.tamano_public || '—')}</div>
              <div className="rbd-kpi__hint">BD total: {resumen?.tamano_bd || '—'}</div>
            </div>
          </div>

          <div className="rbd-kpi">
            <div className="rbd-kpi__icon-box rbd-kpi__icon-box--blue" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <path d="M3 9h18M9 21V9" />
              </svg>
            </div>
            <div className="rbd-kpi__content">
              <div className="rbd-kpi__label">Tablas</div>
              <div className="rbd-kpi__value">{loading ? '…' : (resumen?.total_tablas ?? 0)}</div>
              <div className="rbd-kpi__hint">Esquema public</div>
            </div>
          </div>

          <div className="rbd-kpi">
            <div className="rbd-kpi__icon-box rbd-kpi__icon-box--emerald" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="8" y1="6" x2="21" y2="6" />
                <line x1="8" y1="12" x2="21" y2="12" />
                <line x1="8" y1="18" x2="21" y2="18" />
                <line x1="3" y1="6" x2="3.01" y2="6" />
                <line x1="3" y1="12" x2="3.01" y2="12" />
                <line x1="3" y1="18" x2="3.01" y2="18" />
              </svg>
            </div>
            <div className="rbd-kpi__content">
              <div className="rbd-kpi__label">Registros</div>
              <div className="rbd-kpi__value">
                {loading ? '…' : (resumen?.total_registros ?? 0).toLocaleString('es-MX')}
              </div>
              <div className="rbd-kpi__hint">Total en public</div>
            </div>
          </div>

          <div className="rbd-kpi">
            <div className="rbd-kpi__icon-box rbd-kpi__icon-box--amber" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="16 18 22 12 16 6" />
                <polyline points="8 6 2 12 8 18" />
              </svg>
            </div>
            <div className="rbd-kpi__content">
              <div className="rbd-kpi__label">Objetos SQL</div>
              <div className="rbd-kpi__value">
                {loading
                  ? '…'
                  : `${resumen?.total_enums ?? 0} / ${resumen?.total_indices ?? 0} / ${resumen?.total_fks ?? 0}`}
              </div>
              <div className="rbd-kpi__hint">
                ENUMs · Índices · FKs · {resumen?.total_secuencias ?? 0} seq
                {(resumen?.total_triggers || resumen?.total_funciones)
                  ? ` · ${resumen?.total_triggers ?? 0} tg / ${resumen?.total_funciones ?? 0} fn`
                  : ''}
              </div>
            </div>
          </div>
        </section>

        {/* ── Barra de controles y opciones ── */}
        <div className="rbd-controls">
          <div className="rbd-search">
            <span className="rbd-search__icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </span>
            <input
              type="text"
              className="rbd-search__input"
              placeholder="Buscar tabla..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Buscar tabla"
            />
            {search && (
              <button
                type="button"
                className="rbd-search__clear"
                onClick={() => setSearch('')}
                aria-label="Limpiar búsqueda"
              >
                ×
              </button>
            )}
          </div>

          <div className="rbd-toggles">
            <label className="rbd-switch">
              <input
                type="checkbox"
                checked={soloEstructura}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setSoloEstructura(checked);
                  if (checked) {
                    setIncluirSesiones(false);
                    setIncluirPush(false);
                  }
                }}
                disabled={downloading}
              />
              <span className="rbd-switch__track" aria-hidden="true" />
              <span className="rbd-switch__label">Solo estructura (sin datos)</span>
            </label>

            <label className={`rbd-switch ${soloEstructura ? 'rbd-switch--disabled' : ''}`}>
              <input
                type="checkbox"
                checked={incluirSesiones}
                onChange={(e) => setIncluirSesiones(e.target.checked)}
                disabled={downloading || soloEstructura}
              />
              <span className="rbd-switch__track" aria-hidden="true" />
              <span className="rbd-switch__label">Incluir sesiones activas</span>
            </label>

            <label className={`rbd-switch ${soloEstructura ? 'rbd-switch--disabled' : ''}`}>
              <input
                type="checkbox"
                checked={incluirPush}
                onChange={(e) => setIncluirPush(e.target.checked)}
                disabled={downloading || soloEstructura}
              />
              <span className="rbd-switch__track" aria-hidden="true" />
              <span className="rbd-switch__label">Incluir tokens push (dispositivos_push)</span>
            </label>
          </div>
        </div>

        <section className="rbd-notes-bar" aria-label="Notas operativas">
          <div className="rbd-note-card">
            <h2 className="rbd-note-card__title">Contraseñas y Tokens</h2>
            <p className="rbd-note-card__text">
              El respaldo completo incluye datos operativos y hashes bcrypt; sesiones y tokens push FCM se omiten por defecto salvo que los habilites.
            </p>
          </div>

          <div className="rbd-note-card">
            <h2 className="rbd-note-card__title">Supabase Storage</h2>
            <p className="rbd-note-card__text">
              Los PDF y XML de facturas CFDI y complementos de pago (REP 2.0) viven en el bucket de Storage (PostgreSQL solo guarda sus rutas).
            </p>
          </div>

          <div className="rbd-note-card">
            <div className="rbd-note-card__head">
              <h2 className="rbd-note-card__title">Restauración</h2>
              <button
                type="button"
                className="rbd-copy-btn"
                onClick={() => void handleCopyCommand()}
              >
                {copiedCmd ? 'Copiado' : 'Copiar'}
              </button>
            </div>
            <pre className="rbd-code">{COMANDO_RESTAURACION}</pre>
          </div>
        </section>
        <section className="rbd-table-wrap">
          <div className="rbd-table-meta">
            <span>
              {loading
                ? 'Consultando esquema…'
                : `${tablasFiltradas.length} de ${(resumen?.tablas || []).length} tabla(s)`}
            </span>
            {resumen?.generado_en && (
              <span>Consultado: {new Date(resumen.generado_en).toLocaleString('es-MX')}</span>
            )}
          </div>

          {loading ? (
            <div className="rbd-loading">
              <div className="rbd-spinner" />
              <span>Consultando tablas…</span>
            </div>
          ) : tablasFiltradas.length === 0 ? (
            <div className="rbd-empty">No se encontraron tablas que coincidan con &quot;{search}&quot;.</div>
          ) : (
            <div className="rbd-table-scroll">
              <table className="rbd-table">
                <thead>
                  <tr>
                    <th>Tabla</th>
                    <th>Registros</th>
                    <th>Tamaño</th>
                    <th>Estado en respaldo</th>
                  </tr>
                </thead>
                <tbody>
                  {tablasFiltradas.map((t) => {
                    const clave = t.clave_exclusion || (t.tabla === 'sesiones' ? 'sesiones' : null);
                    let incluyeDatos = !soloEstructura;
                    if (incluyeDatos) {
                      if (clave === 'sesiones') incluyeDatos = incluirSesiones;
                      else if (clave === 'push') incluyeDatos = incluirPush;
                      else if (t.excluye_datos_por_defecto) incluyeDatos = false;
                    }
                    const etiquetaSoloEst =
                      clave === 'sesiones'
                        ? 'Solo estructura (sesiones)'
                        : clave === 'push'
                          ? 'Solo estructura (tokens push)'
                          : 'Solo estructura';
                    return (
                      <tr key={t.tabla}>
                        <td className="rbd-mono">{t.tabla}</td>
                        <td>{Number(t.registros || 0).toLocaleString('es-MX')}</td>
                        <td>{t.tamano}</td>
                        <td>
                          <span className={`rbd-badge ${incluyeDatos ? 'rbd-badge--ok' : 'rbd-badge--muted'}`}>
                            {incluyeDatos ? 'Incluido' : etiquetaSoloEst}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>  
      </div>
    </Layout>
  );
}

export default RespaldoBD;
