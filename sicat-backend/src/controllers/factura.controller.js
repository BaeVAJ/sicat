import pool from '../db/pool.js';
import { enviarErrorInterno, esEnteroPositivo } from '../utils/errorHandler.js';
import {
  subirPdfFactura,
  subirXmlFactura,
  eliminarArchivoFactura,
  obtenerUrlFirmada,
} from '../services/supabaseStorage.js';

const esFlagActivo = (v) => v === true || v === 'true' || v === '1';

// GET /api/facturas
export async function getAll(req, res) {
  try {
    const { rows } = await pool.query(`
      SELECT f.*, c.fecha_compra, e.nombre AS empresa, p.nombre AS proveedor, f.estado,
             prod.productos
      FROM FACTURA f
      JOIN COMPRA    c ON f.id_compra    = c.id_compra
      JOIN EMPRESA   e ON c.id_empresa   = e.id_empresa
      JOIN PROVEEDOR p ON c.id_proveedor = p.id_proveedor
      LEFT JOIN (
        SELECT dc.id_compra,
               STRING_AGG(DISTINCT CONCAT_WS(' ', pr.nombre, pr.marca, pr.modelo), ', ' ORDER BY CONCAT_WS(' ', pr.nombre, pr.marca, pr.modelo)) AS productos
        FROM DETALLE_COMPRA dc
        JOIN PRODUCTO pr ON pr.id_producto = dc.id_producto
        GROUP BY dc.id_compra
      ) prod ON prod.id_compra = f.id_compra
      ORDER BY f.fecha_emision DESC, f.id_factura DESC
    `);
    res.json(rows);
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.getAll');
  }
}

// GET /api/facturas/buscar?uuid=&folio=&producto=&empresa=&rfc=&desde=&hasta=
export async function buscar(req, res) {
  const { uuid, folio, producto, empresa, rfc, desde, hasta } = req.query;
  const conditions = [];
  const vals = [];
  let i = 1;

  if (uuid)     { conditions.push(`(f.uuid_fiscal::text ILIKE $${i} OR COALESCE(f.folio, '') ILIKE $${i++})`); vals.push(`%${uuid}%`); }
  if (folio)    { conditions.push(`COALESCE(f.folio, '') ILIKE $${i++}`); vals.push(`%${folio}%`); }
  if (producto) { conditions.push(`COALESCE(prod.productos, '') ILIKE $${i++}`); vals.push(`%${producto}%`); }
  if (rfc)      { conditions.push(`(f.rfc_emisor ILIKE $${i} OR f.rfc_receptor ILIKE $${i++})`); vals.push(`%${rfc}%`); }
  if (empresa)  { conditions.push(`e.nombre ILIKE $${i++}`); vals.push(`%${empresa}%`); }
  if (desde)    { conditions.push(`f.fecha_emision >= $${i++}`); vals.push(desde); }
  if (hasta)    { conditions.push(`f.fecha_emision <= $${i++}`); vals.push(hasta); }

  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
  try {
    const { rows } = await pool.query(`
      SELECT f.*, c.fecha_compra, e.nombre AS empresa, p.nombre AS proveedor,
             prod.productos
      FROM FACTURA f
      JOIN COMPRA    c ON f.id_compra    = c.id_compra
      JOIN EMPRESA   e ON c.id_empresa   = e.id_empresa
      JOIN PROVEEDOR p ON c.id_proveedor = p.id_proveedor
      LEFT JOIN (
        SELECT dc.id_compra,
               STRING_AGG(DISTINCT CONCAT_WS(' ', pr.nombre, pr.marca, pr.modelo), ', ' ORDER BY CONCAT_WS(' ', pr.nombre, pr.marca, pr.modelo)) AS productos
        FROM DETALLE_COMPRA dc
        JOIN PRODUCTO pr ON pr.id_producto = dc.id_producto
        GROUP BY dc.id_compra
      ) prod ON prod.id_compra = f.id_compra
      ${where}
      ORDER BY f.fecha_emision DESC, f.id_factura DESC
    `, vals);
    res.json(rows);
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.buscar');
  }
}

// GET /api/facturas/:id/url?tipo=pdf|xml -> Genera URLs firmadas seguras bajo demanda
export async function getUrlPdf(req, res) {
  const { id } = req.params;
  if (!esEnteroPositivo(id)) {
    return res.status(400).json({ error: 'ID de factura inválido' });
  }
  const idFactura = Number(id);
  const tipoSolicitado = String(req.query.tipo || '').trim().toLowerCase();
  if (tipoSolicitado && tipoSolicitado !== 'pdf' && tipoSolicitado !== 'xml') {
    return res.status(400).json({ error: 'Tipo de documento inválido. Usa "pdf" o "xml".' });
  }

  try {
    const { rows } = await pool.query(
      'SELECT id_factura, archivo_url, archivo_xml_url, uuid_fiscal FROM FACTURA WHERE id_factura = $1',
      [idFactura]
    );

    if (!rows[0]) {
      return res.status(404).json({ error: 'Factura no encontrada' });
    }

    const { archivo_url, archivo_xml_url, uuid_fiscal } = rows[0];

    if (!archivo_url && !archivo_xml_url) {
      return res.status(404).json({ error: 'La factura no tiene archivos asociados' });
    }

    let pdfSignedUrl = null;
    let xmlSignedUrl = null;

    if (archivo_url) {
      try {
        pdfSignedUrl = await obtenerUrlFirmada(archivo_url, 3600);
      } catch (e) {
        console.warn('Error firmando URL de PDF:', e.message);
      }
    }

    if (archivo_xml_url) {
      try {
        xmlSignedUrl = await obtenerUrlFirmada(archivo_xml_url, 3600, { download: true });
      } catch (e) {
        console.warn('Error firmando URL de XML:', e.message);
      }
    }

    if (tipoSolicitado === 'xml') {
      if (!xmlSignedUrl) {
        return res.status(404).json({ error: 'No hay archivo XML disponible' });
      }
      return res.json({
        url: xmlSignedUrl,
        pdf_url: pdfSignedUrl,
        xml_url: xmlSignedUrl,
        id_factura: idFactura,
        uuid_fiscal,
      });
    }

    if (tipoSolicitado === 'pdf') {
      if (!pdfSignedUrl) {
        return res.status(404).json({ error: 'No hay archivo PDF disponible' });
      }
      return res.json({
        url: pdfSignedUrl,
        pdf_url: pdfSignedUrl,
        xml_url: xmlSignedUrl,
        id_factura: idFactura,
        uuid_fiscal,
      });
    }

    const primaryUrl = pdfSignedUrl || xmlSignedUrl;

    res.json({
      url: primaryUrl,
      pdf_url: pdfSignedUrl,
      xml_url: xmlSignedUrl,
      id_factura: idFactura,
      uuid_fiscal,
    });
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.getUrlPdf', 'Error al obtener acceso a los archivos');
  }
}

