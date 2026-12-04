import pool from '../db/pool.js';

const SCHEMA = 'public';
const TABLAS_SENSIBLES = new Map([
  ['sesiones', { clave: 'sesiones', motivo: 'sesiones activas' }],
  ['dispositivos_push', { clave: 'push', motivo: 'tokens push FCM' }],
]);

function esTablaOmitida(nombreTabla, { soloEstructura = false, incluirSesiones = false, incluirPush = false } = {}) {
  if (soloEstructura) return true;
  const meta = TABLAS_SENSIBLES.get(String(nombreTabla || '').toLowerCase());
  if (!meta) return false;
  if (meta.clave === 'sesiones') return !incluirSesiones;
  if (meta.clave === 'push') return !incluirPush;
  return true;
}

function quoteIdent(ident) {
  return `"${String(ident).replace(/"/g, '""')}"`;
}

function escapeSqlString(str) {
  const s = String(str);
  if (/[\n\r\t\\]/.test(s)) {
    const escaped = s
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "''")
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/\t/g, '\\t');
    return `E'${escaped}'`;
  }
  return `'${s.replace(/'/g, "''")}'`;
}

function formatSqlValue(value, dataType) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : 'NULL';
  }
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return 'NULL';
    if (dataType === 'date') {
      const pad = (n) => String(n).padStart(2, '0');
      return escapeSqlString(`${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`);
    }
    return escapeSqlString(value.toISOString());
  }
  if (Buffer.isBuffer(value)) {
    return `'\\x${value.toString('hex')}'::bytea`;
  }
  if (Array.isArray(value) || typeof value === 'object') {
    return `${escapeSqlString(JSON.stringify(value))}::jsonb`;
  }
  return escapeSqlString(value);
}

/**
 * Obtiene un resumen en solo lectura del estado actual del esquema `public`.
 */
export async function obtenerResumenBD() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');

    const { rows: [stats] } = await client.query(`
      SELECT
        current_setting('server_version') AS pg_version,
        (SELECT count(*)::int FROM pg_tables WHERE schemaname = $1) AS total_tablas,
        (SELECT count(*)::int FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = $1 AND t.typtype = 'e') AS total_enums,
        (SELECT count(*)::int FROM pg_sequences WHERE schemaname = $1) AS total_secuencias,
        (SELECT count(*)::int FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND con.contype = 'f') AS total_fks,
        (SELECT count(*)::int FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND con.contype = 'c') AS total_checks,
        (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = $1) AS total_funciones,
        (SELECT count(*)::int FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND NOT tg.tgisinternal) AS total_triggers,
        (SELECT count(*)::int FROM pg_indexes WHERE schemaname = $1) AS total_indices,
        pg_size_pretty(pg_database_size(current_database())) AS tamano_bd,
        (SELECT pg_size_pretty(COALESCE(SUM(pg_total_relation_size(c.oid)), 0))
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = $1 AND c.relkind = 'r') AS tamano_public
    `, [SCHEMA]);

    const { rows: tablasMeta } = await client.query(`
      SELECT c.relname AS tabla,
             pg_size_pretty(pg_total_relation_size(c.oid)) AS tamano
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relkind = 'r'
      ORDER BY c.relname
    `, [SCHEMA]);

    const tablas = [];
    let totalRegistros = 0;

    for (const t of tablasMeta) {
      const { rows: [cnt] } = await client.query(
        `SELECT count(*)::int AS total FROM ${quoteIdent(SCHEMA)}.${quoteIdent(t.tabla)}`
      );
      const registros = Number(cnt?.total) || 0;
      totalRegistros += registros;
      const sens = TABLAS_SENSIBLES.get(t.tabla.toLowerCase()) || null;
      tablas.push({
        tabla: t.tabla,
        registros,
        tamano: t.tamano,
        excluye_datos_por_defecto: Boolean(sens),
        clave_exclusion: sens?.clave || null,
        motivo_exclusion: sens?.motivo || null,
      });
    }

    return {
      generado_en: new Date().toISOString(),
      ...stats,
      total_registros: totalRegistros,
      tablas,
    };
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}

/**
 * Genera un respaldo SQL portable y consistente del esquema `public` usando únicamente consultas de solo lectura.
 */
