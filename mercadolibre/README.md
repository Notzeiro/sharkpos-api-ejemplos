# Boletas de Mercado Libre

**Preliminar: probado con respuestas simuladas de Mercado Libre, no con una cuenta real.**

Cada venta pagada de tu cuenta sale con su boleta del SII, y cada devolución con su nota de crédito. Corre en tu servidor
con tu propia aplicación de Mercado Libre: su clave y su token nunca pasan por SharkPOS.

1. En SharkPOS crea la conexión: panel, tu RUT, Conectar mi tienda en línea, «Tienda propia»; o
   `POST /api/v1/dte/stores/` con `{"platform": "custom", "shop_domain": "mercadolibre.cl", "signing_secret": "una-clave-larga-tuya"}`.
   Guarda la `webhook_url` que responde.
2. En el sitio de desarrolladores de Mercado Libre crea una aplicación con permiso de lectura y acceso sin conexión
   (`offline_access`), autorízala con tu cuenta y guarda el `refresh_token`.
3. Crea `estado.json`. `since` es desde cuándo emitir: pon el momento actual, para no emitir ventas que ya tienen boleta.

   ```json
   {"refreshToken": "TG-...", "since": "2026-12-30T00:00:00.000Z"}
   ```

4. Prueba y después ponlo en el cron, cada 10 minutos y nunca dos a la vez:

   ```bash
   export ML_CLIENT_ID=... ML_CLIENT_SECRET=... SHARKPOS_WEBHOOK_URL=... SHARKPOS_SIGNING_SECRET=...
   node emitir.mjs
   ```

Las primeras ventas quedan retenidas en SharkPOS para que las revises. Cuando estén bien, activa la emisión automática.

- `estado.json` tiene tu token y las ventas ya enviadas: no lo borres ni lo publiques.
- Emite boleta por el valor de los productos. El despacho que Mercado Libre cobra al comprador no se incluye.
- Si el comprador pide factura, emítela tú antes de que corra el programa o corrige con una nota de crédito.

Pruebas: `node --test test/*.test.mjs`