// POST /api/facturas (soporta PDF, XML o ambos mediante multipart/form-data)
export async function create(req, res) {
  const {
    id_compra,
    uuid_fiscal,
    folio,
    rfc_emisor,
    rfc_receptor,
    fecha_emision,
    monto_subtotal,
    monto_iva,
    metodo_pago,
    uso_cfdi,
  } = req.body;

  if (!esEnteroPositivo(id_compra)) {
    return res.status(400).json({ error: 'Debes seleccionar una compra asociada válida', campo: 'id_compra' });
  }
  const uuidNormalizado = typeof uuid_fiscal === 'string' ? uuid_fiscal.trim() : '';
  if (!uuidNormalizado) {
    return res.status(400).json({ error: 'El UUID fiscal es obligatorio', campo: 'uuid_fiscal' });
  }

  const folioNormalizado = folio != null && String(folio).trim() !== ''
    ? String(folio).trim().slice(0, 50)
    : null;

  // Validación de montos: el total (subtotal + IVA) debe ser mayor a cero.
  const subtotal = monto_subtotal === '' || monto_subtotal == null ? 0 : Number(monto_subtotal);
  const iva = monto_iva === '' || monto_iva == null ? 0 : Number(monto_iva);
  if (!Number.isFinite(subtotal) || subtotal < 0) {
    return res.status(400).json({ error: 'El subtotal debe ser un número mayor o igual a cero', campo: 'monto_subtotal' });
  }
  if (!Number.isFinite(iva) || iva < 0) {
    return res.status(400).json({ error: 'El IVA debe ser un número mayor o igual a cero', campo: 'monto_iva' });
  }
  const total = Number((subtotal + iva).toFixed(2));
  if (total <= 0) {
    return res.status(400).json({ error: 'El total de la factura debe ser mayor a cero', campo: 'monto_subtotal' });
  }

  // El estado se deriva en el servidor: PUE se paga de contado, PPD inicia PENDIENTE
  // (el trigger recalcula el estado conforme se registren pagos).
  const metodo = String(metodo_pago || 'PUE').trim().toUpperCase();
  if (metodo !== 'PUE' && metodo !== 'PPD') {
    return res.status(400).json({ error: 'El método de pago debe ser PUE o PPD', campo: 'metodo_pago' });
  }
  const estadoFinal = metodo === 'PUE' ? 'PAGADO' : 'PENDIENTE';

  let archivo_url = null;
  let archivo_xml_url = null;
  let compressionStats = null;
  const uploadedPaths = [];

  try {
    // Archivos adjuntos en req.files
    const files = req.files || {};
    const pdfFile = (files.archivo_pdf && files.archivo_pdf[0]) || (files.archivo && files.archivo[0]);
    const xmlFile = files.archivo_xml && files.archivo_xml[0];

    // 1. Subir PDF si se proporcionó
    if (pdfFile) {
      const uploadPdfResult = await subirPdfFactura(pdfFile.buffer, pdfFile.originalname);
      archivo_url = uploadPdfResult.url;
      if (archivo_url) uploadedPaths.push(archivo_url);
      compressionStats = {
        originalSize: uploadPdfResult.originalSize,
        compressedSize: uploadPdfResult.compressedSize,
      };
    }

    // 2. Subir XML si se proporcionó
    if (xmlFile) {
      const uploadXmlResult = await subirXmlFactura(xmlFile.buffer, xmlFile.originalname);
      archivo_xml_url = uploadXmlResult.url;
      if (archivo_xml_url) uploadedPaths.push(archivo_xml_url);
    }

    // 3. Insertar registro en la base de datos
    const { rows } = await pool.query(`
      INSERT INTO FACTURA
        (id_compra, uuid_fiscal, folio, rfc_emisor, rfc_receptor,
         fecha_emision, monto_subtotal, monto_iva, metodo_pago, uso_cfdi, archivo_url, archivo_xml_url, estado)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      RETURNING *
    `, [
      Number(id_compra),
      uuidNormalizado,
      folioNormalizado,
      rfc_emisor ? String(rfc_emisor).trim().toUpperCase() : null,
      rfc_receptor ? String(rfc_receptor).trim().toUpperCase() : null,
      fecha_emision || new Date(),
      subtotal,
      iva,
      metodo,
      (uso_cfdi || 'G01').toString().trim().toUpperCase(),
      archivo_url,
      archivo_xml_url,
      estadoFinal,
    ]);

    // 4. Obtener la factura con las relaciones cargadas
    const { rows: enriched } = await pool.query(`
      SELECT f.*, c.fecha_compra, e.nombre AS empresa, p.nombre AS proveedor, prod.productos
      FROM FACTURA f
      JOIN COMPRA    c ON f.id_compra    = c.id_compra
      JOIN EMPRESA   e ON c.id_empresa   = e.id_empresa
      JOIN PROVEEDOR p ON c.id_proveedor = p.id_proveedor
      LEFT JOIN (
        SELECT dc.id_compra,
               STRING_AGG(DISTINCT CONCAT_WS(' ', pr.nombre, pr.marca, pr.modelo), ', ' ORDER BY CONCAT_WS(' ', pr.nombre, pr.marca, pr.modelo)) AS productos
        FROM DETALLE_COMPRA dc
        JOIN PRODUCTO pr ON pr.id_producto = dc.id_producto
        GROUP BY dc.id_compra
      ) prod ON prod.id_compra = f.id_compra
      WHERE f.id_factura = $1
    `, [rows[0].id_factura]);

    res.status(201).json({
      ...(enriched[0] || rows[0]),
      total,
      saldo_esperado: metodo === 'PPD' ? total : 0,
      compressionStats,
    });
  } catch (err) {
    uploadedPaths.forEach((p) => eliminarArchivoFactura(p).catch(() => {}));
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Ya existe una factura registrada con ese UUID fiscal' });
    }
    return enviarErrorInterno(res, err, 'factura.create', 'Error al registrar la factura');
  }
}

