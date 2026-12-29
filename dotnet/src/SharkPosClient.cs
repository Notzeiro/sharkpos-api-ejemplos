using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;

namespace SharkPos
{
    /// <summary>Error de la API: <see cref="Code"/> es estable y <see cref="Solution"/> dice qué hacer.</summary>
    public sealed class SharkPosException : Exception
    {
        public SharkPosException(string message, string code, int status = 0, string? solution = null, JsonObject? body = null, Exception? inner = null)
            : base(message, inner) { Code = code; Status = status; Solution = solution; Body = body; }

        public string Code { get; }
        /// <summary>Estado HTTP, o 0 si no hubo respuesta.</summary>
        public int Status { get; }
        public string? Solution { get; }
        public JsonObject? Body { get; }
    }

    public sealed class SharkPosOptions
    {
        /// <summary>Por defecto, la variable de entorno SHARKPOS_API_KEY.</summary>
        public string? ApiKey { get; set; }
        /// <summary>Usa sandbox.sharkpos.cl: no transmite al SII.</summary>
        public bool Sandbox { get; set; }
        public string? BaseUrl { get; set; }
        /// <summary>Reintentos ante 429, 5xx o falla de red.</summary>
        public int MaxRetries { get; set; } = 3;
        public TimeSpan Backoff { get; set; } = TimeSpan.FromMilliseconds(500);
        public TimeSpan Timeout { get; set; } = TimeSpan.FromSeconds(30);
    }

