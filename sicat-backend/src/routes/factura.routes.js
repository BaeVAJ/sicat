import { Router } from 'express';
import multer from 'multer';
import {
  getAll,
  getCentro,
  getCatalogos,
  crearFactura,
  cancelarFactura,
  eliminarFactura,
  getUrlFactura,
  crearComplementoMulti,
  timbrarComplemento,
  cancelarComplemento,
  getUrlComplemento,
} from '../controllers/factura.controller.js';
import { verificarToken, verificarRol } from '../middlewares/auth.middleware.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024,
    files: 2,
  },
  fileFilter: (_req, file, cb) => {
    const original = (file.originalname || '').toLowerCase();
    const mimetype = (file.mimetype || '').toLowerCase();
    const isPdf = original.endsWith('.pdf') && mimetype === 'application/pdf';
    const isXml =
      original.endsWith('.xml') &&
      (mimetype === 'text/xml' || mimetype === 'application/xml');

    let valido = false;
    if (file.fieldname === 'archivo_pdf') valido = isPdf;
    else if (file.fieldname === 'archivo_xml') valido = isXml;
    else if (file.fieldname === 'archivo') valido = isPdf || isXml;

    if (valido) return cb(null, true);
    const err = new Error('Solo se permiten archivos válidos en formato PDF (.pdf) o XML (.xml)');
    err.status = 400;
    return cb(err, false);
  },
});

const uploadDocs = upload.fields([
  { name: 'archivo_pdf', maxCount: 1 },
  { name: 'archivo_xml', maxCount: 1 },
  { name: 'archivo', maxCount: 1 },
]);

const router = Router();
const canRead = [verificarToken, verificarRol('admin', 'gerente')];
const canWrite = [verificarToken, verificarRol('admin')];

// Rutas estáticas antes de /:id
router.get('/centro', ...canRead, getCentro);
router.get('/catalogos', ...canRead, getCatalogos);
router.get('/complementos/:id/url', ...canRead, getUrlComplemento);
router.post('/complementos', ...canWrite, uploadDocs, crearComplementoMulti);
router.patch('/complementos/:id/timbrar', ...canWrite, uploadDocs, timbrarComplemento);
router.patch('/complementos/:id/cancelar', ...canWrite, cancelarComplemento);

router.get('/', ...canRead, getAll);
router.get('/:id/url', ...canRead, getUrlFactura);
router.post('/', ...canWrite, uploadDocs, crearFactura);
router.patch('/:id/cancelar', ...canWrite, cancelarFactura);
router.delete('/:id', ...canWrite, eliminarFactura);

export default router;
