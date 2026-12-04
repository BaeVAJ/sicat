import pool from '../db/pool.js';
import { publish } from '../services/eventBus.js';
import { enviarErrorInterno, esEnteroPositivo, esEnteroNoNegativo } from '../utils/errorHandler.js';

const MAX_SMALLINT = 32767;

function validarYNormalizarCompra(body) {
  const { id_proveedor, id_empresa, fecha_compra, detalle } = body || {};

  if (!esEnteroPositivo(id_proveedor)) {
    return { error: 'El proveedor es obligatorio y debe ser válido' };
  }
  if (!esEnteroPositivo(id_empresa)) {
    return { error: 'La empresa es obligatoria y debe ser válida' };
  }

  let fechaNormalizada = null;
  if (fecha_compra !== undefined && fecha_compra !== null && String(fecha_compra).trim() !== '') {
    const fechaStr = String(fecha_compra).trim();
    if (Number.isNaN(new Date(fechaStr).getTime())) {
      return { error: 'La fecha de compra no es válida' };
    }
    fechaNormalizada = fechaStr;
  }

  if (!Array.isArray(detalle) || detalle.length === 0) {
    return { error: 'El detalle es requerido' };
  }

  const detalleNormalizado = [];
  const productosVistos = new Set();
  for (const item of detalle) {
    if (!item || !esEnteroPositivo(item.id_producto)) {
      return { error: 'Cada línea debe incluir un producto válido' };
    }
    const idProductoNum = Number(item.id_producto);
    if (productosVistos.has(idProductoNum)) {
      return { error: 'No puedes repetir el mismo producto en una misma compra; agrupa la cantidad en una sola línea.' };
    }
    productosVistos.add(idProductoNum);

    if (!esEnteroPositivo(item.cantidad)) {
      return { error: 'La cantidad debe ser un entero positivo' };
    }

    const cantidadNum = Number(item.cantidad);
    const precio = Number(item.precio_unitario);
    if (
      item.precio_unitario === '' ||
      item.precio_unitario == null ||
      typeof item.precio_unitario === 'boolean' ||
      !Number.isFinite(precio) ||
      precio < 0
    ) {
      return { error: 'El precio unitario debe ser un número mayor o igual a 0' };
    }

    if (item.id_departamento != null && !esEnteroPositivo(item.id_departamento)) {
      return { error: 'El departamento de cada línea debe ser válido' };
    }

    let recibidosNum = 0;
    if (item.recibidos !== undefined && item.recibidos !== null && item.recibidos !== '') {
      if (!esEnteroNoNegativo(item.recibidos)) {
        return { error: 'La cantidad recibida debe ser un entero mayor o igual a 0' };
      }
      recibidosNum = Number(item.recibidos);
      if (recibidosNum > cantidadNum) {
        return { error: 'La cantidad recibida no puede superar la cantidad comprada' };
      }
      if (recibidosNum > MAX_SMALLINT) {
        return { error: 'La cantidad recibida excede el límite permitido' };
      }
    }

    detalleNormalizado.push({
      id_producto: idProductoNum,
      cantidad: cantidadNum,
      precio_unitario: precio,
      id_departamento: item.id_departamento != null ? Number(item.id_departamento) : null,
      recibidos: recibidosNum,
    });
  }

  return {
    data: {
      id_proveedor: Number(id_proveedor),
      id_empresa: Number(id_empresa),
      fecha_compra: fechaNormalizada,
      detalle: detalleNormalizado,
    },
  };
}

function acumularDelta(mapa, idProducto, idDepartamento, diff) {
  const prodId = Number(idProducto);
  const deptoId = idDepartamento == null ? null : Number(idDepartamento);
  const key = `${prodId}:${deptoId ?? 'null'}`;
  const actual = mapa.get(key) || {
    id_producto: prodId,
    id_departamento: deptoId,
    delta: 0,
  };
  actual.delta += Number(diff);
  mapa.set(key, actual);
}

