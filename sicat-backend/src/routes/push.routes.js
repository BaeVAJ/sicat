import { Router } from 'express';
import { registrarToken, eliminarToken } from '../controllers/push.controller.js';
import { verificarToken } from '../middlewares/auth.middleware.js';

const router = Router();

router.post('/token', verificarToken, registrarToken);
router.delete('/token', verificarToken, eliminarToken);

export default router;