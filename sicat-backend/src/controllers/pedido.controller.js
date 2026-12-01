import pool from '../db/pool.js';
import { publish } from '../services/eventBus.js';
import { enviarErrorInterno, esEnteroPositivo } from '../utils/errorHandler.js';

export async function getAll(req, res) {
  try {
    const isManager = ['admin', 'gerente'].includes(req.usuario?.rol);
    const params = isManager ? [] : [Number(req.usuario?.id_departamento) || 0];
    const { rows } = await pool.query(`
      SELECT pm.*, d.nombre AS departamento, pr.nombre AS producto,
             pr.marca, pr.modelo, c.tipo AS tipo_producto,
             e.nombre AS empresa
      FROM PEDIDO_MATERIAL pm
      JOIN DEPARTAMENTO d  ON pm.id_departamento = d.id_departamento
      LEFT JOIN PRODUCTO pr ON pm.id_producto = pr.id_producto
      LEFT JOIN CATEGORIA c ON pr.id_categoria = c.id_categoria
      JOIN EMPRESA       e ON d.id_empresa        = e.id_empresa
      ${isManager ? '' : 'WHERE pm.id_departamento = $1'}
      ORDER BY pm.urgente DESC, pm.fecha_solicitud DESC
    `, params);
    res.json(rows);
  } catch (err) { return enviarErrorInterno(res, err, 'pedido.getAll'); }
}

export async function create(req, res) {
  const { id_departamento, descripcion_material, cantidad_solicitada, urgente, id_usuario } = req.body;
  const descripcion = typeof descripcion_material === 'string' ? descripcion_material.trim() : '';
  const cantidad = Number(cantidad_solicitada);
  if (!descripcion || !Number.isInteger(cantidad) || cantidad < 1)
    return res.status(400).json({ error: 'Indica el material y una cantidad válida' });
  if (descripcion.length > 255)
    return res.status(400).json({ error: 'La descripción del material no puede exceder 255 caracteres' });

  try {
    const rol = req.usuario?.rol;
    const department = ['admin', 'gerente'].includes(rol)
      ? Number(id_departamento) || Number(req.usuario?.id_departamento)
      : Number(req.usuario?.id_departamento);

    const usuarioSolicitante = rol === 'admin' && Number(id_usuario) > 0
      ? Number(id_usuario)
      : Number(req.usuario?.id_usuario) || null;

    if (!department) {
      return res.status(400).json({ error: 'No se encontró el departamento del solicitante' });
    }
    if (department === 1) {
      return res.status(400).json({ error: 'El departamento de Sistemas no puede solicitar material a sí mismo' });
    }

    const { rows } = await pool.query(`
      INSERT INTO PEDIDO_MATERIAL
        (id_departamento, id_producto, descripcion_material, cantidad_solicitada,
         stock_actual, stock_deseado, urgente, id_usuario)
      VALUES ($1, NULL, $2, $3, 0, $3, $4, $5)
      RETURNING *
    `, [department, descripcion, cantidad, Boolean(urgente), usuarioSolicitante]);
    publish('material-request.created', rows[0]);
    res.status(201).json(rows[0]);
  } catch (err) { return enviarErrorInterno(res, err, 'pedido.create'); }
}

export async function atender(req, res) {
  const puedeAtender =
    ['admin', 'gerente'].includes(req.usuario?.rol) ||
    Number(req.usuario?.id_departamento) === 1;

  if (!puedeAtender) {
    return res.status(403).json({ error: 'No tienes permisos para atender solicitudes de material' });
  }
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de solicitud inválido' });
  }
  const idPedido = Number(req.params.id);

  try {
    const { rows: existentes } = await pool.query(
      'SELECT id_pedido, estatus FROM PEDIDO_MATERIAL WHERE id_pedido = $1',
      [idPedido]
    );
    if (!existentes[0]) {
      return res.status(404).json({ error: 'Pedido no encontrado' });
    }
    if (existentes[0].estatus !== 'PENDIENTE') {
      return res.status(400).json({ error: 'Solo se pueden atender solicitudes en estado PENDIENTE' });
    }

    const { rows } = await pool.query(`
      UPDATE PEDIDO_MATERIAL SET estatus = 'ENTREGADO'
      WHERE id_pedido = $1 AND estatus = 'PENDIENTE' RETURNING *
    `, [idPedido]);
    if (!rows[0]) {
      return res.status(400).json({ error: 'Solo se pueden atender solicitudes en estado PENDIENTE' });
    }
    publish('material-request.updated', rows[0]);
    res.json(rows[0]);
  } catch (err) { return enviarErrorInterno(res, err, 'pedido.atender'); }
}

