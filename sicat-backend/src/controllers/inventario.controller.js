import pool from '../db/pool.js';
import { publish } from '../services/eventBus.js';
import { enviarErrorInterno } from '../utils/errorHandler.js';

const DEPARTAMENTO_SISTEMAS = 1;

function enviarErrorServidor(res, err, contexto) {
  return enviarErrorInterno(res, err, `inventario.${contexto}`);
}

const esEnteroPositivo = (v) => Number.isInteger(Number(v)) && Number(v) > 0 && String(v).trim() !== '';
const esEnteroNoNegativo = (v) => Number.isInteger(Number(v)) && Number(v) >= 0 && String(v).trim() !== '';

function validarCantidades(res, campos) {
  for (const [campo, valor] of campos) {
    if (valor != null && !esEnteroNoNegativo(valor)) {
      res.status(400).json({ error: `${campo} debe ser un entero mayor o igual a 0` });
      return false;
    }
  }
  return true;
}

export async function getAll(req, res){
  try {
    const departamentoUsuario = Number(req.usuario?.id_departamento) || 0;
    const puedeVerTodo =
      req.usuario?.rol === 'admin' || departamentoUsuario === DEPARTAMENTO_SISTEMAS;
    const { rows } = await pool.query(`
      SELECT i.*, pr.nombre AS producto, pr.marca, pr.modelo, d.nombre AS departamento, e.nombre AS empresa
      FROM INVENTARIO i
      JOIN PRODUCTO pr ON i.id_producto = pr.id_producto
      JOIN DEPARTAMENTO d ON i.id_departamento = d.id_departamento
      JOIN EMPRESA e ON d.id_empresa = e.id_empresa
      ${puedeVerTodo ? '' : 'WHERE i.id_departamento IN ($1, $2)'}
      ORDER BY e.nombre
    `, puedeVerTodo ? [] : [DEPARTAMENTO_SISTEMAS, departamentoUsuario]);
    res.json(rows);
  } catch (err){
    enviarErrorServidor(res, err, 'getAll');
  }
}

export async function getByDpt(req, res) {
  try {
    const departamentoUsuario = Number(req.usuario?.id_departamento);
    const tieneAccesoGlobal = req.usuario?.rol === 'admin' || departamentoUsuario === DEPARTAMENTO_SISTEMAS;
    const { rows } = await pool.query(`
      SELECT i.*, pr.nombre AS producto, pr.marca, pr.modelo,
             d.nombre AS departamento, e.nombre AS empresa
      FROM INVENTARIO i
      JOIN PRODUCTO     pr ON i.id_producto     = pr.id_producto
      JOIN DEPARTAMENTO d  ON i.id_departamento = d.id_departamento
      JOIN EMPRESA       e ON d.id_empresa      = e.id_empresa
      WHERE ${tieneAccesoGlobal ? 'TRUE' : 'i.id_departamento = $1'}
      ORDER BY e.nombre, d.nombre, pr.nombre
    `, tieneAccesoGlobal ? [] : [departamentoUsuario || 0]);
    res.json(rows);
  } catch (err) { enviarErrorServidor(res, err, 'getByDpt'); }
}

export async function getByDepartamento(req, res) {
  try {
    const departamentoUsuario = Number(req.usuario?.id_departamento);
    const tieneAccesoGlobal = req.usuario?.rol === 'admin' || departamentoUsuario === DEPARTAMENTO_SISTEMAS;
    if (!esEnteroPositivo(req.params.id)) {
      return res.status(400).json({ error: 'El id de departamento no es válido' });
    }
    const departamentoSolicitado = Number(req.params.id);
    if (!tieneAccesoGlobal && departamentoSolicitado !== departamentoUsuario) {
      return res.status(403).json({ error: 'Solo puedes consultar el inventario de tu departamento' });
    }
    const { rows } = await pool.query(`
      SELECT i.*, pr.nombre AS producto, pr.marca, pr.modelo
      FROM INVENTARIO i
      JOIN PRODUCTO pr ON i.id_producto = pr.id_producto
      WHERE i.id_departamento = $1
      ORDER BY pr.nombre
    `, [departamentoSolicitado]);
    res.json(rows);
  } catch (err) { enviarErrorServidor(res, err, 'getByDepartamento'); }
}

export async function getAlertas(req, res) {
  try {
    const departamentoUsuario = Number(req.usuario?.id_departamento);
    const tieneAccesoGlobal = req.usuario?.rol === 'admin' || departamentoUsuario === DEPARTAMENTO_SISTEMAS;
    const { rows } = await pool.query(`
      SELECT i.*, pr.nombre AS producto, d.nombre AS departamento
      FROM INVENTARIO i
      JOIN PRODUCTO     pr ON i.id_producto     = pr.id_producto
      JOIN DEPARTAMENTO d  ON i.id_departamento = d.id_departamento
      WHERE i.cantidad_disponible <= i.cantidad_minima
        ${tieneAccesoGlobal ? '' : 'AND i.id_departamento = $1'}
      ORDER BY i.cantidad_disponible ASC
    `, tieneAccesoGlobal ? [] : [departamentoUsuario || 0]);
    res.json(rows);
  } catch (err) { enviarErrorServidor(res, err, 'getAlertas'); }
}