    /// <summary>
    /// Cliente de SharkPOS API para un RUT. Los cuerpos son cualquier objeto serializable con los nombres de la
    /// documentación (https://api.sharkpos.cl/docs): <c>new { amount_total = 1990, item_name = "Café" }</c>.
    /// Es seguro para varios hilos: crea uno y reutilízalo.
    /// </summary>
    public sealed class SharkPosClient : IDisposable
    {
        public const string Version = "0.2.0";
        private static readonly int[] Retriable = { 429, 500, 502, 503, 504 };
        private static readonly TimeSpan MaxWait = TimeSpan.FromSeconds(60);
        private static readonly JsonSerializerOptions Json = new JsonSerializerOptions { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

        private readonly HttpClient _http;
        private readonly bool _ownsHttp;
        private readonly string _apiKey, _baseUrl;
        private readonly SharkPosOptions _options;

        /// <param name="options">Opciones; sin ellas usa SHARKPOS_API_KEY contra producción.</param>
        /// <param name="http">Un HttpClient tuyo (IHttpClientFactory). No se modifica ni se cierra.</param>
        public SharkPosClient(SharkPosOptions? options = null, HttpClient? http = null)
        {
            _options = options ?? new SharkPosOptions();
            _apiKey = _options.ApiKey ?? Environment.GetEnvironmentVariable("SHARKPOS_API_KEY") ?? "";
            if (_apiKey.Length == 0)
                throw new SharkPosException("Falta la API key: pásala en ApiKey o define SHARKPOS_API_KEY.", "API_KEY_MISSING",
                    solution: "Pide una llave de prueba en https://api.sharkpos.cl/sandbox/");
            _baseUrl = (_options.BaseUrl ?? (_options.Sandbox ? "https://sandbox.sharkpos.cl" : "https://api.sharkpos.cl")).TrimEnd('/');
            _ownsHttp = http == null;
            _http = http ?? new HttpClient { Timeout = System.Threading.Timeout.InfiniteTimeSpan };
        }

        // ------------------------------------------------------------ Emisión
        // Usa como idempotencyKey el id de tu venta: un reintento tuyo nunca emite dos documentos. Sin ella se
        // genera una por llamada. Con una llave de producción estos métodos EMITEN un documento tributario real.

        /// <summary>Boleta afecta (39) o exenta (41).</summary>
        public Task<JsonObject> EmitBoletaAsync(object body, string? idempotencyKey = null, CancellationToken ct = default) => Emit("boleta/emit/", body, idempotencyKey, ct);
        public Task<JsonObject> EmitFacturaAsync(object body, string? idempotencyKey = null, CancellationToken ct = default) => Emit("factura/emit/", body, idempotencyKey, ct);
        public Task<JsonObject> EmitFacturaExentaAsync(object body, string? idempotencyKey = null, CancellationToken ct = default) => Emit("factura-exenta/emit/", body, idempotencyKey, ct);
        public Task<JsonObject> EmitNotaCreditoAsync(object body, string? idempotencyKey = null, CancellationToken ct = default) => Emit("nota-credito/emit/", body, idempotencyKey, ct);
        public Task<JsonObject> EmitNotaDebitoAsync(object body, string? idempotencyKey = null, CancellationToken ct = default) => Emit("nota-debito/emit/", body, idempotencyKey, ct);
        public Task<JsonObject> EmitGuiaDespachoAsync(object body, string? idempotencyKey = null, CancellationToken ct = default) => Emit("guia-despacho/emit/", body, idempotencyKey, ct);
        public Task<JsonObject> EmitFacturaCompraAsync(object body, string? idempotencyKey = null, CancellationToken ct = default) => Emit("factura-compra/emit/", body, idempotencyKey, ct);
        /// <summary>Hasta 500 documentos en segundo plano: cada uno con document_type, idempotency_key y document.</summary>
        public Task<JsonObject> EmitBatchAsync(IEnumerable<object> documents, string? idempotencyKey = null, CancellationToken ct = default) => Emit("documents/batch/", new { documents }, idempotencyKey, ct);
        public Task<JsonObject> GetBatchAsync(string batchId, string? status = null, int? page = null, CancellationToken ct = default) =>
            RequestAsync(HttpMethod.Get, $"documents/batch/{Id(batchId)}/", Query(("status", status), ("page", page)), ct: ct);

        // ---------------------------------------------------------- Documentos

        public Task<JsonObject> GetDocumentAsync(string dteId, CancellationToken ct = default) => RequestAsync(HttpMethod.Get, $"documents/{Id(dteId)}/", ct: ct);
        public Task<JsonObject> ListDocumentsAsync(IDictionary<string, string?>? filters = null, CancellationToken ct = default) => RequestAsync(HttpMethod.Get, "documents/", filters, ct: ct);
        /// <summary>PDF térmico de una boleta (58 u 80 mm).</summary>
        public Task<byte[]> GetBoletaPdfAsync(string dteId, int paperWidth = 80, CancellationToken ct = default) => DownloadAsync($"boleta/{Id(dteId)}/pdf/", Query(("paper_width", paperWidth)), ct);
        /// <summary>PDF carta de factura, nota o guía.</summary>
        public Task<byte[]> GetB2bPdfAsync(string dteId, CancellationToken ct = default) => DownloadAsync($"b2b/{Id(dteId)}/pdf/", null, ct);
        /// <summary>XML firmado, en ISO-8859-1.</summary>
        public Task<byte[]> GetXmlAsync(string dteId, CancellationToken ct = default) => DownloadAsync($"documents/{Id(dteId)}/xml/", null, ct);

        // --------------------------------------------------- Banco y contadores

        /// <summary>Cruza movimientos del banco con tus facturas. No guarda nada ni se conecta a tu banco.</summary>
        public Task<JsonObject> ReconcileBankAsync(IEnumerable<object> movements, bool includePurchases = false, CancellationToken ct = default) =>
            RequestAsync(HttpMethod.Post, "bank/reconcile/", body: new { movements, include_purchases = includePurchases }, retry: true, ct: ct);
        /// <summary>Asientos contables del mes como archivo ("xlsx" o "csv"). accounts: customers, sales, vat_debit...</summary>
        public Task<byte[]> ExportAccountingEntriesAsync(string period, IDictionary<string, string>? accounts = null, string format = "xlsx", CancellationToken ct = default)
        {
            var query = Query(("period", period), ("format", format));
            foreach (var account in accounts ?? new Dictionary<string, string>()) query["account." + account.Key] = account.Value;
            return DownloadAsync("accounting/entries/", query, ct);
        }

        // ------------------------------------------------------------- Genérico

        /// <summary>Cualquier ruta bajo /api/v1/dte/. Un POST solo se reintenta con clave o con retry.</summary>
        public async Task<JsonObject> RequestAsync(HttpMethod method, string path, IDictionary<string, string?>? query = null, object? body = null,
            string? idempotencyKey = null, bool retry = false, CancellationToken ct = default)
        {
            var bytes = await SendAsync(method, path, query, body, idempotencyKey, retry, ct).ConfigureAwait(false);
            if (bytes.Length == 0) return new JsonObject();
            return Parse(bytes) ?? throw new SharkPosException("La respuesta de la API no es un JSON válido.", "INVALID_RESPONSE");
        }

        public Task<byte[]> DownloadAsync(string path, IDictionary<string, string?>? query = null, CancellationToken ct = default) =>
            SendAsync(HttpMethod.Get, path, query, null, null, false, ct);

        private Task<JsonObject> Emit(string path, object body, string? key, CancellationToken ct) =>
            RequestAsync(HttpMethod.Post, path, body: body, idempotencyKey: key ?? Guid.NewGuid().ToString(), ct: ct);

        private async Task<byte[]> SendAsync(HttpMethod method, string path, IDictionary<string, string?>? query, object? body, string? key, bool retry, CancellationToken ct)
        {
            var url = $"{_baseUrl}/api/v1/dte/{path}";
            var pairs = (query ?? new Dictionary<string, string?>()).Where(p => p.Value != null).Select(p => $"{Uri.EscapeDataString(p.Key)}={Uri.EscapeDataString(p.Value!)}").ToList();
            if (pairs.Count > 0) url += "?" + string.Join("&", pairs);
            var payload = body == null ? null : JsonSerializer.SerializeToUtf8Bytes(body, Json);
            var safe = method == HttpMethod.Get || key != null || retry;

            for (var attempt = 0; ; attempt++)
            {
                TimeSpan? retryAfter = null;
                using (var request = new HttpRequestMessage(method, url))
                using (var limit = CancellationTokenSource.CreateLinkedTokenSource(ct))
                {
                    limit.CancelAfter(_options.Timeout);
                    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _apiKey);
                    request.Headers.TryAddWithoutValidation("User-Agent", "sharkpos-dotnet/" + Version);
                    if (key != null) request.Headers.TryAddWithoutValidation("Idempotency-Key", key);
                    if (payload != null)
                    {
                        request.Content = new ByteArrayContent(payload);
                        request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json") { CharSet = "utf-8" };
                    }
                    try
                    {
                        using var response = await _http.SendAsync(request, limit.Token).ConfigureAwait(false);
                        var bytes = await response.Content.ReadAsByteArrayAsync().ConfigureAwait(false);
                        if (response.IsSuccessStatusCode) return bytes;
                        var status = (int)response.StatusCode;
                        retryAfter = response.Headers.RetryAfter?.Delta;
                        // Un 429 no se procesó: siempre se puede repetir.
                        if (!Retriable.Contains(status) || !(safe || status == 429) || attempt >= _options.MaxRetries)
                        {
                            var error = Parse(bytes);
                            throw new SharkPosException(Text(error, "message") ?? $"La API respondió HTTP {status}.", Text(error, "code") ?? $"HTTP_{status}",
                                status, Text(error, "solution"), error);
                        }
                    }
                    catch (Exception e) when ((e is HttpRequestException || e is OperationCanceledException) && !ct.IsCancellationRequested)
                    {
                        if (!safe || attempt >= _options.MaxRetries)
                            throw new SharkPosException("No se pudo conectar con SharkPOS API.", "CONNECTION_FAILED",
                                solution: "Reintenta con la misma idempotencyKey: no se emite dos veces.", inner: e);
                    }
                }
                var wait = retryAfter ?? TimeSpan.FromMilliseconds(_options.Backoff.TotalMilliseconds * Math.Pow(2, attempt));
                await Task.Delay(wait > MaxWait ? MaxWait : wait, ct).ConfigureAwait(false);
            }
        }

