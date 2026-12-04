import { useMemo, useState } from 'react';
import { Alert, Field, FileDropzone, Icon, Modal } from './FacturasUi';
import { hoyIso, obtenerFechaLocalParaInput, validarArchivo } from './facturasUtils';
import { parseCfdiRepXml } from './cfdiXmlParser';
import { formatoMonedaDivisa } from './facturasHelpers';

/**
 * Modal para registrar un Complemento de Pago (REP 2.0) aplicable a 1..N facturas PPD.
 * Soporta estado PENDIENTE_REP vs TIMBRADO, MonedaP, TipoCambioP, EquivalenciaDR y ObjetoImpDR.
 */
export default function ComplementoMultiModal({
  facturasPpd = [],
  formasPago = [],
  preselectedIds = [],
  busy,
  error = '',
  onClearError,
  onClose,
  onSubmit,
  onError,
}) {
  const [estatusRep, setEstatusRep] = useState('TIMBRADO');
  const [uuidComplemento, setUuidComplemento] = useState('');
  const [folio, setFolio] = useState('');
  const [fechaEmision, setFechaEmision] = useState(hoyIso());
  const [fechaPago, setFechaPago] = useState(obtenerFechaLocalParaInput());
  const [codigoPago, setCodigoPago] = useState(formasPago[0]?.codigo_pago || '');
  const [monedaPago, setMonedaPago] = useState('MXN');
  const [tipoCambioPago, setTipoCambioPago] = useState('1');
  const [archivoPdf, setArchivoPdf] = useState(null);
  const [archivoXml, setArchivoXml] = useState(null);
  const [notice, setNotice] = useState('');

  const [asignaciones, setAsignaciones] = useState(() => {
    const init = {};
    const preSet = new Set(preselectedIds.map(Number));
    facturasPpd.forEach((f) => {
      const id = Number(f.id_factura);
      init[id] = {
        selected: preSet.has(id),
        monto: preSet.has(id) ? String(f.saldo) : '',
        equivalencia_dr: '1',
        objeto_imp_dr: '02',
      };
    });
    return init;
  });

  const seleccionadas = useMemo(
    () => facturasPpd.filter((f) => asignaciones[Number(f.id_factura)]?.selected),
    [facturasPpd, asignaciones]
  );

  const totalAplicado = useMemo(
    () =>
      seleccionadas.reduce((acc, f) => {
        const item = asignaciones[Number(f.id_factura)];
        const m = Number(item?.monto) || 0;
        const eq = Number(item?.equivalencia_dr) || 1;
        const monDr = String(f.moneda || 'MXN').toUpperCase();
        const conv = monDr !== monedaPago ? m / eq : m;
        return acc + conv;
      }, 0),
    [seleccionadas, asignaciones, monedaPago]
  );

  const seleccionarXml = async (file) => {
    if (!file) return;
    const err = validarArchivo(file, 'xml');
    if (err) return onError(err);
    setArchivoXml(file);
    onError('');
    try {
      const rep = parseCfdiRepXml(await file.text());
      if (rep.tipoComprobante && rep.tipoComprobante !== 'P') {
        onError(`El XML cargado es tipo "${rep.tipoComprobante}", no un Complemento de Pago ("P").`);
        return;
      }

      setEstatusRep('TIMBRADO');
      if (rep.uuidComplemento) setUuidComplemento(rep.uuidComplemento);
      if (rep.folio) setFolio(rep.folio);
      if (rep.fechaEmision) setFechaEmision(rep.fechaEmision);
      if (rep.fechaPago) setFechaPago(rep.fechaPago);
      if (rep.codigoPago) setCodigoPago(rep.codigoPago);
      if (rep.monedaPago) setMonedaPago(rep.monedaPago);
      if (rep.tipoCambioPago) setTipoCambioPago(rep.tipoCambioPago);

      let matched = 0;
      const noEncontrados = [];

      if (rep.documentos.length > 0) {
        const nextAsig = { ...asignaciones };
        rep.documentos.forEach((doc) => {
          const fact = facturasPpd.find(
            (f) => String(f.uuid_fiscal || '').toLowerCase() === doc.idDocumento
          );
          if (fact) {
            matched += 1;
            const id = Number(fact.id_factura);
            nextAsig[id] = {
              selected: true,
              monto: doc.impPagado || String(fact.saldo),
              equivalencia_dr: doc.equivalenciaDR || '1',
              objeto_imp_dr: doc.objetoImpDR || '02',
            };
          } else if (doc.idDocumento) {
            noEncontrados.push(doc.folio || doc.idDocumento.slice(0, 8));
          }
        });
        setAsignaciones(nextAsig);
      }

      if (noEncontrados.length > 0) {
        setNotice(
          `REP leído (${matched} factura(s) emparejada(s)). UUIDs en XML sin factura PPD pendiente: ${noEncontrados.join(', ')}.`
        );
      } else {
        setNotice(`REP 2.0 leído: se emparejaron ${matched} factura(s) PPD automáticamente.`);
      }
    } catch {
      setNotice('XML adjuntado; selecciona las facturas PPD manualmente.');
    }
  };

  const toggleFactura = (fact) => {
    const id = Number(fact.id_factura);
    setAsignaciones((prev) => {
      const curr = prev[id] || { selected: false, monto: '', equivalencia_dr: '1', objeto_imp_dr: '02' };
      const nextSel = !curr.selected;
      return {
        ...prev,
        [id]: {
          ...curr,
          selected: nextSel,
          monto: nextSel && !curr.monto ? String(fact.saldo) : curr.monto,
        },
      };
    });
  };

  const updateAsig = (id, campo, valor) => {
    setAsignaciones((prev) => ({
      ...prev,
      [id]: { ...prev[id], [campo]: valor },
    }));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (seleccionadas.length === 0) {
      return onError('Selecciona al menos una factura PPD para aplicar el complemento');
    }

    if (estatusRep === 'TIMBRADO' && !uuidComplemento.trim()) {
      return onError('El UUID del complemento es obligatorio (o cambia a "PENDIENTE_REP")');
    }

    const docs = [];
    for (const f of seleccionadas) {
      const id = Number(f.id_factura);
      const item = asignaciones[id];
      const monto = Number(item?.monto);
      if (!Number.isFinite(monto) || monto <= 0) {
        return onError(`Ingresa un monto válido para ${f.folio || f.uuid_fiscal.slice(0, 8)}`);
      }
      if (monto > Number(f.saldo)) {
        return onError(`El monto en ${f.folio || '#' + id} excede su saldo pendiente (${f.saldo})`);
      }
      docs.push({
        id_factura: id,
        monto_pago: monto,
        equivalencia_dr: Number(item?.equivalencia_dr || 1),
        objeto_imp_dr: item?.objeto_imp_dr || '02',
      });
    }

    const fd = new FormData();
    fd.append('estatus_rep', estatusRep);
    fd.append('moneda_pago', monedaPago);
    fd.append('tipo_cambio_pago', tipoCambioPago || '1');
    if (uuidComplemento.trim()) fd.append('uuid_complemento', uuidComplemento.trim());
    if (folio.trim()) fd.append('folio', folio.trim());
    fd.append('fecha_emision', fechaEmision);
    fd.append('fecha_pago', fechaPago);
    if (codigoPago) fd.append('codigo_pago', codigoPago);
    fd.append('documentos', JSON.stringify(docs));
    if (archivoPdf) fd.append('archivo_pdf', archivoPdf);
    if (archivoXml) fd.append('archivo_xml', archivoXml);

    onSubmit(fd);
  };

  return (
    <Modal
      title="Registrar Complemento de Pago (1 → N)"
      subtitle={<span style={{ fontSize: '0.78rem', color: '#94a3b8' }}>Un solo REP (1 XML + 1 PDF) distribuido entre varias facturas PPD</span>}
      maxWidth="820px"
      busy={busy}
      svgClose
      onClose={onClose}
      footer={
        <>
          <span className="proto-modal-footer-summary">
            {seleccionadas.length} factura(s) · Total ({monedaPago}):{' '}
            <strong>{formatoMonedaDivisa(totalAplicado, monedaPago)}</strong>
          </span>
          <button type="button" className="facturas-btn facturas-btn--secondary" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" form="complemento-multi-form" className="facturas-btn facturas-btn--primary" disabled={busy}>
            {busy ? 'Aplicando...' : 'Guardar Complemento'}
          </button>
        </>
      }
    >
      <form id="complemento-multi-form" onSubmit={handleSubmit} className="facturas-modal__form">
        {error && <Alert type="error" onClose={onClearError}>{error}</Alert>}

        {notice && (
          <div className="facturas-xml-notice">
            <Icon name="alertOk" size={16} round />
            <span>{notice}</span>
          </div>
        )}

        <section className="facturas-form-section">
          <h3 className="facturas-form-section__title">Archivos del Complemento (REP 2.0)</h3>
          <div className="facturas-grid-2" style={{ gap: '0.75rem' }}>
            <FileDropzone
              kind="xml"
              file={archivoXml}
              emptyTitle="XML REP 2.0 (auto-empareja UUIDs)"
              idleText="Detecta múltiples DoctoRelacionado"
              readyText="listo"
              onSelect={seleccionarXml}
              onRemove={() => { setArchivoXml(null); setNotice(''); }}
            />
            <FileDropzone
              kind="pdf"
              file={archivoPdf}
              emptyTitle="PDF único del REP"
              idleText="Se vincula a todas las facturas incluidas"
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
          <h3 className="facturas-form-section__title">Datos del Pago y Timbrado</h3>

          <Field label="Situación del Complemento" htmlFor="pm-estatus">
            <select id="pm-estatus" className="facturas-input" value={estatusRep} onChange={(e) => setEstatusRep(e.target.value)}>
              <option value="TIMBRADO">TIMBRADO — Ya cuento con el CFDI Tipo P del proveedor</option>
              <option value="PENDIENTE_REP">PENDIENTE_REP — Transferencia hecha; falta recibir REP (alerta día 5)</option>
            </select>
          </Field>

          <div className="facturas-grid-2">
            <Field label="UUID del Complemento (Tipo P)" htmlFor="pm-uuid" required={estatusRep === 'TIMBRADO'}>
              <input
                id="pm-uuid"
                className="facturas-input"
                value={uuidComplemento}
                onChange={(e) => setUuidComplemento(e.target.value.toLowerCase())}
                placeholder={estatusRep === 'PENDIENTE_REP' ? 'Se agregará al recibir REP' : 'UUID del REP'}
                required={estatusRep === 'TIMBRADO'}
              />
            </Field>
            <Field label="Folio REP" htmlFor="pm-folio">
              <input id="pm-folio" className="facturas-input" value={folio} onChange={(e) => setFolio(e.target.value)} placeholder="Ej. P-205" />
            </Field>
          </div>

          <div className="proto-grid-4">
            <Field label="Fecha Pago Real" htmlFor="pm-fpago" required>
              <input id="pm-fpago" type="datetime-local" className="facturas-input" value={fechaPago} onChange={(e) => setFechaPago(e.target.value)} required />
            </Field>
            <Field label="Forma de Pago SAT" htmlFor="pm-cod">
              <select id="pm-cod" className="facturas-input" value={codigoPago} onChange={(e) => setCodigoPago(e.target.value)}>
                <option value="">Selecciona forma</option>
                {formasPago.map((fp) => (
                  <option key={fp.codigo_pago} value={fp.codigo_pago}>{fp.codigo_pago} — {fp.descripcion}</option>
                ))}
              </select>
            </Field>
            <Field label="MonedaP" htmlFor="pm-mon">
              <select id="pm-mon" className="facturas-input" value={monedaPago} onChange={(e) => setMonedaPago(e.target.value)}>
                <option value="MXN">MXN</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
              </select>
            </Field>
            <Field label="TipoCambioP" htmlFor="pm-tc">
              <input id="pm-tc" type="number" step="0.0001" min="0.0001" className="facturas-input" value={tipoCambioPago} onChange={(e) => setTipoCambioPago(e.target.value)} />
            </Field>
          </div>
        </section>

        <section className="facturas-form-section">
          <h3 className="facturas-form-section__title">
            Facturas PPD Relacionadas ({facturasPpd.length} con saldo pendiente)
          </h3>

          {facturasPpd.length === 0 ? (
            <div className="facturas-readonly">
              No hay facturas PPD abiertas para aplicar pago.
            </div>
          ) : (
            <div>
              <div className="proto-multi-head proto-multi-head--c">
                <span />
                <span>Factura / Saldo Pendiente</span>
                <span>Importe Pago</span>
                <span>Equiv. DR</span>
                <span>ObjetoImpDR</span>
              </div>

              <div className="proto-multi-list">
                {facturasPpd.map((f) => {
                  const id = Number(f.id_factura);
                  const item = asignaciones[id] || {};
                  const selected = Boolean(item.selected);
                  const monDr = f.moneda || 'MXN';
                  return (
                    <div
                      key={id}
                      className={`proto-multi-item proto-multi-item--c${selected ? ' is-selected' : ''}`}
                    >
                      <input
                        type="checkbox"
                        className="proto-multi-item__check"
                        checked={selected}
                        onChange={() => toggleFactura(f)}
                        aria-label={`Incluir ${f.folio || f.uuid_fiscal}`}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: '0.83rem', color: '#f1f5f9', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {f.folio || f.uuid_fiscal.slice(0, 12)} · {f.empresa || 'Sin empresa'}
                        </div>
                        <div className="facturas-table__sub">
                          Saldo: <strong style={{ color: '#fcd34d' }}>{formatoMonedaDivisa(f.saldo, monDr)}</strong> · {f.uuid_fiscal.slice(0, 12)}...
                        </div>
                      </div>

                      <div className="proto-multi-field">
                        <span className="proto-multi-field__label">Importe ({monDr})</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          className="facturas-input facturas-input--compact"
                          placeholder={`Monto (${monDr})`}
                          value={item.monto || ''}
                          disabled={!selected}
                          onChange={(e) => updateAsig(id, 'monto', e.target.value)}
                        />
                      </div>

                      <div className="proto-multi-field">
                        <span className="proto-multi-field__label">EquivalenciaDR</span>
                        <input
                          type="number"
                          step="0.0001"
                          min="0.0001"
                          className="facturas-input facturas-input--compact"
                          title="EquivalenciaDR"
                          placeholder="1.0000"
                          value={item.equivalencia_dr || '1'}
                          disabled={!selected}
                          onChange={(e) => updateAsig(id, 'equivalencia_dr', e.target.value)}
                        />
                      </div>

                      <div className="proto-multi-field">
                        <span className="proto-multi-field__label">ObjetoImpDR</span>
                        <select
                          className="facturas-input facturas-input--compact"
                          title="ObjetoImpDR"
                          value={item.objeto_imp_dr || '02'}
                          disabled={!selected}
                          onChange={(e) => updateAsig(id, 'objeto_imp_dr', e.target.value)}
                        >
                          <option value="02">02 Sí objeto</option>
                          <option value="01">01 No objeto</option>
                          <option value="03">03 No oblig.</option>
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </form>
    </Modal>
  );
}
