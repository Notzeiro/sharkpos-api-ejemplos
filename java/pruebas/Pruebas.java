import cl.sharkpos.*;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.ConcurrentLinkedQueue;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** Uso: ver README. Servidor simulado local; no usa la red. */
public class Pruebas {
    static int fallos;
    static void ok(boolean c, String n) { System.out.println((c ? "OK    " : "FALLA ") + n); if (!c) fallos++; }

    public static void main(String[] a) throws Exception {
        Queue<Object[]> respuestas = new ConcurrentLinkedQueue<>();
        List<String> vistas = Collections.synchronizedList(new ArrayList<>());
        HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        s.createContext("/", x -> {
            String cuerpo = new String(x.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            vistas.add(x.getRequestMethod() + " " + x.getRequestURI() + " " + x.getRequestHeaders().getFirst("Idempotency-Key") + " " + cuerpo);
            Object[] r = respuestas.poll();
            byte[] b = ((String) r[1]).getBytes(StandardCharsets.UTF_8);
            x.sendResponseHeaders((int) r[0], b.length); x.getResponseBody().write(b); x.close();
        });
        s.start();
        SharkPosClient c = new SharkPosClient("llave", "http://127.0.0.1:" + s.getAddress().getPort() + "/", 2, 1);
        try {
            respuestas.add(new Object[]{503, "{}"}); respuestas.add(new Object[]{201, "{\"folio\":7}"});
            ok(c.emitirBoleta("{\"item_name\":\"Ñandú\"}", "venta-0001").contains("7"), "reintenta un 503");
            ok(vistas.size() == 2 && vistas.get(0).equals(vistas.get(1)) && vistas.get(0).equals("POST /api/v1/dte/boleta/emit/ venta-0001 {\"item_name\":\"Ñandú\"}"), "misma clave y mismo cuerpo");
            vistas.clear(); respuestas.add(new Object[]{400, "{\"code\":\"INVALID_REQUEST\"}"});
            try { c.emitirFactura("{}", null); ok(false, "400"); } catch (SharkPosException e) { ok(e.estado() == 400 && e.cuerpo().contains("INVALID") && vistas.size() == 1, "un 400 no se repite"); }
            vistas.clear(); respuestas.add(new Object[]{500, ""});
            try { c.solicitar("POST", "webhooks/", Map.of(), "{}", null); ok(false, "500"); } catch (SharkPosException e) { ok(vistas.size() == 1, "un POST sin clave no se repite"); }
            vistas.clear(); respuestas.add(new Object[]{200, "{}"});
            c.documento("../account"); ok(vistas.get(0).startsWith("GET /api/v1/dte/documents/..%2Faccount/"), "un id no cambia la ruta");
        } finally { s.stop(0); }
        try { c.documento("x"); ok(false, "sin red"); } catch (SharkPosException e) { ok(e.estado() == 0, "sin red avisa"); }
        String hora = String.valueOf(System.currentTimeMillis() / 1000);
        Mac m = Mac.getInstance("HmacSHA256"); m.init(new SecretKeySpec("0123456789abcdef".getBytes(), "HmacSHA256"));
        String firma = "v1," + Base64.getEncoder().encodeToString(m.doFinal(("m1." + hora + ".{}").getBytes()));
        String secreto = "whsec_" + Base64.getEncoder().encodeToString("0123456789abcdef".getBytes());
        ok(SharkPosWebhook.valido(secreto, "m1", hora, "v1,x " + firma, "{}"), "webhook válido");
        ok(!SharkPosWebhook.valido(secreto, "m1", hora, firma, "{ }") && !SharkPosWebhook.valido(secreto, "m1", "1", firma, "{}") && !SharkPosWebhook.valido(secreto, null, hora, null, "{}"), "webhook alterado, viejo o incompleto");
        System.exit(fallos);
    }
}