// GET /api/inventario/:id/facturas — Historial de compras y facturas de un equipo en inventario
export async function getFacturas(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de inventario inválido' });
  }

  try {
    const { rows: invRows } = await pool.query(`
      SELECT i.*, pr.nombre AS producto, pr.marca, pr.modelo,
             d.nombre AS departamento, e.nombre AS empresa
      FROM INVENTARIO i
      JOIN PRODUCTO pr ON pr.id_producto = i.id_producto
      JOIN DEPARTAMENTO d ON d.id_departamento = i.id_departamento
      JOIN EMPRESA e ON e.id_empresa = d.id_empresa
      WHERE i.id_inventario = $1
    `, [Number(req.params.id)]);

    const inv = invRows[0];
    if (!inv) {
      return res.status(404).json({ error: 'Registro de inventario no encontrado' });
    }

    const rol = req.usuario?.rol;
    const departamentoUsuario = Number(req.usuario?.id_departamento) || 0;
    const puedeVer =
      rol === 'admin' ||
      rol === 'gerente' ||
      departamentoUsuario === DEPARTAMENTO_SISTEMAS ||
      Number(inv.id_departamento) === departamentoUsuario;

    if (!puedeVer) {
      return res.status(403).json({ error: 'No tienes permisos para consultar las facturas de este equipo' });
    }

    const { rows: historial } = await pool.query(`
      SELECT c.id_compra,
             c.fecha_compra,
             c.total AS total_compra,
             p.nombre AS proveedor,
             e.nombre AS empresa,
             d.nombre AS departamento_compra,
             dc.cantidad,
             COALESCE(dc.recibidos, 0)::int AS recibidos,
             dc.precio_unitario,
             CASE
               WHEN COALESCE(dc.recibidos, 0) >= dc.cantidad THEN 'COMPLETO'
               WHEN COALESCE(dc.recibidos, 0) > 0 THEN 'PARCIAL'
               ELSE 'PENDIENTE'
             END AS estado_recepcion,
             f.id_factura,
             f.folio,
             f.uuid_fiscal,
             f.fecha_emision,
             f.moneda,
             f.metodo_pago,
             f.estado AS estado_factura,
             f.monto_subtotal,
             f.monto_iva,
             f.monto_total,
             (f.archivo_url IS NOT NULL) AS tiene_pdf,
             (f.archivo_xml_url IS NOT NULL) AS tiene_xml,
             COALESCE(df.pagado, 0)::numeric(12,2) AS pagado
      FROM DETALLE_COMPRA dc
      JOIN COMPRA c ON c.id_compra = dc.id_compra
      JOIN PROVEEDOR p ON p.id_proveedor = c.id_proveedor
      JOIN EMPRESA e ON e.id_empresa = c.id_empresa
      LEFT JOIN DEPARTAMENTO d ON d.id_departamento = dc.id_departamento
      LEFT JOIN FACTURA f ON f.id_compra = c.id_compra
      LEFT JOIN (
        SELECT d.id_factura, SUM(d.monto_pago) AS pagado
        FROM COMPLEMENTO_DOCTO d
        JOIN COMPLEMENTO_PAGO cp ON cp.id_complemento = d.id_complemento
        WHERE cp.estatus_rep IN ('PENDIENTE_REP', 'TIMBRADO')
        GROUP BY d.id_factura
      ) df ON df.id_factura = f.id_factura
      WHERE dc.id_producto = $1
        AND ($2::int IS NULL OR dc.id_departamento = $2 OR dc.id_departamento IS NULL)
      ORDER BY c.fecha_compra DESC, c.id_compra DESC, f.id_factura DESC NULLS LAST
    `, [inv.id_producto, inv.id_departamento]);

    res.json({ inventario: inv, historial });
  } catch (err) {
    return enviarErrorServidor(res, err, 'getFacturas');
  }
}

