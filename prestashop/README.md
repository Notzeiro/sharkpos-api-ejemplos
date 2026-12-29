# SharkPOS para PrestaShop

Cada pedido pagado sale con su boleta (o factura) del SII y cada devolución con su nota de crédito, usando
[SharkPOS API](https://api.sharkpos.cl/docs#tiendas). PrestaShop 1.7.6 o superior.

**Estado: preliminar.** La lógica del pedido y la firma tienen pruebas; el módulo todavía no se ha instalado en una
tienda PrestaShop real.

1. Crea la conexión: `POST /api/v1/dte/stores/` con `{"platform": "custom", "shop_domain": "tutienda.cl", "signing_secret": "una-clave-larga-tuya"}`.
2. Comprime la carpeta `sharkpos`, súbela en Módulos y pega `webhook_url` y la clave.
3. Los primeros pedidos quedan retenidos en SharkPOS para que los revises. Después activa `auto_emit` y `auto_credit_notes`.

4. En el cron de tu hosting llama cada 5 minutos a la dirección que muestra el módulo.

Si SharkPOS no responde, el pedido queda guardado en la tienda y lo reintenta el cron. Pruebas:
`php prestashop/pruebas/probar.php`.
