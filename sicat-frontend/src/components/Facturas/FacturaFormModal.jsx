import { useState } from 'react';
import { Alert, Field, FileDropzone, Icon, Modal } from './FacturasUi';
import { USO_CFDI_OPCIONES, hoyIso, validarArchivo } from './facturasUtils';
import { parseCfdiFacturaXml } from './cfdiXmlParser';
import { formatoMonedaDivisa } from './facturasHelpers';

function initialForm(initialIdCompra = null) {
  return {
    idCompra: initialIdCompra != null ? String(initialIdCompra) : '',
    tipoComprobante: 'I',
    idFacturaRelacionada: '',
    uuidFiscal: crypto.randomUUID ? crypto.randomUUID() : '',
    uuidSustituye: '',
    folio: '',
    rfcEmisor: '',
    rfcReceptor: '',
    fechaEmision: hoyIso(),
    moneda: 'MXN',
    tipoCambio: '1',
    montoSubtotal: '',
    montoDescuento: '0',
    montoIva: '',
    montoIeps: '0',
    montoRetenciones: '0',
    montoTotal: '',
    metodoPago: 'PPD',
    formaPago: '99',
    usoCfdi: 'G01',
  };
}

export default function FacturaFormModal({
  initialIdCompra = null,
  compras = [],
  facturasRelacionables = [],
  busy,
  error = '',
  onClearError,
  onClose,
  onSubmit,
  onError,
}) {
  const [form, setForm] = useState(() => initialForm(initialIdCompra));
  const [archivoPdf, setArchivoPdf] = useState(null);
  const [archivoXml, setArchivoXml] = useState(null);
  const [notice, setNotice] = useState('');

  const set = (campo, transform = (v) => v) => (e) =>
    setForm((p) => ({ ...p, [campo]: transform(e.target.value) }));

  const subtotal = Number(form.montoSubtotal) || 0;
  const descuento = Number(form.montoDescuento) || 0;
  const iva = Number(form.montoIva) || 0;
  const ieps = Number(form.montoIeps) || 0;
  const retenciones = Number(form.montoRetenciones) || 0;
  const totalCalculado = Math.max(subtotal - descuento + iva + ieps - retenciones, 0);
  const totalVisible = form.montoTotal !== '' ? Number(form.montoTotal) || 0 : totalCalculado;

  const comprasDisponibles = initialIdCompra != null && !compras.some((c) => Number(c.id_compra) === Number(initialIdCompra))
    ? [{ id_compra: Number(initialIdCompra), empresa: 'Compra seleccionada', proveedor: '' }, ...compras]
    : compras;

  const seleccionarPdf = (file) => {
    if (!file) return;
    const err = validarArchivo(file, 'pdf');
    if (err) return onError(err);
    setArchivoPdf(file);
    onError('');
  };

  const seleccionarXml = async (file) => {
    if (!file) return;
    const err = validarArchivo(file, 'xml');
    if (err) return onError(err);
    setArchivoXml(file);
    onError('');
    try {
      const parsed = parseCfdiFacturaXml(await file.text());
      const updates = { ...parsed };
      let notaExtra = '';

      if (parsed.tipoRelacion === '01' && parsed.uuidsRelacionados?.length) {
        const match = facturasRelacionables.find(
          (f) => f.uuid_fiscal?.toLowerCase() === parsed.uuidsRelacionados[0]
        );
        if (match) {
          updates.idFacturaRelacionada = String(match.id_factura);
          notaExtra = ` Nota de crédito vinculada automáticamente a ${match.folio || match.uuid_fiscal.slice(0, 8)}.`;
        }
      }
      if (parsed.tipoRelacion === '04' && parsed.uuidsRelacionados?.length) {
        updates.uuidSustituye = parsed.uuidsRelacionados[0];
      }

      setForm((p) => ({ ...p, ...updates }));
      setNotice(`XML CFDI procesado: ${Object.keys(parsed).length} campos detectados.${notaExtra}`);
    } catch {
      setNotice('Se adjuntó el XML, pero no se pudieron extraer atributos CFDI.');
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!form.uuidFiscal.trim()) return onError('El UUID fiscal es obligatorio');
    if (totalVisible <= 0) return onError('El monto total debe ser mayor a cero');

    const data = new FormData();
    if (form.idCompra) data.append('id_compra', form.idCompra);
    data.append('tipo_comprobante', form.tipoComprobante);
    if (form.tipoComprobante === 'E' && form.idFacturaRelacionada) {
      data.append('id_factura_relacionada', form.idFacturaRelacionada);
    }
    data.append('uuid_fiscal', form.uuidFiscal.trim());
    if (form.uuidSustituye.trim()) {
      data.append('uuid_sustituye', form.uuidSustituye.trim());
    }
    if (form.folio.trim()) data.append('folio', form.folio.trim());
    if (form.rfcEmisor.trim()) data.append('rfc_emisor', form.rfcEmisor.trim().toUpperCase());
    if (form.rfcReceptor.trim()) data.append('rfc_receptor', form.rfcReceptor.trim().toUpperCase());
    data.append('fecha_emision', form.fechaEmision);
    data.append('moneda', form.moneda || 'MXN');
    data.append('tipo_cambio', form.tipoCambio || '1');
    data.append('monto_descuento', form.montoDescuento || '0');
    data.append('monto_ieps', form.montoIeps || '0');
    data.append('monto_retenciones', form.montoRetenciones || '0');
    if (form.formaPago.trim()) data.append('forma_pago', form.formaPago.trim());
    data.append('monto_subtotal', form.montoSubtotal || '0');
    data.append('monto_iva', form.montoIva || '0');
    data.append('monto_total', String(totalVisible.toFixed(2)));
    data.append('metodo_pago', form.tipoComprobante === 'E' ? 'PUE' : form.metodoPago);
    data.append('uso_cfdi', form.usoCfdi);

    if (archivoPdf) data.append('archivo_pdf', archivoPdf);
    if (archivoXml) data.append('archivo_xml', archivoXml);

    onSubmit(data);
  };

  return (
    <Modal
      title="Registrar CFDI 4.0"
      subtitle={<span style={{ fontSize: '0.78rem', color: '#94a3b8' }}>Sube el XML CFDI 4.0 para autollenar o captura manualmente</span>}
      maxWidth="680px"
      busy={busy}
      svgClose
      onClose={onClose}
      footer={
        <>
          <button type="button" className="facturas-btn facturas-btn--secondary" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" form="factura-cfdi-form" className="facturas-btn facturas-btn--primary" disabled={busy}>
            {busy ? 'Guardando...' : 'Guardar CFDI'}
          </button>
        </>
      }
    >
      <form id="factura-cfdi-form" onSubmit={handleSubmit} className="facturas-modal__form">
        {error && <Alert type="error" onClose={onClearError}>{error}</Alert>}

        {notice && (
          <div className="facturas-xml-notice">
            <Icon name="alertOk" size={16} round />
            <span>{notice}</span>
          </div>
        )}

        <section className="facturas-form-section">
          <h3 className="facturas-form-section__title">Comprobantes Fiscales (XML + PDF)</h3>
          <div className="facturas-grid-2" style={{ gap: '0.75rem' }}>
            <FileDropzone
              kind="xml"
              file={archivoXml}
              emptyTitle="XML CFDI (autocompleta)"
              idleText="Soporta Ingreso (I) y Egreso (E)"
              readyText="listo para subir"
              onSelect={seleccionarXml}
              onRemove={() => { setArchivoXml(null); setNotice(''); }}
            />
            <FileDropzone
              kind="pdf"
              file={archivoPdf}
              emptyTitle="PDF de la factura (opcional)"
              idleText="Representación impresa PDF"
              readyText="listo para subir"
              onSelect={seleccionarPdf}
              onRemove={() => setArchivoPdf(null)}
            />
          </div>
        </section>

        <section className="facturas-form-section">
          <h3 className="facturas-form-section__title">Identificación CFDI</h3>

          <div className="facturas-grid-2">
            <Field label="Tipo de Comprobante" htmlFor="pf-tipo">
              <select
                id="pf-tipo"
                className="facturas-input"
                value={form.tipoComprobante}
                onChange={(e) => {
                  const v = e.target.value;
                  setForm((p) => ({
                    ...p,
                    tipoComprobante: v,
                    usoCfdi: v === 'E' ? 'G02' : p.usoCfdi,
                    metodoPago: v === 'E' ? 'PUE' : p.metodoPago,
                  }));
                }}
              >
                <option value="I">I — Ingreso (Factura normal)</option>
                <option value="E">E — Egreso (Nota de Crédito)</option>
              </select>
            </Field>

            <Field label="Compra Asociada (opcional)" htmlFor="pf-compra">
              <select id="pf-compra" className="facturas-input" value={form.idCompra} onChange={set('idCompra')}>
                <option value="">Sin compra (servicio / nota de crédito)</option>
                {comprasDisponibles.map((c) => (
                  <option key={c.id_compra} value={String(c.id_compra)}>
                    Compra #{c.id_compra} · {c.empresa || 'Empresa'}{c.proveedor ? ` / ${c.proveedor}` : ''}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          {form.tipoComprobante === 'E' && (
            <Field label="Aplicar Nota de Crédito a Factura PPD" htmlFor="pf-rel">
              <select
                id="pf-rel"
                className="facturas-input"
                value={form.idFacturaRelacionada}
                onChange={set('idFacturaRelacionada')}
              >
                <option value="">Sin vincular a una factura específica</option>
                {facturasRelacionables
                  .filter((f) => f.tipo_comprobante === 'I' && f.estado !== 'CANCELADO' && f.saldo > 0)
                  .map((f) => (
                    <option key={f.id_factura} value={String(f.id_factura)}>
                      {f.folio || f.uuid_fiscal.slice(0, 8)} · Saldo {formatoMonedaDivisa(f.saldo, f.moneda || 'MXN')}
                    </option>
                  ))}
              </select>
            </Field>
          )}

          <div className="facturas-grid-2">
            <Field label="UUID Fiscal" htmlFor="pf-uuid" required>
              <input
                id="pf-uuid"
                className="facturas-input"
                value={form.uuidFiscal}
                onChange={set('uuidFiscal', (v) => v.toLowerCase())}
                required
              />
            </Field>
            <Field label="Serie / Folio" htmlFor="pf-folio">
              <input id="pf-folio" className="facturas-input" value={form.folio} onChange={set('folio')} placeholder="Ej. A-1042" />
            </Field>
          </div>

          <Field label="UUID que sustituye (TipoRelacion 04, opcional)" htmlFor="pf-sust">
            <input
              id="pf-sust"
              className="facturas-input"
              value={form.uuidSustituye}
              onChange={set('uuidSustituye', (v) => v.toLowerCase())}
              placeholder="UUID del CFDI cancelado previo (si aplica)"
            />
          </Field>

          <div className="proto-grid-3">
            <Field label="RFC Emisor" htmlFor="pf-rfce">
              <input id="pf-rfce" className="facturas-input" value={form.rfcEmisor} onChange={set('rfcEmisor', (v) => v.toUpperCase())} maxLength={13} placeholder="AAA010101AAA" />
            </Field>
            <Field label="RFC Receptor" htmlFor="pf-rfcr">
              <input id="pf-rfcr" className="facturas-input" value={form.rfcReceptor} onChange={set('rfcReceptor', (v) => v.toUpperCase())} maxLength={13} placeholder="BBB020202BBB" />
            </Field>
            <Field label="Fecha Emisión" htmlFor="pf-fecha" required>
              <input id="pf-fecha" type="date" className="facturas-input" value={form.fechaEmision} onChange={set('fechaEmision')} required />
            </Field>
          </div>
        </section>

        <section className="facturas-form-section">
          <h3 className="facturas-form-section__title">Pago y Divisa</h3>

          <div className="proto-grid-3">
            <Field label="Método de Pago" htmlFor="pf-metodo">
              <select
                id="pf-metodo"
                className="facturas-input"
                value={form.tipoComprobante === 'E' ? 'PUE' : form.metodoPago}
                disabled={form.tipoComprobante === 'E'}
                onChange={(e) => {
                  const m = e.target.value;
                  setForm((p) => ({ ...p, metodoPago: m, formaPago: m === 'PPD' ? '99' : (p.formaPago === '99' ? '03' : p.formaPago) }));
                }}
              >
                <option value="PPD">PPD — Parcialidades o diferido</option>
                <option value="PUE">PUE — Una sola exhibición</option>
              </select>
            </Field>

            <Field label="Forma Pago CFDI" htmlFor="pf-fp">
              <input id="pf-fp" className="facturas-input" value={form.formaPago} onChange={set('formaPago')} placeholder="99, 03, 01..." maxLength={10} />
            </Field>

            <Field label="Uso CFDI" htmlFor="pf-uso">
              <select id="pf-uso" className="facturas-input" value={form.usoCfdi} onChange={set('usoCfdi')}>
                {USO_CFDI_OPCIONES.map(([code, desc]) => (
                  <option key={code} value={code}>{code} — {desc}</option>
                ))}
              </select>
            </Field>
          </div>

          <div className="facturas-grid-2">
            <Field label="Moneda" htmlFor="pf-moneda">
              <select
                id="pf-moneda"
                className="facturas-input"
                value={form.moneda}
                onChange={(e) => {
                  const m = e.target.value;
                  setForm((p) => ({ ...p, moneda: m, tipoCambio: m === 'MXN' ? '1' : p.tipoCambio }));
                }}
              >
                <option value="MXN">MXN — Peso Mexicano</option>
                <option value="USD">USD — Dólar Americano</option>
                <option value="EUR">EUR — Euro</option>
              </select>
            </Field>
            <Field label="Tipo de Cambio" htmlFor="pf-tc">
              <input id="pf-tc" type="number" step="0.0001" min="0.0001" className="facturas-input" value={form.tipoCambio} onChange={set('tipoCambio')} />
            </Field>
          </div>
        </section>

        <section className="facturas-form-section">
          <h3 className="facturas-form-section__title">Desglose de Importes</h3>

          <div className="proto-grid-amounts">
            <Field label="Subtotal" htmlFor="pf-sub" required>
              <input id="pf-sub" type="number" step="0.01" min="0" className="facturas-input" value={form.montoSubtotal} onChange={set('montoSubtotal')} placeholder="0.00" required />
            </Field>
            <Field label="Descuento (-)" htmlFor="pf-desc">
              <input id="pf-desc" type="number" step="0.01" min="0" className="facturas-input" value={form.montoDescuento} onChange={set('montoDescuento')} />
            </Field>
            <Field label="IVA (+)" htmlFor="pf-iva">
              <input id="pf-iva" type="number" step="0.01" min="0" className="facturas-input" value={form.montoIva} onChange={set('montoIva')} placeholder="0.00" />
            </Field>
            <Field label="IEPS (+)" htmlFor="pf-ieps">
              <input id="pf-ieps" type="number" step="0.01" min="0" className="facturas-input" value={form.montoIeps} onChange={set('montoIeps')} />
            </Field>
            <Field label="Retenciones (-)" htmlFor="pf-ret">
              <input id="pf-ret" type="number" step="0.01" min="0" className="facturas-input" value={form.montoRetenciones} onChange={set('montoRetenciones')} />
            </Field>
          </div>

          <div className="facturas-resumen" style={{ marginBottom: 0 }}>
            <div className="facturas-resumen__row">
              <span>Subtotal − Descuento</span>
              <span>{formatoMonedaDivisa(Math.max(subtotal - descuento, 0), form.moneda)}</span>
            </div>
            <div className="facturas-resumen__row">
              <span>Impuestos trasladados (IVA + IEPS)</span>
              <span>+{formatoMonedaDivisa(iva + ieps, form.moneda)}</span>
            </div>
            {retenciones > 0 && (
              <div className="facturas-resumen__row">
                <span>Retenciones</span>
                <span>−{formatoMonedaDivisa(retenciones, form.moneda)}</span>
              </div>
            )}
            <div className="facturas-resumen__row facturas-resumen__row--total">
              <span>Total CFDI</span>
              <span>{formatoMonedaDivisa(totalVisible, form.moneda)}</span>
            </div>

            <div className="proto-total-bar">
              <span className="facturas-hint" style={{ marginTop: 0 }}>
                Calculado automáticamente: <strong>{formatoMonedaDivisa(totalCalculado, form.moneda)}</strong>
              </span>
              <label className="proto-total-bar__manual" htmlFor="pf-total-manual">
                <span>Total manual (opcional):</span>
                <input
                  id="pf-total-manual"
                  type="number"
                  step="0.01"
                  min="0"
                  className="facturas-input facturas-input--compact"
                  value={form.montoTotal}
                  onChange={set('montoTotal')}
                  placeholder={totalCalculado.toFixed(2)}
                />
              </label>
            </div>
          </div>
        </section>
      </form>
    </Modal>
  );
}