// PUT /api/facturas/:id
export async function update(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'ID de factura inválido' });
  }

  try {
    const { rows: currentRows } = await pool.query(
      'SELECT * FROM FACTURA WHERE id_factura = $1',
      [id]
    );
    if (!currentRows[0]) {
      return res.status(404).json({ error: 'Factura no encontrada' });
    }
    const existing = currentRows[0];

    const {
      id_compra,
      uuid_fiscal,
      folio,
      rfc_emisor,
      rfc_receptor,
      fecha_emision,
      monto_subtotal,
      monto_iva,
      metodo_pago,
      uso_cfdi,
    } = req.body;

    const compraFinal = id_compra != null && id_compra !== ''
      ? Number(id_compra)
      : Number(existing.id_compra);
    if (!Number.isInteger(compraFinal) || compraFinal <= 0) {
      return res.status(400).json({ error: 'Debes seleccionar una compra asociada válida', campo: 'id_compra' });
    }

    const uuidFinal = (uuid_fiscal ?? existing.uuid_fiscal ?? '').toString().trim();
    if (!uuidFinal) {
      return res.status(400).json({ error: 'El UUID fiscal es obligatorio', campo: 'uuid_fiscal' });
    }

    const subtotal = monto_subtotal === undefined || monto_subtotal === null || monto_subtotal === ''
      ? Number(existing.monto_subtotal || 0)
      : Number(monto_subtotal);
    const iva = monto_iva === undefined || monto_iva === null || monto_iva === ''
      ? Number(existing.monto_iva || 0)
      : Number(monto_iva);

    if (!Number.isFinite(subtotal) || subtotal < 0) {
      return res.status(400).json({ error: 'El subtotal debe ser un número mayor o igual a cero', campo: 'monto_subtotal' });
    }
    if (!Number.isFinite(iva) || iva < 0) {
      return res.status(400).json({ error: 'El IVA debe ser un número mayor o igual a cero', campo: 'monto_iva' });
    }
    const total = Number((subtotal + iva).toFixed(2));
    if (total <= 0) {
      return res.status(400).json({ error: 'El total de la factura debe ser mayor a cero', campo: 'monto_subtotal' });
    }

    const metodo = String(metodo_pago || existing.metodo_pago || 'PUE').trim().toUpperCase();
    if (metodo !== 'PUE' && metodo !== 'PPD') {
      return res.status(400).json({ error: 'El método de pago debe ser PUE o PPD', campo: 'metodo_pago' });
    }

    const { rows: pagosRows } = await pool.query(
      'SELECT COALESCE(SUM(monto_pago), 0) AS pagado, COUNT(*)::int AS num_pagos FROM DETALLES_FACTURA WHERE id_factura = $1',
      [id]
    );
    const totalPagado = Number(pagosRows[0]?.pagado) || 0;
    const numPagos = Number(pagosRows[0]?.num_pagos) || 0;

    if (metodo === 'PUE' && numPagos > 0) {
      return res.status(400).json({
        error: 'No puedes cambiar a PUE una factura que ya tiene complementos de pago registrados',
        campo: 'metodo_pago',
      });
    }
    if (metodo === 'PPD' && total < totalPagado - 0.005) {
      return res.status(400).json({
        error: `El total de la factura no puede ser menor al monto ya abonado ($${totalPagado.toFixed(2)})`,
        campo: 'monto_subtotal',
      });
    }

    let estadoFinal = existing.estado === 'CANCELADO' ? 'CANCELADO' : 'PAGADO';
    if (existing.estado !== 'CANCELADO' && metodo === 'PPD') {
      if (totalPagado >= total - 0.005) estadoFinal = 'PAGADO';
      else if (totalPagado > 0) estadoFinal = 'PAGO_PARCIAL';
      else estadoFinal = 'PENDIENTE';
    }

    const files = req.files || {};
    const pdfFile = (files.archivo_pdf && files.archivo_pdf[0]) || (files.archivo && files.archivo[0]);
    const xmlFile = files.archivo_xml && files.archivo_xml[0];

    let archivo_url = existing.archivo_url;
    let archivo_xml_url = existing.archivo_xml_url;
    let compressionStats = null;
    const newlyUploaded = [];

    if (pdfFile) {
      const uploadPdfResult = await subirPdfFactura(pdfFile.buffer, pdfFile.originalname);
      archivo_url = uploadPdfResult.url;
      if (archivo_url && archivo_url !== existing.archivo_url) newlyUploaded.push(archivo_url);
      compressionStats = {
        originalSize: uploadPdfResult.originalSize,
        compressedSize: uploadPdfResult.compressedSize,
      };
    } else if (esFlagActivo(req.body.eliminar_pdf)) {
      archivo_url = null;
    }

    if (xmlFile) {
      const uploadXmlResult = await subirXmlFactura(xmlFile.buffer, xmlFile.originalname);
      archivo_xml_url = uploadXmlResult.url;
      if (archivo_xml_url && archivo_xml_url !== existing.archivo_xml_url) newlyUploaded.push(archivo_xml_url);
    } else if (esFlagActivo(req.body.eliminar_xml)) {
      archivo_xml_url = null;
    }

    const folioFinal = folio === undefined
      ? existing.folio
      : (folio != null && String(folio).trim() !== '' ? String(folio).trim().slice(0, 50) : null);
    const rfcEmisorFinal = rfc_emisor === undefined
      ? existing.rfc_emisor
      : (rfc_emisor ? String(rfc_emisor).trim().toUpperCase() : null);
    const rfcReceptorFinal = rfc_receptor === undefined
      ? existing.rfc_receptor
      : (rfc_receptor ? String(rfc_receptor).trim().toUpperCase() : null);
    const fechaEmisionFinal = fecha_emision || existing.fecha_emision;
    const usoCfdiFinal = (uso_cfdi || existing.uso_cfdi || 'G01').toString().trim().toUpperCase();

    let rows;
    try {
      const result = await pool.query(`
        UPDATE FACTURA
        SET id_compra = $1,
            uuid_fiscal = $2,
            folio = $3,
            rfc_emisor = $4,
            rfc_receptor = $5,
            fecha_emision = $6,
            monto_subtotal = $7,
            monto_iva = $8,
            metodo_pago = $9,
            uso_cfdi = $10,
            archivo_url = $11,
            archivo_xml_url = $12,
            estado = $13
        WHERE id_factura = $14
        RETURNING *
      `, [
        compraFinal,
        uuidFinal,
        folioFinal,
        rfcEmisorFinal,
        rfcReceptorFinal,
        fechaEmisionFinal,
        subtotal,
        iva,
        metodo,
        usoCfdiFinal,
        archivo_url,
        archivo_xml_url,
        estadoFinal,
        id,
      ]);
      rows = result.rows;
    } catch (dbErr) {
      newlyUploaded.forEach((p) => eliminarArchivoFactura(p).catch(() => {}));
      throw dbErr;
    }

    if (metodo === 'PPD' && numPagos > 0) {
      await recalcularCadenaPagosPpd(id);
    }

    if (existing.archivo_url && existing.archivo_url !== archivo_url) {
      eliminarArchivoFactura(existing.archivo_url).catch((err) =>
        console.warn('Error eliminando PDF anterior en Supabase:', err.message)
      );
    }
    if (existing.archivo_xml_url && existing.archivo_xml_url !== archivo_xml_url) {
      eliminarArchivoFactura(existing.archivo_xml_url).catch((err) =>
        console.warn('Error eliminando XML anterior en Supabase:', err.message)
      );
    }

    const enriched = await obtenerFacturaEnriquecida(id);

    res.json({
      ...(enriched || rows[0]),
      total,
      ...(compressionStats ? { compressionStats } : {}),
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Ya existe una factura con ese UUID fiscal o compra asociada' });
    }
    return enviarErrorInterno(res, err, 'factura.update', 'Error al actualizar la factura');
  }
}

