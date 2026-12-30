# Conciliar con Fintoc

**Preliminar: probado con respuestas simuladas, no con una cuenta real de Fintoc.**

Lee los movimientos de tu cuenta con la API de Fintoc y los cruza con tus facturas en `POST /api/v1/dte/bank/reconcile/`.
Necesitas tu propio contrato con Fintoc. El programa corre en tu servidor: tu clave de Fintoc, tu `link_token` y tu clave
del banco nunca pasan por SharkPOS. SharkPOS recibe los movimientos, responde y no los guarda.

```bash
export FINTOC_SECRET_KEY=... FINTOC_LINK_TOKEN=... FINTOC_ACCOUNT_ID=acc_... SHARKPOS_API_KEY=...
node conciliar.mjs 2026-12-01 2026-12-31
```

Usa el sandbox. Para producción: `SHARKPOS_BASE_URL=https://api.sharkpos.cl`. Requiere el complemento Herramientas.

Fintoc puede corregir un movimiento después de informarlo. Vuelve a correr el mes completo en vez de sumar solo lo nuevo.

Pruebas: `node --test test/*.test.mjs`
