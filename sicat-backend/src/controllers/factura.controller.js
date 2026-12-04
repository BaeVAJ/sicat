import pool from '../db/pool.js';
import {
  subirPdfFactura,
  subirXmlFactura,
  eliminarArchivoFactura,
  obtenerUrlFirmada,
} from '../services/supabaseStorage.js';
import { enviarErrorInterno, esEnteroPositivo } from '../utils/errorHandler.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const USOS_CFDI_VALIDOS = new Set([
  'G01', 'G02', 'G03',
  'I01', 'I02', 'I03', 'I04', 'I05', 'I06', 'I07', 'I08',
  'D01', 'D02', 'D03', 'D04', 'D05', 'D06', 'D07', 'D08', 'D09', 'D10',
  'P01', 'CP01', 'CN01', 'S01',
]);

const MOTIVOS_CANCELACION_SAT = new Set(['01', '02', '03', '04']);

function esUuidValido(valor) {
  return typeof valor === 'string' && UUID_REGEX.test(valor.trim());
}

function normalizarUuid(valor) {
  return typeof valor === 'string' ? valor.trim().toLowerCase() : '';
}

function redondear2(valor) {
  const num = Number(valor);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

/**
 * Calcula la fecha límite legal para expedir un Complemento de Pago (REP 2.0):
 * el 5.º día natural del mes calendario inmediato siguiente a `fechaPago` (RMF 2.7.1.32).
 */
export function calcularFechaLimiteRep(fechaPago) {
  const tz = process.env.APP_TIMEZONE || 'America/Mexico_City';
  let anio;
  let mes;

  if (typeof fechaPago === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fechaPago.trim())) {
    const partes = fechaPago.trim().split('-').map(Number);
    anio = partes[0];
    mes = partes[1];
  } else {
    const d = fechaPago ? new Date(fechaPago) : new Date();
    const validDate = Number.isNaN(d.getTime()) ? new Date() : d;
    const fechaStr = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(validDate);
    const partes = fechaStr.split('-').map(Number);
    anio = partes[0];
    mes = partes[1];
  }

  const nextAnio = mes === 12 ? anio + 1 : anio;
  const nextMes = mes === 12 ? 1 : mes + 1;
  return `${nextAnio}-${String(nextMes).padStart(2, '0')}-05`;
}

async function limpiarArchivosSubidos(paths = []) {
  for (const p of paths) {
    if (!p) continue;
    await eliminarArchivoFactura(p).catch(() => {});
  }
}

async function subirArchivosAdjuntos(files = {}) {
  const pdfFile = (files.archivo_pdf && files.archivo_pdf[0]) || (files.archivo && files.archivo[0]) || null;
  const xmlFile = (files.archivo_xml && files.archivo_xml[0]) || null;

  let pdfUrl = null;
  let xmlUrl = null;
  const uploadedPaths = [];

  try {
    if (pdfFile) {
      const pdfRes = await subirPdfFactura(pdfFile.buffer, pdfFile.originalname);
      pdfUrl = pdfRes.url || null;
      if (pdfUrl) uploadedPaths.push(pdfUrl);
    }
    if (xmlFile) {
      const xmlRes = await subirXmlFactura(xmlFile.buffer, xmlFile.originalname);
      xmlUrl = xmlRes.url || null;
      if (xmlUrl) uploadedPaths.push(xmlUrl);
    }
    return { pdfUrl, xmlUrl, uploadedPaths };
  } catch (err) {
    await limpiarArchivosSubidos(uploadedPaths);
    throw err;
  }
}

function construirNombreXml(xmlPath, nombreBase) {
  let base = nombreBase ? String(nombreBase).trim() : '';
  if (!base && xmlPath) {
    base = String(xmlPath).split('/').pop()?.split('?')[0] || '';
  }
  base = base.replace(/\.xml$/i, '').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^_+|_+$/g, '');
  return `${base || 'comprobante'}.xml`;
}

async function generarUrlsFirmadas({ pdfPath, xmlPath, tipo, nombreBase }) {
  const tipoNorm = String(tipo || '').trim().toLowerCase();
  let pdfSignedUrl = null;
  let xmlSignedUrl = null;
  const xmlFilename = xmlPath ? construirNombreXml(xmlPath, nombreBase) : null;

  if (pdfPath) {
    try {
      pdfSignedUrl = await obtenerUrlFirmada(pdfPath, 3600);
    } catch (e) {
      console.warn('[Facturas] Error firmando PDF:', e?.message || e);
    }
  }
  if (xmlPath) {
    try {
      xmlSignedUrl = await obtenerUrlFirmada(xmlPath, 3600, { download: xmlFilename });
    } catch (e) {
      console.warn('[Facturas] Error firmando XML:', e?.message || e);
    }
  }

  const payload = {
    url: null,
    pdf_url: pdfSignedUrl,
    xml_url: xmlSignedUrl,
    ...(xmlFilename ? { xml_filename: xmlFilename } : {}),
  };

  if (tipoNorm === 'pdf') {
    return pdfSignedUrl
      ? { ok: true, data: { ...payload, url: pdfSignedUrl } }
      : { ok: false, status: 404, error: 'No hay archivo PDF disponible' };
  }
  if (tipoNorm === 'xml') {
    return xmlSignedUrl
      ? { ok: true, data: { ...payload, url: xmlSignedUrl } }
      : { ok: false, status: 404, error: 'No hay archivo XML disponible' };
  }

  const primary = pdfSignedUrl || xmlSignedUrl;
  return primary
    ? { ok: true, data: { ...payload, url: primary } }
    : { ok: false, status: 404, error: 'El registro no tiene archivos asociados disponibles' };
}

