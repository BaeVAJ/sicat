import pool from '../db/pool.js';
import { estaEmailConfigurado } from '../services/emailNotification.service.js';
import { enviarErrorInterno, esEnteroPositivo } from '../utils/errorHandler.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function listar(_req, res) {
  try {
    const { rows } = await pool.query(`
      SELECT id_notificacion, id_usuario, correo, nombre, creado_en
      FROM NOTIFICACION_CORREO
      ORDER BY id_notificacion DESC
    `);

    const usuarios_ids = [];
    const externos = [];

    for (const row of rows) {
      if (row.id_usuario !== null && row.id_usuario !== undefined) {
        usuarios_ids.push(Number(row.id_usuario));
      } else {
        externos.push({
          id_notificacion: Number(row.id_notificacion),
          correo: row.correo,
          nombre: row.nombre,
          creado_en: row.creado_en,
        });
      }
    }

    res.json({
      usuarios_ids,
      externos,
      email_configurado: estaEmailConfigurado(),
    });
  } catch (err) {
    return enviarErrorInterno(res, err, 'notificacion.listar');
  }
}

export async function toggleUsuario(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de usuario inválido' });
  }
  const idUsuario = Number(req.params.id);
  const { activo } = req.body || {};

  if (typeof activo !== 'boolean') {
    return res.status(400).json({ error: 'El campo activo debe ser booleano' });
  }

  try {
    if (activo) {
      const { rows: userRows } = await pool.query(
        'SELECT id_usuario FROM USUARIOS WHERE id_usuario = $1',
        [idUsuario]
      );
      if (!userRows[0]) {
        return res.status(404).json({ error: 'Usuario no encontrado' });
      }

      await pool.query(
        `
          INSERT INTO NOTIFICACION_CORREO (id_usuario)
          VALUES ($1)
          ON CONFLICT (id_usuario) WHERE id_usuario IS NOT NULL DO NOTHING
        `,
        [idUsuario]
      );
      return res.json({ id_usuario: idUsuario, activo: true });
    }

    await pool.query('DELETE FROM NOTIFICACION_CORREO WHERE id_usuario = $1', [idUsuario]);
    return res.json({ id_usuario: idUsuario, activo: false });
  } catch (err) {
    return enviarErrorInterno(res, err, 'notificacion.toggleUsuario');
  }
}

export async function agregarExterno(req, res) {
  const { correo, nombre } = req.body || {};

  if (typeof correo !== 'string' || !correo.trim()) {
    return res.status(400).json({ error: 'El correo electrónico es obligatorio' });
  }

  const correoLimpio = correo.trim().toLowerCase();
  if (correoLimpio.length > 254 || !EMAIL_REGEX.test(correoLimpio)) {
    return res.status(400).json({ error: 'Ingresa un correo electrónico válido' });
  }

  let nombreLimpio = null;
  if (nombre !== undefined && nombre !== null && String(nombre).trim() !== '') {
    nombreLimpio = String(nombre).trim();
    if (nombreLimpio.length > 120) {
      return res.status(400).json({ error: 'El nombre no puede exceder 120 caracteres' });
    }
  }

  try {
    const { rows: userRows } = await pool.query(
      'SELECT id_usuario, nombre FROM USUARIOS WHERE LOWER(correo) = $1',
      [correoLimpio]
    );
    if (userRows[0]) {
      return res.status(409).json({
        error: `Este correo pertenece al usuario "${userRows[0].nombre}". Actívalo en la lista de usuarios.`,
      });
    }

    const { rows } = await pool.query(
      `
        INSERT INTO NOTIFICACION_CORREO (correo, nombre)
        VALUES ($1, $2)
        RETURNING id_notificacion, correo, nombre, creado_en
      `,
      [correoLimpio, nombreLimpio]
    );

    return res.status(201).json(rows[0]);
  } catch (err) {
    if (err?.code === '23505') {
      return res.status(409).json({ error: 'Este correo externo ya está registrado en notificaciones.' });
    }
    return enviarErrorInterno(res, err, 'notificacion.agregarExterno');
  }
}

export async function eliminarExterno(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de notificación inválido' });
  }
  const idNotificacion = Number(req.params.id);

  try {
    const { rows } = await pool.query(
      `
        DELETE FROM NOTIFICACION_CORREO
        WHERE id_notificacion = $1 AND id_usuario IS NULL
        RETURNING id_notificacion, correo
      `,
      [idNotificacion]
    );

    if (!rows[0]) {
      return res.status(404).json({ error: 'Correo externo no encontrado' });
    }

    return res.json({ deleted: true, id_notificacion: Number(rows[0].id_notificacion) });
  } catch (err) {
    return enviarErrorInterno(res, err, 'notificacion.eliminarExterno');
  }
}
