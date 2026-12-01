import pool from '../db/pool.js';
import { publish } from '../services/eventBus.js';
import { enviarErrorInterno, esEnteroPositivo } from '../utils/errorHandler.js';

// Helper: Verifica si el usuario pertenece al departamento de Sistemas
async function esUsuarioSistemas(id_usuario) {
  if (!id_usuario) return false;
  try {
    const { rows } = await pool.query(`
      SELECT d.nombre AS departamento
      FROM USUARIOS u
      LEFT JOIN DEPARTAMENTO d ON u.id_departamento = d.id_departamento
      WHERE u.id_usuario = $1
    `, [id_usuario]);
    const dep = (rows[0]?.departamento || '').toLowerCase();
    return dep.includes('sistema');
  } catch {
    return false;
  }
}


export async function getAll(req, res) {
  try {
    const rol = req.usuario?.rol;
    const id_usuario = req.usuario?.id_usuario;

    let puedeVerTodos = rol === 'admin' || rol === 'gerente';
    if (!puedeVerTodos && rol === 'usuario') {
      puedeVerTodos = await esUsuarioSistemas(id_usuario);
    }

    let query = `
      SELECT t.*, d.nombre AS departamento, u.nombre AS usuario_nombre, u.correo AS usuario_correo
      FROM TICKETS t
      LEFT JOIN DEPARTAMENTO d ON t.id_departamento = d.id_departamento
      LEFT JOIN USUARIOS u ON t.id_usuario = u.id_usuario
    `;
    const params = [];

    if (!puedeVerTodos) {
      query += ` WHERE t.id_usuario = $1`;
      params.push(id_usuario);
    }

    query += ` ORDER BY t.fecha_creacion DESC`;

    const { rows } = await pool.query(query, params);
    res.json(rows);
  } catch (err) { return enviarErrorInterno(res, err, 'ticket.getAll'); }
}

// POST /api/tickets
// A menos que sea administrador, el departamento se asigna automáticamente al de la cuenta creadora.
// Si es administrador, puede crear tickets para otros departamentos.
export async function create(req, res) {
  const { id_departamento, id_usuario, descripcion, urgente, fecha_limite } = req.body || {};
  const rol = req.usuario?.rol;
  const esUrgente = Boolean(urgente);

  if (typeof descripcion !== 'string' || descripcion.trim().length < 10) {
    return res.status(400).json({ error: 'La descripción debe tener al menos 10 caracteres' });
  }
  if (!fecha_limite || !/^\d{4}-\d{2}-\d{2}$/.test(fecha_limite)) {
    return res.status(400).json({ error: 'La fecha límite es obligatoria y debe ser válida' });
  }
  const [anio, mes, dia] = fecha_limite.split('-').map(Number);
  const fechaCheck = new Date(Date.UTC(anio, mes - 1, dia));
  const esCalendarioValido =
    fechaCheck.getUTCFullYear() === anio &&
    fechaCheck.getUTCMonth() === mes - 1 &&
    fechaCheck.getUTCDate() === dia;
  const tz = process.env.APP_TIMEZONE || 'America/Mexico_City';
  const hoyStr = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
  if (!esCalendarioValido || fecha_limite < hoyStr) {
    return res.status(400).json({ error: 'La fecha límite no puede ser anterior al día actual' });
  }

  let usuarioObjetivoId;
  if (rol === 'admin' && id_usuario !== undefined && id_usuario !== null && String(id_usuario).trim() !== '') {
    if (!esEnteroPositivo(id_usuario)) {
      return res.status(400).json({ error: 'ID de usuario inválido' });
    }
    usuarioObjetivoId = Number(id_usuario);
  } else {
    usuarioObjetivoId = Number(req.usuario?.id_usuario);
  }

  if (!esEnteroPositivo(usuarioObjetivoId)) {
    return res.status(400).json({ error: 'Usuario solicitante inválido' });
  }

  try {
    const { rows: uRows } = await pool.query(
      `SELECT id_usuario, id_departamento FROM USUARIOS WHERE id_usuario = $1`,
      [usuarioObjetivoId]
    );
    if (!uRows[0]) {
      return res.status(404).json({ error: 'Usuario solicitante no encontrado' });
    }

    let depAsignado = null;
    if (rol === 'admin' && id_departamento !== undefined && id_departamento !== null && String(id_departamento).trim() !== '') {
      if (!esEnteroPositivo(id_departamento)) {
        return res.status(400).json({ error: 'ID de departamento inválido' });
      }
      depAsignado = Number(id_departamento);
    } else {
      depAsignado = uRows[0].id_departamento || null;
    }

    if (!depAsignado) {
      return res.status(400).json({
        error: rol === 'admin'
          ? 'Debes seleccionar un departamento para crear el ticket'
          : 'Tu cuenta no tiene un departamento asignado para registrar tickets. Contacta al administrador.'
      });
    }

    const { rows } = await pool.query(`
      INSERT INTO TICKETS (id_departamento, descripcion, id_usuario, urgente, fecha_limite)
      VALUES ($1, $2, $3, $4, $5) RETURNING *
    `, [depAsignado, descripcion.trim(), usuarioObjetivoId, esUrgente, fecha_limite]);

    publish('ticket.created', rows[0]);
    res.status(201).json(rows[0]);
  } catch (err) { return enviarErrorInterno(res, err, 'ticket.create'); }
}