export async function update(req, res) {
  const { cantidad_disponible, cantidad_minima, id_producto, id_departamento } = req.body;
  try {
    const deptoToken = Number(req.usuario?.id_departamento);
    const esSistemasOAdmin = deptoToken === DEPARTAMENTO_SISTEMAS || req.usuario?.rol === 'admin';
    if (!esSistemasOAdmin && (!Number.isInteger(deptoToken) || deptoToken <= 0)) {
      return res.status(403).json({ error: 'Tu usuario no tiene un departamento asignado' });
    }

    if (!esEnteroPositivo(req.params.id)) {
      return res.status(400).json({ error: 'El id de inventario no es válido' });
    }
    const idInventario = Number(req.params.id);

    const tieneDeptoBody = id_departamento != null && String(id_departamento).trim() !== '';
    let departamentoSolicitado = null;
    if (tieneDeptoBody) {
      if (!esEnteroPositivo(id_departamento)) {
        return res.status(400).json({ error: 'El id de departamento no es válido' });
      }
      departamentoSolicitado = Number(id_departamento);
      if (!esSistemasOAdmin && departamentoSolicitado !== deptoToken) {
        return res.status(403).json({ error: 'Solo puedes modificar el inventario de tu departamento' });
      }
    }

    if (!validarCantidades(res, [['cantidad_disponible', cantidad_disponible], ['cantidad_minima', cantidad_minima]])) return;

    const whereDepto = esSistemasOAdmin ? '' : 'AND id_departamento = $6';
    const params = [
      id_producto ?? null,
      departamentoSolicitado,
      cantidad_disponible ?? null,
      cantidad_minima ?? null,
      idInventario,
    ];
    if (!esSistemasOAdmin) params.push(deptoToken);

    const { rows } = await pool.query(`
      UPDATE INVENTARIO
      SET id_producto = COALESCE($1, id_producto),
          id_departamento = COALESCE($2, id_departamento),
          cantidad_disponible = COALESCE($3, cantidad_disponible),
          cantidad_minima     = COALESCE($4, cantidad_minima)
      WHERE id_inventario = $5
        ${whereDepto}
      RETURNING *
    `, params);
    if (!rows[0]) return res.status(404).json({ error: 'Inventario no encontrado' });
    publish('inventory.updated', rows[0]);
    res.json(rows[0]);
  } catch (err) { enviarErrorServidor(res, err, 'update'); }
}

export async function create(req, res) {
  const { id_producto, id_departamento, cantidad_disponible = 0, cantidad_minima = 1 } = req.body;
  const department = Number(req.usuario?.id_departamento);
  const esSistemasOAdmin = department === DEPARTAMENTO_SISTEMAS || req.usuario?.rol === 'admin';

  if (!esSistemasOAdmin && (!Number.isInteger(department) || department <= 0))
    return res.status(403).json({ error: 'Tu usuario no tiene un departamento asignado' });

  const tieneDeptoBody = id_departamento != null && String(id_departamento).trim() !== '';
  if ((tieneDeptoBody && Number(id_departamento) !== department) && !esSistemasOAdmin)
    return res.status(403).json({ error: 'Solo puedes modificar el inventario de tu departamento' });

  const deptoFinal = esSistemasOAdmin && tieneDeptoBody
    ? Number(id_departamento)
    : department;

  if (!esEnteroPositivo(id_producto) || !esEnteroPositivo(deptoFinal))
    return res.status(400).json({ error: 'Producto y departamento válidos son obligatorios' });
  if (!validarCantidades(res, [['cantidad_disponible', cantidad_disponible], ['cantidad_minima', cantidad_minima]])) return;

  try {
    const { rows } = await pool.query(`
      INSERT INTO INVENTARIO (id_producto, id_departamento, cantidad_disponible, cantidad_minima)
      VALUES ($1, $2, $3, $4)

      ON CONFLICT (id_producto, id_departamento)
      DO UPDATE SET
        cantidad_disponible = COALESCE(EXCLUDED.cantidad_disponible, INVENTARIO.cantidad_disponible),
        cantidad_minima     = COALESCE(EXCLUDED.cantidad_minima, INVENTARIO.cantidad_minima)
      RETURNING *;

    `, [Number(id_producto), deptoFinal, Number(cantidad_disponible), Number(cantidad_minima)]);
    publish('inventory.created', rows[0]);
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Ese producto ya existe en el departamento' });
    enviarErrorServidor(res, err, 'create');
  }
}

export async function remove(req, res) {
  try {
    const departamentoUsuario = Number(req.usuario?.id_departamento);
    const esSistemasOAdmin = departamentoUsuario === DEPARTAMENTO_SISTEMAS || req.usuario?.rol === 'admin';
    if (!esSistemasOAdmin && (!Number.isInteger(departamentoUsuario) || departamentoUsuario <= 0)) {
      return res.status(403).json({ error: 'Tu usuario no tiene un departamento asignado' });
    }
    if (!esEnteroPositivo(req.params.id)) {
      return res.status(400).json({ error: 'El id de inventario no es válido' });
    }
    const { rows } = await pool.query(`
      DELETE FROM INVENTARIO
      WHERE id_inventario = $1
        ${esSistemasOAdmin ? '' : 'AND id_departamento = $2'}
      RETURNING *
    `, esSistemasOAdmin ? [Number(req.params.id)] : [Number(req.params.id), departamentoUsuario]);
    if (!rows[0]) return res.status(404).json({ error: 'Inventario no encontrado' });
    publish('inventory.deleted', rows[0]);
    res.json({ mensaje: 'Inventario eliminado correctamente' });
  } catch (err) { enviarErrorServidor(res, err, 'remove'); }
}