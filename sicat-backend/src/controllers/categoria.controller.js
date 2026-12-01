import pool from '../db/pool.js';
import { enviarErrorInterno, esEnteroPositivo } from '../utils/errorHandler.js';

const TIPOS_VALIDOS = ['equipo', 'insumo', 'accesorio'];

function validarPayloadCategoria(body) {
  const { nombre, descripcion, tipo } = body || {};
  if (typeof nombre !== 'string' || !nombre.trim()) {
    return { error: 'El nombre de la categoría es requerido' };
  }
  const nombreLimpio = nombre.trim();
  if (nombreLimpio.length > 80) {
    return { error: 'El nombre de la categoría no puede exceder 80 caracteres' };
  }

  let descripcionLimpia = null;
  if (descripcion !== undefined && descripcion !== null) {
    if (typeof descripcion !== 'string') {
      return { error: 'La descripción debe ser texto válido' };
    }
    const trimmed = descripcion.trim();
    if (trimmed.length > 255) {
      return { error: 'La descripción no puede exceder 255 caracteres' };
    }
    descripcionLimpia = trimmed || null;
  }

  let tipoFinal = 'equipo';
  if (tipo !== undefined && tipo !== null && String(tipo).trim() !== '') {
    const norm = String(tipo).trim().toLowerCase();
    if (!TIPOS_VALIDOS.includes(norm)) {
      return { error: 'El tipo debe ser equipo, insumo o accesorio' };
    }
    tipoFinal = norm;
  }

  return { nombreLimpio, descripcionLimpia, tipoFinal };
}

// GET /api/categorias
export async function getAll(req, res) {
  try {
    const { rows } = await pool.query(`
      SELECT c.*, COUNT(p.id_producto)::int AS total_productos
      FROM CATEGORIA c
      LEFT JOIN PRODUCTO p ON c.id_categoria = p.id_categoria
      GROUP BY c.id_categoria
      ORDER BY c.id_categoria
    `);
    res.json(rows);
  } catch (err) {
    return enviarErrorInterno(res, err, 'categoria.getAll');
  }
}

// GET /api/categorias/:id
export async function getById(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de categoría inválido' });
  }
  const id = Number(req.params.id);
  try {
    const { rows } = await pool.query(`
      SELECT c.*, COUNT(p.id_producto)::int AS total_productos
      FROM CATEGORIA c
      LEFT JOIN PRODUCTO p ON c.id_categoria = p.id_categoria
      WHERE c.id_categoria = $1
      GROUP BY c.id_categoria
    `, [id]);

    if (!rows[0]) {
      return res.status(404).json({ error: 'Categoría no encontrada' });
    }
    res.json(rows[0]);
  } catch (err) {
    return enviarErrorInterno(res, err, 'categoria.getById');
  }
}

// POST /api/categorias
export async function create(req, res) {
  const validacion = validarPayloadCategoria(req.body);
  if (validacion.error) {
    return res.status(400).json({ error: validacion.error });
  }
  const { nombreLimpio, descripcionLimpia, tipoFinal } = validacion;

  try {
    const { rows } = await pool.query(`
      INSERT INTO CATEGORIA (nombre, descripcion, tipo)
      VALUES ($1, $2, $3)
      RETURNING *
    `, [
      nombreLimpio,
      descripcionLimpia,
      tipoFinal,
    ]);
    res.status(201).json(rows[0]);
  } catch (error) {
    return enviarErrorInterno(res, error, 'categoria.create');
  }
}

// PUT /api/categorias/:id
export async function update(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de categoría inválido' });
  }
  const id = Number(req.params.id);

  const validacion = validarPayloadCategoria(req.body);
  if (validacion.error) {
    return res.status(400).json({ error: validacion.error });
  }
  const { nombreLimpio, descripcionLimpia, tipoFinal } = validacion;

  try {
    const { rows } = await pool.query(`
      UPDATE CATEGORIA
      SET nombre = $1, descripcion = $2, tipo = $3
      WHERE id_categoria = $4
      RETURNING *
    `, [
      nombreLimpio,
      descripcionLimpia,
      tipoFinal,
      id,
    ]);

    if (!rows[0]) {
      return res.status(404).json({ error: 'Categoría no encontrada' });
    }
    res.json(rows[0]);
  } catch (err) {
    return enviarErrorInterno(res, err, 'categoria.update');
  }
}

// DELETE /api/categorias/:id
export async function remove(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de categoría inválido' });
  }
  const id = Number(req.params.id);
  try {
    const { rowCount } = await pool.query('DELETE FROM CATEGORIA WHERE id_categoria = $1', [id]);
    if (!rowCount) {
      return res.status(404).json({ error: 'Categoría no encontrada' });
    }
    res.json({ mensaje: 'Categoría eliminada correctamente', id_categoria: id });
  } catch (err) {
    if (err.code === '23503') {
      return res.status(409).json({ error: 'No se puede eliminar la categoría porque contiene productos asociados' });
    }
    return enviarErrorInterno(res, err, 'categoria.remove');
  }
}