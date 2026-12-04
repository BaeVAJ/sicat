import { useState } from 'react';
import {
  Alert, CopyButton, DetailCard, Field, FileDropzone, Icon, Modal, SplitRow,
} from './FacturasUi';
import { hoyIso, mostrarFechaCorta, validarArchivo } from './facturasUtils';
import { parseCfdiRepXml } from './cfdiXmlParser';
import { badgeEstadoFactura, formatoMonedaDivisa } from './facturasHelpers';

const HINT_SUBTITLE = { fontSize: '0.78rem', color: '#94a3b8' };
const MONO_UUID = { fontFamily: "'JetBrains Mono', monospace", fontSize: '0.84rem', color: '#a7f3d0', wordBreak: 'break-all' };
const VALOR_TEXT = { fontWeight: 600, color: '#f1f5f9', marginTop: '3px' };
const SUB_TEXT = { fontSize: '0.76rem', color: '#94a3b8', marginTop: '2px' };

const MOTIVOS_SAT_HINT = {
  '01': 'Se emitirá primero el nuevo CFDI correcto y aquí indicas su UUID sustituto.',
  '02': 'Errores en concepto, RFC o importe sin necesidad de relacionar con otro folio.',
  '03': 'La operación comercial nunca se concretó o fue rechazada antes de entrega.',
  '04': 'Factura global al público general sustituida por CFDI nominativo al cliente.',
};

const MOTIVOS_SAT_LABEL = {
  '01': '01 — Con relación a CFDI sustituto',
  '02': '02 — Errores sin relación',
  '03': '03 — Operación no realizada',
  '04': '04 — Nominativa en factura global',
};

