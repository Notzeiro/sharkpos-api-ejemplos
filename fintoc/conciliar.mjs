// Cruza los movimientos de tu cuenta en Fintoc con tus facturas en SharkPOS API. Sin dependencias, Node 18 o superior.
// Corre en tu servidor: tu clave de Fintoc y tu link_token nunca pasan por SharkPOS.
import { pathToFileURL } from "node:url";

const FINTOC = "https://api.fintoc.com";
const LIMIT = 5000; // movimientos por llamada a bank/reconcile/

const rut = (id) => {
  const clean = String(id ?? "").replace(/[^0-9kK]/g, "").toUpperCase();
  return clean.length >= 8 ? `${clean.slice(0, -1)}-${clean.slice(-1)}` : undefined;
};

/** Un movimiento de Fintoc como lo recibe bank/reconcile/; null si no cuenta (reversado, en proceso o en otra moneda). */
export function toMovement(item) {
  if (item.currency !== "CLP" || item.pending || (item.status && item.status !== "confirmed")) return null;
  const other = item.amount > 0 ? item.sender_account : item.recipient_account;
  const text = [item.description, item.comment, other?.holder_name].filter(Boolean).join(" ");
  // post_date es una fecha contable a medianoche UTC: pasarla a hora de Chile la movería al día anterior.
  const movement = { id: item.id, date: item.post_date.slice(0, 10), amount: item.amount, description: text };
  const counterpart = rut(other?.holder_id);
  return counterpart ? { ...movement, counterpart_rut: counterpart } : movement;
}

export async function readMovements({ accountId, linkToken, secretKey, since, until, base = FINTOC }) {
  let next = new URL(`${base}/v1/accounts/${encodeURIComponent(accountId)}/movements`);
  next.search = new URLSearchParams({ link_token: linkToken, since, until, per_page: "300" });
  const found = [];
  while (next) {
    // La página siguiente la dice la respuesta: la clave solo se manda a Fintoc.
    if (next.origin !== new URL(base).origin) throw new Error("Fintoc respondió con una página de otro sitio.");
    const answer = await fetch(next, { headers: { Authorization: secretKey, Accept: "application/json" }, redirect: "error" });
    if (!answer.ok) throw new Error(`Fintoc respondió ${answer.status}.`);
    found.push(...(await answer.json()));
    const link = (answer.headers.get("link") ?? "").split(",").find((part) => /rel="?next"?/.test(part));
    next = link ? new URL(link.match(/<([^>]+)>/)[1]) : null;
  }
  return found;
}

export async function reconcile(movements, { apiKey, base = "https://sandbox.sharkpos.cl", includePurchases = false }) {
  if (movements.length > LIMIT) throw new Error(`Son ${movements.length} movimientos: acorta el período, el máximo es ${LIMIT}.`);
  const answer = await fetch(`${base}/api/v1/dte/bank/reconcile/`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ movements, include_purchases: includePurchases }),
  });
  const body = await answer.json();
  if (!answer.ok) throw new Error(body.message ?? `SharkPOS respondió ${answer.status}.`);
  return body;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [since, until] = process.argv.slice(2);
  const { FINTOC_SECRET_KEY, FINTOC_LINK_TOKEN, FINTOC_ACCOUNT_ID, SHARKPOS_API_KEY, SHARKPOS_BASE_URL } = process.env;
  if (!since || !until || !FINTOC_SECRET_KEY || !FINTOC_LINK_TOKEN || !FINTOC_ACCOUNT_ID || !SHARKPOS_API_KEY) {
    console.error("Uso: node conciliar.mjs 2026-12-01 2026-12-31, con FINTOC_SECRET_KEY, FINTOC_LINK_TOKEN, FINTOC_ACCOUNT_ID y SHARKPOS_API_KEY.");
    process.exit(1);
  }
  const items = await readMovements({ accountId: FINTOC_ACCOUNT_ID, linkToken: FINTOC_LINK_TOKEN, secretKey: FINTOC_SECRET_KEY, since, until });
  const result = await reconcile(items.map(toMovement).filter(Boolean), { apiKey: SHARKPOS_API_KEY, base: SHARKPOS_BASE_URL });
  for (const move of result.movements) {
    console.log(move.date, move.amount, move.status, move.documents.map((doc) => `${doc.document_type} N° ${doc.folio}`).join(", "));
  }
  console.log(`Facturas sin pago: ${result.unpaid_sales.length}`);
}
