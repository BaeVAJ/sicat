import pool from './pool.js';

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE TABLE IF NOT EXISTS NOTIFICACION_CORREO (
        id_notificacion SERIAL PRIMARY KEY,
        id_usuario      INT,
        correo          VARCHAR(254),
        nombre          VARCHAR(120),
        creado_en       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT fk_usuarioNC FOREIGN KEY (id_usuario)
          REFERENCES USUARIOS(id_usuario) ON DELETE CASCADE,
        CONSTRAINT chk_notificacion_correo_origen CHECK (
          (id_usuario IS NOT NULL AND correo IS NULL)
          OR (id_usuario IS NULL AND correo IS NOT NULL AND length(btrim(correo)) > 0)
        )
      );
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_notificacion_correo_usuario
      ON NOTIFICACION_CORREO (id_usuario)
      WHERE id_usuario IS NOT NULL;
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_notificacion_correo_externo
      ON NOTIFICACION_CORREO (LOWER(correo))
      WHERE id_usuario IS NULL;
    `);
    await client.query('COMMIT');
    console.log('Tabla NOTIFICACION_CORREO e índices creados correctamente.');
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error en migración de NOTIFICACION_CORREO:', error);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
