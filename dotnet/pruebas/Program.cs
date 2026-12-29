// Uso: dotnet run --project dotnet/pruebas   (servidor simulado en memoria; no usa la red)
using System.Net;
using System.Security.Cryptography;
using System.Text;
using SharkPos;

var fallos = 0;
void Ok(bool condicion, string nombre) { Console.WriteLine($"{(condicion ? "OK   " : "FALLA")} {nombre}"); if (!condicion) fallos++; }

var red = new Simulador();
var cliente = new SharkPosClient(new SharkPosOptions { ApiKey = "llave", Backoff = TimeSpan.FromMilliseconds(1) }, new HttpClient(red));

red.Responde(503, """{"code":"SII_UNAVAILABLE"}""").Responde(201, """{"folio":7,"dte_id":"abc"}""");
var boleta = await cliente.EmitBoletaAsync(new { amount_total = 1990, item_name = "Ñandú", receptor_rut = (string?)null }, "venta-0001");
Ok((int)boleta["folio"]! == 7, "reintenta un 503 y devuelve el folio");
Ok(red.Vistas.Count == 2 && red.Vistas.All(v => v.Clave == "venta-0001"), "misma Idempotency-Key en el reintento");
Ok(red.Vistas[0].Url == "https://api.sharkpos.cl/api/v1/dte/boleta/emit/" && red.Vistas[0].Auth == "Bearer llave", "ruta y credencial");
Ok(!red.Vistas[0].Cuerpo.Contains("receptor_rut"), "no manda los campos nulos");

red.Limpia().Responde(400, """{"code":"INVALID_REQUEST","message":"Malo","solution":"Corrige"}""");
try { await cliente.EmitFacturaAsync(new { }); Ok(false, "un 400 lanza excepción"); }
catch (SharkPosException e) { Ok(e is { Code: "INVALID_REQUEST", Status: 400, Solution: "Corrige" } && red.Vistas.Count == 1, "un 400 no se reintenta y trae code y solution"); }

red.Limpia().Responde(500, "<html>").Responde(200, "{}");
try { await cliente.RequestAsync(HttpMethod.Post, "webhooks/", body: new { url = "x" }); Ok(false, "un POST sin clave no se repite"); }
catch (SharkPosException e) { Ok(e.Code == "HTTP_500" && red.Vistas.Count == 1, "un POST sin clave no se repite"); }

red.Limpia().Corta().Corta().Corta().Corta();
try { await cliente.EmitBoletaAsync(new { }); Ok(false, "sin red"); }
catch (SharkPosException e) { Ok(e.Code == "CONNECTION_FAILED" && red.Vistas.Count == 4, "sin red: reintenta y avisa"); }

red.Limpia().Responde(200, "PK");
await cliente.ExportAccountingEntriesAsync("2026-11", new Dictionary<string, string> { ["customers"] = "1-1-04" });
Ok(red.Vistas[0].Url.EndsWith("accounting/entries/?period=2026-11&format=xlsx&account.customers=1-1-04"), "asientos con cuentas");

var cancelada = new CancellationTokenSource(); cancelada.Cancel();
try { await cliente.GetDocumentAsync("x", cancelada.Token); Ok(false, "cancelar"); }
catch (OperationCanceledException) { Ok(true, "cancelar se respeta"); }

var secreto = "whsec_" + Convert.ToBase64String(Encoding.UTF8.GetBytes("0123456789abcdef"));
var ahora = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString();
string Firma(string t, string c) => "v1," + Convert.ToBase64String(HMACSHA256.HashData(Encoding.UTF8.GetBytes("0123456789abcdef"), Encoding.UTF8.GetBytes($"m1.{t}.{c}")));
Ok(SharkPosWebhook.Verify(secreto, "m1", ahora, "v1,xx " + Firma(ahora, "{}"), "{}"), "webhook válido");
Ok(!SharkPosWebhook.Verify(secreto, "m1", ahora, Firma(ahora, "{}"), "{ }"), "webhook alterado");
Ok(!SharkPosWebhook.Verify(secreto, "m1", "1000", Firma("1000", "{}"), "{}"), "webhook viejo");
return fallos;

record Vista(string Url, string? Auth, string? Clave, string Cuerpo);

class Simulador : HttpMessageHandler
{
    private readonly Queue<(int, string)?> _cola = new();
    public List<Vista> Vistas { get; } = new();
    public Simulador Responde(int estado, string cuerpo) { _cola.Enqueue((estado, cuerpo)); return this; }
    public Simulador Corta() { _cola.Enqueue(null); return this; }
    public Simulador Limpia() { _cola.Clear(); Vistas.Clear(); return this; }

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage p, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        Vistas.Add(new(p.RequestUri!.ToString(), p.Headers.Authorization?.ToString(),
            p.Headers.TryGetValues("Idempotency-Key", out var c) ? c.First() : null, p.Content == null ? "" : await p.Content.ReadAsStringAsync(ct)));
        if (_cola.Dequeue() is not { } r) throw new HttpRequestException("cortado");
        return new HttpResponseMessage((HttpStatusCode)r.Item1) { Content = new StringContent(r.Item2) };
    }
}
