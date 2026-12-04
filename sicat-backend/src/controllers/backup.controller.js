import { obtenerResumenBD, generarRespaldoSQL } from '../services/backup.service.js';
import { enviarErrorInterno } from '../utils/errorHandler.js';

const DEPARTAMENTO_SISTEMAS = 1;

export function verificarAdminSistemas(req, res, next) {
  const esAdmin = req.usuario?.rol === 'admin';
  const esSistemas = Number(req.usuario?.id_departamento) === DEPARTAMENTO_SISTEMAS;

  if (!esAdmin || !esSistemas) {
    return res.status(403).json({
      error: 'Acceso restringido: solo administradores del departamento de Sistemas pueden gestionar respaldos.',
    });
  }
  return next();
}

export async function getResumen(req, res) {
  try {
    const resumen = await obtenerResumenBD();
    res.setHeader('Cache-Control', 'no-store');
    res.json(resumen);
  } catch (err) {
    return enviarErrorInterno(res, err, 'backup.getResumen', 'No se pudo obtener el estado de la base de datos');
  }
}

export async function descargarSQL(req, res) {
  const soloEstructura = req.query.solo_estructura === 'true' || req.query.solo_estructura === '1';
  const incluirSesiones = req.query.incluir_sesiones === 'true' || req.query.incluir_sesiones === '1';
  const incluirPush = req.query.incluir_push === 'true' || req.query.incluir_push === '1';

  try {
    const sql = await generarRespaldoSQL({ soloEstructura, incluirSesiones, incluirPush });
    const ahora = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const sello = `${ahora.getFullYear()}-${pad(ahora.getMonth() + 1)}-${pad(ahora.getDate())}_${pad(ahora.getHours())}-${pad(ahora.getMinutes())}`;
    const sufijo = soloEstructura ? 'estructura' : 'completo';
    const filename = `sicat_respaldo_${sufijo}_${sello}.sql`;

    res.setHeader('Content-Type', 'application/sql; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(sql);
  } catch (err) {
    return enviarErrorInterno(res, err, 'backup.descargarSQL', 'No se pudo generar el respaldo de la base de datos');
  }
}