        private static Dictionary<string, string?> Query(params (string Name, object? Value)[] values) =>
            values.ToDictionary(v => v.Name, v => v.Value == null ? null : Convert.ToString(v.Value, CultureInfo.InvariantCulture));

        private static string Id(string value) => Uri.EscapeDataString(value ?? throw new ArgumentNullException(nameof(value)));

        private static JsonObject? Parse(byte[] bytes)
        {
            try { return JsonNode.Parse(bytes) as JsonObject; }
            catch (JsonException) { return null; }
        }

        private static string? Text(JsonObject? json, string name) => json?[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

        public void Dispose() { if (_ownsHttp) _http.Dispose(); }
    }

    /// <summary>Comprueba la firma de los webhooks (Standard Webhooks).</summary>
    public static class SharkPosWebhook
    {
        /// <param name="body">El cuerpo tal como llegó, sin volver a serializarlo.</param>
        /// <param name="tolerance">Antigüedad máxima del aviso; por defecto 5 minutos.</param>
        public static bool Verify(string secret, string id, string timestamp, string signature, string body, TimeSpan? tolerance = null)
        {
            if (!long.TryParse(timestamp, NumberStyles.None, CultureInfo.InvariantCulture, out var sent)) return false;
            if (Math.Abs(DateTimeOffset.UtcNow.ToUnixTimeSeconds() - sent) > (tolerance ?? TimeSpan.FromMinutes(5)).TotalSeconds) return false;
            byte[] key;
            try { key = Convert.FromBase64String(secret.StartsWith("whsec_", StringComparison.Ordinal) ? secret.Substring(6) : secret); }
            catch (FormatException) { return false; }
            using var hmac = new HMACSHA256(key);
            var expected = Convert.ToBase64String(hmac.ComputeHash(Encoding.UTF8.GetBytes($"{id}.{timestamp}.{body}")));
            return (signature ?? "").Split(' ').Any(part => part.StartsWith("v1,", StringComparison.Ordinal) && Same(part.Substring(3), expected));
        }

        private static bool Same(string a, string b)
        {
            var difference = a.Length ^ b.Length;
            for (var i = 0; i < a.Length && i < b.Length; i++) difference |= a[i] ^ b[i];
            return difference == 0;
        }
    }
}