export async function actualizarEstado(req, res) {
  if (!esEnteroPositivo(req.params.id)) {
    return res.status(400).json({ error: 'ID de ticket inválido' });
  }
  const idTicket = Number(req.params.id);
  const rol = req.usuario?.rol;
  const id_usuario = req.usuario?.id_usuario;

  let puedeModificar = rol === 'admin' || rol === 'gerente';
  if (!puedeModificar && rol === 'usuario') {
    puedeModificar = await esUsuarioSistemas(id_usuario);
  }

  if (!puedeModificar) {
    return res.status(403).json({
      error: 'Solo administradores, gerentes o personal de sistemas pueden modificar el estado del ticket'
    });
  }

  const ESTADOS_VALIDOS = ['PENDIENTE', 'EN_PROCESO', 'SOLUCIONADO'];
  const { estado, fecha_solucion } = req.body || {};

  if (typeof estado !== 'string' || !ESTADOS_VALIDOS.includes(estado)) {
    return res.status(400).json({
      error: 'Estado inválido. Valores permitidos: PENDIENTE, EN_PROCESO, SOLUCIONADO'
    });
  }

  if (fecha_solucion !== undefined && fecha_solucion !== null && fecha_solucion !== '') {
    const fechaStr = String(fecha_solucion);
    if (!/^\d{4}-\d{2}-\d{2}/.test(fechaStr) || Number.isNaN(new Date(fechaStr).getTime())) {
      return res.status(400).json({ error: 'La fecha de solución no es válida' });
    }
  }

  try {
    const { rows } = estado === 'SOLUCIONADO'
      ? await pool.query(`
          UPDATE TICKETS
          SET estado = $1, fecha_solucion = COALESCE($2::date, CURRENT_DATE)
          WHERE id_ticket = $3 RETURNING *
        `, [estado, fecha_solucion || null, idTicket])
      : await pool.query(`
          UPDATE TICKETS
          SET estado = $1, fecha_solucion = NULL
          WHERE id_ticket = $2 RETURNING *
        `, [estado, idTicket]);

    if (!rows[0]) return res.status(404).json({ error: 'Ticket no encontrado' });
    publish('ticket.updated', rows[0]);
    res.json(rows[0]);
  } catch (err) { return enviarErrorInterno(res, err, 'ticket.actualizarEstado'); }
}

export async function actualizarDescripcion(req, res) {
  const rol = req.usuario?.rol;
  const idUsuarioSesion = req.usuario?.id_usuario;
  const idTicket = Number(req.params.id ?? req.body?.id_ticket);
  const { descripcion } = req.body;

  if (!Number.isInteger(idTicket) || idTicket <= 0) {
    return res.status(400).json({ error: 'ID de ticket inválido' });
  }
  if (typeof descripcion !== 'string' || descripcion.trim().length < 10) {
    return res.status(400).json({ error: 'La descripción debe tener al menos 10 caracteres' });
  }

  try {
    const { rows: existentes } = await pool.query(
      `SELECT id_ticket, id_usuario, estado FROM TICKETS WHERE id_ticket = $1`,
      [idTicket]
    );
    const ticketActual = existentes[0];
    if (!ticketActual) {
      return res.status(404).json({ error: 'Ticket no encontrado' });
    }

    const esAdmin = rol === 'admin';
    const esDueno = Number(ticketActual.id_usuario) === Number(idUsuarioSesion);

    if (!esAdmin && !esDueno) {
      return res.status(403).json({
        error: 'No tienes permisos para editar la descripción de este ticket',
      });
    }

    if (!esAdmin && ticketActual.estado === 'SOLUCIONADO') {
      return res.status(400).json({
        error: 'No puedes editar un ticket que ya fue solucionado',
      });
    }

    const { rows } = await pool.query(`
      UPDATE TICKETS
      SET descripcion = $1
      WHERE id_ticket = $2
      RETURNING *
    `, [descripcion.trim(), idTicket]);

    publish('ticket.updated', rows[0]);
    res.json(rows[0]);
  } catch (err) {
    return enviarErrorInterno(res, err, 'ticket.actualizarDescripcion');
  }
}