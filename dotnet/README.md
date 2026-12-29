# SharkPOS API para .NET

Cliente de [SharkPOS API](https://api.sharkpos.cl/docs) para C#, VB.NET y F#: boleta y factura electrónica del SII de
Chile. Sirve desde .NET Framework 4.6.2 (netstandard2.0) hasta .NET 8.

```csharp
using SharkPos;

var api = new SharkPosClient(new SharkPosOptions { ApiKey = "tu-llave", Sandbox = true });

var boleta = await api.EmitBoletaAsync(new {
    document_type = 39,
    amount_total = 3990,
    items = new[] { new { name = "Café", qty = 1, price = 3990 } }
}, idempotencyKey: "venta-1001");

File.WriteAllBytes("boleta.pdf", await api.GetBoletaPdfAsync((string)boleta["dte_id"]!));
```

- Usa el id de tu venta como `idempotencyKey`: si se corta la red y repites, no se emite dos veces.
- Los errores llegan como `SharkPosException`, con `Code`, `Status` y `Solution`.
- Reintenta solo los 429, 5xx y cortes de red, sin repetir lo que no es seguro repetir.
- Para una ruta sin método propio: `api.RequestAsync(HttpMethod.Get, "rcv/summary/", query)`.
- `SharkPosWebhook.Verify(...)` comprueba la firma de los webhooks.

Pruebas: `dotnet run --project dotnet/pruebas`.
