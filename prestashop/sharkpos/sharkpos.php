<?php
/**
 * SharkPOS para PrestaShop: cada pedido pagado sale con su boleta o factura del SII, y cada devolución con su nota de
 * crédito. La conexión se crea en SharkPOS (plataforma «custom») y aquí se pegan su dirección y su clave.
 */
if (!defined('_PS_VERSION_')) {
    exit;
}

require_once __DIR__ . '/PedidoSharkPos.php';

class SharkPos extends Module
{
    const URL = 'SHARKPOS_WEBHOOK_URL';
    const CLAVE = 'SHARKPOS_SIGNING_SECRET';
    const FACTURA = 'SHARKPOS_FACTURA';

    private $programado = false;

    public function __construct()
    {
        $this->name = 'sharkpos';
        $this->tab = 'billing_invoicing';
        $this->version = '0.1.0';
        $this->author = 'ZEIRO SpA';
        $this->need_instance = 0;
        $this->ps_versions_compliancy = ['min' => '1.7.6.0', 'max' => '9.99.99'];
        $this->bootstrap = true;
        parent::__construct();
        $this->displayName = 'SharkPOS: boleta y factura electrónica SII';
        $this->description = 'Emite ante el SII la boleta o factura de cada pedido pagado.';
        $this->confirmUninstall = '¿Quitar SharkPOS? Los pedidos nuevos dejarán de emitir boleta.';
    }

    public function install()
    {
        return parent::install() && $this->registerHook('actionPaymentConfirmation') && $this->registerHook('actionOrderSlipAdd')
            && Db::getInstance()->execute('CREATE TABLE IF NOT EXISTS `' . _DB_PREFIX_ . 'sharkpos_envio` (
                `id_envio` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, `evento` VARCHAR(20) NOT NULL, `cuerpo` MEDIUMTEXT NOT NULL,
                `intentos` INT UNSIGNED NOT NULL DEFAULT 0, `error` VARCHAR(255) NOT NULL DEFAULT \'\', `creado` DATETIME NOT NULL
            ) ENGINE=' . _MYSQL_ENGINE_ . ' DEFAULT CHARSET=utf8mb4');
    }

    public function uninstall()
    {
        foreach ([self::URL, self::CLAVE, self::FACTURA] as $clave) {
            Configuration::deleteByName($clave);
        }
        return Db::getInstance()->execute('DROP TABLE IF EXISTS `' . _DB_PREFIX_ . 'sharkpos_envio`') && parent::uninstall();
    }

    // -------------------------------------------------------------- Pedidos

    public function hookActionPaymentConfirmation($params)
    {
        $order = new Order((int) $params['id_order']);
        if (Validate::isLoadedObject($order)) {
            $this->guardar('order.paid', PedidoSharkPos::venta($this->datos($order), $this->pideFactura($order)));
        }
    }

    public function hookActionOrderSlipAdd($params)
    {
        $order = $params['order'];
        $id = (int) Db::getInstance()->getValue(
            'SELECT MAX(id_order_slip) FROM `' . _DB_PREFIX_ . 'order_slip` WHERE id_order = ' . (int) $order->id
        );
        $slip = new OrderSlip($id);
        if (Validate::isLoadedObject($slip)) {
            $monto = (float) $slip->total_products_tax_incl + (float) $slip->total_shipping_tax_incl;
            $this->guardar('order.refunded', PedidoSharkPos::devolucion((string) $id, (string) $order->id, $monto));
        }
    }

    private function datos(Order $order): array
    {
        $productos = [];
        foreach ($order->getProducts() as $producto) {
            // Sin impuesto en la tienda: SharkPOS lo deja en revisión hasta que confirmes que es exento de verdad.
            $productos[] = [
                'name' => $producto['product_name'], 'quantity' => $producto['product_quantity'], 'total' => $producto['total_price_tax_incl'],
                'exempt' => (float) $producto['total_price_tax_incl'] === (float) $producto['total_price_tax_excl'],
            ];
        }
        $direccion = new Address((int) $order->id_address_invoice);
        $cliente = new Customer((int) $order->id_customer);
        return [
            'id' => $order->id, 'reference' => $order->reference, 'currency' => (new Currency((int) $order->id_currency))->iso_code,
            'total' => $order->total_paid_tax_incl, 'products' => $productos, 'shipping' => $order->total_shipping_tax_incl,
            'wrapping' => $order->total_wrapping_tax_incl, 'discounts' => $order->total_discounts_tax_incl,
            'buyer' => [
                'email' => (string) $cliente->email, 'rut' => (string) ($direccion->dni ?: $direccion->vat_number), 'name' => (string) $direccion->company,
                'giro' => (string) $direccion->other, 'direccion' => (string) $direccion->address1, 'comuna' => (string) $direccion->city,
            ],
        ];
    }

    private function pideFactura(Order $order): bool
    {
        $direccion = new Address((int) $order->id_address_invoice);
        return Configuration::get(self::FACTURA) && trim((string) $direccion->company) !== '' && trim((string) ($direccion->dni ?: $direccion->vat_number)) !== '';
    }

    // ---------------------------------------------------------------- Envío

