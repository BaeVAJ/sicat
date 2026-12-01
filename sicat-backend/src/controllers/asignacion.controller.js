import pool from '../db/pool.js';
import { publish } from '../services/eventBus.js';
import { enviarErrorInterno, crearErrorDominio, esEnteroPositivo } from '../utils/errorHandler.js';


export async function getAll(req, res) {
  try {
    const { rows } = await pool.query(`
      SELECT a.*, pr.nombre AS producto, pr.marca,
             COALESCE(pm.descripcion_material, pr.nombre) AS material_solicitado,
             pm.cantidad_solicitada, pm.estatus AS pedido_estatus,
             a.es_devolvible,
             d.nombre AS departamento,
             dorig.nombre AS departamento_origen
      FROM ASIGNACION a
      JOIN INVENTARIO        i     ON a.id_inventario      = i.id_inventario
      LEFT JOIN PRODUCTO     pr    ON i.id_producto         = pr.id_producto
      LEFT JOIN CATEGORIA    c     ON pr.id_categoria       = c.id_categoria
      LEFT JOIN PEDIDO_MATERIAL pm ON a.id_pedido = pm.id_pedido
      JOIN DEPARTAMENTO      d     ON a.id_departamento     = d.id_departamento
      LEFT JOIN DEPARTAMENTO dorig ON i.id_departamento     = dorig.id_departamento
      ORDER BY a.fecha_asignacion DESC
    `);
    res.json(rows);
  } catch (err) { return enviarErrorInterno(res, err, 'asignacion.getAll'); }
}

export async function create(req, res) {
  const { id_inventario, id_departamento, id_pedido, condicion, es_devolvible = false } = req.body;
  if (!esEnteroPositivo(id_inventario)) {
    return res.status(400).json({ error: 'Inventario de origen inválido' });
  }
  const condicionLimpia = condicion != null && String(condicion).trim() !== ''
    ? String(condicion).trim()
    : null;
  if (condicionLimpia && condicionLimpia.length > 40) {
    return res.status(400).json({ error: 'La condición no puede exceder 40 caracteres' });
  }
  if (id_pedido != null && id_pedido !== '' && !esEnteroPositivo(id_pedido)) {
    return res.status(400).json({ error: 'ID de solicitud inválido' });
  }

  const cantidadSolicitada = req.body.cantidad == null ? 1 : Number(req.body.cantidad);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Obtener registro del inventario de origen
    const { rows: [inv] } = await client.query(
      `SELECT i.*, c.tipo AS tipo_producto
       FROM INVENTARIO i
       JOIN PRODUCTO p ON p.id_producto = i.id_producto
       LEFT JOIN CATEGORIA c ON c.id_categoria = p.id_categoria
       WHERE i.id_inventario = $1 FOR UPDATE OF i`, [Number(id_inventario)]
    );
    if (!inv) throw crearErrorDominio('Inventario de origen no encontrado', 400);
    if (inv.id_departamento !== 1) throw crearErrorDominio('Solo el inventario de Sistemas puede asignarse', 400);

    let cantidad = cantidadSolicitada;
    let pedido = null;
    if (id_pedido) {
      const { rows } = await client.query(
        'SELECT * FROM PEDIDO_MATERIAL WHERE id_pedido = $1 FOR UPDATE', [Number(id_pedido)]
      );
      pedido = rows[0];
      if (!pedido) throw crearErrorDominio('Solicitud no encontrada', 400);
      if (pedido.estatus !== 'PENDIENTE') throw crearErrorDominio('La solicitud ya fue atendida', 400);
      cantidad = Number(pedido.cantidad_solicitada);
      if (pedido.id_departamento === 1) throw crearErrorDominio('Sistemas no puede solicitar material a sí mismo', 400);
    }
    if (!Number.isInteger(cantidad) || cantidad < 1) throw crearErrorDominio('La cantidad debe ser un entero positivo', 400);
    if (inv.cantidad_disponible < cantidad && inv.cantidad_disponible > 0) throw crearErrorDominio('Stock insuficiente para atender la solicitud', 400);
    if (inv.cantidad_disponible === 0) throw crearErrorDominio('No hay stock disponible para asignar', 400);

    let destDeptoId;
    if (pedido) {
      if (id_departamento != null && id_departamento !== '' && Number(id_departamento) !== Number(pedido.id_departamento)) {
        throw crearErrorDominio('El departamento destino no coincide con el de la solicitud', 400);
      }
      destDeptoId = Number(pedido.id_departamento);
    } else {
      if (!esEnteroPositivo(id_departamento)) {
        throw crearErrorDominio('El departamento destino es obligatorio', 400);
      }
      destDeptoId = Number(id_departamento);
    }
    if (destDeptoId === 1) throw crearErrorDominio('Sistemas no puede ser el departamento destino', 400);

    // 2. Descontar la cantidad asignada del inventario de Sistemas.
    await client.query(
      'UPDATE INVENTARIO SET cantidad_disponible = cantidad_disponible - $1 WHERE id_inventario = $2',
      [cantidad, Number(id_inventario)]
    );

    const { rows: [asig] } = await client.query(`
      INSERT INTO ASIGNACION (id_inventario, id_departamento, id_pedido, cantidad, condicion, es_devolvible, estatus)
      VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVO') RETURNING *
    `, [Number(id_inventario), destDeptoId, pedido ? pedido.id_pedido : null, cantidad, condicionLimpia, Boolean(es_devolvible)]);

    if (pedido) {
      await client.query(
        `UPDATE PEDIDO_MATERIAL SET estatus = 'ENTREGADO' WHERE id_pedido = $1`,
        [pedido.id_pedido]
      );
    }

    await client.query('COMMIT');
    publish('assignment.created', asig);
    res.status(201).json(asig);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return enviarErrorInterno(res, err, 'asignacion.create');
  } finally { client.release(); }
}