// DELETE /api/facturas/:id
export async function eliminar(req, res) {
  const { id } = req.params;
  if (!esEnteroPositivo(id)) {
    return res.status(400).json({ error: 'ID de factura inválido' });
  }
  const idFactura = Number(id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Obtener los archivos asociados antes de eliminar
    const { rows } = await client.query(
      'SELECT id_factura, archivo_url, archivo_xml_url FROM FACTURA WHERE id_factura = $1 FOR UPDATE',
      [idFactura]
    );

    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Factura no encontrada' });
    }

    const { archivo_url, archivo_xml_url } = rows[0];

    const { rows: complementos } = await client.query(
      'SELECT url_pdf, url_xml FROM DETALLES_FACTURA WHERE id_factura = $1',
      [idFactura]
    );

    // 2. Eliminar de la base de datos de forma atómica
    await client.query('DELETE FROM DETALLES_FACTURA WHERE id_factura = $1', [idFactura]);
    await client.query('DELETE FROM FACTURA WHERE id_factura = $1', [idFactura]);
    await client.query('COMMIT');

    // 3. Eliminar archivos de Supabase Storage en segundo plano
    if (archivo_url) {
      eliminarArchivoFactura(archivo_url).catch((err) =>
        console.warn('Error eliminando PDF en Supabase:', err.message)
      );
    }

    if (archivo_xml_url) {
      eliminarArchivoFactura(archivo_xml_url).catch((err) =>
        console.warn('Error eliminando XML en Supabase:', err.message)
      );
    }

    complementos.forEach(({ url_pdf, url_xml }) => {
      [url_pdf, url_xml].filter(Boolean).forEach((path) => {
        eliminarArchivoFactura(path).catch((err) =>
          console.warn('Error eliminando archivo de complemento en Supabase:', err.message)
        );
      });
    });

    res.json({ message: 'Factura y archivos adjuntos eliminados correctamente', id_factura: idFactura });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return enviarErrorInterno(res, err, 'factura.eliminar', 'Error al eliminar la factura');
  } finally {
    client.release();
  }
}

// GET /api/facturas/complementos
export async function getComplementos(req, res) {
  try {
    const { rows } = await pool.query(`
      SELECT d.*, f.uuid_fiscal, f.metodo_pago, e.nombre AS empresa, p.nombre AS proveedor
      FROM DETALLES_FACTURA d
      JOIN FACTURA f ON f.id_factura = d.id_factura
      JOIN COMPRA c ON c.id_compra = f.id_compra
      JOIN EMPRESA e ON e.id_empresa = c.id_empresa
      JOIN PROVEEDOR p ON p.id_proveedor = c.id_proveedor
      ORDER BY d.fecha_pago DESC, d.id_detalle_factura DESC
    `);
    res.json(rows);
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.getComplementos', 'Error al cargar los complementos de pago');
  }
}

// GET /api/facturas/:id/complementos
export async function getComplementosByFactura(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de factura inválido' });
  }
  const idFactura = Number(req.params.id);
  try {
    const { rows } = await pool.query(
      `SELECT d.*, f.uuid_fiscal, f.metodo_pago
       FROM DETALLES_FACTURA d
       JOIN FACTURA f ON f.id_factura = d.id_factura
       WHERE d.id_factura = $1
       ORDER BY d.fecha_pago DESC, d.id_detalle_factura DESC`,
      [idFactura]
    );
    res.json(rows);
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.getComplementosByFactura', 'Error al cargar los complementos de pago');
  }
}

async function validarFacturaPpd(idFactura) {
  const { rows } = await pool.query(
    'SELECT id_factura, metodo_pago, estado FROM FACTURA WHERE id_factura = $1',
    [idFactura]
  );
  if (!rows[0]) {
    const error = new Error('Factura no encontrada');
    error.status = 404;
    throw error;
  }
  if (rows[0].metodo_pago !== 'PPD') {
    const error = new Error('Solo se pueden registrar complementos para facturas con método PPD');
    error.status = 400;
    throw error;
  }
  if (rows[0].estado === 'CANCELADO') {
    const error = new Error('No se pueden registrar o modificar complementos en una factura cancelada');
    error.status = 400;
    throw error;
  }
  return rows[0];
}

