import { Router } from 'express';
import { getAll, create, atender, getMisPedidos, getById, remove } from '../controllers/pedido.controller.js';
import { verificarToken } from '../middlewares/auth.middleware.js';


const router = Router();

router.get('/',     verificarToken, getAll);
router.get('/mis-pedidos', verificarToken, getMisPedidos);
router.get('/:id',  verificarToken, getById);
router.post('/',    verificarToken, create);
router.patch('/:id/atender', verificarToken, atender);
router.delete('/:id', verificarToken, remove);

export default router;