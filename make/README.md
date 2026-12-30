# SharkPOS desde Make

No hay una aplicación de SharkPOS en Make. Con el módulo **HTTP** de Make se emite igual. Esta receta está escrita según el
contrato de la API; **no la hemos corrido dentro de Make**.

| Campo del módulo HTTP | Valor |
|---|---|
| URL | `https://sandbox.sharkpos.cl/api/v1/dte/boleta/emit/` |
| Método | `POST` |
| Cabecera `Authorization` | `Bearer TU_API_KEY` |
| Cabecera `Idempotency-Key` | El número de pedido, de 8 caracteres o más: `pedido-1001` |
| Cuerpo (JSON) | [`boleta.json`](boleta.json) |

- Usa siempre el número de pedido en `Idempotency-Key`, no un valor al azar: si el escenario se repite, no sale otra boleta.
- Reintenta ante 429 y 5xx. Ante cualquier otro 4xx, lee `message` y `solution` de la respuesta.
- Para producción cambia `sandbox.sharkpos.cl` por `api.sharkpos.cl`. Desde ahí cada boleta es un documento real ante el SII.