// GET /api/facturas/ppd/estado-cuenta
// Facturas PPD con su total, pagado, saldo, número de pagos y estado real.
export async function getEstadoCuentaPpd(req, res) {
  try {
    const { rows } = await pool.query(`
      SELECT
        f.id_factura, f.uuid_fiscal, f.metodo_pago, f.estado, f.fecha_emision,
        f.monto_subtotal, f.monto_iva,
        e.nombre AS empresa, p.nombre AS proveedor,
        COALESCE(f.monto_subtotal, 0) + COALESCE(f.monto_iva, 0) AS total,
        COALESCE(SUM(d.monto_pago), 0) AS pagado,
        GREATEST(COALESCE(f.monto_subtotal, 0) + COALESCE(f.monto_iva, 0) - COALESCE(SUM(d.monto_pago), 0), 0) AS saldo,
        COUNT(d.id_detalle_factura)::int AS num_pagos,
        MAX(d.num_pago) AS ultimo_num_pago,
        MAX(d.fecha_pago) AS ultimo_pago
      FROM FACTURA f
      JOIN COMPRA    c ON c.id_compra    = f.id_compra
      JOIN EMPRESA   e ON e.id_empresa   = c.id_empresa
      JOIN PROVEEDOR p ON p.id_proveedor = c.id_proveedor
      LEFT JOIN DETALLES_FACTURA d ON d.id_factura = f.id_factura
      WHERE f.metodo_pago = 'PPD' AND f.estado <> 'CANCELADO'
      GROUP BY f.id_factura, e.nombre, p.nombre
      ORDER BY f.fecha_emision DESC, f.id_factura DESC
    `);
    res.json(rows);
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.getEstadoCuentaPpd', 'Error al obtener el estado de cuenta PPD');
  }
}

// GET /api/facturas/:id/complementos/siguiente
// Datos precargados para registrar el siguiente pago de una factura PPD.
export async function getSiguientePago(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de factura inválido' });
  }
  try {
    const idFactura = Number(req.params.id);
    await validarFacturaPpd(idFactura);
    const resumen = await obtenerResumenFacturaPpd(idFactura);
    if (!resumen) return res.status(404).json({ error: 'Factura no encontrada' });

    res.json({
      id_factura: idFactura,
      num_pago: (Number(resumen.ultimo_num_pago) || 0) + 1,
      saldo_anterior: resumen.saldo,
      total: resumen.total,
      pagado: resumen.pagado,
      saldo: resumen.saldo,
      num_pagos: resumen.num_pagos,
    });
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.getSiguientePago', 'Error al calcular el siguiente pago');
  }
}

// GET /api/facturas/formas-pago
export async function getFormasPago(req, res) {
  try {
    const { rows } = await pool.query(`
      SELECT codigo_pago, descripcion
      FROM codigo_pago
      ORDER BY codigo_pago ASC
    `);
    res.json(rows);
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.getFormasPago', 'Error al obtener las formas de pago');
  }
}

async function validarFormaPago(formaPagoSeleccionada) {
  if (!formaPagoSeleccionada) {
    const error = new Error('La forma de pago es obligatoria');
    error.status = 400;
    throw error;
  }
  const { rows } = await pool.query(
    `SELECT codigo_pago, descripcion
     FROM codigo_pago
     WHERE codigo_pago = $1 OR descripcion = $1
     LIMIT 1`,
    [formaPagoSeleccionada]
  );
  if (!rows[0]) {
    const error = new Error('La forma de pago seleccionada no es válida');
    error.status = 400;
    throw error;
  }
  return rows[0];
}

function obtenerArchivosComplemento(req) {
  const files = req.files || {};
  return {
    pdfFile: (files.archivo_pdf && files.archivo_pdf[0]) || (files.archivo && files.archivo[0]),
    xmlFile: files.archivo_xml && files.archivo_xml[0],
  };
}

async function subirArchivosComplemento(req, complemento = {}) {
  const { pdfFile, xmlFile } = obtenerArchivosComplemento(req);
  const result = {
    url_pdf: complemento.url_pdf || null,
    url_xml: complemento.url_xml || null,
    newlyUploaded: [],
  };

  if (pdfFile) {
    const uploaded = await subirPdfFactura(pdfFile.buffer, pdfFile.originalname);
    result.url_pdf = uploaded.url;
    if (uploaded.url && uploaded.url !== complemento.url_pdf) result.newlyUploaded.push(uploaded.url);
  }
  if (xmlFile) {
    const uploaded = await subirXmlFactura(xmlFile.buffer, xmlFile.originalname);
    result.url_xml = uploaded.url;
    if (uploaded.url && uploaded.url !== complemento.url_xml) result.newlyUploaded.push(uploaded.url);
  }
  return result;
}

export async function recalcularCadenaPagosPpd(idFactura, db = pool) {
  const { rows: factRows } = await db.query(
    'SELECT COALESCE(monto_subtotal, 0) + COALESCE(monto_iva, 0) AS total FROM FACTURA WHERE id_factura = $1',
    [idFactura]
  );
  if (!factRows[0]) return [];

  const total = Number(factRows[0].total) || 0;
  const { rows: detalles } = await db.query(
    `SELECT *
     FROM DETALLES_FACTURA
     WHERE id_factura = $1
     ORDER BY COALESCE(num_pago, 2147483647) ASC, fecha_pago ASC, id_detalle_factura ASC`,
    [idFactura]
  );

  let saldoRestante = total;
  const actualizados = [];
  for (const row of detalles) {
    const monto = Number(row.monto_pago) || 0;
    const saldoAnterior = Number(saldoRestante.toFixed(2));
    const faltaPagar = Number(Math.max(saldoAnterior - monto, 0).toFixed(2));
    saldoRestante = faltaPagar;

    const { rows: updated } = await db.query(
      `UPDATE DETALLES_FACTURA
       SET saldo_anterior = $1, falta_pagar = $2
       WHERE id_detalle_factura = $3
       RETURNING *`,
      [saldoAnterior, faltaPagar, row.id_detalle_factura]
    );
    actualizados.push(updated[0] || { ...row, saldo_anterior: saldoAnterior, falta_pagar: faltaPagar });
  }
  return actualizados;
}

function errorCampo(campo, mensaje, status = 400) {
  const error = new Error(mensaje);
  error.status = status;
  error.campo = campo;
  return error;
}

// Total facturado, pagado (opcionalmente excluyendo un detalle) y saldo disponible
async function calcularSaldoFactura(idFactura, excluirDetalleId = null) {
  const { rows } = await pool.query(`
    SELECT
      COALESCE(f.monto_subtotal, 0) + COALESCE(f.monto_iva, 0) AS total,
      COALESCE((
        SELECT SUM(d.monto_pago)
        FROM DETALLES_FACTURA d
        WHERE d.id_factura = f.id_factura
          AND ($2::int IS NULL OR d.id_detalle_factura <> $2)
      ), 0) AS pagado
    FROM FACTURA f
    WHERE f.id_factura = $1
  `, [idFactura, excluirDetalleId]);

  const total = Number(rows[0]?.total || 0);
  const pagado = Number(rows[0]?.pagado || 0);
  return { total, pagado, saldo: Math.max(total - pagado, 0) };
}

