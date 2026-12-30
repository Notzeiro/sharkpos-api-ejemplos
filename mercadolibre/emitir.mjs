// Emite la boleta de cada venta pagada de Mercado Libre con SharkPOS API. Sin dependencias, Node 18 o superior.
// Corre en tu servidor con tu propia aplicación de Mercado Libre: sus claves nunca pasan por SharkPOS.
import { createHmac } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const MERCADO_LIBRE = "https://api.mercadolibre.com";
const PAGE = 50;
const MAX_ORDERS = 10000; // más ventas que eso en la ventana: acórtala

/** La venta como la recibe una «tienda propia» de SharkPOS; null si no se cobra con boleta chilena. */
export function toSale(order) {
  if (order.status !== "paid" || order.currency_id !== "CLP") return null;
  const lines = order.order_items.map(({ item, quantity, unit_price }) => ({ name: item.title, quantity, total: unit_price * quantity }));
  return { id: String(order.id), number: `ML ${order.id}`, currency: "CLP", total: order.total_amount, lines, document: "boleta", buyer: {} };
}

/** Cuándo se pagó: una compra de ayer pagada hoy en efectivo es una venta de hoy. */
export function paidAt(order) {
  const moments = (order.payments ?? []).filter((payment) => payment.date_approved).map((payment) => new Date(payment.date_approved).getTime());
  return moments.length ? Math.max(...moments) : new Date(order.date_closed ?? order.date_created).getTime();
}

/** Lo devuelto de una venta. El id lleva el total devuelto: si después se devuelve más, es otro aviso por la diferencia. */
export function toRefund(order, sent = 0) {
  const total = (order.payments ?? []).reduce((sum, payment) => sum + (payment.transaction_amount_refunded ?? 0), 0);
  return total > sent ? { id: `${order.id}-${Math.round(total)}`, order_id: String(order.id), amount: total - sent } : null;
}

async function answer(response, who) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${who} respondió ${response.status}: ${body.message ?? body.error ?? "sin detalle"}`);
  return body;
}

/** El refresh_token de Mercado Libre sirve una sola vez: el nuevo se guarda antes de usar nada. */
export async function refresh({ clientId, clientSecret, state, save, base = MERCADO_LIBRE }) {
  const body = await answer(await fetch(`${base}/oauth/token`, {
    method: "POST", redirect: "error", headers: { Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: clientId, client_secret: clientSecret, refresh_token: state.refreshToken }),
  }), "Mercado Libre");
  state.refreshToken = body.refresh_token;
  await save(state);
  return { token: body.access_token, seller: body.user_id };
}

export async function readOrders({ token, seller, since, base = MERCADO_LIBRE }) {
  const found = [];
  for (let offset = 0; ; offset += PAGE) {
    if (offset >= MAX_ORDERS) throw new Error("Son demasiadas ventas de una vez: acorta el período.");
    const query = new URLSearchParams({ seller, "order.date_last_updated.from": since, sort: "date_asc", offset, limit: PAGE });
    const page = await answer(await fetch(`${base}/orders/search?${query}`, { headers: { Authorization: `Bearer ${token}` }, redirect: "error" }), "Mercado Libre");
    found.push(...page.results);
    if (!page.results.length || offset + PAGE >= page.paging.total) return found;
  }
}

/** SharkPOS reconoce el id: mandar dos veces la misma venta no emite dos boletas. */
export async function send(event, body, { webhookUrl, secret }) {
  const raw = JSON.stringify(body);
  await answer(await fetch(webhookUrl, {
    method: "POST", body: raw, redirect: "error",
    headers: { "Content-Type": "application/json", "X-SharkPOS-Event": event, "X-SharkPOS-Signature": createHmac("sha256", secret).update(raw).digest("base64") },
  }), "SharkPOS");
}

/** Una vuelta: ventas nuevas y devoluciones. Si algo falla, la próxima parte desde el mismo punto. */
export async function run({ clientId, clientSecret, webhookUrl, secret, state, save, now = new Date(), base }) {
  const { token, seller } = await refresh({ clientId, clientSecret, state, save, base });
  const orders = await readOrders({ token, seller, since: state.since, base });
  const count = { sales: 0, refunds: 0, before: 0 };
  state.sold ??= {};
  state.from ??= state.since; // la búsqueda trae ventas antiguas que cambiaron hoy: las pagadas antes ya tienen su boleta
  for (const order of orders) {
    const sale = toSale(order);
    const isNew = sale && !(order.id in state.sold);
    if (isNew && !(paidAt(order) >= new Date(state.from).getTime())) count.before += 1;
    else if (isNew) {
      await send("order.paid", sale, { webhookUrl, secret });
      state.sold[order.id] = 0;
      await save(state);
      count.sales += 1;
    }
    // Solo lo que se vendió por aquí: lo anterior a la conexión no tiene boleta nuestra que corregir.
    const refund = order.id in state.sold ? toRefund(order, state.sold[order.id]) : null;
    if (refund) {
      await send("order.refunded", refund, { webhookUrl, secret });
      state.sold[order.id] += refund.amount;
      await save(state);
      count.refunds += 1;
    }
  }
  state.since = new Date(now.getTime() - 60 * 60 * 1000).toISOString(); // una hora de margen: repetir no duplica
  await save(state);
  return count;
}

export function fileState(path) {
  return {
    load: async () => JSON.parse(await readFile(path, "utf8")),
    save: async (state) => {
      await writeFile(`${path}.nuevo`, JSON.stringify(state), { mode: 0o600 });
      await rename(`${path}.nuevo`, path);
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { ML_CLIENT_ID, ML_CLIENT_SECRET, SHARKPOS_WEBHOOK_URL, SHARKPOS_SIGNING_SECRET, ESTADO = "estado.json" } = process.env;
  if (!ML_CLIENT_ID || !ML_CLIENT_SECRET || !SHARKPOS_WEBHOOK_URL || !SHARKPOS_SIGNING_SECRET) {
    console.error("Faltan ML_CLIENT_ID, ML_CLIENT_SECRET, SHARKPOS_WEBHOOK_URL o SHARKPOS_SIGNING_SECRET. Mira README.md.");
    process.exit(1);
  }
  const file = fileState(ESTADO);
  const state = await file.load();
  if (!state.refreshToken || !state.since) throw new Error(`${ESTADO} necesita refreshToken y since. Mira README.md.`);
  const count = await run({ clientId: ML_CLIENT_ID, clientSecret: ML_CLIENT_SECRET, webhookUrl: SHARKPOS_WEBHOOK_URL, secret: SHARKPOS_SIGNING_SECRET, state, save: file.save });
  console.log(`Ventas enviadas: ${count.sales}. Devoluciones: ${count.refunds}.`);
  if (count.before) console.log(`${count.before} ventas pagadas antes de conectar no se enviaron: revisa que tengan su boleta.`);
}
