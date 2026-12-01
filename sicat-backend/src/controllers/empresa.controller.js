import pool from '../db/pool.js';
import { enviarErrorInterno, esEnteroPositivo } from '../utils/errorHandler.js';

function normalizarRfc(rfc) {
    if (rfc === undefined || rfc === null) return null;
    if (typeof rfc !== 'string') {
        return { error: 'El RFC debe ser texto válido' };
    }
    const limpio = rfc.trim().toUpperCase();
    if (!limpio) return null;
    if (limpio.length !== 12 && limpio.length !== 13) {
        return { error: 'El RFC debe tener 12 o 13 caracteres' };
    }
    return { valor: limpio };
}

function normalizarDireccion(direccion) {
    if (direccion === undefined || direccion === null) return { valor: null };
    if (typeof direccion !== 'string') {
        return { error: 'La dirección debe ser texto válido' };
    }
    const limpia = direccion.trim();
    if (!limpia) return { valor: null };
    if (limpia.length > 255) {
        return { error: 'La dirección no puede exceder 255 caracteres' };
    }
    return { valor: limpia };
}

export async function getAll(req, res) {
    try {
        const { rows } = await pool.query('SELECT * FROM EMPRESA ORDER BY id_empresa');
        res.json(rows);
    } catch (err) {
        return enviarErrorInterno(res, err, 'empresa.getAll');
    }
}

export async function getById(req, res) {
    if (!esEnteroPositivo(req.params.id)) {
        return res.status(400).json({ error: 'ID de empresa inválido' });
    }
    const id = Number(req.params.id);
    try {
        const { rows } = await pool.query('SELECT * FROM EMPRESA WHERE id_empresa = $1', [id]);
        if (!rows[0]) {
            return res.status(404).json({ error: 'EMPRESA NO ENCONTRADA' });
        }
        res.json(rows[0]);
    } catch (err) {
        return enviarErrorInterno(res, err, 'empresa.getById');
    }
}

export async function create(req, res) {
    const { nombre, rfc, direccion, activa } = req.body || {};
    if (typeof nombre !== 'string' || !nombre.trim()) {
        return res.status(400).json({ error: 'El nombre de la empresa es requerido' });
    }
    const nombreLimpio = nombre.trim();
    if (nombreLimpio.length > 120) {
        return res.status(400).json({ error: 'El nombre de la empresa no puede exceder 120 caracteres' });
    }

    const rfcRes = rfc == null ? { valor: null } : normalizarRfc(rfc);
    if (rfcRes?.error) return res.status(400).json({ error: rfcRes.error });

    const dirRes = normalizarDireccion(direccion);
    if (dirRes.error) return res.status(400).json({ error: dirRes.error });

    try {
        const { rows } = await pool.query(
            `INSERT INTO EMPRESA (nombre, rfc, direccion, activa)
             VALUES ($1, $2, $3, $4) RETURNING *`,
            [
                nombreLimpio,
                rfcRes ? rfcRes.valor : null,
                dirRes.valor,
                activa !== undefined ? Boolean(activa) : true,
            ]
        );
        res.status(201).json(rows[0]);
    } catch (error) {
        return enviarErrorInterno(res, error, 'empresa.create');
    }
}

export async function update(req, res) {
    if (!esEnteroPositivo(req.params.id)) {
        return res.status(400).json({ error: 'ID de empresa inválido' });
    }
    const id = Number(req.params.id);
    const { nombre, rfc, direccion, activa } = req.body || {};

    let nombreLimpio;
    if (nombre !== undefined) {
        if (typeof nombre !== 'string' || !nombre.trim()) {
            return res.status(400).json({ error: 'El nombre de la empresa es requerido' });
        }
        nombreLimpio = nombre.trim();
        if (nombreLimpio.length > 120) {
            return res.status(400).json({ error: 'El nombre de la empresa no puede exceder 120 caracteres' });
        }
    }

    let rfcValor;
    if (rfc !== undefined) {
        const rfcRes = rfc === null ? { valor: null } : normalizarRfc(rfc);
        if (rfcRes?.error) return res.status(400).json({ error: rfcRes.error });
        rfcValor = rfcRes ? rfcRes.valor : null;
    }

    let dirValor;
    if (direccion !== undefined) {
        const dirRes = normalizarDireccion(direccion);
        if (dirRes.error) return res.status(400).json({ error: dirRes.error });
        dirValor = dirRes.valor;
    }

    try {
        const { rows: currentRows } = await pool.query(
            'SELECT * FROM EMPRESA WHERE id_empresa = $1',
            [id]
        );
        if (!currentRows[0]) {
            return res.status(404).json({ error: 'Empresa no encontrada' });
        }
        const existing = currentRows[0];

        const nombreFinal = nombre !== undefined ? nombreLimpio : existing.nombre;
        const rfcFinal = rfc !== undefined ? rfcValor : existing.rfc;
        const dirFinal = direccion !== undefined ? dirValor : existing.direccion;
        const activaFinal = activa !== undefined ? Boolean(activa) : existing.activa;

        const { rows } = await pool.query(
            `UPDATE EMPRESA
             SET nombre = $1,
                 rfc = $2,
                 direccion = $3,
                 activa = $4
             WHERE id_empresa = $5 RETURNING *`,
            [nombreFinal, rfcFinal, dirFinal, activaFinal, id]
        );
        res.json(rows[0]);
    } catch (err) {
        return enviarErrorInterno(res, err, 'empresa.update');
    }
}

export async function remove(req, res) {
    if (!esEnteroPositivo(req.params.id)) {
        return res.status(400).json({ error: 'ID de empresa inválido' });
    }
    const id = Number(req.params.id);
    try {
        const { rowCount } = await pool.query(`DELETE FROM EMPRESA WHERE id_empresa = $1`, [id]);
        if (!rowCount) {
            return res.status(404).json({ error: 'Empresa no encontrada' });
        }
        res.json({ mensaje: 'Empresa eliminada correctamente' });
    } catch (err) {
        if (err.code === '23503') {
            return res.status(409).json({
                error: 'No se puede eliminar la empresa porque tiene departamentos o compras asociados',
            });
        }
        return enviarErrorInterno(res, err, 'empresa.remove');
    }
}