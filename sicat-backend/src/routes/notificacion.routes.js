import { Router } from 'express';
import {
  listar,
  toggleUsuario,
  agregarExterno,
  eliminarExterno,
} from '../controllers/notificacion.controller.js';
import { verificarToken, verificarRol } from '../middlewares/auth.middleware.js';

const router = Router();

router.get('/', verificarToken, verificarRol('admin'), listar);
router.put('/usuarios/:id', verificarToken, verificarRol('admin'), toggleUsuario);
router.post('/externos', verificarToken, verificarRol('admin'), agregarExterno);
router.delete('/externos/:id', verificarToken, verificarRol('admin'), eliminarExterno);

export default router;