async function validarNumPagoUnico(idFactura, numPago, excluirDetalleId = null) {
  if (numPago == null || numPago === '') return;
  const { rowCount } = await pool.query(
    `SELECT 1 FROM DETALLES_FACTURA
     WHERE id_factura = $1 AND num_pago = $2
       AND ($3::int IS NULL OR id_detalle_factura <> $3)`,
    [idFactura, Number(numPago), excluirDetalleId]
  );
  if (rowCount > 0) {
    throw errorCampo('num_pago', `Ya existe el pago número ${numPago} para esta factura`);
  }
}

// Estado de cuenta consolidado de una factura PPD
export async function obtenerResumenFacturaPpd(idFactura) {
  const { rows } = await pool.query(`
    SELECT
      f.id_factura, f.uuid_fiscal, f.metodo_pago, f.estado, f.fecha_emision,
      f.monto_subtotal, f.monto_iva,
      e.nombre AS empresa, p.nombre AS proveedor,
      COALESCE(f.monto_subtotal, 0) + COALESCE(f.monto_iva, 0) AS total,
      COALESCE(SUM(d.monto_pago), 0) AS pagado,
      GREATEST(COALESCE(f.monto_subtotal, 0) + COALESCE(f.monto_iva, 0) - COALESCE(SUM(d.monto_pago), 0), 0) AS saldo,
      COUNT(d.id_detalle_factura)::int AS num_pagos,
      MAX(d.num_pago) AS ultimo_num_pago,
      MAX(d.fecha_pago) AS ultimo_pago
    FROM FACTURA f
    JOIN COMPRA    c ON c.id_compra    = f.id_compra
    JOIN EMPRESA   e ON e.id_empresa   = c.id_empresa
    JOIN PROVEEDOR p ON p.id_proveedor = c.id_proveedor
    LEFT JOIN DETALLES_FACTURA d ON d.id_factura = f.id_factura
    WHERE f.id_factura = $1
    GROUP BY f.id_factura, e.nombre, p.nombre
  `, [idFactura]);
  return rows[0] || null;
}

// POST /api/facturas/:id/complementos
export async function createComplementoPago(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de factura inválido' });
  }
  let newlyUploaded = [];
  try {
    const idFactura = Number(req.params.id);
    await validarFacturaPpd(idFactura);

    const { num_pago, fecha_pago, saldo_anterior, monto_pago, forma_pago } = req.body;

    if (!fecha_pago || Number.isNaN(new Date(fecha_pago).getTime())) {
      throw errorCampo('fecha_pago', 'La fecha de pago es obligatoria y debe ser válida');
    }
    const monto = Number(monto_pago);
    if (!monto_pago || Number.isNaN(monto) || monto <= 0) {
      throw errorCampo('monto_pago', 'El monto de pago debe ser mayor a cero');
    }
    const formaPago = await validarFormaPago(forma_pago);
    await validarNumPagoUnico(idFactura, num_pago);

    const { total, saldo } = await calcularSaldoFactura(idFactura);
    if (total > 0 && monto > saldo + 0.005) {
      throw errorCampo('monto_pago', `El monto no puede exceder el saldo pendiente ($${saldo.toFixed(2)})`);
    }

    // El saldo y el faltante se derivan en el servidor; no se confía en el cliente
    const saldoAnterior = total > 0
      ? saldo
      : (saldo_anterior === '' || saldo_anterior == null ? null : Number(saldo_anterior));
    const faltaPagar = saldoAnterior == null ? null : Math.max(saldoAnterior - monto, 0);

    const files = await subirArchivosComplemento(req);
    newlyUploaded = files.newlyUploaded || [];

    const { rows } = await pool.query(`
      INSERT INTO DETALLES_FACTURA
        (id_factura, num_pago, codigo_pago, fecha_pago, saldo_anterior, monto_pago, forma_pago, falta_pagar, url_pdf, url_xml)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING *
    `, [
      idFactura,
      num_pago ? Number(num_pago) : null,
      formaPago.codigo_pago,
      fecha_pago,
      saldoAnterior,
      monto,
      formaPago.descripcion,
      faltaPagar,
      files.url_pdf,
      files.url_xml,
    ]);

    const recalculados = await recalcularCadenaPagosPpd(idFactura);
    const registroActualizado =
      recalculados.find((r) => Number(r.id_detalle_factura) === Number(rows[0].id_detalle_factura)) || rows[0];
    const factura = await obtenerResumenFacturaPpd(idFactura);
    res.status(201).json({ ...registroActualizado, factura });
  } catch (err) {
    newlyUploaded.forEach((p) => eliminarArchivoFactura(p).catch(() => {}));
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Ya existe ese número de pago para la factura', campo: 'num_pago' });
    }
    return enviarErrorInterno(res, err, 'factura.createComplementoPago', 'Error al crear el complemento de pago');
  }
}