export function TimbrarRepModal({ complemento, busy, error, onClearError, onClose, onSubmit, onError }) {
  const [uuidComplemento, setUuidComplemento] = useState('');
  const [folio, setFolio] = useState(complemento.folio || '');
  const [fechaEmision, setFechaEmision] = useState(hoyIso());
  const [archivoPdf, setArchivoPdf] = useState(null);
  const [archivoXml, setArchivoXml] = useState(null);
  const [notice, setNotice] = useState('');

  const seleccionarXml = async (file) => {
    if (!file) return;
    const err = validarArchivo(file, 'xml');
    if (err) return onError(err);
    setArchivoXml(file);
    onError('');
    try {
      const rep = parseCfdiRepXml(await file.text());
      if (rep.tipoComprobante && rep.tipoComprobante !== 'P') {
        return onError(`El XML cargado es tipo "${rep.tipoComprobante}", no un Complemento de Pago ("P").`);
      }
      if (rep.uuidComplemento) setUuidComplemento(rep.uuidComplemento);
      if (rep.folio) setFolio(rep.folio);
      if (rep.fechaEmision) setFechaEmision(rep.fechaEmision);
      setNotice('Datos del XML REP 2.0 extraídos correctamente.');
    } catch {
      setNotice('XML adjuntado; verifica o captura el UUID del REP.');
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!uuidComplemento.trim()) return onError('El UUID del REP timbrado es obligatorio');
    const fd = new FormData();
    fd.append('uuid_complemento', uuidComplemento.trim());
    if (folio.trim()) fd.append('folio', folio.trim());
    if (fechaEmision) fd.append('fecha_emision', fechaEmision);
    if (archivoPdf) fd.append('archivo_pdf', archivoPdf);
    if (archivoXml) fd.append('archivo_xml', archivoXml);
    onSubmit(fd);
  };

  return (
    <Modal
      title={`Adjuntar REP Timbrado — Pago #${complemento.id_complemento}`}
      subtitle={<span style={HINT_SUBTITLE}>Fecha límite legal SAT: {String(complemento.fecha_limite_rep).slice(0, 10)}</span>}
      maxWidth="560px"
      busy={busy}
      svgClose
      onClose={onClose}
      footer={
        <>
          <button type="button" className="facturas-btn facturas-btn--secondary" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" form="timbrar-rep-form" className="facturas-btn facturas-btn--primary" disabled={busy}>
            {busy ? 'Guardando...' : 'Marcar como TIMBRADO'}
          </button>
        </>
      }
    >
      <form id="timbrar-rep-form" onSubmit={handleSubmit} className="facturas-modal__form">
        {error && <Alert type="error" onClose={onClearError}>{error}</Alert>}

        {notice && (
          <div className="facturas-xml-notice">
            <Icon name="alertOk" size={16} round />
            <span>{notice}</span>
          </div>
        )}

        <section className="facturas-form-section">
          <h3 className="facturas-form-section__title">Comprobantes REP 2.0</h3>
          <div className="facturas-grid-2" style={{ gap: '0.75rem' }}>
            <FileDropzone
              kind="xml"
              file={archivoXml}
              emptyTitle="XML del REP recibido"
              idleText="Autocompleta UUID y folio"
              readyText="listo"
              onSelect={seleccionarXml}
              onRemove={() => { setArchivoXml(null); setNotice(''); }}
            />
            <FileDropzone
              kind="pdf"
              file={archivoPdf}
              emptyTitle="PDF del REP"
              idleText="Opcional"
              readyText="listo"
              onSelect={(file) => {
                const err = validarArchivo(file, 'pdf');
                if (err) return onError(err);
                setArchivoPdf(file);
              }}
              onRemove={() => setArchivoPdf(null)}
            />
          </div>
        </section>

        <section className="facturas-form-section">
          <h3 className="facturas-form-section__title">Datos de Timbrado</h3>
          <Field label="UUID Fiscal del REP" htmlFor="pct-uuid" required>
            <input
              id="pct-uuid"
              className="facturas-input"
              value={uuidComplemento}
              onChange={(e) => setUuidComplemento(e.target.value.toLowerCase())}
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              required
            />
          </Field>
          <div className="facturas-grid-2">
            <Field label="Folio" htmlFor="pct-folio">
              <input id="pct-folio" className="facturas-input" value={folio} onChange={(e) => setFolio(e.target.value)} placeholder="Ej. P-205" />
            </Field>
            <Field label="Fecha Timbrado" htmlFor="pct-fecha">
              <input id="pct-fecha" type="date" className="facturas-input" value={fechaEmision} onChange={(e) => setFechaEmision(e.target.value)} />
            </Field>
          </div>
        </section>
      </form>
    </Modal>
  );
}

export function CancelarFacturaSatModal({ factura, busy, error, onClearError, onClose, onConfirm }) {
  const [motivo, setMotivo] = useState('02');
  const [uuidSustituye, setUuidSustituye] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    onConfirm({ motivo_cancelacion: motivo, uuid_sustituye: uuidSustituye.trim() || undefined });
  };

  return (
    <Modal
      title="Cancelar CFDI (Motivos SAT)"
      subtitle={<span style={HINT_SUBTITLE}>La cancelación conserva el registro contable e indica la clave SAT</span>}
      danger
      maxWidth="500px"
      busy={busy}
      svgClose
      onClose={onClose}
      footer={
        <>
          <button type="button" className="facturas-btn facturas-btn--secondary" onClick={onClose} disabled={busy}>
            Cerrar
          </button>
          <button type="submit" form="cancelar-cfdi-form" className="facturas-btn facturas-btn--danger" disabled={busy}>
            {busy ? 'Cancelando...' : 'Confirmar Cancelación'}
          </button>
        </>
      }
    >
      <form id="cancelar-cfdi-form" onSubmit={handleSubmit} className="facturas-modal__form">
        {error && <Alert type="error" onClose={onClearError}>{error}</Alert>}

        <div className="facturas-context-banner">
          <div className="facturas-context-banner__meta">
            <strong>CFDI: {factura.folio || factura.uuid_fiscal}</strong>
            <span>
              Total: {formatoMonedaDivisa(factura.total, factura.moneda)} · Método {factura.metodo_pago}
            </span>
          </div>
          <span className="facturas-badge proto-badge-cancelled">Acción fiscal</span>
        </div>

        <section className="facturas-form-section">
          <Field label="Motivo de cancelación SAT" htmlFor="pcc-motivo">
            <select id="pcc-motivo" className="facturas-input" value={motivo} onChange={(e) => setMotivo(e.target.value)}>
              <option value="01">01 — Comprobante emitido con errores con relación</option>
              <option value="02">02 — Comprobante emitido con errores sin relación</option>
              <option value="03">03 — No se llevó a cabo la operación</option>
              <option value="04">04 — Operación nominativa en factura global</option>
            </select>
            <span className="facturas-hint">{MOTIVOS_SAT_HINT[motivo]}</span>
          </Field>

          {motivo === '01' && (
            <Field label="UUID del CFDI que sustituye" htmlFor="pcc-sust" required>
              <input
                id="pcc-sust"
                className="facturas-input"
                value={uuidSustituye}
                onChange={(e) => setUuidSustituye(e.target.value.toLowerCase())}
                placeholder="UUID del comprobante correcto emitido primero"
                required
              />
            </Field>
          )}
        </section>
      </form>
    </Modal>
  );
}

