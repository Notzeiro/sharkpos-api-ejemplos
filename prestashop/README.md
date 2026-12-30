# SharkPOS para PrestaShop

Cada pedido pagado sale con su boleta (o factura) del SII y cada devolución con su nota de crédito, usando
[SharkPOS API](https://api.sharkpos.cl/docs#tiendas). PrestaShop 1.7.6 o superior.

**Estado:** el 30-12-2026 se instaló en un PrestaShop 8.2.9 (PHP 8.1) y emitió en el sandbox una boleta, una factura con
cupón y la nota de crédito de una devolución. En 1.7 y 9 no se ha probado.

1. Crea la conexión: `POST /api/v1/dte/stores/` con `{"platform": "custom", "shop_domain": "tutienda.cl", "signing_secret": "una-clave-larga-tuya"}`.
2. Comprime la carpeta `sharkpos`, súbela en Módulos y pega `webhook_url` y la clave.
3. Los primeros pedidos quedan retenidos en SharkPOS para que los revises. Después activa `auto_emit` y `auto_credit_notes`.

4. En el cron de tu hosting llama cada 5 minutos a la dirección que muestra el módulo.

Si SharkPOS no responde, el pedido queda guardado en la tienda y lo reintenta el cron. Pruebas:
`php prestashop/pruebas/probar.php`.
