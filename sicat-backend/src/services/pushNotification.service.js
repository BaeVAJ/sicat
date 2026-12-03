import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import pool from '../db/pool.js';
import eventBus from './eventBus.js';

let listenerRegistrado = false;
let firebaseListo = false;

function inicializarFirebase() {
  if (firebaseListo || getApps().length > 0) {
    firebaseListo = true;
    return true;
  }

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return false;

  try {
    const serviceAccount = JSON.parse(raw);
    if (typeof serviceAccount.private_key === 'string') {
      serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
    }
    initializeApp({ credential: cert(serviceAccount) });
    firebaseListo = true;
    return true;
  } catch (err) {
    console.warn('[SICAT Push] No se pudo inicializar Firebase:', err?.message || err);
    return false;
  }
}

async function obtenerTokensSistemas() {
  const { rows } = await pool.query(`
    SELECT dp.fcm_token
    FROM DISPOSITIVOS_PUSH dp
    JOIN USUARIOS u ON u.id_usuario = dp.id_usuario
    LEFT JOIN DEPARTAMENTO d ON d.id_departamento = u.id_departamento
    WHERE COALESCE(u.estatus_empleado::text, 'activo') = 'activo'
      AND (
        u.rol IN ('admin', 'gerente')
        OR LOWER(COALESCE(d.nombre, '')) LIKE '%sistema%'
      )
  `);
  return [...new Set(rows.map((r) => r.fcm_token).filter(Boolean))];
}

async function obtenerTokensUsuario(idUsuario) {
  if (!idUsuario) return [];
  const { rows } = await pool.query(
    `
      SELECT dp.fcm_token
      FROM DISPOSITIVOS_PUSH dp
      JOIN USUARIOS u ON u.id_usuario = dp.id_usuario
      WHERE dp.id_usuario = $1
        AND COALESCE(u.estatus_empleado::text, 'activo') = 'activo'
    `,
    [Number(idUsuario)]
  );
  return [...new Set(rows.map((r) => r.fcm_token).filter(Boolean))];
}

async function enviarMulticast(tokens, { title, body, route }) {
  if (!tokens.length || !inicializarFirebase()) return;

  try {
    const resp = await getMessaging().sendEachForMulticast({
      tokens,
      notification: { title, body },
      data: { route: String(route || '/Inicio') },
      android: {
        priority: 'high',
        notification: { sound: 'default' },
      },
    });

    // Limpiar tokens expirados o de apps desinstaladas
    const invalidos = [];
    resp.responses.forEach((r, idx) => {
      const code = r.error?.code;
      if (
        !r.success &&
        (code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token')
      ) {
        invalidos.push(tokens[idx]);
      }
    });

    if (invalidos.length > 0) {
      await pool.query('DELETE FROM DISPOSITIVOS_PUSH WHERE fcm_token = ANY($1::text[])', [invalidos]);
    }
  } catch (err) {
    console.warn('[SICAT Push] Error enviando notificación:', err?.message || err);
  }
}

async function obtenerNombreDepartamento(idDepartamento) {
  if (!idDepartamento) return 'Sin departamento';
  const { rows } = await pool.query(
    'SELECT nombre FROM DEPARTAMENTO WHERE id_departamento = $1',
    [Number(idDepartamento)]
  );
  return rows[0]?.nombre || `Departamento #${idDepartamento}`;
}

async function manejarEvento(event) {
  const tipo = event?.type;
  const payload = event?.payload || {};

  if (tipo === 'ticket.created') {
    const [tokens, depto] = await Promise.all([
      obtenerTokensSistemas(),
      obtenerNombreDepartamento(payload.id_departamento),
    ]);
    const urg = payload.urgente ? ' [URGENTE]' : '';
    const desc = String(payload.descripcion || 'Se registró un nuevo ticket de soporte.').trim();
    await enviarMulticast(tokens, {
      title: `Nuevo ticket #${payload.id_ticket ?? ''}${urg}`,
      body: `${depto}: ${desc}`.slice(0, 140),
      route: '/tickets',
    });
  } else if (tipo === 'material-request.created') {
    const [tokens, depto] = await Promise.all([
      obtenerTokensSistemas(),
      obtenerNombreDepartamento(payload.id_departamento),
    ]);
    const urg = payload.urgente ? ' [URGENTE]' : '';
    const desc = String(payload.descripcion_material || 'Solicitud pendiente de atención.').trim();
    await enviarMulticast(tokens, {
      title: `Nuevo pedido de material #${payload.id_pedido ?? ''}${urg}`,
      body: `${depto}: ${desc}`.slice(0, 140),
      route: '/asignaciones?tab=solicitudes',
    });
  } else if (tipo === 'ticket.updated' && payload.id_usuario) {
    const tokens = await obtenerTokensUsuario(payload.id_usuario);
    await enviarMulticast(tokens, {
      title: `Actualización de ticket #${payload.id_ticket ?? ''}`,
      body: `Tu ticket cambió al estado: ${payload.estado || 'actualizado'}.`,
      route: '/tickets',
    });
  } else if (tipo === 'material-request.updated' && payload.id_usuario) {
    const tokens = await obtenerTokensUsuario(payload.id_usuario);
    await enviarMulticast(tokens, {
      title: `Actualización de pedido #${payload.id_pedido ?? ''}`,
      body: `Tu solicitud de material ahora está: ${payload.estatus || 'actualizada'}.`,
      route: '/ver-pedidos',
    });
  }
}

export async function eliminarTokensUsuario(idUsuario) {
  if (!idUsuario) return;
  try {
    await pool.query('DELETE FROM DISPOSITIVOS_PUSH WHERE id_usuario = $1', [Number(idUsuario)]);
  } catch (err) {
    console.warn('[SICAT Push] Error limpiando tokens de usuario:', err?.message || err);
  }
}

export function iniciarNotificacionesPush() {
  if (listenerRegistrado) return;
  listenerRegistrado = true;

  eventBus.on('event', (event) => {
  manejarEvento(event).catch((err) => {
    console.warn('[SICAT Push] Error en manejarEvento:', err?.message || err);
  });
});
}