<?php
/**
 * Un pedido de PrestaShop en el formato de «tienda propia» de SharkPOS API, y su envío firmado.
 * Sin dependencias de PrestaShop, para poder probarlo solo.
 */
final class PedidoSharkPos
{
    /**
     * @param array $pedido id, reference, currency, total, products[] (name, quantity, total), shipping, wrapping,
     *                      discounts y buyer (email, rut, name, giro, direccion, comuna), en pesos con impuestos
     */
    public static function venta(array $pedido, bool $factura = false): array
    {
        $lineas = [];
        foreach ($pedido['products'] as $producto) {
            $lineas[] = ['name' => $producto['name'], 'quantity' => (int) $producto['quantity'], 'total' => (float) $producto['total']]
                + (empty($producto['exempt']) ? [] : ['exempt' => true]);
        }
        $productos = array_sum(array_column($lineas, 'total'));
        // Los cupones de PrestaShop bajan el pedido entero: se reparten entre los productos según su valor.
        $descuento = min((float) $pedido['discounts'], $productos);
        if ($descuento > 0) {
            $partes = array_map(fn($linea) => floor($descuento * $linea['total'] / $productos), $lineas);
            // Los pesos que sobran del redondeo van a la línea mayor, que es la que siempre los aguanta.
            $mayor = array_search(max(array_column($lineas, 'total')), array_column($lineas, 'total'), true);
            $partes[$mayor] += $descuento - array_sum($partes);
            foreach ($partes as $i => $parte) {
                $lineas[$i]['total'] = round($lineas[$i]['total'] - $parte, 2);
            }
        }
        foreach (['shipping' => 'Despacho', 'wrapping' => 'Envoltorio'] as $campo => $nombre) {
            if ((float) $pedido[$campo] > 0) {
                $lineas[] = ['name' => $nombre, 'quantity' => 1, 'total' => (float) $pedido[$campo]];
            }
        }
        return [
            'id' => (string) $pedido['id'], 'number' => (string) $pedido['reference'], 'currency' => $pedido['currency'],
            'total' => (float) $pedido['total'], 'lines' => $lineas, 'document' => $factura ? 'factura' : 'boleta',
            'buyer' => array_filter($pedido['buyer'] ?? [], 'strlen'),
        ];
    }

    public static function devolucion(string $id, string $pedido, float $monto): array
    {
        return ['id' => $id, 'order_id' => $pedido, 'amount' => round($monto)];
    }

    /** base64(HMAC-SHA256(clave, cuerpo)), sobre los mismos bytes que se envían. */
    public static function firma(string $cuerpo, string $clave): string
    {
        return base64_encode(hash_hmac('sha256', $cuerpo, $clave, true));
    }

    /** true si SharkPOS lo recibió (o ya lo tenía); false si hay que reintentar. Un rechazo definitivo lanza excepción. */
    public static function enviar(string $url, string $clave, string $evento, string $cuerpo): bool
    {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_POST => true, CURLOPT_POSTFIELDS => $cuerpo, CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 2, CURLOPT_TIMEOUT => 5,
            CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'X-SharkPOS-Event: ' . $evento, 'X-SharkPOS-Signature: ' . self::firma($cuerpo, $clave)],
        ]);
        $respuesta = curl_exec($ch);
        $estado = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        if ($estado >= 200 && $estado < 300) {
            return true;
        }
        if ($estado >= 400 && $estado < 500 && $estado !== 429) {
            $datos = json_decode((string) $respuesta, true);
            throw new RuntimeException(($datos['message'] ?? 'SharkPOS rechazó el pedido') . " (HTTP $estado)");
        }
        return false;
    }
}