export function DetalleFacturaModal({
  factura,
  isAdmin,
  busy,
  onClose,
  onCopy,
  onOpenFile,
  onPagar,
  onCancelarSat,
}) {
  const st = badgeEstadoFactura(factura.estado);
  const esPpd = factura.tipo_comprobante === 'I' && factura.metodo_pago === 'PPD';
  const abierta = esPpd && factura.saldo > 0 && factura.estado !== 'CANCELADO';

  return (
    <Modal
      title="Detalle del CFDI 4.0"
      subtitle={<span style={HINT_SUBTITLE}>Folio {factura.folio || 'S/F'} · Moneda {factura.moneda}</span>}
      detail
      maxWidth="660px"
      busy={busy}
      svgClose
      onClose={onClose}
      footer={
        <>
          <button type="button" className="facturas-btn facturas-btn--secondary" onClick={onClose}>
            Cerrar
          </button>
          {isAdmin && factura.estado !== 'CANCELADO' && (
            <button
              type="button"
              className="facturas-btn facturas-btn--danger"
              onClick={() => { onClose(); onCancelarSat(factura); }}
            >
              Cancelar CFDI
            </button>
          )}
          {isAdmin && abierta && (
            <button
              type="button"
              className="facturas-btn facturas-btn--primary"
              onClick={() => { onClose(); onPagar(factura.id_factura); }}
            >
              + Registrar Pago / REP
            </button>
          )}
        </>
      }
    >
      <div className="facturas-detail-scroll">
        <div className="facturas-detail-scroll__inner">
          <div className="facturas-detail-grid">
            <DetailCard label="UUID Fiscal" full>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginTop: '4px' }}>
                <span style={MONO_UUID}>{factura.uuid_fiscal}</span>
                <CopyButton onClick={() => onCopy(factura.uuid_fiscal)} />
              </div>
              {factura.uuid_sustituye && (
                <div style={{ ...SUB_TEXT, color: '#93c5fd', marginTop: '6px' }}>
                  Sustituye / Relacionado: <span style={{ fontFamily: 'monospace' }}>{factura.uuid_sustituye}</span>
                </div>
              )}
              {factura.motivo_cancelacion && (
                <div style={{ ...SUB_TEXT, color: '#fca5a5', marginTop: '4px' }}>
                  Cancelación SAT: {MOTIVOS_SAT_LABEL[factura.motivo_cancelacion] || factura.motivo_cancelacion}
                </div>
              )}
            </DetailCard>

            <DetailCard label="Origen y Participantes">
              <div style={VALOR_TEXT}>{factura.empresa || 'Servicio / Nota de Crédito'}</div>
              <div style={SUB_TEXT}>Proveedor: {factura.proveedor || '—'}</div>
              {factura.id_compra && <div style={SUB_TEXT}>Compra vinculada #{factura.id_compra}</div>}
              {factura.rfc_emisor && <div style={SUB_TEXT}>Emisor: {factura.rfc_emisor}</div>}
              {factura.rfc_receptor && <div style={SUB_TEXT}>Receptor: {factura.rfc_receptor}</div>}
            </DetailCard>

            <DetailCard label="Clasificación Fiscal">
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px' }}>
                <span className={`facturas-badge ${factura.tipo_comprobante === 'E' ? 'proto-badge-nc' : 'proto-badge-type-i'}`}>
                  Tipo {factura.tipo_comprobante} ({factura.tipo_comprobante === 'E' ? 'Egreso / NC' : 'Ingreso'})
                </span>
                <span className={`facturas-badge ${st.className}`}>{st.label}</span>
                {factura.tipo_comprobante === 'I' && (
                  <span className={`facturas-badge ${esPpd ? 'facturas-badge--ppd' : 'facturas-badge--pue'}`}>
                    {factura.metodo_pago}
                  </span>
                )}
                <span className="facturas-badge proto-badge-currency">{factura.moneda} · TC {factura.tipo_cambio}</span>
                <span className="facturas-badge facturas-badge--cfdi">Uso {factura.uso_cfdi || 'G01'}</span>
              </div>
              <div style={{ ...SUB_TEXT, marginTop: '8px' }}>
                Emisión: {mostrarFechaCorta(factura.fecha_emision)} · Forma pago CFDI: {factura.forma_pago || '—'}
              </div>
            </DetailCard>

            <DetailCard label="Desglose Financiero" full>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '6px', fontSize: '0.84rem' }}>
                <SplitRow label="Subtotal" value={formatoMonedaDivisa(factura.monto_subtotal, factura.moneda)} />
                <SplitRow label="Descuento (-)" value={formatoMonedaDivisa(factura.monto_descuento, factura.moneda)} />
                <SplitRow label="IVA trasladado (+)" value={formatoMonedaDivisa(factura.monto_iva, factura.moneda)} />
                <SplitRow label="IEPS trasladado (+)" value={formatoMonedaDivisa(factura.monto_ieps, factura.moneda)} />
                <SplitRow label="Retenciones (-)" value={formatoMonedaDivisa(factura.monto_retenciones, factura.moneda)} />
                <SplitRow
                  label="Total CFDI"
                  value={formatoMonedaDivisa(factura.total, factura.moneda)}
                  style={{ borderTop: '1px dashed rgba(255,255,255,0.12)', paddingTop: '6px', marginTop: '4px', fontWeight: 700, color: '#f8fafc' }}
                  valueStyle={{ color: '#34d399' }}
                />
                {esPpd && factura.estado !== 'CANCELADO' && (
                  <>
                    <SplitRow
                      label="Notas de Crédito aplicadas"
                      value={`-${formatoMonedaDivisa(factura.monto_notas_credito, factura.moneda)}`}
                      valueStyle={{ color: '#f9a8d4' }}
                    />
                    <SplitRow
                      label="Abonado en REPs"
                      value={formatoMonedaDivisa(factura.pagado, factura.moneda)}
                      valueStyle={{ color: '#6ee7b7' }}
                    />
                    <SplitRow
                      label="Saldo pendiente"
                      value={formatoMonedaDivisa(factura.saldo, factura.moneda)}
                      style={{ fontWeight: 700 }}
                      valueStyle={{ color: abierta ? '#fcd34d' : '#34d399' }}
                    />
                  </>
                )}
              </div>
            </DetailCard>

            {Array.isArray(factura.productos) && factura.productos.length > 0 && (
              <DetailCard label="Productos de la Compra" full>
                <div className="proto-detail-list">
                  {factura.productos.map((prod, idx) => {
                    const detalleModelo = [prod.marca, prod.modelo].filter(Boolean).join(' · ');
                    return (
                      <div key={`${prod.id_producto || 'p'}-${idx}`} className="proto-detail-doc-item">
                        <div>
                          <div style={{ fontWeight: 600, color: '#f1f5f9' }}>{prod.nombre}</div>
                          {detalleModelo && <div className="facturas-table__sub">{detalleModelo}</div>}
                        </div>
                        <span className="facturas-badge facturas-badge--cfdi">×{prod.cantidad}</span>
                      </div>
                    );
                  })}
                </div>
              </DetailCard>
            )}

            <DetailCard label="Archivos Adjuntos" full>
              <div className="facturas-doc-list">
                {factura.archivo_url ? (
                  <div className="facturas-doc-row">
                    <span className="facturas-doc-row__info"><Icon name="file" size={15} round /> Representación impresa PDF</span>
                    <button
                      type="button"
                      className="facturas-btn facturas-btn--pdf facturas-btn--xs"
                      onClick={() => onOpenFile(`/facturas/${factura.id_factura}/url`, 'pdf')}
                    >
                      Abrir PDF
                    </button>
                  </div>
                ) : null}
                {factura.archivo_xml_url ? (
                  <div className="facturas-doc-row">
                    <span className="facturas-doc-row__info"><Icon name="code" size={15} round /> Comprobante XML CFDI</span>
                    <button
                      type="button"
                      className="facturas-btn facturas-btn--xml facturas-btn--xs"
                      onClick={() => onOpenFile(`/facturas/${factura.id_factura}/url`, 'xml')}
                    >
                      Descargar XML
                    </button>
                  </div>
                ) : null}
                {!factura.archivo_url && !factura.archivo_xml_url && (
                  <div className="facturas-table__sub">No hay archivos PDF o XML adjuntos a este CFDI.</div>
                )}
              </div>
            </DetailCard>
          </div>
        </div>
      </div>
    </Modal>
  );
}