async function resolverCodigoYFormaPago(db, codigoPagoRaw, formaManualRaw) {
  const codigo = typeof codigoPagoRaw === 'string' && codigoPagoRaw.trim() !== ''
    ? codigoPagoRaw.trim()
    : null;
  const formaManual = typeof formaManualRaw === 'string' && formaManualRaw.trim() !== ''
    ? formaManualRaw.trim().slice(0, 100)
    : null;

  if (!codigo) {
    return { codigo_pago: null, forma_pago: formaManual };
  }

  const { rows } = await db.query(
    'SELECT codigo_pago, descripcion FROM CODIGO_PAGO WHERE codigo_pago = $1',
    [codigo]
  );

  if (!rows[0]) {
    const err = new Error(`El código de pago "${codigo}" no existe en el catálogo SAT`);
    err.status = 400;
    throw err;
  }

  return {
    codigo_pago: rows[0].codigo_pago,
    forma_pago: formaManual || `${rows[0].codigo_pago} - ${rows[0].descripcion}`.slice(0, 100),
  };
}

async function recalcularFacturaPpd(db, idFactura) {
  const { rows: [factura] } = await db.query(
    'SELECT id_factura, tipo_comprobante, metodo_pago, monto_total, estado FROM FACTURA WHERE id_factura = $1 FOR UPDATE',
    [idFactura]
  );
  if (!factura || factura.tipo_comprobante !== 'I') return null;

  const { rows: [ncRow] } = await db.query(
    "SELECT COALESCE(SUM(monto_total), 0) AS total_nc FROM FACTURA WHERE tipo_comprobante = 'E' AND id_factura_relacionada = $1 AND estado <> 'CANCELADO'",
    [idFactura]
  );
  const totalNc = redondear2(ncRow?.total_nc || 0);

  const { rows: doctos } = await db.query(
    `
      SELECT d.id_docto, d.monto_pago
      FROM COMPLEMENTO_DOCTO d
      JOIN COMPLEMENTO_PAGO cp ON cp.id_complemento = d.id_complemento
      WHERE d.id_factura = $1 AND cp.estatus_rep IN ('PENDIENTE_REP', 'TIMBRADO')
      ORDER BY cp.fecha_pago ASC, d.id_docto ASC
    `,
    [idFactura]
  );

  let saldo = redondear2(Math.max(Number(factura.monto_total) - totalNc, 0));
  let pagadoRep = 0;

  for (let i = 0; i < doctos.length; i++) {
    const d = doctos[i];
    const monto = redondear2(d.monto_pago);
    const saldoAnt = redondear2(saldo);
    const saldoInsoluto = redondear2(Math.max(saldoAnt - monto, 0));
    pagadoRep = redondear2(pagadoRep + monto);
    saldo = saldoInsoluto;

    await db.query(
      'UPDATE COMPLEMENTO_DOCTO SET num_parcialidad = $1, saldo_anterior = $2, saldo_insoluto = $3 WHERE id_docto = $4',
      [i + 1, saldoAnt, saldoInsoluto, d.id_docto]
    );
  }

  let nuevoEstado = factura.estado;
  if (factura.estado !== 'CANCELADO' && factura.metodo_pago === 'PPD') {
    const total = redondear2(factura.monto_total);
    const cubierto = redondear2(totalNc + pagadoRep);
    if (total > 0 && cubierto >= total) nuevoEstado = 'PAGADO';
    else if (cubierto > 0) nuevoEstado = 'PAGO_PARCIAL';
    else nuevoEstado = 'PENDIENTE';

    await db.query('UPDATE FACTURA SET estado = $1 WHERE id_factura = $2', [nuevoEstado, idFactura]);
  }

  return { nuevoEstado, totalNc, pagadoRep, saldoRestante: saldo };
}

function calcularEstadoPlazoRep(fechaLimiteStr, estatusRep) {
  if (estatusRep !== 'PENDIENTE_REP' || !fechaLimiteStr) return null;
  const tz = process.env.APP_TIMEZONE || 'America/Mexico_City';
  const hoyStr = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
  const limiteStr = String(fechaLimiteStr).slice(0, 10);
  const diffMs = Date.parse(`${limiteStr}T00:00:00Z`) - Date.parse(`${hoyStr}T00:00:00Z`);
  const diasRestantes = Math.round(diffMs / (1000 * 60 * 60 * 24));

  return {
    dias_restantes: diasRestantes,
    situacion: diasRestantes < 0 ? 'VENCIDO' : diasRestantes <= 3 ? 'POR_VENCER' : 'EN_TIEMPO',
  };
}

