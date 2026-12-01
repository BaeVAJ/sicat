import { Router } from 'express';
import { verificarToken } from '../middlewares/auth.middleware.js';
import { backupRateLimiter } from '../middlewares/rateLimit.middleware.js';
import {
  verificarAdminSistemas,
  getResumen,
  descargarSQL,
} from '../controllers/backup.controller.js';

const router = Router();

router.get('/resumen', verificarToken, verificarAdminSistemas, getResumen);
router.get('/descargar', verificarToken, verificarAdminSistemas, backupRateLimiter, descargarSQL);

export default router;