export function DetalleRepModal({
  complemento,
  isAdmin,
  busy,
  onClose,
  onCopy,
  onOpenFile,
  onTimbrar,
}) {
  const esPendiente = complemento.estatus_rep === 'PENDIENTE_REP';
  const esCancelado = complemento.estatus_rep === 'CANCELADO';
  const badgeCls = esCancelado
    ? 'proto-badge-cancelled'
    : esPendiente
      ? 'proto-badge-pend-rep'
      : 'facturas-badge--ok';

  return (
    <Modal
      title={`Complemento de Pago #${complemento.id_complemento}`}
      subtitle={<span style={HINT_SUBTITLE}>Pago real {mostrarFechaCorta(complemento.fecha_pago)} · {complemento.moneda_pago}</span>}
      detail
      maxWidth="660px"
      busy={busy}
      svgClose
      onClose={onClose}
      footer={
        <>
          <button type="button" className="facturas-btn facturas-btn--secondary" onClick={onClose}>
            Cerrar
          </button>
          {isAdmin && esPendiente && (
            <button
              type="button"
              className="facturas-btn facturas-btn--primary"
              onClick={() => { onClose(); onTimbrar(complemento); }}
            >
              Adjuntar REP Timbrado
            </button>
          )}
        </>
      }
    >
      <div className="facturas-detail-scroll">
        <div className="facturas-detail-scroll__inner">
          <div className="facturas-detail-grid">
            <DetailCard label="Identificación del REP (Tipo P)" full>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap', marginTop: '4px' }}>
                <span className={`facturas-badge ${badgeCls}`}>{complemento.estatus_rep}</span>
                {complemento.folio && <span className="facturas-badge facturas-badge--cfdi">Folio {complemento.folio}</span>}
              </div>
              {complemento.uuid_complemento ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginTop: '8px' }}>
                  <span style={MONO_UUID}>{complemento.uuid_complemento}</span>
                  <CopyButton onClick={() => onCopy(complemento.uuid_complemento)} />
                </div>
              ) : (
                <div style={{ ...SUB_TEXT, color: '#fcd34d', marginTop: '8px' }}>
                  Transferencia registrada; el UUID se capturará al recibir el CFDI Tipo P del proveedor.
                </div>
              )}
            </DetailCard>

            <DetailCard label="Datos del Pago">
              <div style={VALOR_TEXT}>{formatoMonedaDivisa(complemento.monto_total, complemento.moneda_pago)}</div>
              <div style={SUB_TEXT}>MonedaP: {complemento.moneda_pago} · TC Pago: {complemento.tipo_cambio_pago}</div>
              <div style={SUB_TEXT}>Forma SAT: {complemento.codigo_pago || '—'} · {complemento.forma_pago || '—'}</div>
            </DetailCard>

            <DetailCard label="Plazo Legal SAT (Día 5)">
              <div style={VALOR_TEXT}>Límite: {String(complemento.fecha_limite_rep).slice(0, 10)}</div>
              <div style={SUB_TEXT}>Fecha pago: {mostrarFechaCorta(complemento.fecha_pago)}</div>
              {esPendiente && complemento.situacion && (
                <div style={{ ...SUB_TEXT, color: complemento.situacion === 'VENCIDO' ? '#fca5a5' : '#fcd34d' }}>
                  {complemento.dias_restantes < 0
                    ? `Vencido hace ${Math.abs(complemento.dias_restantes)} día(s)`
                    : `${complemento.dias_restantes} día(s) restantes`}
                </div>
              )}
            </DetailCard>

            <DetailCard label={`Documentos Relacionados (${complemento.documentos?.length || 0})`} full>
              <div className="proto-detail-list">
                {(complemento.documentos || []).map((d) => (
                  <div key={d.id_docto} className="proto-detail-doc-item">
                    <div>
                      <div style={{ fontWeight: 600, color: '#f1f5f9' }}>
                        {d.factura_folio || d.uuid_fiscal?.slice(0, 14)} · Parcialidad #{d.num_parcialidad}
                      </div>
                      <div className="facturas-table__sub">
                        EquivDR: {d.equivalencia_dr} · ObjImpDR: {d.objeto_imp_dr} · Saldo ant:{' '}
                        {formatoMonedaDivisa(d.saldo_anterior, d.moneda_dr)} → Insoluto:{' '}
                        {formatoMonedaDivisa(d.saldo_insoluto, d.moneda_dr)}
                      </div>
                    </div>
                    <strong style={{ color: '#34d399' }}>{formatoMonedaDivisa(d.monto_pago, d.moneda_dr)}</strong>
                  </div>
                ))}
              </div>
            </DetailCard>

            <DetailCard label="Comprobantes Adjuntos" full>
              <div className="facturas-doc-list">
                {complemento.url_pdf && (
                  <div className="facturas-doc-row">
                    <span className="facturas-doc-row__info"><Icon name="file" size={15} round /> PDF del REP</span>
                    <button
                      type="button"
                      className="facturas-btn facturas-btn--pdf facturas-btn--xs"
                      onClick={() => onOpenFile(`/facturas/complementos/${complemento.id_complemento}/url`, 'pdf')}
                    >
                      Abrir PDF
                    </button>
                  </div>
                )}
                {complemento.url_xml && (
                  <div className="facturas-doc-row">
                    <span className="facturas-doc-row__info"><Icon name="code" size={15} round /> XML del REP</span>
                    <button
                      type="button"
                      className="facturas-btn facturas-btn--xml facturas-btn--xs"
                      onClick={() => onOpenFile(`/facturas/complementos/${complemento.id_complemento}/url`, 'xml')}
                    >
                      Descargar XML
                    </button>
                  </div>
                )}
                {!complemento.url_pdf && !complemento.url_xml && (
                  <div className="facturas-table__sub">Sin archivos PDF o XML adjuntos.</div>
                )}
              </div>
            </DetailCard>
          </div>
        </div>
      </div>
    </Modal>
  );
}
