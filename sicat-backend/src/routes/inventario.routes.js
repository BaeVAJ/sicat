import { Router } from 'express';
import { getAll, getByDepartamento, getAlertas, getFacturas, update, create, remove, getByDpt } from '../controllers/inventario.controller.js';
import { verificarToken, verificarRol } from '../middlewares/auth.middleware.js';

const router = Router();
router.get ('/',              verificarToken, getAll);
router.get ('/departamento',   verificarToken, getByDpt);
router.get ('/alertas',       verificarToken, getAlertas);
router.get ('/departamento/:id', verificarToken, getByDepartamento);
router.get ('/:id/facturas',  verificarToken, getFacturas);
router.post('/',              verificarToken, verificarRol('admin', 'gerente'), create);
router.patch('/:id',          verificarToken, verificarRol('admin', 'gerente'), update);
router.delete('/:id',         verificarToken, verificarRol('admin', 'gerente'), remove);
export default router;