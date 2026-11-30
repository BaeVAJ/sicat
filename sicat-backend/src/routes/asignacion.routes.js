import { Router } from 'express';
import { getAll, create, devolver, getMisAsignaciones, getById } from '../controllers/asignacion.controller.js';
import { verificarToken, verificarRol } from '../middlewares/auth.middleware.js';

const router = Router();
router.get('/',     verificarToken, verificarRol('admin', 'gerente'), getAll);
router.get('/mis-asignaciones', verificarToken, verificarRol('admin', 'gerente', 'usuario'), getMisAsignaciones);
router.post('/',    verificarToken, verificarRol('admin', 'gerente'), create);
router.patch('/:id/devolver',   verificarToken, verificarRol('admin', 'gerente'), devolver);
router.get('/:id', verificarToken, verificarRol('admin', 'gerente', 'usuario'), getById);


export default router;