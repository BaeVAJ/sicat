import pool from '../db/pool.js';
import { enviarErrorInterno } from '../utils/errorHandler.js';

const PLATAFORMAS_VALIDAS = new Set(['android', 'ios']);

export async function registrarToken(req, res) {
  const { token, plataforma } = req.body || {};
  const idUsuario = req.usuario?.id_usuario;

  if (typeof token !== 'string' || !token.trim() || token.trim().length > 512) {
    return res.status(400).json({ error: 'Token push inválido' });
  }

  const plat = typeof plataforma === 'string' && PLATAFORMAS_VALIDAS.has(plataforma.toLowerCase())
    ? plataforma.toLowerCase()
    : 'android';

  try {
    await pool.query(
      `
        INSERT INTO DISPOSITIVOS_PUSH (id_usuario, fcm_token, plataforma)
        VALUES ($1, $2, $3)
        ON CONFLICT (fcm_token)
        DO UPDATE SET
          id_usuario = EXCLUDED.id_usuario,
          plataforma = EXCLUDED.plataforma,
          actualizado_en = NOW()
      `,
      [idUsuario, token.trim(), plat]
    );
    return res.status(200).json({ ok: true });
  } catch (err) {
    return enviarErrorInterno(res, err, 'push.registrarToken');
  }
}

export async function eliminarToken(req, res) {
  const { token } = req.body || {};
  const idUsuario = req.usuario?.id_usuario;

  if (typeof token !== 'string' || !token.trim()) {
    return res.status(400).json({ error: 'Token push requerido' });
  }

  try {
    await pool.query(
      'DELETE FROM DISPOSITIVOS_PUSH WHERE fcm_token = $1 AND id_usuario = $2',
      [token.trim(), idUsuario]
    );
    return res.status(200).json({ ok: true });
  } catch (err) {
    return enviarErrorInterno(res, err, 'push.eliminarToken');
  }
}