// PUT /api/facturas/complementos/:id
export async function updateComplementoPago(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de complemento inválido' });
  }
  const id = Number(req.params.id);
  let newlyUploaded = [];
  try {
    const { rows: currentRows } = await pool.query(
      'SELECT * FROM DETALLES_FACTURA WHERE id_detalle_factura = $1',
      [id]
    );
    if (!currentRows[0]) return res.status(404).json({ error: 'Complemento de pago no encontrado' });
    const idFactura = currentRows[0].id_factura;
    await validarFacturaPpd(idFactura);

    const { num_pago, fecha_pago, saldo_anterior, monto_pago, forma_pago } = req.body;

    if (!fecha_pago || Number.isNaN(new Date(fecha_pago).getTime())) {
      throw errorCampo('fecha_pago', 'La fecha de pago es obligatoria y debe ser válida');
    }
    const monto = Number(monto_pago);
    if (!monto_pago || Number.isNaN(monto) || monto <= 0) {
      throw errorCampo('monto_pago', 'El monto de pago debe ser mayor a cero');
    }
    const formaPago = await validarFormaPago(forma_pago);
    await validarNumPagoUnico(idFactura, num_pago, id);

    const { total, saldo } = await calcularSaldoFactura(idFactura, id);
    if (total > 0 && monto > saldo + 0.005) {
      throw errorCampo('monto_pago', `El monto no puede exceder el saldo pendiente ($${saldo.toFixed(2)})`);
    }

    const saldoAnterior = total > 0
      ? saldo
      : (saldo_anterior === '' || saldo_anterior == null ? null : Number(saldo_anterior));
    const faltaPagar = saldoAnterior == null ? null : Math.max(saldoAnterior - monto, 0);

    const uploaded = await subirArchivosComplemento(req, currentRows[0]);
    newlyUploaded = uploaded.newlyUploaded || [];
    const { pdfFile, xmlFile } = obtenerArchivosComplemento(req);
    if (!pdfFile && esFlagActivo(req.body.eliminar_pdf)) {
      uploaded.url_pdf = null;
    }
    if (!xmlFile && esFlagActivo(req.body.eliminar_xml)) {
      uploaded.url_xml = null;
    }

    const { rows } = await pool.query(`
      UPDATE DETALLES_FACTURA
      SET num_pago = $1, codigo_pago = $2, fecha_pago = $3, saldo_anterior = $4,
          monto_pago = $5, forma_pago = $6, falta_pagar = $7, url_pdf = $8, url_xml = $9
      WHERE id_detalle_factura = $10
      RETURNING *
    `, [
      num_pago ? Number(num_pago) : null,
      formaPago.codigo_pago,
      fecha_pago,
      saldoAnterior,
      monto,
      formaPago.descripcion,
      faltaPagar,
      uploaded.url_pdf,
      uploaded.url_xml,
      id,
    ]);

    const recalculados = await recalcularCadenaPagosPpd(idFactura);
    const registroActualizado =
      recalculados.find((r) => Number(r.id_detalle_factura) === id) || rows[0];

    [currentRows[0].url_pdf, currentRows[0].url_xml].filter((oldPath) => oldPath &&
      oldPath !== uploaded.url_pdf && oldPath !== uploaded.url_xml
    ).forEach((oldPath) =>
      eliminarArchivoFactura(oldPath).catch((e) =>
        console.warn('Error eliminando archivo anterior del complemento en Supabase:', e.message)
      )
    );

    const factura = await obtenerResumenFacturaPpd(idFactura);
    res.json({ ...registroActualizado, factura });
  } catch (err) {
    newlyUploaded.forEach((p) => eliminarArchivoFactura(p).catch(() => {}));
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Ya existe ese número de pago para la factura', campo: 'num_pago' });
    }
    return enviarErrorInterno(res, err, 'factura.updateComplementoPago', 'Error al actualizar el complemento de pago');
  }
}

