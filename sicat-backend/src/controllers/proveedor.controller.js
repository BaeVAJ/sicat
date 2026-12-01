import pool from '../db/pool.js';
import { enviarErrorInterno, esEnteroPositivo } from '../utils/errorHandler.js';

const TIPOS_PAGO_VALIDOS = ['Contado', 'Credito', 'Transferencia', 'Cheque'];

function validarPayloadProveedor(body) {
  const { nombre, telefono, email, tipo_pago } = body || {};

  if (typeof nombre !== 'string' || !nombre.trim()) {
    return { error: 'El nombre del proveedor es obligatorio' };
  }
  const nombreLimpio = nombre.trim();
  if (nombreLimpio.length > 120) {
    return { error: 'El nombre del proveedor no puede exceder 120 caracteres' };
  }

  let telefonoLimpio = null;
  if (telefono !== undefined && telefono !== null && String(telefono).trim() !== '') {
    const digits = String(telefono).replace(/\D/g, '');
    if (!/^\d{10}$/.test(digits)) {
      return { error: 'El teléfono debe tener exactamente 10 dígitos' };
    }
    telefonoLimpio = digits;
  }

  let emailLimpio = null;
  if (email !== undefined && email !== null && String(email).trim() !== '') {
    if (typeof email !== 'string') {
      return { error: 'El correo electrónico no es válido' };
    }
    const trimmed = email.trim();
    if (trimmed.length > 254 || !/\S+@\S+\.\S+/.test(trimmed)) {
      return { error: 'El correo electrónico no es válido' };
    }
    emailLimpio = trimmed;
  }

  let tipoPagoFinal = 'Transferencia';
  if (tipo_pago !== undefined && tipo_pago !== null && String(tipo_pago).trim() !== '') {
    const tipoStr = String(tipo_pago).trim();
    if (!TIPOS_PAGO_VALIDOS.includes(tipoStr)) {
      return { error: 'Tipo de pago inválido' };
    }
    tipoPagoFinal = tipoStr;
  }

  return { nombreLimpio, telefonoLimpio, emailLimpio, tipoPagoFinal };
}

// GET /api/proveedores
export async function getAll(req, res) {
  try {
    const { rows } = await pool.query('SELECT * FROM PROVEEDOR ORDER BY id_proveedor');
    res.json(rows);
  } catch (err) {
    return enviarErrorInterno(res, err, 'proveedor.getAll');
  }
}

// GET /api/proveedores/:id
export async function getById(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de proveedor inválido' });
  }
  const id = Number(req.params.id);
  try {
    const { rows } = await pool.query('SELECT * FROM PROVEEDOR WHERE id_proveedor = $1', [id]);
    if (!rows[0]) {
      return res.status(404).json({ error: 'Proveedor no encontrado' });
    }
    res.json(rows[0]);
  } catch (err) {
    return enviarErrorInterno(res, err, 'proveedor.getById');
  }
}

// POST /api/proveedores
export async function create(req, res) {
  const validacion = validarPayloadProveedor(req.body);
  if (validacion.error) {
    return res.status(400).json({ error: validacion.error });
  }
  const { nombreLimpio, telefonoLimpio, emailLimpio, tipoPagoFinal } = validacion;

  try {
    const { rows } = await pool.query(`
      INSERT INTO PROVEEDOR (nombre, telefono, email, tipo_pago)
      VALUES ($1, $2, $3, $4)
      RETURNING *
    `, [
      nombreLimpio,
      telefonoLimpio,
      emailLimpio,
      tipoPagoFinal,
    ]);
    res.status(201).json(rows[0]);
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ error: 'Ya existe un proveedor registrado con ese correo electrónico' });
    }
    return enviarErrorInterno(res, error, 'proveedor.create');
  }
}

// PUT /api/proveedores/:id
export async function update(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de proveedor inválido' });
  }
  const id = Number(req.params.id);

  const validacion = validarPayloadProveedor(req.body);
  if (validacion.error) {
    return res.status(400).json({ error: validacion.error });
  }
  const { nombreLimpio, telefonoLimpio, emailLimpio, tipoPagoFinal } = validacion;

  try {
    const { rows } = await pool.query(`
      UPDATE PROVEEDOR
      SET nombre = $1, telefono = $2, email = $3, tipo_pago = $4
      WHERE id_proveedor = $5
      RETURNING *
    `, [
      nombreLimpio,
      telefonoLimpio,
      emailLimpio,
      tipoPagoFinal,
      id,
    ]);

    if (!rows[0]) {
      return res.status(404).json({ error: 'Proveedor no encontrado' });
    }
    res.json(rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Ya existe un proveedor registrado con ese correo electrónico' });
    }
    return enviarErrorInterno(res, err, 'proveedor.update');
  }
}

// DELETE /api/proveedores/:id
export async function remove(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de proveedor inválido' });
  }
  const id = Number(req.params.id);
  try {
    const { rowCount } = await pool.query('DELETE FROM PROVEEDOR WHERE id_proveedor = $1', [id]);
    if (!rowCount) {
      return res.status(404).json({ error: 'Proveedor no encontrado' });
    }
    res.json({ mensaje: 'Proveedor eliminado correctamente', id_proveedor: id });
  } catch (err) {
    if (err.code === '23503') {
      return res.status(409).json({ error: 'No se puede eliminar el proveedor porque tiene compras o facturas asociadas' });
    }
    return enviarErrorInterno(res, err, 'proveedor.remove');
  }
}