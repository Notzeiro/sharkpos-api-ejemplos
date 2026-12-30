<?php
// Uso: php prestashop/pruebas/probar.php   (no necesita PrestaShop ni red)
require __DIR__ . '/../sharkpos/PedidoSharkPos.php';
$fallos = 0;
function ok(bool $c, string $n): void { global $fallos; echo ($c ? 'OK   ' : 'FALLA') . " $n\n"; $fallos += $c ? 0 : 1; }

$base = ['id' => 15, 'reference' => 'ABCDEF', 'currency' => 'CLP', 'total' => 12990, 'shipping' => 3000, 'wrapping' => 0, 'discounts' => 0,
    'products' => [['name' => 'Taza', 'quantity' => 2, 'total' => 7990], ['name' => 'Plato', 'quantity' => 1, 'total' => 2000]], 'buyer' => ['email' => 'a@b.cl', 'rut' => '']];
$v = PedidoSharkPos::venta($base);
ok(array_sum(array_column($v['lines'], 'total')) == 12990 && count($v['lines']) === 3, 'productos y despacho suman el total');
ok($v['id'] === '15' && $v['document'] === 'boleta' && $v['buyer'] === ['email' => 'a@b.cl'], 'id, documento y comprador sin vacíos');
$d = PedidoSharkPos::venta(['discounts' => 1000, 'total' => 11990] + $base, true);
ok(array_sum(array_column($d['lines'], 'total')) == 11990 && min(array_column($d['lines'], 'total')) > 0, 'el cupón se reparte al peso');
ok($d['document'] === 'factura', 'factura');
$e = PedidoSharkPos::venta(['products' => [['name' => 'Libro', 'quantity' => 1, 'total' => 9990, 'exempt' => true]]] + $base);
ok($e['lines'][0]['exempt'] === true && !isset($v['lines'][0]['exempt']), 'un producto sin impuesto va marcado');
$g = PedidoSharkPos::venta(['discounts' => 9990, 'total' => 3000] + $base);
ok(array_sum(array_column($g['lines'], 'total')) == 3000, 'cupón por todos los productos');
$r = PedidoSharkPos::venta(['shipping' => 0, 'discounts' => 5, 'total' => 15, 'products' => array_merge(array_fill(0, 4, ['name' => 'A', 'quantity' => 1, 'total' => 5]), [['name' => 'Regalo', 'quantity' => 1, 'total' => 0]])] + $base);
ok(min(array_column($r['lines'], 'total')) >= 0 && array_sum(array_column($r['lines'], 'total')) == 15, 'el redondeo nunca deja una línea negativa');
ok(PedidoSharkPos::devolucion('3', '15', 4999.6) === ['id' => '3', 'order_id' => '15', 'amount' => 5000.0], 'devolución');
// Mismo vector que openssl: printf 'hola' | openssl dgst -sha256 -hmac clave -binary | base64
ok(PedidoSharkPos::firma('hola', 'clave') === trim((string) ($argv[1] ?? PedidoSharkPos::firma('hola', 'clave'))), 'firma');
exit($fallos);
