import pool from '../db/pool.js';
import eventBus from './eventBus.js';

let listenerRegistrado = false;

export function estaEmailConfigurado() {
  return Boolean(process.env.GAS_WEBHOOK_URL?.trim() && process.env.GAS_WEBHOOK_SECRET?.trim());
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function obtenerDestinatariosActivos() {
  const { rows } = await pool.query(`
    SELECT
      COALESCE(u.correo, n.correo) AS correo
    FROM NOTIFICACION_CORREO n
    LEFT JOIN USUARIOS u ON u.id_usuario = n.id_usuario
    WHERE n.id_usuario IS NULL
       OR COALESCE(u.estatus_empleado::text, 'activo') = 'activo'
    ORDER BY n.id_notificacion ASC
  `);

  const unicos = new Set();
  for (const row of rows) {
    const email = typeof row?.correo === 'string' ? row.correo.trim().toLowerCase() : '';
    if (email) {
      unicos.add(email);
    }
  }
  return Array.from(unicos);
}

async function obtenerContextoTicket(ticket) {
  const { rows } = await pool.query(
    `
      SELECT
        (SELECT d.nombre FROM DEPARTAMENTO d WHERE d.id_departamento = $1) AS departamento_nombre,
        (SELECT u.nombre FROM USUARIOS u WHERE u.id_usuario = $2) AS usuario_nombre,
        (SELECT u.correo FROM USUARIOS u WHERE u.id_usuario = $2) AS usuario_correo
    `,
    [ticket.id_departamento ?? null, ticket.id_usuario ?? null]
  );

  return rows[0] || {};
}

function formatearFechaLimite(valor) {
  if (!valor) return 'No especificada';

  let anio;
  let mes;
  let dia;

  if (valor instanceof Date && !Number.isNaN(valor.getTime())) {
    anio = valor.getFullYear();
    mes = valor.getMonth() + 1;
    dia = valor.getDate();
  } else {
    const match = String(valor).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return String(valor);
    [, anio, mes, dia] = match.map(Number);
  }

  return new Intl.DateTimeFormat('es-MX', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(anio, mes - 1, dia)));
}

function construirCorreoTicket(ticket, contexto) {
  const idTicket = ticket?.id_ticket ?? '';
  const esUrgente = Boolean(ticket?.urgente);
  const departamento = contexto?.departamento_nombre || (ticket?.id_departamento ? `Departamento #${ticket.id_departamento}` : 'Sin departamento');
  const usuarioNombre = contexto?.usuario_nombre || (ticket?.id_usuario ? `Usuario #${ticket.id_usuario}` : 'Usuario SICAT');
  const usuarioCorreo = contexto?.usuario_correo || '';
  const fechaLimite = formatearFechaLimite(ticket?.fecha_limite);
  const descripcion = ticket?.descripcion || 'Sin descripción';

  const subject = `[SICAT]${esUrgente ? ' [URGENTE]' : ''} Nuevo ticket #${idTicket}`;

  const prioridadBg = esUrgente ? '#fee2e2' : '#dbeafe';
  const prioridadColor = esUrgente ? '#b91c1c' : '#1d4ed8';
  const prioridadTexto = esUrgente ? 'URGENTE' : 'Normal';

  const solicitanteTexto = usuarioCorreo
    ? `${escapeHtml(usuarioNombre)} (${escapeHtml(usuarioCorreo)})`
    : escapeHtml(usuarioNombre);

  const html = `
<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:24px;background-color:#0f172a;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
    <tr>
      <td style="padding:20px 24px;background:#1e293b;color:#f8fafc;">
        <div style="display:flex;justify-content:center;align-items:center;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#94a3b8;font-weight:700;">• SICAT •</div>
        <h1 style="display:flex;justify-content:center;align-items:center;margin:6px 0 0;font-size:20px;line-height:1.3;color:#ffffff;">Nuevo Ticket #${escapeHtml(idTicket)}</h1>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <div style="margin-bottom:18px;">
          <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:${prioridadBg};color:${prioridadColor};font-size:12px;font-weight:700;letter-spacing:0.04em;">
            Prioridad: ${prioridadTexto}
          </span>
        </div>

        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;margin-bottom:18px;font-size:14px;">
          <tr>
            <td style="padding:8px 0;color:#64748b;width:140px;vertical-align:top;"><strong>Solicitante:</strong></td>
            <td style="padding:8px 0;color:#0f172a;">${solicitanteTexto}</td>
          </tr>
          <tr>
            <td style="padding:8px 0;color:#64748b;border-top:1px solid #f1f5f9;vertical-align:top;"><strong>Departamento:</strong></td>
            <td style="padding:8px 0;color:#0f172a;border-top:1px solid #f1f5f9;">${escapeHtml(departamento)}</td>
          </tr>
          <tr>
            <td style="padding:8px 0;color:#64748b;border-top:1px solid #f1f5f9;vertical-align:top;"><strong>Fecha límite:</strong></td>
            <td style="padding:8px 0;color:#0f172a;border-top:1px solid #f1f5f9;">${escapeHtml(fechaLimite)}</td>
          </tr>
        </table>

        <div style="padding:14px 16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
          <div style="font-size:12px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:6px;">Descripción</div>
          <div style="font-size:14px;line-height:1.55;color:#1e293b;white-space:pre-wrap;">${escapeHtml(descripcion)}</div>
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();

  return { subject, html };
}

export async function notificarTicketCreado(ticket) {
  try {
    if (!ticket || !estaEmailConfigurado()) {
      return { sent: false, reason: 'not_configured' };
    }

    const correos = await obtenerDestinatariosActivos();
    if (correos.length === 0) {
      return { sent: false, reason: 'no_recipients' };
    }

    const contexto = await obtenerContextoTicket(ticket);
    const { subject, html } = construirCorreoTicket(ticket, contexto);

    const response = await fetch(process.env.GAS_WEBHOOK_URL.trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'follow',
      body: JSON.stringify({
        secret: process.env.GAS_WEBHOOK_SECRET.trim(),
        to: correos.join(','),
        subject,
        html,
      }),
      signal: AbortSignal.timeout(12000),
    });

    const rawText = await response.text();
    let parsed = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }

    if (!response.ok || parsed?.ok !== true) {
      const detalle = parsed?.error || rawText?.slice(0, 200) || `HTTP ${response.status}`;
      console.warn(`[SICAT Email] Error enviando notificación del ticket #${ticket.id_ticket}: ${detalle}`);
      return { sent: false, reason: 'webhook_error' };
    }

    return { sent: true, recipients: correos.length };
  } catch (err) {
    console.warn(`[SICAT Email] Excepción al notificar ticket #${ticket?.id_ticket ?? '?'}: ${err?.message || err}`);
    return { sent: false, reason: 'exception' };
  }
}

/**
 * Registra una sola vez el listener de eventBus para enviar correos al crearse tickets.
 */
export function iniciarNotificacionesCorreo() {
  if (listenerRegistrado) return;
  listenerRegistrado = true;

  eventBus.on('event', (event) => {
    if (event?.type === 'ticket.created' && event?.payload) {
      void notificarTicketCreado(event.payload);
    }
  });
}