export async function generarRespaldoSQL({ soloEstructura = false, incluirSesiones = false, incluirPush = false } = {}) {
  const client = await pool.connect();
  const lines = [];
  const ahoraIso = new Date().toISOString();

  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');

    const { rows: [verRow] } = await client.query("SELECT current_setting('server_version') AS pg_version");
    const pgVersion = verRow?.pg_version || 'PostgreSQL';

    lines.push('-- ======================================================================');
    lines.push('-- SICAT — Respaldo portable de base de datos PostgreSQL (esquema public)');
    lines.push(`-- Servidor origen: PostgreSQL ${pgVersion}`);
    lines.push(`-- Generado: ${ahoraIso}`);
    lines.push(`-- Modo: ${soloEstructura ? 'Solo estructura (sin datos)' : 'Estructura + datos'}`);
    lines.push(`-- Datos de sesiones: ${incluirSesiones && !soloEstructura ? 'Incluidos' : 'Omitidos (solo estructura)'}`);
    lines.push(`-- Datos de dispositivos_push (FCM): ${incluirPush && !soloEstructura ? 'Incluidos' : 'Omitidos (solo estructura)'}`);
    lines.push('-- NOTA: Los archivos PDF y XML de facturas CFDI y complementos de pago (REP 2.0) se almacenan en Supabase Storage.');
    lines.push('-- ======================================================================');
    lines.push('');
    lines.push("SET client_encoding = 'UTF8';");
    lines.push('SET standard_conforming_strings = on;');
    lines.push('SET search_path = public, pg_catalog;');
    lines.push('BEGIN;');
    lines.push('');

    // 1. Tipos ENUM
    const { rows: enums } = await client.query(`
      SELECT t.typname AS nombre,
             json_agg(e.enumlabel ORDER BY e.enumsortorder) AS valores
      FROM pg_type t
      JOIN pg_namespace n ON n.oid = t.typnamespace
      JOIN pg_enum e ON e.enumtypid = t.oid
      WHERE n.nspname = $1 AND t.typtype = 'e'
      GROUP BY t.typname
      ORDER BY t.typname
    `, [SCHEMA]);

    if (enums.length > 0) {
      lines.push('-- 1. TIPOS ENUM');
      for (const en of enums) {
        const vals = (en.valores || []).map((v) => escapeSqlString(v)).join(', ');
        lines.push(`CREATE TYPE ${quoteIdent(SCHEMA)}.${quoteIdent(en.nombre)} AS ENUM (${vals});`);
      }
      lines.push('');
    }

    // 2. Secuencias
    const { rows: sequences } = await client.query(`
      SELECT s.sequencename AS nombre,
             s.data_type,
             s.start_value,
             s.min_value,
             s.max_value,
             s.increment_by,
             s.cycle,
             s.cache_size,
             t.relname AS owner_table,
             a.attname AS owner_column
      FROM pg_sequences s
      JOIN pg_class seq_cls ON seq_cls.relname = s.sequencename
      JOIN pg_namespace seq_ns ON seq_ns.oid = seq_cls.relnamespace AND seq_ns.nspname = s.schemaname
      LEFT JOIN pg_depend dep ON dep.objid = seq_cls.oid AND dep.deptype IN ('a', 'i')
      LEFT JOIN pg_class t ON t.oid = dep.refobjid
      LEFT JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = dep.refobjsubid
      WHERE s.schemaname = $1
      ORDER BY s.sequencename
    `, [SCHEMA]);

    if (sequences.length > 0) {
      lines.push('-- 2. SECUENCIAS');
      for (const seq of sequences) {
        lines.push(
          `CREATE SEQUENCE IF NOT EXISTS ${quoteIdent(SCHEMA)}.${quoteIdent(seq.nombre)} ` +
          `AS ${seq.data_type} START WITH ${seq.start_value} INCREMENT BY ${seq.increment_by} ` +
          `MINVALUE ${seq.min_value} MAXVALUE ${seq.max_value} CACHE ${seq.cache_size}${seq.cycle ? ' CYCLE' : ' NO CYCLE'};`
        );
      }
      lines.push('');
    }

    // 3. Tablas (columnas + PK/UNIQUE/CHECK; FKs se agregan tras los INSERTs)
    const { rows: tables } = await client.query(`
      SELECT c.oid, c.relname AS nombre
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relkind = 'r'
      ORDER BY c.relname
    `, [SCHEMA]);

    lines.push('-- 3. TABLAS');
    for (const tbl of tables) {
      const { rows: cols } = await client.query(`
        SELECT a.attname AS nombre,
               pg_catalog.format_type(a.atttypid, a.atttypmod) AS tipo,
               a.attnotnull AS not_null,
               pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) AS default_expr
        FROM pg_attribute a
        LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
        WHERE a.attrelid = $1
          AND a.attnum > 0
          AND NOT a.attisdropped
        ORDER BY a.attnum
      `, [tbl.oid]);

      const { rows: tableConstraints } = await client.query(`
        SELECT conname AS nombre,
               pg_catalog.pg_get_constraintdef(oid, true) AS definicion
        FROM pg_constraint
        WHERE conrelid = $1
          AND contype IN ('p', 'u', 'c')
        ORDER BY CASE contype WHEN 'p' THEN 1 WHEN 'u' THEN 2 ELSE 3 END, conname
      `, [tbl.oid]);

      const defs = cols.map((col) => {
        let line = `    ${quoteIdent(col.nombre)} ${col.tipo}`;
        if (col.default_expr != null) line += ` DEFAULT ${col.default_expr}`;
        if (col.not_null) line += ' NOT NULL';
        return line;
      });

      for (const con of tableConstraints) {
        defs.push(`    CONSTRAINT ${quoteIdent(con.nombre)} ${con.definicion}`);
      }

      lines.push(`CREATE TABLE ${quoteIdent(SCHEMA)}.${quoteIdent(tbl.nombre)} (`);
      lines.push(defs.join(',\n'));
      lines.push(');');
      lines.push('');
    }

    // Vincular ownership de secuencias a sus columnas
    const ownedSeqs = sequences.filter((s) => s.owner_table && s.owner_column);
    if (ownedSeqs.length > 0) {
      for (const seq of ownedSeqs) {
        lines.push(
          `ALTER SEQUENCE ${quoteIdent(SCHEMA)}.${quoteIdent(seq.nombre)} OWNED BY ` +
          `${quoteIdent(SCHEMA)}.${quoteIdent(seq.owner_table)}.${quoteIdent(seq.owner_column)};`
        );
      }
      lines.push('');
    }

    // 4. Datos (INSERTs)
    const tablasDatosOmitidos = new Set();
    if (!soloEstructura) {
      lines.push('-- 4. DATOS');
      for (const tbl of tables) {
        if (esTablaOmitida(tbl.nombre, { soloEstructura, incluirSesiones, incluirPush })) {
          const meta = TABLAS_SENSIBLES.get(tbl.nombre.toLowerCase());
          lines.push(`-- Tabla ${tbl.nombre}: datos omitidos por seguridad (${meta?.motivo || 'solo estructura'}).`);
          tablasDatosOmitidos.add(tbl.nombre.toLowerCase());
          continue;
        }

        const { rows: cols } = await client.query(`
          SELECT a.attname AS nombre,
                 t.typname AS data_type
          FROM pg_attribute a
          JOIN pg_type t ON t.oid = a.atttypid
          WHERE a.attrelid = $1
            AND a.attnum > 0
            AND NOT a.attisdropped
          ORDER BY a.attnum
        `, [tbl.oid]);

        const { rows: pkCols } = await client.query(`
          SELECT a.attname AS nombre
          FROM pg_constraint con
          JOIN unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
          JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
          WHERE con.conrelid = $1 AND con.contype = 'p'
          ORDER BY k.ord
        `, [tbl.oid]);

        const orderByClause = pkCols.length > 0
          ? ` ORDER BY ${pkCols.map((c) => `${quoteIdent(c.nombre)} ASC`).join(', ')}`
          : '';

        const colNames = cols.map((c) => quoteIdent(c.nombre)).join(', ');
        const { rows: dataRows } = await client.query(
          `SELECT * FROM ${quoteIdent(SCHEMA)}.${quoteIdent(tbl.nombre)}${orderByClause}`
        );

        if (dataRows.length === 0) {
          lines.push(`-- Tabla ${tbl.nombre}: 0 registros.`);
          continue;
        }

        lines.push(`-- Tabla ${tbl.nombre} (${dataRows.length} registros)`);
        for (const row of dataRows) {
          const values = cols.map((c) => formatSqlValue(row[c.nombre], c.data_type)).join(', ');
          lines.push(`INSERT INTO ${quoteIdent(SCHEMA)}.${quoteIdent(tbl.nombre)} (${colNames}) VALUES (${values});`);
        }
        lines.push('');
      }
    }

    // 5. Llaves foráneas
    const { rows: foreignKeys } = await client.query(`
      SELECT c.relname AS tabla,
             con.conname AS nombre,
             pg_catalog.pg_get_constraintdef(con.oid, true) AS definicion
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND con.contype = 'f'
      ORDER BY c.relname, con.conname
    `, [SCHEMA]);

    if (foreignKeys.length > 0) {
      lines.push('-- 5. LLAVES FORÁNEAS');
      for (const fk of foreignKeys) {
        lines.push(
          `ALTER TABLE ${quoteIdent(SCHEMA)}.${quoteIdent(fk.tabla)} ` +
          `ADD CONSTRAINT ${quoteIdent(fk.nombre)} ${fk.definicion};`
        );
      }
      lines.push('');
    }

    // 6. Índices adicionales (no respaldados por PK/UNIQUE)
    const { rows: indexes } = await client.query(`
      SELECT idx.indexdef
      FROM pg_indexes idx
      JOIN pg_class i ON i.relname = idx.indexname
      JOIN pg_namespace n ON n.oid = i.relnamespace AND n.nspname = idx.schemaname
      WHERE idx.schemaname = $1
        AND NOT EXISTS (
          SELECT 1 FROM pg_constraint con WHERE con.conindid = i.oid
        )
      ORDER BY idx.tablename, idx.indexname
    `, [SCHEMA]);

    if (indexes.length > 0) {
      lines.push('-- 6. ÍNDICES');
      for (const idx of indexes) {
        lines.push(`${idx.indexdef};`);
      }
      lines.push('');
    }

    // 7. Sincronización de secuencias (solo si se incluyeron datos)
    if (!soloEstructura && sequences.length > 0) {
      lines.push('-- 7. SINCRONIZACIÓN DE SECUENCIAS');
      for (const seq of sequences) {
        if (seq.owner_table && tablasDatosOmitidos.has(seq.owner_table.toLowerCase())) {
          lines.push(`-- Secuencia ${seq.nombre}: omitida (tabla ${seq.owner_table} sin datos en respaldo).`);
          continue;
        }
        const { rows: [seqState] } = await client.query(
          `SELECT last_value, is_called FROM ${quoteIdent(SCHEMA)}.${quoteIdent(seq.nombre)}`
        );
        if (seqState && seqState.last_value != null) {
          lines.push(
            `SELECT setval(${escapeSqlString(`${SCHEMA}.${seq.nombre}`)}, ${seqState.last_value}, ${seqState.is_called ? 'true' : 'false'});`
          );
        }
      }
      lines.push('');
    }

    // 8. Funciones
    const { rows: functions } = await client.query(`
      SELECT p.proname AS nombre,
             pg_catalog.pg_get_functiondef(p.oid) AS definicion
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = $1
        AND p.prokind = 'f'
      ORDER BY p.proname
    `, [SCHEMA]);

    if (functions.length > 0) {
      lines.push('-- 8. FUNCIONES');
      for (const fn of functions) {
        const def = String(fn.definicion || '').trim();
        lines.push(def.endsWith(';') ? def : `${def};`);
        lines.push('');
      }
    }

    // 9. Triggers
    const { rows: triggers } = await client.query(`
      SELECT tg.tgname AS nombre,
             pg_catalog.pg_get_triggerdef(tg.oid, true) AS definicion
      FROM pg_trigger tg
      JOIN pg_class c ON c.oid = tg.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1
        AND NOT tg.tgisinternal
      ORDER BY c.relname, tg.tgname
    `, [SCHEMA]);

    if (triggers.length > 0) {
      lines.push('-- 9. TRIGGERS');
      for (const tg of triggers) {
        const def = String(tg.definicion || '').trim();
        lines.push(def.endsWith(';') ? def : `${def};`);
      }
      lines.push('');
    }

    lines.push('COMMIT;');
    lines.push('');

    return lines.join('\n');
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}