// GET /api/facturas/complementos/:id/url?tipo=pdf|xml
export async function getUrlComplemento(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de complemento inválido' });
  }
  const id = Number(req.params.id);
  const tipoSolicitado = String(req.query.tipo || '').trim().toLowerCase();
  if (tipoSolicitado && tipoSolicitado !== 'pdf' && tipoSolicitado !== 'xml') {
    return res.status(400).json({ error: 'Tipo de documento inválido. Usa "pdf" o "xml".' });
  }

  try {
    const { rows } = await pool.query(
      'SELECT * FROM DETALLES_FACTURA WHERE id_detalle_factura = $1',
      [id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Complemento de pago no encontrado' });

    let pdfUrl = null;
    let xmlUrl = null;
    if (rows[0].url_pdf) {
      try {
        pdfUrl = await obtenerUrlFirmada(rows[0].url_pdf, 3600);
      } catch (e) {
        console.warn('Error firmando URL de PDF del complemento:', e.message);
      }
    }
    if (rows[0].url_xml) {
      try {
        xmlUrl = await obtenerUrlFirmada(rows[0].url_xml, 3600, { download: true });
      } catch (e) {
        console.warn('Error firmando URL de XML del complemento:', e.message);
      }
    }

    if (tipoSolicitado === 'xml') {
      if (!xmlUrl) return res.status(404).json({ error: 'No hay archivo XML disponible' });
      return res.json({ url: xmlUrl, pdf_url: pdfUrl, xml_url: xmlUrl });
    }
    if (tipoSolicitado === 'pdf') {
      if (!pdfUrl) return res.status(404).json({ error: 'No hay archivo PDF disponible' });
      return res.json({ url: pdfUrl, pdf_url: pdfUrl, xml_url: xmlUrl });
    }

    res.json({
      url: pdfUrl || xmlUrl,
      pdf_url: pdfUrl,
      xml_url: xmlUrl,
    });
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.getUrlComplemento', 'Error al generar el enlace del complemento');
  }
}

// DELETE /api/facturas/complementos/:id
export async function deleteComplementoPago(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de complemento inválido' });
  }
  const id = Number(req.params.id);
  try {
    const { rows } = await pool.query(
      'DELETE FROM DETALLES_FACTURA WHERE id_detalle_factura = $1 RETURNING id_factura, url_pdf, url_xml',
      [id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Complemento de pago no encontrado' });

    await recalcularCadenaPagosPpd(rows[0].id_factura);

    [rows[0].url_pdf, rows[0].url_xml].filter(Boolean).forEach((path) =>
      eliminarArchivoFactura(path).catch((e) =>
        console.warn('Error eliminando archivo de complemento en Supabase:', e.message)
      )
    );
    res.json({ message: 'Complemento de pago eliminado correctamente' });
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.deleteComplementoPago', 'Error al eliminar el complemento de pago');
  }
}

function normalizarTipoDocumento(tipoParam) {
  const tipo = String(tipoParam || '').trim().toLowerCase();
  if (tipo !== 'pdf' && tipo !== 'xml') {
    const err = new Error('Tipo de documento inválido. Usa "pdf" o "xml".');
    err.status = 400;
    throw err;
  }
  return tipo;
}

function extraerArchivoPorTipo(req, tipo) {
  const files = req.files || {};
  const file =
    tipo === 'pdf'
      ? files.archivo_pdf?.[0] || files.archivo?.[0]
      : files.archivo_xml?.[0] || files.archivo?.[0];
  if (!file) {
    const err = new Error(`Debes seleccionar un archivo ${tipo.toUpperCase()} válido`);
    err.status = 400;
    throw err;
  }
  return file;
}

async function obtenerFacturaEnriquecida(idFactura) {
  const { rows } = await pool.query(`
    SELECT f.*, c.fecha_compra, e.nombre AS empresa, p.nombre AS proveedor, f.estado,
           prod.productos
    FROM FACTURA f
    JOIN COMPRA    c ON f.id_compra    = c.id_compra
    JOIN EMPRESA   e ON c.id_empresa   = e.id_empresa
    JOIN PROVEEDOR p ON c.id_proveedor = p.id_proveedor
    LEFT JOIN (
      SELECT dc.id_compra,
             STRING_AGG(DISTINCT CONCAT_WS(' ', pr.nombre, pr.marca, pr.modelo), ', ' ORDER BY CONCAT_WS(' ', pr.nombre, pr.marca, pr.modelo)) AS productos
      FROM DETALLE_COMPRA dc
      JOIN PRODUCTO pr ON pr.id_producto = dc.id_producto
      GROUP BY dc.id_compra
    ) prod ON prod.id_compra = f.id_compra
    WHERE f.id_factura = $1
  `, [idFactura]);
  return rows[0] || null;
}

// PATCH /api/facturas/:id/documento/:tipo
export async function reemplazarDocumentoFactura(req, res) {
  try {
    if (!esEnteroPositivo(req.params.id)) {
      return res.status(400).json({ error: 'ID de factura inválido' });
    }
    const id = Number(req.params.id);
    const tipo = normalizarTipoDocumento(req.params.tipo);
    const file = extraerArchivoPorTipo(req, tipo);

    const { rows } = await pool.query(
      'SELECT id_factura, archivo_url, archivo_xml_url FROM FACTURA WHERE id_factura = $1',
      [id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Factura no encontrada' });

    const columna = tipo === 'pdf' ? 'archivo_url' : 'archivo_xml_url';
    const anterior = rows[0][columna];
    const uploaded =
      tipo === 'pdf'
        ? await subirPdfFactura(file.buffer, file.originalname)
        : await subirXmlFactura(file.buffer, file.originalname);

    await pool.query(`UPDATE FACTURA SET ${columna} = $1 WHERE id_factura = $2`, [uploaded.url, id]);

    if (anterior && anterior !== uploaded.url) {
      eliminarArchivoFactura(anterior).catch((e) =>
        console.warn(`Error eliminando ${tipo.toUpperCase()} anterior en Supabase:`, e.message)
      );
    }

    const enriched = await obtenerFacturaEnriquecida(id);
    res.json(enriched);
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.reemplazarDocumentoFactura', 'Error al reemplazar el documento de la factura');
  }
}

// DELETE /api/facturas/:id/documento/:tipo
export async function eliminarDocumentoFactura(req, res) {
  try {
    if (!esEnteroPositivo(req.params.id)) {
      return res.status(400).json({ error: 'ID de factura inválido' });
    }
    const id = Number(req.params.id);
    const tipo = normalizarTipoDocumento(req.params.tipo);

    const { rows } = await pool.query(
      'SELECT id_factura, archivo_url, archivo_xml_url FROM FACTURA WHERE id_factura = $1',
      [id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Factura no encontrada' });

    const columna = tipo === 'pdf' ? 'archivo_url' : 'archivo_xml_url';
    const anterior = rows[0][columna];
    if (!anterior) {
      return res.status(404).json({ error: `La factura no tiene un archivo ${tipo.toUpperCase()} adjunto` });
    }

    await pool.query(`UPDATE FACTURA SET ${columna} = NULL WHERE id_factura = $1`, [id]);

    eliminarArchivoFactura(anterior).catch((e) =>
      console.warn(`Error eliminando ${tipo.toUpperCase()} de factura en Supabase:`, e.message)
    );

    const enriched = await obtenerFacturaEnriquecida(id);
    res.json(enriched);
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.eliminarDocumentoFactura', 'Error al eliminar el documento de la factura');
  }
}

// PATCH /api/facturas/complementos/:id/documento/:tipo
export async function reemplazarDocumentoComplemento(req, res) {
  try {
    if (!esEnteroPositivo(req.params.id)) {
      return res.status(400).json({ error: 'ID de complemento inválido' });
    }
    const id = Number(req.params.id);
    const tipo = normalizarTipoDocumento(req.params.tipo);
    const file = extraerArchivoPorTipo(req, tipo);

    const { rows } = await pool.query(
      'SELECT * FROM DETALLES_FACTURA WHERE id_detalle_factura = $1',
      [id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Complemento de pago no encontrado' });

    const columna = tipo === 'pdf' ? 'url_pdf' : 'url_xml';
    const anterior = rows[0][columna];
    const uploaded =
      tipo === 'pdf'
        ? await subirPdfFactura(file.buffer, file.originalname)
        : await subirXmlFactura(file.buffer, file.originalname);

    const { rows: updated } = await pool.query(
      `UPDATE DETALLES_FACTURA SET ${columna} = $1 WHERE id_detalle_factura = $2 RETURNING *`,
      [uploaded.url, id]
    );

    if (anterior && anterior !== uploaded.url) {
      eliminarArchivoFactura(anterior).catch((e) =>
        console.warn(`Error eliminando ${tipo.toUpperCase()} anterior del complemento en Supabase:`, e.message)
      );
    }

    const factura = await obtenerResumenFacturaPpd(updated[0].id_factura);
    res.json({ ...updated[0], factura });
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.reemplazarDocumentoComplemento', 'Error al reemplazar el documento del complemento');
  }
}

// DELETE /api/facturas/complementos/:id/documento/:tipo
export async function eliminarDocumentoComplemento(req, res) {
  try {
    if (!esEnteroPositivo(req.params.id)) {
      return res.status(400).json({ error: 'ID de complemento inválido' });
    }
    const id = Number(req.params.id);
    const tipo = normalizarTipoDocumento(req.params.tipo);

    const { rows } = await pool.query(
      'SELECT * FROM DETALLES_FACTURA WHERE id_detalle_factura = $1',
      [id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Complemento de pago no encontrado' });

    const columna = tipo === 'pdf' ? 'url_pdf' : 'url_xml';
    const anterior = rows[0][columna];
    if (!anterior) {
      return res.status(404).json({ error: `El complemento no tiene un archivo ${tipo.toUpperCase()} adjunto` });
    }

    const { rows: updated } = await pool.query(
      `UPDATE DETALLES_FACTURA SET ${columna} = NULL WHERE id_detalle_factura = $1 RETURNING *`,
      [id]
    );

    eliminarArchivoFactura(anterior).catch((e) =>
      console.warn(`Error eliminando ${tipo.toUpperCase()} del complemento en Supabase:`, e.message)
    );

    const factura = await obtenerResumenFacturaPpd(updated[0].id_factura);
    res.json({ ...updated[0], factura });
  } catch (err) {
    return enviarErrorInterno(res, err, 'factura.eliminarDocumentoComplemento', 'Error al eliminar el documento del complemento');
  }
}