    /** Se guarda y se envía cuando la página ya se entregó: el comprador no espera. Lo que falle lo toma la tarea (cron). */
    private function guardar(string $evento, array $datos): void
    {
        $cuerpo = json_encode($datos, JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION);
        Db::getInstance()->insert('sharkpos_envio', ['evento' => pSQL($evento), 'cuerpo' => pSQL($cuerpo, true), 'creado' => date('Y-m-d H:i:s')]);
        if (!$this->programado) {
            $this->programado = true;
            register_shutdown_function(function () {
                if (function_exists('fastcgi_finish_request')) {
                    fastcgi_finish_request();
                }
                $this->enviarPendientes(2);
            });
        }
    }

    /** La dirección que se llama cada pocos minutos desde el cron del hosting. */
    public function tokenCron(): string
    {
        return hash_hmac('sha256', 'sharkpos-cron', _COOKIE_KEY_);
    }

    public function enviarPendientes(int $cuantos): void
    {
        $url = (string) Configuration::get(self::URL);
        $clave = (string) Configuration::get(self::CLAVE);
        if ($url === '' || $clave === '') {
            return;
        }
        $db = Db::getInstance();
        foreach ($db->executeS('SELECT * FROM `' . _DB_PREFIX_ . 'sharkpos_envio` WHERE error = \'\' ORDER BY intentos, id_envio LIMIT ' . $cuantos) ?: [] as $envio) {
            $donde = 'id_envio = ' . (int) $envio['id_envio'];
            try {
                if (!PedidoSharkPos::enviar($url, $clave, $envio['evento'], $envio['cuerpo'])) {
                    $db->update('sharkpos_envio', ['intentos' => (int) $envio['intentos'] + 1], $donde);
                    return; // no respondió: la próxima vez parten los que se han intentado menos
                }
                $db->delete('sharkpos_envio', $donde);
            } catch (RuntimeException $e) {
                $db->update('sharkpos_envio', ['error' => pSQL(Tools::substr($e->getMessage(), 0, 255))], $donde);
            }
        }
    }

    // -------------------------------------------------------- Configuración

    public function getContent()
    {
        $salida = '';
        if (Tools::isSubmit('submitSharkpos')) {
            $url = trim((string) Tools::getValue(self::URL));
            $clave = trim((string) Tools::getValue(self::CLAVE));
            if (!preg_match('#^https://(api|sandbox)\.sharkpos\.cl/api/v1/dte/stores/[0-9a-f-]{36}/custom/$#', $url)) {
                $salida .= $this->displayError('Pega la dirección completa (webhook_url) que te dio SharkPOS.');
            } elseif ($clave !== '' && strlen($clave) < 16) {
                $salida .= $this->displayError('La clave debe tener al menos 16 caracteres.');
            } else {
                Configuration::updateValue(self::URL, $url);
                Configuration::updateValue(self::FACTURA, (int) Tools::getValue(self::FACTURA));
                if ($clave !== '') {
                    Configuration::updateValue(self::CLAVE, $clave);
                }
                $salida .= $this->displayConfirmation('Guardado.');
            }
        }
        if (Tools::isSubmit('reintentarSharkpos')) {
            Db::getInstance()->update('sharkpos_envio', ['error' => ''], '1');
        }
        $this->enviarPendientes(20);
        $cron = $this->context->link->getModuleLink($this->name, 'cron', ['token' => $this->tokenCron()], true);
        return $salida . $this->pendientes() . $this->formulario()
            . '<div class="alert alert-info">Llama a esta dirección cada 5 minutos desde el cron de tu hosting, para reintentar lo que no se pudo enviar:<br><code>'
            . Tools::safeOutput($cron) . '</code></div>';
    }

    private function pendientes(): string
    {
        $fila = Db::getInstance()->getRow('SELECT COUNT(*) AS total, MAX(error) AS error FROM `' . _DB_PREFIX_ . 'sharkpos_envio`');
        if (empty($fila['total'])) {
            return '';
        }
        return $this->displayWarning((int) $fila['total'] . ' pedidos sin enviar a SharkPOS. ' . Tools::safeOutput((string) $fila['error']))
            . '<form method="post"><button class="btn btn-default" name="reintentarSharkpos" value="1">Reintentar</button></form>';
    }

    private function formulario(): string
    {
        $form = new HelperForm();
        $form->module = $this;
        $form->name_controller = $this->name;
        $form->token = Tools::getAdminTokenLite('AdminModules');
        $form->currentIndex = AdminController::$currentIndex . '&configure=' . $this->name;
        $form->submit_action = 'submitSharkpos';
        // La clave guardada no se vuelve a mostrar.
        $form->fields_value = [self::URL => Configuration::get(self::URL), self::CLAVE => '', self::FACTURA => (int) Configuration::get(self::FACTURA)];
        return $form->generateForm([['form' => [
            'legend' => ['title' => 'Conexión con SharkPOS'],
            'input' => [
                ['type' => 'text', 'label' => 'Dirección (webhook_url)', 'name' => self::URL, 'required' => true],
                ['type' => 'password', 'label' => 'Clave de firma (signing_secret)', 'name' => self::CLAVE, 'desc' => 'Déjala vacía para conservar la actual.'],
                ['type' => 'switch', 'label' => 'Factura si hay empresa y RUT', 'name' => self::FACTURA, 'is_bool' => true,
                    'desc' => 'Usa la empresa, el RUT (DNI o NIF) y, como giro, el campo «Otro» de la dirección de facturación.',
                    'values' => [['id' => 'si', 'value' => 1, 'label' => 'Sí'], ['id' => 'no', 'value' => 0, 'label' => 'No']]],
            ],
            'submit' => ['title' => 'Guardar'],
        ]]]);
    }
}
