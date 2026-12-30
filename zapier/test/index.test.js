'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { validateAppDefinition } = require('zapier-platform-schema');
const App = require('../index');

class Named extends Error { constructor(message, extra) { super(message); this.extra = extra; } }
const errors = { Error: class extends Named {}, HaltedError: class extends Named {}, ThrottledError: class extends Named {} };

function run(operation, inputData, data = { dte_id: 'd1', folio: 7 }, authData = { api_key: 'k', environment: 'sandbox' }) {
  const calls = [];
  const z = { errors, request: async (options) => { calls.push(options); return { data }; } };
  return Promise.resolve().then(() => operation.perform(z, { inputData, authData })).then((result) => ({ result, calls }));
}
const sale = { idempotency_key: 'pedido-1001', amount_total: 5000, item_name: 'Pan' };

test('la definición cumple el esquema de Zapier', () => {
  const plain = JSON.parse(JSON.stringify(App, (key, value) => (typeof value === 'function' ? '$func$2$f$' : value)));
  assert.deepEqual(validateAppDefinition(plain).errors, []);
});

test('una boleta va al sandbox salvo que se elija producción', async () => {
  const { result, calls } = await run(App.creates.boleta.operation, { ...sale, receptor_email: 'a@ejemplo.cl' });
  assert.equal(result.id, 'd1');
  assert.equal(calls[0].url, 'https://sandbox.sharkpos.cl/api/v1/dte/boleta/emit/');
  assert.equal(calls[0].headers['Idempotency-Key'], 'pedido-1001');
  assert.deepEqual(calls[0].body, { document_type: 39, amount_total: 5000, item_name: 'Pan', receptor_email: 'a@ejemplo.cl', send_email: true });
  const other = await run(App.creates.boleta.operation, sale, undefined, { api_key: 'k', environment: 'otra' });
  assert.match(other.calls[0].url, /^https:\/\/sandbox\./);
});

test('no se emite sin identificador ni con un monto malo', async () => {
  for (const change of [{ idempotency_key: '7' }, { amount_total: '12.5' }, { amount_total: 0 }]) {
    await assert.rejects(run(App.creates.boleta.operation, { ...sale, ...change }), errors.HaltedError);
  }
});

test('una factura lleva el receptor y el neto', async () => {
  const receptor = { receptor_rut: '76086428-5', receptor_name: 'A', receptor_giro: 'B', receptor_direccion: 'C', receptor_comuna: 'D' };
  const { calls } = await run(App.creates.factura.operation, { idempotency_key: 'pedido-1002', ...receptor, item_name: 'Asesoría', net: '10000' });
  assert.deepEqual(calls[0].body, { ...receptor, payment_form: 1, items: [{ name: 'Asesoría', qty: 1, price: 10000 }] });
});

test('la llave solo viaja a SharkPOS', () => {
  const [addKey] = App.beforeRequest;
  const bundle = { authData: { api_key: 'k', environment: 'production' } };
  const headersFor = (url) => addKey({ url, headers: {} }, {}, bundle).headers;
  assert.equal(headersFor('https://api.sharkpos.cl/api/v1/dte/account/').Authorization, 'Bearer k');
  assert.deepEqual(headersFor('https://api.sharkpos.cl.otro.example/'), {});
});

test('los errores salen en palabras', () => {
  const [explain] = App.afterResponse;
  const answer = (status, content) => ({ status, content, getHeader: () => '30' });
  assert.throws(() => explain(answer(409, '{"code":"FOLIOS_EXHAUSTED","message":"Sin folios.","solution":"Pide más."}'), { errors }), /Sin folios\. Pide más\./);
  assert.throws(() => explain(answer(429, 'x'), { errors }), errors.ThrottledError);
  assert.throws(() => explain(answer(502, '<html>'), { errors }), /respondió 502/);
});