export async function getAll(req, res) {
  try {
    const { sin_factura } = req.query;
    let query = `
      SELECT c.*, p.nombre AS proveedor, e.nombre AS empresa,
             dc_agg.departamento,
             COALESCE(dc_agg.total_comprado, 0)::int AS total_comprado,
             COALESCE(dc_agg.total_recibido, 0)::int AS total_recibido,
             COALESCE(dc_agg.recepcion_completa, FALSE) AS recepcion_completa,
             COALESCE(dc_agg.estado_recepcion, 'PENDIENTE') AS estado_recepcion,
             (fac_agg.id_compra IS NOT NULL) AS tiene_factura,
             COALESCE(fac_agg.facturas_count, 0)::int AS facturas_count,
             fac_agg.factura_id,
             fac_agg.factura_folio,
             fac_agg.factura_uuid,
             fac_agg.factura_estado,
             fac_agg.factura_metodo_pago,
             COALESCE(fac_agg.factura_tiene_pdf, FALSE) AS factura_tiene_pdf,
             COALESCE(fac_agg.factura_tiene_xml, FALSE) AS factura_tiene_xml
      FROM COMPRA c
      JOIN PROVEEDOR p ON c.id_proveedor = p.id_proveedor
      JOIN EMPRESA   e ON c.id_empresa   = e.id_empresa
      LEFT JOIN (
        SELECT dc.id_compra,
               STRING_AGG(DISTINCT d.nombre, ', ' ORDER BY d.nombre) AS departamento,
               COALESCE(SUM(dc.cantidad), 0) AS total_comprado,
               COALESCE(SUM(COALESCE(dc.recibidos, 0)), 0) AS total_recibido,
               BOOL_AND(COALESCE(dc.recibidos, 0) >= dc.cantidad) AS recepcion_completa,
               CASE
                 WHEN BOOL_AND(COALESCE(dc.recibidos, 0) >= dc.cantidad) THEN 'COMPLETO'
                 WHEN COALESCE(SUM(COALESCE(dc.recibidos, 0)), 0) > 0 THEN 'PARCIAL'
                 ELSE 'PENDIENTE'
               END AS estado_recepcion
        FROM DETALLE_COMPRA dc
        LEFT JOIN DEPARTAMENTO d ON dc.id_departamento = d.id_departamento
        GROUP BY dc.id_compra
      ) dc_agg ON dc_agg.id_compra = c.id_compra
      LEFT JOIN (
        SELECT f.id_compra,
               COUNT(*) AS facturas_count,
               (ARRAY_AGG(f.id_factura ORDER BY f.fecha_emision DESC NULLS LAST, f.id_factura DESC))[1] AS factura_id,
               (ARRAY_AGG(f.folio ORDER BY f.fecha_emision DESC NULLS LAST, f.id_factura DESC))[1] AS factura_folio,
               (ARRAY_AGG(f.uuid_fiscal ORDER BY f.fecha_emision DESC NULLS LAST, f.id_factura DESC))[1] AS factura_uuid,
               (ARRAY_AGG(f.estado ORDER BY f.fecha_emision DESC NULLS LAST, f.id_factura DESC))[1] AS factura_estado,
               (ARRAY_AGG(f.metodo_pago ORDER BY f.fecha_emision DESC NULLS LAST, f.id_factura DESC))[1] AS factura_metodo_pago,
               BOOL_OR(f.archivo_url IS NOT NULL) AS factura_tiene_pdf,
               BOOL_OR(f.archivo_xml_url IS NOT NULL) AS factura_tiene_xml
        FROM FACTURA f
        WHERE f.id_compra IS NOT NULL
        GROUP BY f.id_compra
      ) fac_agg ON fac_agg.id_compra = c.id_compra
    `;
    const params = [];

    if (sin_factura === 'true' || sin_factura === '1') {
      query += ` WHERE fac_agg.id_compra IS NULL`;
    }

    query += ` ORDER BY c.fecha_compra DESC, c.id_compra DESC`;

    const { rows } = await pool.query(query, params);
    res.json(rows);
  } catch (err) { return enviarErrorInterno(res, err, 'compra.getAll'); }
}

