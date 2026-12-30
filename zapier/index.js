'use strict';
const HOSTS = { sandbox: 'https://sandbox.sharkpos.cl', production: 'https://api.sharkpos.cl' };
const API = '/api/v1/dte/';

const base = (bundle) => HOSTS[bundle.authData.environment] || HOSTS.sandbox;

// La llave viaja solo a SharkPOS, aunque una dirección venga de otra parte.
const addKey = (request, z, bundle) => {
  if (request.url.startsWith(`${base(bundle)}/`)) request.headers.Authorization = `Bearer ${bundle.authData.api_key}`;
  return request;
};

const explainErrors = (response, z) => {
  if (response.status < 400) return response;
  let body = {};
  try { body = JSON.parse(response.content) || {}; } catch { /* no era JSON */ }
  const text = [body.message, body.solution].filter(Boolean).join(' ') || `SharkPOS respondió ${response.status}.`;
  if (response.status === 429) throw new z.errors.ThrottledError(text, Number(response.getHeader('retry-after')) || 60);
  throw new z.errors.Error(text, body.code || 'ERROR', response.status);
};

const KEY = {
  key: 'idempotency_key', label: 'Identificador de la venta', type: 'string', required: true,
  helpText: 'El número de pedido o de fila en tu sistema, de 8 caracteres o más y distinto en cada venta. Si el Zap se repite con el mismo, no se emite otro documento.',
};
const DOCUMENT_SAMPLE = { id: '5f0c0b9e-0000-4000-8000-000000000001', dte_id: '5f0c0b9e-0000-4000-8000-000000000001', folio: 123 };

const emit = async (z, bundle, route, body) => {
  const key = String(bundle.inputData.idempotency_key || '').trim();
  if (key.length < 8) throw new z.errors.HaltedError('El identificador de la venta debe tener 8 caracteres o más.');
  const response = await z.request({ method: 'POST', url: `${base(bundle)}${API}${route}`, body, headers: { 'Idempotency-Key': key } });
  return { id: response.data.dte_id, ...response.data };
};

const pesos = (z, value) => {
  const amount = Number(value);
  if (!Number.isInteger(amount) || amount <= 0) throw new z.errors.HaltedError('El monto va en pesos, entero y mayor que cero.');
  return amount;
};

const boleta = {
  key: 'boleta', noun: 'Boleta',
  display: { label: 'Emitir boleta', description: 'Emite una boleta electrónica por el total de la venta. En producción es un documento real ante el SII.' },
  operation: {
    inputFields: [KEY,
      { key: 'amount_total', label: 'Total con IVA, en pesos', type: 'integer', required: true },
      { key: 'item_name', label: 'Qué se vendió', type: 'string', required: true },
      { key: 'receptor_email', label: 'Correo del comprador', type: 'string', helpText: 'Si lo pones, le mandamos la boleta en PDF.' },
    ],
    perform: (z, bundle) => {
      const { amount_total, item_name, receptor_email } = bundle.inputData;
      return emit(z, bundle, 'boleta/emit/', {
        document_type: 39, amount_total: pesos(z, amount_total), item_name, ...(receptor_email ? { receptor_email, send_email: true } : {}),
      });
    },
    sample: DOCUMENT_SAMPLE,
  },
};

const RECEPTOR = [['receptor_rut', 'RUT del cliente'], ['receptor_name', 'Razón social'], ['receptor_giro', 'Giro'],
  ['receptor_direccion', 'Dirección'], ['receptor_comuna', 'Comuna']];

const factura = {
  key: 'factura', noun: 'Factura',
  display: { label: 'Emitir factura', description: 'Emite una factura electrónica afecta con una línea. En producción es un documento real ante el SII.' },
  operation: {
    inputFields: [KEY, ...RECEPTOR.map(([key, label]) => ({ key, label, type: 'string', required: true })),
      { key: 'item_name', label: 'Qué se vendió', type: 'string', required: true },
      { key: 'net', label: 'Neto en pesos, sin IVA', type: 'integer', required: true },
      { key: 'payment_form', label: 'Forma de pago', type: 'string', required: true, default: '1', choices: { 1: 'Contado (ya está pagada)', 2: 'Crédito' } },
    ],
    perform: (z, bundle) => emit(z, bundle, 'factura/emit/', {
      ...Object.fromEntries(RECEPTOR.map(([key]) => [key, bundle.inputData[key]])),
      payment_form: Number(bundle.inputData.payment_form) === 2 ? 2 : 1,
      items: [{ name: bundle.inputData.item_name, qty: 1, price: pesos(z, bundle.inputData.net) }],
    }),
    sample: DOCUMENT_SAMPLE,
  },
};

const documento = {
  key: 'documento', noun: 'Documento',
  display: { label: 'Buscar un documento', description: 'Trae el estado de un documento emitido con SharkPOS.' },
  operation: {
    inputFields: [{ key: 'dte_id', label: 'dte_id del documento', type: 'string', required: true }],
    perform: async (z, bundle) => {
      const response = await z.request({ url: `${base(bundle)}${API}documents/${encodeURIComponent(bundle.inputData.dte_id)}/` });
      return [{ id: bundle.inputData.dte_id, ...response.data }];
    },
    sample: { id: DOCUMENT_SAMPLE.id, folio: 123, public_status: 'ACCEPTED' },
  },
};

module.exports = {
  version: require('./package.json').version,
  platformVersion: require('zapier-platform-core').version,
  authentication: {
    type: 'custom',
    fields: [
      { key: 'api_key', label: 'API key', type: 'password', required: true, helpText: 'La de tu panel, o una de prueba gratis en [el sandbox](https://api.sharkpos.cl/sandbox/).' },
      { key: 'environment', label: 'Ambiente', type: 'string', required: true, default: 'sandbox', choices: { sandbox: 'Sandbox (de prueba)', production: 'Producción (documentos reales)' } },
    ],
    test: async (z, bundle) => (await z.request({ url: `${base(bundle)}${API}account/` })).data,
    connectionLabel: 'SharkPOS ({{bundle.authData.environment}})',
  },
  beforeRequest: [addKey],
  afterResponse: [explainErrors],
  creates: { boleta, factura },
  searches: { documento },
};
