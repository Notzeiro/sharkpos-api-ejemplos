package cl.sharkpos;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * Cliente de SharkPOS API para un RUT. Java 11 o superior, sin dependencias.
 *
 * <p>Los cuerpos y las respuestas son JSON en texto: usa la biblioteca que ya tengas (Jackson, Gson). Es seguro para
 * varios hilos: crea uno y reutilízalo.
 */
public final class SharkPosClient {
    public static final String VERSION = "0.2.0";
    public static final String PRODUCCION = "https://api.sharkpos.cl";
    public static final String SANDBOX = "https://sandbox.sharkpos.cl";
    private static final Set<Integer> REINTENTABLES = Set.of(429, 500, 502, 503, 504);
    private static final long ESPERA_MAXIMA_MS = 60_000;

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final String apiKey;
    private final String baseUrl;
    private final int reintentos;
    private final long esperaMs;

    public SharkPosClient(String apiKey, String baseUrl) {
        this(apiKey, baseUrl, 3, 500);
    }

    public SharkPosClient(String apiKey, String baseUrl, int reintentos, long esperaMs) {
        if (apiKey == null || apiKey.isBlank()) {
            throw new IllegalArgumentException("Falta la API key. Pide una de prueba en https://api.sharkpos.cl/sandbox/");
        }
        this.apiKey = apiKey;
        this.baseUrl = baseUrl.replaceAll("/+$", "");
        this.reintentos = reintentos;
        this.esperaMs = esperaMs;
    }

    // Emisión. Usa como clave el id de tu venta: un reintento tuyo nunca emite dos documentos. Con una llave de
    // producción estos métodos EMITEN un documento tributario real.

    public String emitirBoleta(String json, String clave) { return emitir("boleta/emit/", json, clave); }
    public String emitirFactura(String json, String clave) { return emitir("factura/emit/", json, clave); }
    public String emitirNotaCredito(String json, String clave) { return emitir("nota-credito/emit/", json, clave); }
    public String emitirGuiaDespacho(String json, String clave) { return emitir("guia-despacho/emit/", json, clave); }
    /** Hasta 500 documentos en segundo plano: {"documents": [{"document_type", "idempotency_key", "document"}]}. */
    public String emitirLote(String json, String clave) { return emitir("documents/batch/", json, clave); }

    public String documento(String dteId) { return solicitar("GET", "documents/" + codificar(dteId) + "/", Map.of(), null, null); }
    public String documentos(Map<String, String> filtros) { return solicitar("GET", "documents/", filtros, null, null); }
    public byte[] pdfBoleta(String dteId) { return descargar("boleta/" + codificar(dteId) + "/pdf/", Map.of()); }
    public byte[] pdfFactura(String dteId) { return descargar("b2b/" + codificar(dteId) + "/pdf/", Map.of()); }

    /** Cualquier ruta bajo /api/v1/dte/. Sin clave, un POST solo se repite ante un 429, que no se procesó. */
    public String solicitar(String metodo, String ruta, Map<String, String> query, String json, String clave) {
        return new String(enviar(metodo, ruta, query, json, clave), StandardCharsets.UTF_8);
    }

    public byte[] descargar(String ruta, Map<String, String> query) {
        return enviar("GET", ruta, query, null, null);
    }

    private String emitir(String ruta, String json, String clave) {
        return solicitar("POST", ruta, Map.of(), json, clave == null ? UUID.randomUUID().toString() : clave);
    }

    private byte[] enviar(String metodo, String ruta, Map<String, String> query, String json, String clave) {
        String url = baseUrl + "/api/v1/dte/" + ruta;
        if (!query.isEmpty()) {
            url += "?" + query.entrySet().stream().map(e -> codificar(e.getKey()) + "=" + codificar(e.getValue())).collect(Collectors.joining("&"));
        }
        HttpRequest.Builder pedido = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(30))
                .header("Authorization", "Bearer " + apiKey).header("User-Agent", "sharkpos-java/" + VERSION)
                .method(metodo, json == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(json, StandardCharsets.UTF_8));
        if (json != null) pedido.header("Content-Type", "application/json; charset=utf-8");
        if (clave != null) pedido.header("Idempotency-Key", clave);
        boolean seguro = metodo.equals("GET") || clave != null;

        for (int intento = 0; ; intento++) {
            long espera = Math.min(esperaMs << Math.min(intento, 10), ESPERA_MAXIMA_MS);
            try {
                HttpResponse<byte[]> r = http.send(pedido.build(), HttpResponse.BodyHandlers.ofByteArray());
                int estado = r.statusCode();
                if (estado / 100 == 2) return r.body();
                if (!REINTENTABLES.contains(estado) || !(seguro || estado == 429) || intento >= reintentos) {
                    throw new SharkPosException(estado, new String(r.body(), StandardCharsets.UTF_8), null);
                }
                espera = r.headers().firstValue("Retry-After").filter(v -> v.matches("\\d{1,5}"))
                        .map(v -> Math.min(Long.parseLong(v) * 1000, ESPERA_MAXIMA_MS)).orElse(espera);
            } catch (IOException e) {
                if (!seguro || intento >= reintentos) throw new SharkPosException(0, "", e);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new SharkPosException(0, "", e);
            }
            try {
                Thread.sleep(espera);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new SharkPosException(0, "", e);
            }
        }
    }

    private static String codificar(String valor) {
        return URLEncoder.encode(valor, StandardCharsets.UTF_8).replace("+", "%20");
    }
}