async function obtenerCentroFacturasData() {
  const [factRes, compRes, doctoRes] = await Promise.all([
    pool.query(`
      SELECT f.*,
             c.fecha_compra,
             e.nombre AS empresa,
             p.nombre AS proveedor,
             COALESCE(prod_agg.productos, '[]'::json) AS productos,
             COALESCE(prod_agg.productos_texto, '') AS productos_texto
      FROM FACTURA f
      LEFT JOIN COMPRA c ON c.id_compra = f.id_compra
      LEFT JOIN EMPRESA e ON e.id_empresa = c.id_empresa
      LEFT JOIN PROVEEDOR p ON p.id_proveedor = c.id_proveedor
      LEFT JOIN (
        SELECT dc.id_compra,
               JSON_AGG(
                 JSON_BUILD_OBJECT(
                   'id_producto', pr.id_producto,
                   'nombre', pr.nombre,
                   'marca', pr.marca,
                   'modelo', pr.modelo,
                   'cantidad', dc.cantidad
                 )
                 ORDER BY pr.nombre ASC
               ) AS productos,
               STRING_AGG(
                 TRIM(CONCAT_WS(' ', pr.nombre, pr.marca, pr.modelo)),
                 ' · '
                 ORDER BY pr.nombre ASC
               ) AS productos_texto
        FROM DETALLE_COMPRA dc
        JOIN PRODUCTO pr ON pr.id_producto = dc.id_producto
        GROUP BY dc.id_compra
      ) prod_agg ON prod_agg.id_compra = f.id_compra
      ORDER BY f.fecha_emision DESC, f.id_factura DESC
    `),
    pool.query(`
      SELECT cp.*, cod.descripcion AS codigo_descripcion
      FROM COMPLEMENTO_PAGO cp
      LEFT JOIN CODIGO_PAGO cod ON cod.codigo_pago = cp.codigo_pago
      ORDER BY cp.fecha_pago DESC, cp.id_complemento DESC
    `),
    pool.query(`
      SELECT d.*, f.uuid_fiscal, f.folio AS factura_folio, f.moneda AS factura_moneda,
             cp.uuid_complemento, cp.folio AS complemento_folio, cp.fecha_pago,
             cp.fecha_limite_rep, cp.codigo_pago, cp.forma_pago,
             cp.moneda_pago, cp.tipo_cambio_pago, cp.estatus_rep,
             cp.url_pdf, cp.url_xml
      FROM COMPLEMENTO_DOCTO d
      JOIN FACTURA f ON f.id_factura = d.id_factura
      JOIN COMPLEMENTO_PAGO cp ON cp.id_complemento = d.id_complemento
      ORDER BY cp.fecha_pago ASC, d.id_docto ASC
    `),
  ]);

  const notasPorFactura = new Map();
  for (const row of factRes.rows) {
    if (row.tipo_comprobante === 'E' && row.id_factura_relacionada) {
      const k = Number(row.id_factura_relacionada);
      if (!notasPorFactura.has(k)) notasPorFactura.set(k, []);
      notasPorFactura.get(k).push(row);
    }
  }

  const doctosPorFactura = new Map();
  const doctosPorComplemento = new Map();
  for (const d of doctoRes.rows) {
    const kf = Number(d.id_factura);
    if (!doctosPorFactura.has(kf)) doctosPorFactura.set(kf, []);
    doctosPorFactura.get(kf).push(d);

    const kc = Number(d.id_complemento);
    if (!doctosPorComplemento.has(kc)) doctosPorComplemento.set(kc, []);
    doctosPorComplemento.get(kc).push(d);
  }

  const resumenMonedaMap = new Map();
  const asegurarMoneda = (moneda) => {
    const m = String(moneda || 'MXN').toUpperCase();
    if (!resumenMonedaMap.has(m)) {
      resumenMonedaMap.set(m, { moneda: m, count: 0, facturado: 0, pagado: 0, saldo: 0, ppd_abiertas: 0 });
    }
    return resumenMonedaMap.get(m);
  };

  const facturas = factRes.rows.map((f) => {
    const id = Number(f.id_factura);
    const notasCredito = notasPorFactura.get(id) || [];
    const montoNotasCredito = redondear2(
      notasCredito
        .filter((n) => n.estado !== 'CANCELADO')
        .reduce((acc, n) => acc + Number(n.monto_total || 0), 0)
    );
    const pagos = doctosPorFactura.get(id) || [];
    const pagosActivos = pagos.filter((p) => p.estatus_rep !== 'CANCELADO');
    const pagadoRep = redondear2(pagosActivos.reduce((acc, p) => acc + Number(p.monto_pago || 0), 0));

    const total = redondear2(f.monto_total);
    let pagado = 0;
    let saldo = 0;
    if (f.tipo_comprobante === 'E' || f.estado === 'CANCELADO') {
      pagado = f.estado === 'CANCELADO' ? 0 : total;
      saldo = 0;
    } else if (f.metodo_pago === 'PUE') {
      pagado = total;
      saldo = 0;
    } else {
      pagado = pagadoRep;
      saldo = redondear2(Math.max(total - montoNotasCredito - pagadoRep, 0));
    }

    if (f.tipo_comprobante === 'I' && f.estado !== 'CANCELADO') {
      const bucket = asegurarMoneda(f.moneda);
      bucket.count += 1;
      bucket.facturado = redondear2(bucket.facturado + total);
      bucket.pagado = redondear2(bucket.pagado + pagado);
      bucket.saldo = redondear2(bucket.saldo + saldo);
      if (f.metodo_pago === 'PPD' && saldo > 0) bucket.ppd_abiertas += 1;
    }

    return {
      ...f,
      total,
      pagado,
      saldo,
      monto_notas_credito: montoNotasCredito,
      notas_credito: notasCredito,
      pagos,
      productos: Array.isArray(f.productos) ? f.productos : [],
      productos_texto: f.productos_texto || '',
      reps_pendientes: pagosActivos.filter((p) => p.estatus_rep === 'PENDIENTE_REP').length,
    };
  });

  const alertasRep = [];
  const complementos = compRes.rows.map((c) => {
    const plazo = calcularEstadoPlazoRep(c.fecha_limite_rep, c.estatus_rep);
    const docs = doctosPorComplemento.get(Number(c.id_complemento)) || [];
    const enriquecido = {
      ...c,
      ...(plazo || {}),
      documentos: docs,
    };
    if (plazo) {
      alertasRep.push({
        id_complemento: c.id_complemento,
        fecha_pago: c.fecha_pago,
        fecha_limite_rep: String(c.fecha_limite_rep).slice(0, 10),
        monto_total: Number(c.monto_total),
        moneda_pago: c.moneda_pago,
        dias_restantes: plazo.dias_restantes,
        situacion: plazo.situacion,
        facturas: docs.map((d) => d.factura_folio || d.uuid_fiscal.slice(0, 8)),
      });
    }
    return enriquecido;
  });

  return {
    facturas,
    complementos,
    alertas_rep: alertasRep,
    totales_por_moneda: Array.from(resumenMonedaMap.values()),
  };
}