export async function devolver(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de asignación inválido' });
  }
  const idAsignacion = Number(req.params.id);
  const { condicion } = req.body;
  const condicionLimpia = typeof condicion === 'string' && condicion.trim() !== ''
    ? condicion.trim()
    : null;
  if (condicionLimpia && condicionLimpia.length > 40) {
    return res.status(400).json({ error: 'La condición no puede exceder 40 caracteres' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: [asig] } = await client.query(
      'SELECT * FROM ASIGNACION WHERE id_asignacion = $1 FOR UPDATE',
      [idAsignacion]
    );
    if (!asig) throw crearErrorDominio('Asignación no encontrada', 400);
    if (asig.estatus === 'DEVUELTO') throw crearErrorDominio('Ya fue devuelta', 400);
    if (!asig.es_devolvible) throw crearErrorDominio('Esta asignación fue registrada como no devolvible', 400);
    const cantidad = Number(asig.cantidad) || 1;

    // 1. Marcar como devuelto
    await client.query(`
      UPDATE ASIGNACION
      SET estatus = 'DEVUELTO', fecha_devolucion = CURRENT_DATE,
          condicion = COALESCE($1, condicion)
      WHERE id_asignacion = $2
    `, [condicionLimpia, idAsignacion]);

    // 2. sumar la cantidad devuelta al inventario de origen
    await client.query(
      'UPDATE INVENTARIO SET cantidad_disponible = cantidad_disponible + $1 WHERE id_inventario = $2',
      [cantidad, asig.id_inventario]
    );

    await client.query('COMMIT');
    publish('assignment.returned', { id_asignacion: idAsignacion });
    res.json({ mensaje: 'Devolución registrada correctamente' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return enviarErrorInterno(res, err, 'asignacion.devolver');
  } finally { client.release(); }
}

export async function getMisAsignaciones(req, res) {
  try {
    const rol = req.usuario?.rol;
    const idDepartamento = Number(req.usuario?.id_departamento) || 0;
    const esAdmin = rol === 'admin';

    const params = esAdmin ? [] : [idDepartamento];
    const { rows } = await pool.query(`
      SELECT a.*,
             pr.nombre AS producto,
             pr.marca,
             pr.modelo,
             COALESCE(pm.descripcion_material, pr.nombre) AS material_solicitado,
             pm.cantidad_solicitada,
             pm.estatus AS pedido_estatus,
             d.nombre AS departamento,
             dorig.nombre AS departamento_origen
      FROM ASIGNACION a
      JOIN DEPARTAMENTO d ON a.id_departamento = d.id_departamento
      JOIN INVENTARIO i ON a.id_inventario = i.id_inventario
      LEFT JOIN PRODUCTO pr ON i.id_producto = pr.id_producto
      LEFT JOIN PEDIDO_MATERIAL pm ON a.id_pedido = pm.id_pedido
      LEFT JOIN DEPARTAMENTO dorig ON i.id_departamento = dorig.id_departamento
      ${esAdmin ? '' : 'WHERE a.id_departamento = $1'}
      ORDER BY a.fecha_asignacion DESC, a.id_asignacion DESC
    `, params);

    res.json(rows);
  } catch (err) {
    return enviarErrorInterno(res, err, 'asignacion.getMisAsignaciones');
  }
}

export async function getById(req, res) {
  const rol = req.usuario?.rol;
  const idParam = Number(req.params.id);
  const idDepartamento = rol === 'admin' && Number.isInteger(idParam) && idParam > 0
    ? idParam
    : Number(req.usuario?.id_departamento) || 0;

  try {
    const { rows } = await pool.query(`
      SELECT a.*,
             pr.nombre AS producto,
             pr.marca,
             pr.modelo,
             COALESCE(pm.descripcion_material, pr.nombre) AS material_solicitado,
             pm.cantidad_solicitada,
             pm.estatus AS pedido_estatus,
             d.nombre AS departamento,
             dorig.nombre AS departamento_origen
      FROM ASIGNACION a
      JOIN DEPARTAMENTO d ON a.id_departamento = d.id_departamento
      JOIN INVENTARIO i ON a.id_inventario = i.id_inventario
      LEFT JOIN PRODUCTO pr ON i.id_producto = pr.id_producto
      LEFT JOIN PEDIDO_MATERIAL pm ON a.id_pedido = pm.id_pedido
      LEFT JOIN DEPARTAMENTO dorig ON i.id_departamento = dorig.id_departamento
      WHERE a.id_departamento = $1
      ORDER BY a.fecha_asignacion DESC, a.id_asignacion DESC
    `, [idDepartamento]);

    res.json(rows);
  } catch (err) {
    return enviarErrorInterno(res, err, 'asignacion.getById');
  }
}