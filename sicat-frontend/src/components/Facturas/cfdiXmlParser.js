// Parser XML CFDI 4.0 (Ingreso I, Egreso E y Complemento de Pago REP 2.0/1.0).
// Funciona tanto en navegador (DOMParser) como en pruebas Node sin DOMParser.

function parseXmlConRegexFallback(xmlText) {
  const nodes = [];
  const stack = [];
  const tagRegex = /<(\/?)([a-zA-Z0-9_:-]+)([^>]*?)(\/?)>/g;
  let match;

  while ((match = tagRegex.exec(xmlText)) !== null) {
    const [, closing, fullName, attrStr, selfClosing] = match;
    if (fullName.startsWith('?') || fullName.startsWith('!')) continue;
    if (closing) {
      stack.pop();
      continue;
    }

    const localName = fullName.includes(':') ? fullName.split(':').pop() : fullName;
    const attrs = {};
    const attrRegex = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let am;
    while ((am = attrRegex.exec(attrStr)) !== null) {
      attrs[am[1]] = am[2] ?? am[3] ?? '';
    }

    const parent = stack[stack.length - 1] || null;
    const node = {
      localName,
      fullName,
      parentLocalName: parent ? parent.localName : null,
      children: [],
      getAttribute: (name) => (Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null),
      hasAttribute: (name) => Object.prototype.hasOwnProperty.call(attrs, name),
    };
    if (parent) parent.children.push(node);
    nodes.push(node);
    if (!selfClosing) stack.push(node);
  }

  return nodes;
}

function leerNodosXml(xmlText) {
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
    const all = Array.from(doc.getElementsByTagName('*'));
    return all.map((el) => ({
      localName: el.localName || el.nodeName.split(':').pop(),
      fullName: el.nodeName,
      parentLocalName: el.parentElement
        ? el.parentElement.localName || el.parentElement.nodeName.split(':').pop()
        : null,
      children: Array.from(el.children || []).map((c) => ({
        localName: c.localName || c.nodeName.split(':').pop(),
        getAttribute: (n) => c.getAttribute(n),
        hasAttribute: (n) => c.hasAttribute(n),
        children: Array.from(c.children || []).map((gc) => ({
          localName: gc.localName || gc.nodeName.split(':').pop(),
          getAttribute: (n) => gc.getAttribute(n),
          hasAttribute: (n) => gc.hasAttribute(n),
        })),
      })),
      getAttribute: (name) => el.getAttribute(name),
      hasAttribute: (name) => el.hasAttribute(name),
    }));
  }
  return parseXmlConRegexFallback(xmlText);
}

function limpiarUndefined(obj) {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== '')
  );
}

/**
 * Parsea un CFDI de Ingreso (I) o Egreso / Nota de Crédito (E).
 */
export function parseCfdiFacturaXml(xmlText) {
  const nodos = leerNodosXml(xmlText);
  const primero = (local) => nodos.find((n) => n.localName === local);
  const porNombre = (local) => nodos.filter((n) => n.localName === local);

  const comprobante = primero('Comprobante');
  const emisor = primero('Emisor');
  const receptor = primero('Receptor');
  const timbre = primero('TimbreFiscalDigital');

  const impuestosComprobante =
    porNombre('Impuestos').find((n) => n.parentLocalName === 'Comprobante') ||
    porNombre('Impuestos').slice(-1)[0] ||
    null;

  let montoIva = null;
  let montoIeps = null;
  let montoRetenciones = impuestosComprobante?.getAttribute('TotalImpuestosRetenidos') || null;

  if (impuestosComprobante) {
    const trasladosWrap = impuestosComprobante.children.find((c) => c.localName === 'Traslados');
    const traslados = trasladosWrap?.children?.filter((c) => c.localName === 'Traslado') || [];

    if (traslados.length > 0) {
      const sumaIva = traslados
        .filter((t) => t.getAttribute('Impuesto') === '002')
        .reduce((acc, t) => acc + (parseFloat(t.getAttribute('Importe')) || 0), 0);
      const sumaIeps = traslados
        .filter((t) => t.getAttribute('Impuesto') === '003')
        .reduce((acc, t) => acc + (parseFloat(t.getAttribute('Importe')) || 0), 0);

      if (sumaIva > 0) montoIva = sumaIva.toFixed(2);
      if (sumaIeps > 0) montoIeps = sumaIeps.toFixed(2);
    }

    if (!montoIva) {
      const totalTraslados = impuestosComprobante.getAttribute('TotalImpuestosTrasladados');
      if (totalTraslados != null && totalTraslados !== '') {
        montoIva = totalTraslados;
      }
    }

    if (!montoRetenciones) {
      const retWrap = impuestosComprobante.children.find((c) => c.localName === 'Retenciones');
      const rets = retWrap?.children?.filter((c) => c.localName === 'Retencion') || [];
      const sumaRet = rets.reduce((acc, r) => acc + (parseFloat(r.getAttribute('Importe')) || 0), 0);
      if (sumaRet > 0) montoRetenciones = sumaRet.toFixed(2);
    }
  }

  const cfdiRelacionados = primero('CfdiRelacionados');
  const tipoRelacion = cfdiRelacionados?.getAttribute('TipoRelacion') || null;
  const uuidsRelacionados = porNombre('CfdiRelacionado')
    .map((n) => n.getAttribute('UUID')?.trim().toLowerCase())
    .filter(Boolean);

  const serie = comprobante?.getAttribute('Serie')?.trim();
  const folioAttr = comprobante?.getAttribute('Folio')?.trim();
  const folio = [serie, folioAttr].filter(Boolean).join('-') || null;
  const tipoComprobante = comprobante?.getAttribute('TipoDeComprobante')?.trim().toUpperCase();
  const metodo = comprobante?.getAttribute('MetodoPago')?.trim().toUpperCase();

  return limpiarUndefined({
    uuidFiscal: timbre?.getAttribute('UUID')?.trim().toLowerCase(),
    folio,
    tipoComprobante: ['I', 'E'].includes(tipoComprobante) ? tipoComprobante : null,
    rfcEmisor: emisor?.getAttribute('Rfc')?.trim().toUpperCase(),
    rfcReceptor: receptor?.getAttribute('Rfc')?.trim().toUpperCase(),
    fechaEmision: comprobante?.getAttribute('Fecha')?.split('T')[0],
    moneda: comprobante?.getAttribute('Moneda')?.trim().toUpperCase(),
    tipoCambio: comprobante?.getAttribute('TipoCambio')?.trim(),
    montoSubtotal: comprobante?.getAttribute('SubTotal')?.trim(),
    montoDescuento: comprobante?.getAttribute('Descuento')?.trim(),
    montoIva,
    montoIeps,
    montoRetenciones,
    montoTotal: comprobante?.getAttribute('Total')?.trim(),
    metodoPago: ['PUE', 'PPD'].includes(metodo) ? metodo : null,
    formaPago: comprobante?.getAttribute('FormaPago')?.trim(),
    usoCfdi: receptor?.getAttribute('UsoCFDI')?.trim().toUpperCase(),
    tipoRelacion,
    uuidsRelacionados: uuidsRelacionados.length > 0 ? uuidsRelacionados : null,
  });
}