export async function getCatalogos(_req, res) {
  try {
    const [formasRes, comprasRes] = await Promise.all([
      pool.query('SELECT codigo_pago, descripcion FROM CODIGO_PAGO ORDER BY codigo_pago ASC'),
      pool.query(`
        SELECT c.id_compra, c.fecha_compra, c.total,
               c.id_empresa, e.nombre AS empresa,
               c.id_proveedor, p.nombre AS proveedor
        FROM COMPRA c
        LEFT JOIN EMPRESA e ON e.id_empresa = c.id_empresa
        LEFT JOIN PROVEEDOR p ON p.id_proveedor = c.id_proveedor
        ORDER BY c.fecha_compra DESC, c.id_compra DESC
      `),
    ]);

    return res.json({
      formas_pago: formasRes.rows,
      compras: comprasRes.rows,
    });
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.getCatalogos');
  }
}

export async function getAll(_req, res) {
  try {
    const { facturas } = await obtenerCentroFacturasData();
    return res.json(facturas);
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.getAll');
  }
}

export async function getCentro(_req, res) {
  try {
    const data = await obtenerCentroFacturasData();
    return res.json(data);
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.getCentro');
  }
}

export async function crearFactura(req, res) {
  const {
    id_compra,
    tipo_comprobante,
    id_factura_relacionada,
    uuid_fiscal,
    uuid_sustituye,
    folio,
    rfc_emisor,
    rfc_receptor,
    fecha_emision,
    moneda,
    tipo_cambio,
    monto_subtotal,
    monto_descuento,
    monto_iva,
    monto_ieps,
    monto_retenciones,
    monto_total,
    metodo_pago,
    forma_pago,
    uso_cfdi,
  } = req.body || {};

  if (!esUuidValido(uuid_fiscal)) {
    return res.status(400).json({ error: 'UUID fiscal inválido' });
  }
  const uuidNorm = normalizarUuid(uuid_fiscal);

  let uuidSustNorm = null;
  if (uuid_sustituye !== undefined && uuid_sustituye !== null && String(uuid_sustituye).trim() !== '') {
    if (!esUuidValido(uuid_sustituye)) {
      return res.status(400).json({ error: 'UUID que sustituye es inválido' });
    }
    uuidSustNorm = normalizarUuid(uuid_sustituye);
  }

  const tipoComp = String(tipo_comprobante || 'I').trim().toUpperCase();
  if (tipoComp !== 'I' && tipoComp !== 'E') {
    return res.status(400).json({ error: 'El tipo de comprobante debe ser I o E' });
  }

  let compraId = null;
  if (id_compra !== undefined && id_compra !== null && String(id_compra).trim() !== '') {
    if (!esEnteroPositivo(id_compra)) return res.status(400).json({ error: 'ID de compra inválido' });
    compraId = Number(id_compra);
  }

  let relId = null;
  if (id_factura_relacionada !== undefined && id_factura_relacionada !== null && String(id_factura_relacionada).trim() !== '') {
    if (!esEnteroPositivo(id_factura_relacionada)) return res.status(400).json({ error: 'ID de factura relacionada inválido' });
    relId = Number(id_factura_relacionada);
  }

  const subtotal = redondear2(monto_subtotal || 0);
  const descuento = redondear2(monto_descuento || 0);
  const iva = redondear2(monto_iva || 0);
  const ieps = redondear2(monto_ieps || 0);
  const retenciones = redondear2(monto_retenciones || 0);
  if (subtotal < 0 || descuento < 0 || iva < 0 || ieps < 0 || retenciones < 0) {
    return res.status(400).json({ error: 'Los montos fiscales no pueden ser negativos' });
  }

  const totalCalculado = redondear2(subtotal - descuento + iva + ieps - retenciones);
  const totalFinal = monto_total !== undefined && monto_total !== null && String(monto_total).trim() !== ''
    ? redondear2(monto_total)
    : totalCalculado;
  if (totalFinal <= 0) {
    return res.status(400).json({ error: 'El total del CFDI debe ser mayor a cero' });
  }

  const monedaNorm = String(moneda || 'MXN').trim().toUpperCase().slice(0, 3);
  const tc = Number(tipo_cambio || 1);
  if (!Number.isFinite(tc) || tc <= 0) {
    return res.status(400).json({ error: 'El tipo de cambio debe ser mayor a cero' });
  }

  const metodo = tipoComp === 'E' ? 'PUE' : String(metodo_pago || 'PUE').trim().toUpperCase();
  if (metodo !== 'PUE' && metodo !== 'PPD') {
    return res.status(400).json({ error: 'Método de pago debe ser PUE o PPD' });
  }
  const formaNorm = metodo === 'PPD'
    ? (forma_pago ? String(forma_pago).trim().slice(0, 10) : '99')
    : (forma_pago ? String(forma_pago).trim().slice(0, 10) : null);

  const usoNorm = String(uso_cfdi || (tipoComp === 'E' ? 'G02' : 'G01')).trim().toUpperCase();
  if (!USOS_CFDI_VALIDOS.has(usoNorm)) {
    return res.status(400).json({ error: 'Uso CFDI inválido' });
  }
  const estadoInicial = tipoComp === 'E' || metodo === 'PUE' ? 'PAGADO' : 'PENDIENTE';

  let uploadedPaths = [];
  const client = await pool.connect();
  try {
    const upload = await subirArchivosAdjuntos(req.files);
    uploadedPaths = upload.uploadedPaths;

    await client.query('BEGIN');

    if (tipoComp === 'E' && relId) {
      const { rows: [rel] } = await client.query(
        'SELECT id_factura, tipo_comprobante, estado FROM FACTURA WHERE id_factura = $1 FOR UPDATE',
        [relId]
      );
      if (!rel || rel.tipo_comprobante !== 'I' || rel.estado === 'CANCELADO') {
        await client.query('ROLLBACK');
        await limpiarArchivosSubidos(uploadedPaths);
        return res.status(400).json({ error: 'La factura relacionada debe ser un ingreso vigente' });
      }
      const resumenRel = await recalcularFacturaPpd(client, relId);
      if (resumenRel && totalFinal > resumenRel.saldoRestante) {
        await client.query('ROLLBACK');
        await limpiarArchivosSubidos(uploadedPaths);
        return res.status(400).json({
          error: `La Nota de Crédito (${totalFinal}) excede el saldo pendiente (${resumenRel.saldoRestante})`,
        });
      }
    }

    const { rows: [creada] } = await client.query(
      `
        INSERT INTO FACTURA (
          id_compra, tipo_comprobante, id_factura_relacionada, uuid_fiscal, uuid_sustituye,
          folio, rfc_emisor, rfc_receptor, fecha_emision, moneda, tipo_cambio,
          monto_subtotal, monto_descuento, monto_iva, monto_ieps, monto_retenciones, monto_total,
          metodo_pago, forma_pago, uso_cfdi, archivo_url, archivo_xml_url, estado
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
        RETURNING *
      `,
      [
        compraId,
        tipoComp,
        tipoComp === 'E' ? relId : null,
        uuidNorm,
        uuidSustNorm,
        folio ? String(folio).trim().slice(0, 50) : null,
        rfc_emisor ? String(rfc_emisor).trim().toUpperCase().slice(0, 13) : null,
        rfc_receptor ? String(rfc_receptor).trim().toUpperCase().slice(0, 13) : null,
        fecha_emision || new Date(),
        monedaNorm,
        tc,
        subtotal,
        descuento,
        iva,
        ieps,
        retenciones,
        totalFinal,
        metodo,
        formaNorm,
        usoNorm,
        upload.pdfUrl,
        upload.xmlUrl,
        estadoInicial,
      ]
    );

    if (tipoComp === 'E' && relId) {
      await recalcularFacturaPpd(client, relId);
    }

    await client.query('COMMIT');
    return res.status(201).json(creada);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    await limpiarArchivosSubidos(uploadedPaths);
    if (err?.code === '23505') {
      return res.status(409).json({ error: 'Ya existe un CFDI registrado con ese UUID fiscal' });
    }
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return enviarErrorInterno(res, err, 'factura.crearFactura');
  } finally {
    client.release();
  }
}

