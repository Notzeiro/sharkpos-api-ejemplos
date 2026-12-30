# SharkPOS para Zapier

**Preliminar: validada y probada sin conexión. No está registrada en Zapier ni probada en un Zap real.**

| Acción | Qué hace |
|---|---|
| Emitir boleta | Boleta por el total de una venta; opcionalmente la manda por correo |
| Emitir factura | Factura afecta con una línea |
| Buscar un documento | Estado y folio por `dte_id` |

El ambiente parte en sandbox. En producción cada acción emite un documento real ante el SII. El identificador de la venta es
obligatorio: si Zapier repite la acción, no sale otro documento.

Pruebas: `npm install && npm test`. Para subirla hace falta una cuenta de desarrollador de Zapier: `npx zapier-platform-cli register`
y `push`.

Mientras no esté publicada, la acción «Webhooks by Zapier» hace lo mismo: mira la receta de [`../make`](../make/), los datos
son iguales.