/**
 * Parsea un CFDI Tipo P (Complemento para Recepción de Pagos 2.0 / 1.0).
 */
export function parseCfdiRepXml(xmlText) {
  const nodos = leerNodosXml(xmlText);
  const primero = (local) => nodos.find((n) => n.localName === local);
  const porNombre = (local) => nodos.filter((n) => n.localName === local);

  const comprobante = primero('Comprobante');
  const timbre = primero('TimbreFiscalDigital');
  const pagos = porNombre('Pago');
  const primerPago = pagos[0] || null;
  const doctos = porNombre('DoctoRelacionado');

  const serie = comprobante?.getAttribute('Serie')?.trim();
  const folioAttr = comprobante?.getAttribute('Folio')?.trim();
  const folio = [serie, folioAttr].filter(Boolean).join('-') || null;

  const sumaMontosPago = pagos.reduce(
    (acc, p) => acc + (parseFloat(p.getAttribute('Monto')) || 0),
    0
  );

  const documentos = doctos.map((d) => ({
    idDocumento: d.getAttribute('IdDocumento')?.trim().toLowerCase() || '',
    folio: [d.getAttribute('Serie')?.trim(), d.getAttribute('Folio')?.trim()].filter(Boolean).join('-') || '',
    numParcialidad: d.getAttribute('NumParcialidad') ? Number(d.getAttribute('NumParcialidad')) : null,
    monedaDR: d.getAttribute('MonedaDR')?.trim().toUpperCase() || 'MXN',
    equivalenciaDR:
      d.getAttribute('EquivalenciaDR')?.trim() ||
      d.getAttribute('TipoCambioDR')?.trim() ||
      '1',
    objetoImpDR: d.getAttribute('ObjetoImpDR')?.trim() || '02',
    impSaldoAnt: d.getAttribute('ImpSaldoAnt')?.trim() || '',
    impPagado: d.getAttribute('ImpPagado')?.trim() || '',
    impSaldoInsoluto: d.getAttribute('ImpSaldoInsoluto')?.trim() || '',
  }));

  const fechaPagoRaw = primerPago?.getAttribute('FechaPago')?.trim() || '';
  const fechaPagoLocal = fechaPagoRaw ? fechaPagoRaw.slice(0, 16) : '';

  return {
    tipoComprobante: comprobante?.getAttribute('TipoDeComprobante')?.trim().toUpperCase() || '',
    uuidComplemento: timbre?.getAttribute('UUID')?.trim().toLowerCase() || '',
    folio: folio || '',
    fechaEmision: comprobante?.getAttribute('Fecha')?.split('T')[0] || '',
    fechaPago: fechaPagoLocal,
    codigoPago: primerPago?.getAttribute('FormaDePagoP')?.trim() || '',
    monedaPago: primerPago?.getAttribute('MonedaP')?.trim().toUpperCase() || 'MXN',
    tipoCambioPago: primerPago?.getAttribute('TipoCambioP')?.trim() || '1',
    montoTotal: sumaMontosPago > 0 ? sumaMontosPago.toFixed(2) : '',
    documentos,
  };
}