export async function cancelarFactura(req, res) {
  if (!esEnteroPositivo(req.params.id)) return res.status(400).json({ error: 'ID inválido' });
  const idFactura = Number(req.params.id);
  const { motivo_cancelacion, uuid_sustituye } = req.body || {};

  const motivo = String(motivo_cancelacion || '02').trim();
  if (!MOTIVOS_CANCELACION_SAT.has(motivo)) {
    return res.status(400).json({ error: 'Motivo de cancelación SAT inválido (usa 01, 02, 03 o 04)' });
  }

  let uuidSust = null;
  if (uuid_sustituye !== undefined && uuid_sustituye !== null && String(uuid_sustituye).trim() !== '') {
    if (!esUuidValido(uuid_sustituye)) {
      return res.status(400).json({ error: 'UUID sustituto inválido' });
    }
    uuidSust = normalizarUuid(uuid_sustituye);
  }

  if (motivo === '01' && !uuidSust) {
    return res.status(400).json({ error: 'El motivo 01 (con relación) exige indicar el UUID del nuevo CFDI sustituto' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [factura] } = await client.query(
      `
        UPDATE FACTURA
        SET estado = 'CANCELADO', motivo_cancelacion = $1, uuid_sustituye = COALESCE($2, uuid_sustituye)
        WHERE id_factura = $3
        RETURNING *
      `,
      [motivo, uuidSust, idFactura]
    );
    if (!factura) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Factura no encontrada' });
    }
    if (factura.tipo_comprobante === 'E' && factura.id_factura_relacionada) {
      await recalcularFacturaPpd(client, factura.id_factura_relacionada);
    }
    await client.query('COMMIT');
    return res.json(factura);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return enviarErrorInterno(res, err, 'factura.cancelarFactura');
  } finally {
    client.release();
  }
}