export async function getMisPedidos(req, res) {
  try {
    const rol = req.usuario?.rol;
    const idUsuario = Number(req.usuario?.id_usuario) || 0;
    const idDepartamento = Number(req.usuario?.id_departamento) || 0;

    let whereClause = '';
    const params = [];

    if (rol === 'admin') {
      whereClause = '';
    } else if (rol === 'gerente') {
      whereClause = 'WHERE pm.id_departamento = $1';
      params.push(idDepartamento);
    } else {
      whereClause = 'WHERE pm.id_usuario = $1';
      params.push(idUsuario);
    }

    const { rows } = await pool.query(`
      SELECT pm.*,
             d.nombre AS departamento,
             e.nombre AS empresa,
             pr.nombre AS producto,
             pr.marca,
             pr.modelo,
             u.nombre AS solicitante_nombre,
             u.correo AS solicitante_correo
      FROM PEDIDO_MATERIAL pm
      JOIN DEPARTAMENTO d ON pm.id_departamento = d.id_departamento
      JOIN EMPRESA e ON d.id_empresa = e.id_empresa
      LEFT JOIN PRODUCTO pr ON pm.id_producto = pr.id_producto
      LEFT JOIN USUARIOS u ON pm.id_usuario = u.id_usuario
      ${whereClause}
      ORDER BY pm.urgente DESC, pm.fecha_solicitud DESC, pm.id_pedido DESC
    `, params);

    res.json(rows);
  } catch (err) {
    return enviarErrorInterno(res, err, 'pedido.getMisPedidos');
  }
}

export async function getById(req, res) {
  const rol = req.usuario?.rol;
  const idParam = Number(req.params.id ?? req.params.id_usuario);
  const idUsuario = rol === 'admin' && Number.isInteger(idParam) && idParam > 0
    ? idParam
    : Number(req.usuario?.id_usuario) || 0;

  try {
    const { rows } = await pool.query(`
      SELECT pm.*, d.nombre AS departamento, u.nombre AS solicitante_nombre
      FROM PEDIDO_MATERIAL pm
      JOIN DEPARTAMENTO d ON pm.id_departamento = d.id_departamento
      LEFT JOIN USUARIOS u ON pm.id_usuario = u.id_usuario
      WHERE pm.id_usuario = $1
      ORDER BY pm.urgente DESC, pm.fecha_solicitud DESC, pm.id_pedido DESC
    `, [idUsuario]);
    res.json(rows);
  } catch (err) {
    return enviarErrorInterno(res, err, 'pedido.getById');
  }
}

export async function remove(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de solicitud inválido' });
  }
  const idPedido = Number(req.params.id);

  const rol = req.usuario?.rol;
  const idUsuario = Number(req.usuario?.id_usuario) || 0;
  const idDepartamento = Number(req.usuario?.id_departamento) || 0;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: existentes } = await client.query(
      `SELECT id_pedido, id_usuario, id_departamento, estatus FROM PEDIDO_MATERIAL WHERE id_pedido = $1 FOR UPDATE`,
      [idPedido]
    );
    const pedido = existentes[0];
    if (!pedido) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Solicitud no encontrada' });
    }

    const puedeEliminar =
      rol === 'admin' ||
      (rol === 'gerente' && Number(pedido.id_departamento) === idDepartamento) ||
      Number(pedido.id_usuario) === idUsuario;

    if (!puedeEliminar) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'No tienes permisos para cancelar esta solicitud' });
    }

    if (pedido.estatus !== 'PENDIENTE') {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Solo se pueden cancelar solicitudes en estado PENDIENTE' });
    }

    const { rows: asignacionesLigadas } = await client.query(
      `SELECT 1 FROM ASIGNACION WHERE id_pedido = $1 LIMIT 1`,
      [idPedido]
    );
    if (asignacionesLigadas.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Esta solicitud ya tiene una asignación vinculada y no puede eliminarse' });
    }

    const { rows } = await client.query(
      `DELETE FROM PEDIDO_MATERIAL WHERE id_pedido = $1 AND estatus = 'PENDIENTE' RETURNING *`,
      [idPedido]
    );
    if (!rows[0]) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Solo se pueden cancelar solicitudes en estado PENDIENTE' });
    }

    await client.query('COMMIT');
    publish('material-request.updated', rows[0]);
    res.json({ mensaje: 'Solicitud cancelada correctamente', pedido: rows[0] });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return enviarErrorInterno(res, err, 'pedido.remove');
  } finally {
    client.release();
  }
}