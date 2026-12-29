<?php
if (!defined('_PS_VERSION_')) {
    exit;
}

/** Reintenta los pedidos que no se pudieron enviar a SharkPOS. Lo llama el cron del hosting, con el token del módulo. */
class SharkPosCronModuleFrontController extends ModuleFrontController
{
    public function initContent()
    {
        if (!hash_equals($this->module->tokenCron(), (string) Tools::getValue('token'))) {
            header('HTTP/1.1 403 Forbidden');
            exit;
        }
        $this->module->enviarPendientes(50);
        exit('ok');
    }
}