export async function eliminarFactura(req, res) {
  if (!esEnteroPositivo(req.params.id)) return res.status(400).json({ error: 'ID inválido' });
  const idFactura = Number(req.params.id);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const { rows: [factura] } = await client.query(
      'DELETE FROM FACTURA WHERE id_factura = $1 RETURNING *',
      [idFactura]
    );
    if (!factura) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Factura no encontrada' });
    }
    if (factura.tipo_comprobante === 'E' && factura.id_factura_relacionada) {
      await recalcularFacturaPpd(client, factura.id_factura_relacionada);
    }
    await client.query('COMMIT');

    await limpiarArchivosSubidos([factura.archivo_url, factura.archivo_xml_url]);
    return res.json({ deleted: true });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return enviarErrorInterno(res, err, 'factura.eliminarFactura');
  } finally {
    client.release();
  }
}

export async function getUrlFactura(req, res) {
  if (!esEnteroPositivo(req.params.id)) return res.status(400).json({ error: 'ID inválido' });
  try {
    const { rows } = await pool.query(
      'SELECT folio, uuid_fiscal, archivo_url, archivo_xml_url FROM FACTURA WHERE id_factura = $1',
      [Number(req.params.id)]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Factura no encontrada' });
    const nombreBase = rows[0].folio
      ? `CFDI_${rows[0].folio}`
      : rows[0].uuid_fiscal
        ? `CFDI_${rows[0].uuid_fiscal}`
        : 'cfdi';
    const out = await generarUrlsFirmadas({
      pdfPath: rows[0].archivo_url,
      xmlPath: rows[0].archivo_xml_url,
      tipo: req.query.tipo,
      nombreBase,
    });
    return out.ok ? res.json(out.data) : res.status(out.status).json({ error: out.error });
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.getUrlFactura');
  }
}

export async function crearComplementoMulti(req, res) {
  const {
    estatus_rep,
    uuid_complemento,
    uuid_sustituye,
    folio,
    fecha_emision,
    fecha_pago,
    codigo_pago,
    forma_pago,
    moneda_pago,
    tipo_cambio_pago,
    documentos: doctosRaw,
  } = req.body || {};

  const estatusNorm = String(estatus_rep || (uuid_complemento ? 'TIMBRADO' : 'PENDIENTE_REP'))
    .trim()
    .toUpperCase();
  if (estatusNorm !== 'TIMBRADO' && estatusNorm !== 'PENDIENTE_REP') {
    return res.status(400).json({ error: 'El estatus del REP debe ser TIMBRADO o PENDIENTE_REP' });
  }

  let uuidCompNorm = null;
  if (uuid_complemento !== undefined && uuid_complemento !== null && String(uuid_complemento).trim() !== '') {
    if (!esUuidValido(uuid_complemento)) {
      return res.status(400).json({ error: 'El UUID del complemento es inválido' });
    }
    uuidCompNorm = normalizarUuid(uuid_complemento);
  }
  if (estatusNorm === 'TIMBRADO' && !uuidCompNorm) {
    return res.status(400).json({ error: 'Para registrar un REP TIMBRADO debes indicar su UUID fiscal (o marca "PENDIENTE_REP")' });
  }

  let uuidSustNorm = null;
  if (uuid_sustituye !== undefined && uuid_sustituye !== null && String(uuid_sustituye).trim() !== '') {
    if (!esUuidValido(uuid_sustituye)) return res.status(400).json({ error: 'UUID sustituto inválido' });
    uuidSustNorm = normalizarUuid(uuid_sustituye);
  }

  const monedaPagoNorm = String(moneda_pago || 'MXN').trim().toUpperCase().slice(0, 3);
  const tcPago = Number(tipo_cambio_pago || 1);
  if (!Number.isFinite(tcPago) || tcPago <= 0) {
    return res.status(400).json({ error: 'El tipo de cambio del pago debe ser mayor a cero' });
  }

  let documentos;
  try {
    documentos = typeof doctosRaw === 'string' ? JSON.parse(doctosRaw) : doctosRaw;
  } catch {
    return res.status(400).json({ error: 'Formato inválido en documentos relacionados' });
  }

  if (!Array.isArray(documentos) || documentos.length === 0) {
    return res.status(400).json({ error: 'Debes asociar al menos una factura PPD' });
  }

  const vistos = new Set();
  const items = [];
  for (const d of documentos) {
    if (!esEnteroPositivo(d?.id_factura)) return res.status(400).json({ error: 'ID de factura inválido en documentos' });
    const idFact = Number(d.id_factura);
    if (vistos.has(idFact)) return res.status(400).json({ error: 'No repitas la misma factura en el mismo pago' });
    vistos.add(idFact);

    const monto = redondear2(d?.monto_pago);
    if (!Number.isFinite(monto) || monto <= 0) {
      return res.status(400).json({ error: 'Todos los montos aplicados deben ser mayores a cero' });
    }
    const equivDr = Number(d?.equivalencia_dr || 1);
    if (!Number.isFinite(equivDr) || equivDr <= 0) {
      return res.status(400).json({ error: 'La equivalencia cambiaria (EquivalenciaDR) debe ser mayor a cero' });
    }
    const objImpDr = String(d?.objeto_imp_dr || '02').trim().slice(0, 4);

    items.push({
      id_factura: idFact,
      monto_pago: monto,
      equivalencia_dr: equivDr,
      objeto_imp_dr: objImpDr,
    });
  }

  const fechaPagoVal = fecha_pago || new Date().toISOString();
  const fechaLimiteRep = calcularFechaLimiteRep(fechaPagoVal);

  let uploadedPaths = [];
  const client = await pool.connect();

  try {
    const upload = await subirArchivosAdjuntos(req.files);
    uploadedPaths = upload.uploadedPaths;

    await client.query('BEGIN');

    const { codigo_pago: codFinal, forma_pago: formaFinal } = await resolverCodigoYFormaPago(
      client,
      codigo_pago,
      forma_pago
    );

    const doctosPreparados = [];
    let montoTotalPagoMonedaP = 0;

    for (const item of items) {
      const { rows: [fact] } = await client.query(
        'SELECT id_factura, folio, moneda, tipo_comprobante, metodo_pago, estado FROM FACTURA WHERE id_factura = $1 FOR UPDATE',
        [item.id_factura]
      );
      if (!fact) {
        await client.query('ROLLBACK');
        await limpiarArchivosSubidos(uploadedPaths);
        return res.status(404).json({ error: `Factura #${item.id_factura} no encontrada` });
      }
      if (fact.tipo_comprobante !== 'I' || fact.metodo_pago !== 'PPD' || fact.estado === 'CANCELADO') {
        await client.query('ROLLBACK');
        await limpiarArchivosSubidos(uploadedPaths);
        return res.status(400).json({ error: `La factura ${fact.folio || '#' + fact.id_factura} debe ser PPD vigente` });
      }

      const resumen = await recalcularFacturaPpd(client, item.id_factura);
      const saldoActual = resumen.saldoRestante;
      if (item.monto_pago > saldoActual) {
        await client.query('ROLLBACK');
        await limpiarArchivosSubidos(uploadedPaths);
        return res.status(400).json({
          error: `El importe (${item.monto_pago}) supera el saldo pendiente (${saldoActual}) en ${fact.folio || '#' + fact.id_factura}`,
        });
      }

      const { rows: [countRow] } = await client.query(
        `SELECT COUNT(*)::int AS total
         FROM COMPLEMENTO_DOCTO d
         JOIN COMPLEMENTO_PAGO cp ON cp.id_complemento = d.id_complemento
         WHERE d.id_factura = $1 AND cp.estatus_rep IN ('PENDIENTE_REP', 'TIMBRADO')`,
        [item.id_factura]
      );

      const numParcialidad = Number(countRow?.total || 0) + 1;
      const saldoInsoluto = redondear2(Math.max(saldoActual - item.monto_pago, 0));
      const monedaDr = String(fact.moneda || 'MXN').toUpperCase();
      const montoEnMonedaPago = monedaDr === monedaPagoNorm
        ? item.monto_pago
        : redondear2(item.monto_pago / item.equivalencia_dr);
      montoTotalPagoMonedaP = redondear2(montoTotalPagoMonedaP + montoEnMonedaPago);

      doctosPreparados.push({
        id_factura: item.id_factura,
        num_parcialidad: numParcialidad,
        moneda_dr: monedaDr,
        equivalencia_dr: item.equivalencia_dr,
        objeto_imp_dr: item.objeto_imp_dr,
        saldo_anterior: saldoActual,
        monto_pago: item.monto_pago,
        saldo_insoluto: saldoInsoluto,
      });
    }

    const { rows: [comp] } = await client.query(
      `
        INSERT INTO COMPLEMENTO_PAGO (
          uuid_complemento, uuid_sustituye, folio, fecha_emision, fecha_pago, fecha_limite_rep,
          codigo_pago, forma_pago, moneda_pago, tipo_cambio_pago, monto_total, estatus_rep,
          url_pdf, url_xml
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        RETURNING *
      `,
      [
        uuidCompNorm,
        uuidSustNorm,
        folio ? String(folio).trim().slice(0, 50) : null,
        estatusNorm === 'TIMBRADO' ? (fecha_emision || new Date()) : null,
        fechaPagoVal,
        fechaLimiteRep,
        codFinal,
        formaFinal,
        monedaPagoNorm,
        tcPago,
        montoTotalPagoMonedaP,
        estatusNorm,
        upload.pdfUrl,
        upload.xmlUrl,
      ]
    );

    const doctosInsertados = [];
    for (const d of doctosPreparados) {
      const { rows: [row] } = await client.query(
        `
          INSERT INTO COMPLEMENTO_DOCTO (
            id_complemento, id_factura, num_parcialidad, moneda_dr, equivalencia_dr,
            objeto_imp_dr, saldo_anterior, monto_pago, saldo_insoluto
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
          RETURNING *
        `,
        [
          comp.id_complemento,
          d.id_factura,
          d.num_parcialidad,
          d.moneda_dr,
          d.equivalencia_dr,
          d.objeto_imp_dr,
          d.saldo_anterior,
          d.monto_pago,
          d.saldo_insoluto,
        ]
      );
      doctosInsertados.push(row);
      await recalcularFacturaPpd(client, d.id_factura);
    }

    await client.query('COMMIT');
    return res.status(201).json({ ...comp, documentos: doctosInsertados });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    await limpiarArchivosSubidos(uploadedPaths);
    if (err?.code === '23505') {
      return res.status(409).json({ error: 'Ya existe un complemento de pago registrado con ese UUID' });
    }
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return enviarErrorInterno(res, err, 'factura.crearComplementoMulti');
  } finally {
    client.release();
  }
}

export async function timbrarComplemento(req, res) {
  if (!esEnteroPositivo(req.params.id)) return res.status(400).json({ error: 'ID inválido' });
  const idComp = Number(req.params.id);
  const { uuid_complemento, folio, fecha_emision } = req.body || {};

  if (!esUuidValido(uuid_complemento)) {
    return res.status(400).json({ error: 'Debes proporcionar un UUID válido para marcar el REP como TIMBRADO' });
  }
  const uuidCompNorm = normalizarUuid(uuid_complemento);

  let uploadedPaths = [];
  try {
    const upload = await subirArchivosAdjuntos(req.files);
    uploadedPaths = upload.uploadedPaths;

    const { rows: [actual] } = await pool.query(
      'SELECT * FROM COMPLEMENTO_PAGO WHERE id_complemento = $1',
      [idComp]
    );
    if (!actual) {
      await limpiarArchivosSubidos(uploadedPaths);
      return res.status(404).json({ error: 'Complemento no encontrado' });
    }
    if (actual.estatus_rep === 'CANCELADO') {
      await limpiarArchivosSubidos(uploadedPaths);
      return res.status(400).json({ error: 'No se puede timbrar un complemento cancelado' });
    }

    const { rows: [actualizado] } = await pool.query(
      `
        UPDATE COMPLEMENTO_PAGO
        SET uuid_complemento = $1,
            folio = COALESCE($2, folio),
            fecha_emision = COALESCE($3, fecha_emision, NOW()),
            estatus_rep = 'TIMBRADO',
            url_pdf = COALESCE($4, url_pdf),
            url_xml = COALESCE($5, url_xml)
        WHERE id_complemento = $6
        RETURNING *
      `,
      [
        uuidCompNorm,
        folio ? String(folio).trim().slice(0, 50) : null,
        fecha_emision || null,
        upload.pdfUrl,
        upload.xmlUrl,
        idComp,
      ]
    );

    return res.json(actualizado);
  } catch (err) {
    await limpiarArchivosSubidos(uploadedPaths);
    if (err?.code === '23505') {
      return res.status(409).json({ error: 'Ya existe otro complemento con ese UUID' });
    }
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return enviarErrorInterno(res, err, 'factura.timbrarComplemento');
  }
}

export async function cancelarComplemento(req, res) {
  if (!esEnteroPositivo(req.params.id)) return res.status(400).json({ error: 'ID inválido' });
  const idComp = Number(req.params.id);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const { rows: [comp] } = await client.query(
      'SELECT * FROM COMPLEMENTO_PAGO WHERE id_complemento = $1 FOR UPDATE',
      [idComp]
    );
    if (!comp) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Complemento no encontrado' });
    }
    if (comp.estatus_rep === 'CANCELADO') {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Este complemento ya estaba cancelado' });
    }

    await client.query(
      "UPDATE COMPLEMENTO_PAGO SET estatus_rep = 'CANCELADO' WHERE id_complemento = $1",
      [idComp]
    );

    const { rows: doctos } = await client.query(
      'SELECT id_factura FROM COMPLEMENTO_DOCTO WHERE id_complemento = $1',
      [idComp]
    );
    for (const d of doctos) {
      await recalcularFacturaPpd(client, d.id_factura);
    }

    await client.query('COMMIT');
    return res.json({ cancelled: true, id_complemento: idComp });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return enviarErrorInterno(res, err, 'factura.cancelarComplemento');
  } finally {
    client.release();
  }
}

export async function getUrlComplemento(req, res) {
  if (!esEnteroPositivo(req.params.id)) return res.status(400).json({ error: 'ID inválido' });
  try {
    const { rows } = await pool.query(
      'SELECT folio, uuid_complemento, url_pdf, url_xml FROM COMPLEMENTO_PAGO WHERE id_complemento = $1',
      [Number(req.params.id)]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Complemento no encontrado' });
    const nombreBase = rows[0].folio
      ? `REP_${rows[0].folio}`
      : rows[0].uuid_complemento
        ? `REP_${rows[0].uuid_complemento}`
        : 'rep';
    const out = await generarUrlsFirmadas({
      pdfPath: rows[0].url_pdf,
      xmlPath: rows[0].url_xml,
      tipo: req.query.tipo,
      nombreBase,
    });
    return out.ok ? res.json(out.data) : res.status(out.status).json({ error: out.error });
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.getUrlComplemento');
  }
}
