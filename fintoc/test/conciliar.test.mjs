import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { readMovements, reconcile, toMovement } from "../conciliar.mjs";

const move = (extra) => ({ id: "mov_1", amount: 119000, currency: "CLP", status: "confirmed", pending: false, description: "Traspaso", comment: null,
  post_date: "2026-12-28T00:00:00.000Z", sender_account: { holder_id: "760864285", holder_name: "Cliente SpA" }, recipient_account: null, ...extra });

async function serve(handler, run) {
  const server = createServer(handler).listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  try { return await run(`http://127.0.0.1:${server.address().port}`); } finally { server.close(); server.closeAllConnections?.(); }
}

test("un abono lleva la fecha contable y el RUT de quien pagó", () => {
  assert.deepEqual(toMovement(move()), { id: "mov_1", date: "2026-12-28", amount: 119000, description: "Traspaso Cliente SpA", counterpart_rut: "76086428-5" });
});

test("un cargo usa el RUT de quien recibió, y sin datos no inventa", () => {
  assert.equal(toMovement(move({ amount: -5, sender_account: null, recipient_account: { holder_id: "11111111k" } })).counterpart_rut, "11111111-K");
  assert.equal("counterpart_rut" in toMovement(move({ sender_account: null })), false);
});

test("lo reversado, en proceso o en otra moneda no cuenta", () => {
  for (const extra of [{ status: "reversed" }, { status: "processing" }, { pending: true }, { currency: "USD" }]) assert.equal(toMovement(move(extra)), null);
});

test("sigue las páginas y manda la clave como la pide Fintoc", async () => {
  await serve((request, response) => {
    const url = new URL(request.url, `http://${request.headers.host}`);
    assert.equal(request.headers.authorization, "sk_test_x");
    if (!url.searchParams.get("page")) response.setHeader("Link", `<http://${request.headers.host}${url.pathname}?page=2>; rel="next"`);
    response.end(JSON.stringify([move({ id: url.searchParams.get("page") ?? "1" })]));
  }, async (base) => {
    const found = await readMovements({ accountId: "acc_1", linkToken: "l", secretKey: "sk_test_x", since: "2026-12-01", until: "2026-12-31", base });
    assert.deepEqual(found.map((item) => item.id), ["1", "2"]);
  });
});

test("no manda la clave a otro sitio", async () => {
  await serve((request, response) => { response.setHeader("Link", '<https://otro.example/x>; rel="next"'); response.end("[]"); }, (base) =>
    assert.rejects(readMovements({ accountId: "a", linkToken: "l", secretKey: "s", since: "x", until: "y", base }), /otro sitio/));
});

test("muestra el error de SharkPOS en palabras", async () => {
  await serve((request, response) => { response.statusCode = 403; response.end('{"message":"Falta Herramientas"}'); }, (base) =>
    assert.rejects(reconcile([], { apiKey: "k", base }), /Falta Herramientas/));
});
