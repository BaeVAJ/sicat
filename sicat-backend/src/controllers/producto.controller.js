import pool from '../db/pool.js';
import { enviarErrorInterno, esEnteroPositivo } from '../utils/errorHandler.js';

function limpiarTextoOpcional(valor, maxLen, etiqueta) {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== 'string') {
    const err = new Error(`El campo ${etiqueta} debe ser texto válido`);
    err.status = 400;
    throw err;
  }
  const trimmed = valor.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLen) {
    const err = new Error(`El campo ${etiqueta} no puede exceder ${maxLen} caracteres`);
    err.status = 400;
    throw err;
  }
  return trimmed;
}

// GET /api/productos
export async function getAll(req, res) {
  try {
    const { rows } = await pool.query(`
      SELECT p.*, c.nombre AS categoria, c.tipo AS tipo_categoria, c.descripcion AS categoria_descripcion
      FROM PRODUCTO p
      LEFT JOIN CATEGORIA c ON p.id_categoria = c.id_categoria
      ORDER BY p.id_producto DESC
    `);
    res.json(rows);
  } catch (err) {
    return enviarErrorInterno(res, err, 'producto.getAll');
  }
}

// GET /api/productos/:id
export async function getById(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de producto inválido' });
  }
  const id = Number(req.params.id);
  try {
    const { rows } = await pool.query(`
      SELECT p.*, c.nombre AS categoria, c.tipo AS tipo_categoria, c.descripcion AS categoria_descripcion
      FROM PRODUCTO p
      LEFT JOIN CATEGORIA c ON p.id_categoria = c.id_categoria
      WHERE p.id_producto = $1
    `, [id]);

    if (!rows[0]) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }
    res.json(rows[0]);
  } catch (err) {
    return enviarErrorInterno(res, err, 'producto.getById');
  }
}

// POST /api/productos
export async function create(req, res) {
  const { id_categoria, nombre, marca, modelo } = req.body || {};

  if (typeof nombre !== 'string' || !nombre.trim()) {
    return res.status(400).json({ error: 'El nombre es obligatorio' });
  }
  const nombreLimpio = nombre.trim();
  if (nombreLimpio.length > 150) {
    return res.status(400).json({ error: 'El nombre no puede exceder 150 caracteres' });
  }
  if (!esEnteroPositivo(id_categoria)) {
    return res.status(400).json({ error: 'Debes seleccionar una categoría válida' });
  }

  try {
    const marcaLimpia = limpiarTextoOpcional(marca, 80, 'marca');
    const modeloLimpio = limpiarTextoOpcional(modelo, 80, 'modelo');

    const { rows } = await pool.query(`
      INSERT INTO PRODUCTO (id_categoria, nombre, marca, modelo)
      VALUES ($1, $2, $3, $4)
      RETURNING *
    `, [
      Number(id_categoria),
      nombreLimpio,
      marcaLimpia,
      modeloLimpio,
    ]);

    // Devolver producto enriquecido con su categoría
    const { rows: enriched } = await pool.query(`
      SELECT p.*, c.nombre AS categoria, c.tipo AS tipo_categoria, c.descripcion AS categoria_descripcion
      FROM PRODUCTO p
      LEFT JOIN CATEGORIA c ON p.id_categoria = c.id_categoria
      WHERE p.id_producto = $1
    `, [rows[0].id_producto]);

    res.status(201).json(enriched[0] || rows[0]);
  } catch (error) {
    return enviarErrorInterno(res, error, 'producto.create');
  }
}

// PUT /api/productos/:id
export async function update(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de producto inválido' });
  }
  const id = Number(req.params.id);
  const { id_categoria, nombre, marca, modelo } = req.body || {};

  if (typeof nombre !== 'string' || !nombre.trim()) {
    return res.status(400).json({ error: 'El nombre y la categoría son obligatorios' });
  }
  const nombreLimpio = nombre.trim();
  if (nombreLimpio.length > 150) {
    return res.status(400).json({ error: 'El nombre no puede exceder 150 caracteres' });
  }
  if (!esEnteroPositivo(id_categoria)) {
    return res.status(400).json({ error: 'Debes seleccionar una categoría válida' });
  }

  try {
    const marcaLimpia = limpiarTextoOpcional(marca, 80, 'marca');
    const modeloLimpio = limpiarTextoOpcional(modelo, 80, 'modelo');

    const { rows } = await pool.query(`
      UPDATE PRODUCTO
      SET id_categoria = $1, nombre = $2, marca = $3, modelo = $4
      WHERE id_producto = $5
      RETURNING *
    `, [
      Number(id_categoria),
      nombreLimpio,
      marcaLimpia,
      modeloLimpio,
      id,
    ]);

    if (!rows[0]) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }

    // Devolver producto enriquecido con su categoría
    const { rows: enriched } = await pool.query(`
      SELECT p.*, c.nombre AS categoria, c.tipo AS tipo_categoria, c.descripcion AS categoria_descripcion
      FROM PRODUCTO p
      LEFT JOIN CATEGORIA c ON p.id_categoria = c.id_categoria
      WHERE p.id_producto = $1
    `, [rows[0].id_producto]);

    res.json(enriched[0] || rows[0]);
  } catch (err) {
    return enviarErrorInterno(res, err, 'producto.update');
  }
}

// DELETE /api/productos/:id
export async function remove(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de producto inválido' });
  }
  const id = Number(req.params.id);
  try {
    const { rowCount } = await pool.query('DELETE FROM PRODUCTO WHERE id_producto = $1', [id]);
    if (!rowCount) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }
    res.json({ mensaje: 'Producto eliminado correctamente', id_producto: id });
  } catch (err) {
    if (err.code === '23503') {
      return res.status(409).json({ error: 'Elementos asociados al producto. No se pudo eliminar el producto.' });
    }
    return enviarErrorInterno(res, err, 'producto.remove');
  }
}