export async function getById(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de compra inválido' });
  }

  try {
    const { rows: [compra] } = await pool.query(
      `SELECT c.*, p.nombre AS proveedor, e.nombre AS empresa, d.nombre AS departamento
       FROM COMPRA c
       JOIN PROVEEDOR p ON c.id_proveedor = p.id_proveedor
       JOIN EMPRESA   e ON c.id_empresa   = e.id_empresa
       LEFT JOIN DETALLE_COMPRA dc ON c.id_compra = dc.id_compra
       LEFT JOIN DEPARTAMENTO d ON dc.id_departamento = d.id_departamento
       WHERE c.id_compra = $1
       LIMIT 1`,
      [req.params.id]
    );
    if (!compra) return res.status(404).json({ error: 'Compra no encontrada' });

    const { rows: detalle } = await pool.query(
      `SELECT dc.*, pr.nombre, pr.marca, pr.modelo, COALESCE(i.cantidad_disponible, 0) AS inventario
       FROM DETALLE_COMPRA dc
       JOIN PRODUCTO pr ON dc.id_producto = pr.id_producto
       LEFT JOIN INVENTARIO i
         ON i.id_producto = dc.id_producto
        AND ((i.id_departamento = dc.id_departamento) OR (dc.id_departamento IS NULL AND i.id_departamento IS NULL))
       WHERE dc.id_compra = $1`,
      [req.params.id]
    );

    const { rows: facturas } = await pool.query(
      `SELECT f.id_factura, f.uuid_fiscal, f.folio, f.fecha_emision, f.moneda,
              f.monto_subtotal, f.monto_iva, f.monto_total, f.metodo_pago, f.estado,
              (f.archivo_url IS NOT NULL) AS tiene_pdf,
              (f.archivo_xml_url IS NOT NULL) AS tiene_xml,
              COALESCE(df.pagado, 0)::numeric(12,2) AS pagado
       FROM FACTURA f
       LEFT JOIN (
         SELECT d.id_factura, SUM(d.monto_pago) AS pagado
         FROM COMPLEMENTO_DOCTO d
         JOIN COMPLEMENTO_PAGO cp ON cp.id_complemento = d.id_complemento
         WHERE cp.estatus_rep IN ('PENDIENTE_REP', 'TIMBRADO')
         GROUP BY d.id_factura
       ) df ON df.id_factura = f.id_factura
       WHERE f.id_compra = $1
       ORDER BY f.fecha_emision DESC NULLS LAST, f.id_factura DESC`,
      [req.params.id]
    );

    const totalComprado = detalle.reduce((acc, d) => acc + (Number(d.cantidad) || 0), 0);
    const totalRecibido = detalle.reduce((acc, d) => acc + (Number(d.recibidos) || 0), 0);
    const recepcionCompleta = detalle.length > 0 && detalle.every((d) => (Number(d.recibidos) || 0) >= (Number(d.cantidad) || 0));
    const estadoRecepcion = recepcionCompleta ? 'COMPLETO' : totalRecibido > 0 ? 'PARCIAL' : 'PENDIENTE';

    res.json({
      ...compra,
      detalle,
      facturas,
      total_comprado: totalComprado,
      total_recibido: totalRecibido,
      recepcion_completa: recepcionCompleta,
      estado_recepcion: estadoRecepcion,
    });
  } catch (err) { return enviarErrorInterno(res, err, 'compra.getById'); }
}

