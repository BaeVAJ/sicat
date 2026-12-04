import client from '../../api/client';

export const MULTIPART = { headers: { 'Content-Type': 'multipart/form-data' } };
export const asArray = (data) => (Array.isArray(data) ? data : []);
export const errorDe = (err, fallback) => err.response?.data?.error || fallback;

function resolverNombreXml(xmlFilename, url) {
  let raw = xmlFilename ? String(xmlFilename).trim() : '';
  if (!raw && url) {
    try {
      const parsed = new URL(url);
      raw = parsed.pathname.split('/').pop() || '';
    } catch {
      raw = String(url).split('/').pop()?.split('?')[0] || '';
    }
  }
  const clean = raw.replace(/\.xml$/i, '').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^_+|_+$/g, '');
  return `${clean || 'comprobante'}.xml`;
}

function dispararDescargaHref(href, filename) {
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function abrirDocumentoFactura(endpoint, tipo, onError) {
  const isXml = tipo === 'xml';
  // Abrir about:blank sin noopener para conservar la referencia y luego desvincular opener.
  const win = isXml ? null : window.open('about:blank', '_blank');
  if (win) win.opener = null;

  try {
    const { data } = await client.get(endpoint, { params: { tipo } });
    const url = isXml ? (data.xml_url || data.url) : (data.pdf_url || data.url);
    if (!url) throw new Error('Archivo no disponible');

    if (isXml) {
      const filename = resolverNombreXml(data.xml_filename, url);
      try {
        const resp = await fetch(url);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const text = await resp.text();
        const blobUrl = URL.createObjectURL(new Blob([text], { type: 'application/xml;charset=utf-8' }));
        dispararDescargaHref(blobUrl, filename);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
      } catch {
        dispararDescargaHref(url, filename);
      }
      return;
    }

    if (win && !win.closed) {
      win.location.replace(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  } catch (err) {
    if (win && !win.closed) win.close();
    onError(errorDe(err, `No se pudo abrir el archivo ${tipo.toUpperCase()}`));
  }
}

export async function copiarUuid(uuid, notifySuccess, onError) {
  try {
    await navigator.clipboard.writeText(uuid);
    notifySuccess('UUID copiado al portapapeles');
  } catch {
    onError('No se pudo copiar el UUID al portapapeles');
  }
}

export function formatoMonedaDivisa(valor, moneda = 'MXN') {
  if (valor === null || valor === undefined || valor === '') return '—';
  const n = Number(valor);
  if (Number.isNaN(n)) return '—';
  const code = String(moneda || 'MXN').toUpperCase();
  const base = `$${n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return code === 'MXN' ? base : `${base} ${code}`;
}

export function badgeEstadoFactura(estado) {
  switch (estado) {
    case 'PAGADO':
      return { className: 'facturas-badge--ok', label: 'PAGADO' };
    case 'PAGO_PARCIAL':
      return { className: 'facturas-badge--warn', label: 'PAGO PARCIAL' };
    case 'CANCELADO':
      return { className: 'proto-badge-cancelled', label: 'CANCELADO' };
    default:
      return { className: 'facturas-badge--ppd', label: 'PENDIENTE' };
  }
}
