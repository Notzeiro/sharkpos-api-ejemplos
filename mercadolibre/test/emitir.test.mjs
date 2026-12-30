import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import { run, toRefund, toSale } from "../emitir.mjs";

const order = (id, extra) => ({ id, status: "paid", currency_id: "CLP", total_amount: 15970, date_created: "2026-12-30T10:00:00.000-03:00",
  order_items: [{ item: { title: "Café" }, quantity: 2, unit_price: 5990 }, { item: { title: "Taza" }, quantity: 1, unit_price: 3990 }],
  payments: [{ transaction_amount_refunded: 0 }], ...extra });

/** Mercado Libre y SharkPOS en un solo servidor de mentira. */
async function shop(orders, use, { broken = () => false } = {}) {
  const seen = { events: [], tokens: [], pages: 0 };
  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const part of request) raw += part;
    const url = new URL(request.url, "http://x");
    const reply = (status, body) => { response.statusCode = status; response.end(JSON.stringify(body)); };
    if (url.pathname === "/oauth/token") {
      seen.tokens.push(new URLSearchParams(raw).get("refresh_token"));
      return reply(200, { access_token: "acceso", refresh_token: `TG-${seen.tokens.length}`, user_id: 7 });
    }
    if (url.pathname === "/orders/search") {
      assert.equal(request.headers.authorization, "Bearer acceso");
      assert.equal(url.searchParams.get("seller"), "7");
      seen.pages += 1;
      const offset = Number(url.searchParams.get("offset"));
      return reply(200, { results: orders.slice(offset, offset + 50), paging: { total: orders.length } });
    }
    if (broken(seen)) return reply(503, { message: "demora" });
    assert.equal(request.headers["x-sharkpos-signature"], createHmac("sha256", "clave").update(raw).digest("base64"));
    seen.events.push([request.headers["x-sharkpos-event"], JSON.parse(raw)]);
    return reply(200, { status: "ok" });
  }).listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const state = { refreshToken: "TG-0", since: "2026-12-30T00:00:00.000Z" };
  const saved = [];
  const once = () => run({ clientId: "1", clientSecret: "s", webhookUrl: `${base}/webhook`, secret: "clave", state, save: async (s) => { saved.push(structuredClone(s)); }, base });
  try { return await use({ once, seen, state, saved }); } finally { server.close(); server.closeAllConnections?.(); }
}

test("una venta pagada en pesos lleva sus productos y su total", () => {
  const sale = toSale(order(2000001234567890));
  assert.equal(sale.id, "2000001234567890");
  assert.deepEqual(sale.lines.map((line) => line.total), [11980, 3990]);
  assert.equal(sale.total, 15970);
});

test("lo no pagado, lo anulado y otra moneda no llevan boleta", () => {
  for (const extra of [{ status: "confirmed" }, { status: "cancelled" }, { currency_id: "USD" }]) assert.equal(toSale(order(1, extra)), null);
});

test("cada venta y cada devolución se manda una vez", async () => {
  const orders = [order(1), order(2)];
  await shop(orders, async ({ once, seen, state }) => {
    assert.deepEqual(await once(), { sales: 2, refunds: 0, before: 0 });
    assert.deepEqual(await once(), { sales: 0, refunds: 0, before: 0 });
    orders[0].payments[0].transaction_amount_refunded = 3990;
    await once();
    orders[0].payments[0].transaction_amount_refunded = 15970;
    orders[0].status = "cancelled";
    await once();
    await once();
    assert.deepEqual(seen.events.slice(2).map(([event, body]) => [event, body.id, body.order_id, body.amount]),
      [["order.refunded", "1-3990", "1", 3990], ["order.refunded", "1-15970", "1", 11980]]);
    assert.deepEqual(seen.tokens, ["TG-0", "TG-1", "TG-2", "TG-3", "TG-4"]); // el token se usa una sola vez
    assert.ok(state.since > "2026-12-30T00:00:00.000Z");
  });
});

test("una devolución de antes de conectar no se manda", async () => {
  await shop([order(1, { status: "cancelled", payments: [{ transaction_amount_refunded: 15970 }] })], async ({ once, seen }) => {
    assert.deepEqual(await once(), { sales: 0, refunds: 0, before: 0 });
    assert.equal(seen.events.length, 0);
  });
  assert.equal(toRefund(order(1)), null);
});

test("si SharkPOS no responde, el token nuevo queda guardado y la próxima vuelta sigue", async () => {
  let down = true;
  await shop([order(1), order(2)], async ({ once, seen, state, saved }) => {
    const since = state.since;
    await assert.rejects(once(), /SharkPOS respondió 503: demora/);
    assert.equal(saved[0].refreshToken, "TG-1");
    assert.equal(state.since, since);
    down = false;
    assert.deepEqual(await once(), { sales: 1, refunds: 0, before: 0 });
    assert.deepEqual(seen.events.map(([, body]) => body.id), ["1", "2"]);
  }, { broken: (seen) => down && seen.events.length === 1 });
});

test("una venta anterior a la conexión no recibe otra boleta aunque cambie después", async () => {
  const old = "2026-12-20T10:00:00.000-03:00";
  await shop([order(1, { date_created: old }), order(2, { date_created: undefined }),
    order(3, { date_created: old, payments: [{ date_approved: "2026-12-30T12:00:00.000-03:00" }] })], async ({ once, seen }) => {
    assert.deepEqual(await once(), { sales: 1, refunds: 0, before: 2 }); // la tercera se creó antes y se pagó después
    assert.equal((await once()).sales, 0);
    assert.deepEqual(seen.events.map(([, body]) => body.id), ["3"]);
  });
});

test("lee todas las páginas", async () => {
  await shop(Array.from({ length: 120 }, (_, index) => order(index + 1)), async ({ once, seen }) => {
    assert.equal((await once()).sales, 120);
    assert.equal(seen.pages, 3);
  });
});