// detalle: [{ id_producto, cantidad, precio_unitario, id_departamento, recibidos }]
export async function create(req, res) {
  const { error, data } = validarYNormalizarCompra(req.body);
  if (error) {
    return res.status(400).json({ error });
  }

  const departamentoUsuario = Number(req.usuario?.id_departamento);
  const esSistemas = departamentoUsuario === 1;
  if (!esSistemas && data.detalle.some((item) => Number(item.id_departamento) !== departamentoUsuario)) {
    return res.status(403).json({
      error: 'Solo puedes registrar productos para el inventario de tu departamento'
    });
  }

  const { id_proveedor, id_empresa, fecha_compra, detalle: detalleNormalizado } = data;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const total = detalleNormalizado.reduce((s, d) => s + d.cantidad * d.precio_unitario, 0);

    const { rows: [compra] } = await client.query(
      `INSERT INTO COMPRA (id_proveedor, id_empresa, fecha_compra, total)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [id_proveedor, id_empresa, fecha_compra || new Date(), total.toFixed(2)]
    );

    let huboMovimientoInventario = false;
    for (const d of detalleNormalizado) {
      await client.query(
        `INSERT INTO DETALLE_COMPRA (id_compra, id_producto, cantidad, precio_unitario, id_departamento, recibidos)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [compra.id_compra, d.id_producto, d.cantidad, d.precio_unitario, d.id_departamento, d.recibidos]
      );

      if (d.recibidos > 0) {
        huboMovimientoInventario = true;
        // Verificar si ya existe en inventario para ese producto y departamento
        const { rows: invExistente } = await client.query(
          `SELECT id_inventario, cantidad_disponible 
           FROM INVENTARIO 
           WHERE id_producto = $1 AND (
             (id_departamento = $2) OR ($2::int IS NULL AND id_departamento IS NULL)
           )
           FOR UPDATE`,
          [d.id_producto, d.id_departamento]
        );

        if (invExistente.length > 0) {
          await client.query(
            `UPDATE INVENTARIO 
             SET cantidad_disponible = cantidad_disponible + $1 
             WHERE id_inventario = $2`,
            [d.recibidos, invExistente[0].id_inventario]
          );
        } else {
          await client.query(
            `INSERT INTO INVENTARIO (id_producto, id_departamento, cantidad_disponible, cantidad_minima)
             VALUES ($1, $2, $3, 1)`,
            [d.id_producto, d.id_departamento, d.recibidos]
          );
        }
      }
    }

    await client.query('COMMIT');
    if (huboMovimientoInventario) {
      publish('inventory.updated', { id_compra: compra.id_compra });
    }
    res.status(201).json({ ...compra, detalle: detalleNormalizado });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return enviarErrorInterno(res, err, 'compra.create');
  } finally { client.release(); }
}

export async function update(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de compra inválido' });
  }

  const { error, data } = validarYNormalizarCompra(req.body);
  if (error) {
    return res.status(400).json({ error });
  }

  const idCompra = Number(req.params.id);
  const { id_proveedor, id_empresa, fecha_compra, detalle: detalleNormalizado } = data;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: [compraActual] } = await client.query(
      `SELECT * FROM COMPRA WHERE id_compra = $1 FOR UPDATE`,
      [idCompra]
    );
    if (!compraActual) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Compra no encontrada' });
    }

    const { rows: detalleAnterior } = await client.query(
      `SELECT id_producto, id_departamento, cantidad, COALESCE(recibidos, 0) AS recibidos FROM DETALLE_COMPRA WHERE id_compra = $1`,
      [idCompra]
    );

    const deltas = new Map();
    for (const oldLine of detalleAnterior) {
      acumularDelta(deltas, oldLine.id_producto, oldLine.id_departamento, -Number(oldLine.recibidos || 0));
    }
    for (const newLine of detalleNormalizado) {
      acumularDelta(deltas, newLine.id_producto, newLine.id_departamento, Number(newLine.recibidos || 0));
    }

    const ajustes = Array.from(deltas.values())
      .filter((entry) => entry.delta !== 0)
      .sort(
        (a, b) =>
          (a.id_producto - b.id_producto) ||
          ((a.id_departamento ?? -1) - (b.id_departamento ?? -1))
      );

    for (const entry of ajustes) {
      const { rows: invRows } = await client.query(
        `SELECT id_inventario, cantidad_disponible
         FROM INVENTARIO
         WHERE id_producto = $1 AND (
           (id_departamento = $2) OR ($2::int IS NULL AND id_departamento IS NULL)
         )
         FOR UPDATE`,
        [entry.id_producto, entry.id_departamento]
      );

      if (entry.delta < 0) {
        if (!invRows[0] || Number(invRows[0].cantidad_disponible) + entry.delta < 0) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            error: 'No se puede reducir o quitar uno de los productos porque el inventario disponible es menor al ajuste requerido.',
          });
        }
        await client.query(
          `UPDATE INVENTARIO SET cantidad_disponible = cantidad_disponible + $1 WHERE id_inventario = $2`,
          [entry.delta, invRows[0].id_inventario]
        );
      } else if (invRows[0]) {
        await client.query(
          `UPDATE INVENTARIO SET cantidad_disponible = cantidad_disponible + $1 WHERE id_inventario = $2`,
          [entry.delta, invRows[0].id_inventario]
        );
      } else {
        await client.query(
          `INSERT INTO INVENTARIO (id_producto, id_departamento, cantidad_disponible, cantidad_minima)
           VALUES ($1, $2, $3, 1)`,
          [entry.id_producto, entry.id_departamento, entry.delta]
        );
      }
    }

    const total = detalleNormalizado.reduce((s, d) => s + d.cantidad * d.precio_unitario, 0);
    const fechaFinal = fecha_compra || compraActual.fecha_compra;

    const { rows: [compraActualizada] } = await client.query(
      `UPDATE COMPRA
       SET id_proveedor = $1, id_empresa = $2, fecha_compra = $3, total = $4
       WHERE id_compra = $5
       RETURNING *`,
      [id_proveedor, id_empresa, fechaFinal, total.toFixed(2), idCompra]
    );

    await client.query(`DELETE FROM DETALLE_COMPRA WHERE id_compra = $1`, [idCompra]);
    for (const d of detalleNormalizado) {
      await client.query(
        `INSERT INTO DETALLE_COMPRA (id_compra, id_producto, cantidad, precio_unitario, id_departamento, recibidos)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [idCompra, d.id_producto, d.cantidad, d.precio_unitario, d.id_departamento, d.recibidos]
      );
    }

    await client.query('COMMIT');
    if (ajustes.length > 0) {
      publish('inventory.updated', { id_compra: idCompra });
    }
    res.json({ ...compraActualizada, detalle: detalleNormalizado });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return enviarErrorInterno(res, err, 'compra.update');
  } finally {
    client.release();
  }
}

export async function remove(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de compra inválido' });
  }

  const idCompra = Number(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: [compraActual] } = await client.query(
      `SELECT * FROM COMPRA WHERE id_compra = $1 FOR UPDATE`,
      [idCompra]
    );
    if (!compraActual) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Compra no encontrada' });
    }

    const { rows: facturasVinculadas } = await client.query(
      `SELECT 1 FROM FACTURA WHERE id_compra = $1 LIMIT 1`,
      [idCompra]
    );
    if (facturasVinculadas.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'No se puede eliminar la compra porque tiene una factura asociada.',
      });
    }

    const { rows } = await client.query(
      `SELECT id_producto, id_departamento, COALESCE(recibidos, 0) AS recibidos FROM DETALLE_COMPRA WHERE id_compra = $1`,
      [idCompra]
    );

    const deltas = new Map();
    for (const d of rows) {
      acumularDelta(deltas, d.id_producto, d.id_departamento, Number(d.recibidos || 0));
    }

    const ajustes = Array.from(deltas.values())
      .filter((entry) => entry.delta > 0)
      .sort(
        (a, b) =>
          (a.id_producto - b.id_producto) ||
          ((a.id_departamento ?? -1) - (b.id_departamento ?? -1))
      );

    for (const entry of ajustes) {
      const { rows: invRows } = await client.query(
        `SELECT id_inventario, cantidad_disponible
         FROM INVENTARIO
         WHERE id_producto = $1 AND (
           (id_departamento = $2) OR ($2::int IS NULL AND id_departamento IS NULL)
         )
         FOR UPDATE`,
        [entry.id_producto, entry.id_departamento]
      );

      if (!invRows[0] || Number(invRows[0].cantidad_disponible) < entry.delta) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'No se puede eliminar la compra porque el inventario disponible es menor a la cantidad recibida.',
        });
      }

      await client.query(
        `UPDATE INVENTARIO SET cantidad_disponible = cantidad_disponible - $1 WHERE id_inventario = $2`,
        [entry.delta, invRows[0].id_inventario]
      );
    }

    await client.query(`DELETE FROM DETALLE_COMPRA WHERE id_compra = $1`, [idCompra]);
    await client.query(`DELETE FROM COMPRA WHERE id_compra = $1`, [idCompra]);

    await client.query('COMMIT');
    if (ajustes.length > 0) {
      publish('inventory.updated', { id_compra: idCompra });
    }
    res.json({ mensaje: 'Compra eliminada correctamente' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return enviarErrorInterno(res, err, 'compra.remove');
  } finally {
    client.release();
  }
}
