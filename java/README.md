# SharkPOS API para Java

Cliente de [SharkPOS API](https://api.sharkpos.cl/docs) para Java 11 o superior, sin dependencias. Cuerpos y respuestas
son JSON en texto: usa Jackson, Gson o lo que ya tengas.

```java
var api = new SharkPosClient(System.getenv("SHARKPOS_API_KEY"), SharkPosClient.SANDBOX);
String boleta = api.emitirBoleta("{\"document_type\":39,\"amount_total\":3990,\"item_name\":\"Café\"}", "venta-1001");
```

El segundo parámetro es el id de tu venta: si se corta la red y repites, no se emite dos veces.
`SharkPosWebhook.valido(...)` comprueba la firma de los webhooks.

Pruebas: `javac --release 11 -encoding UTF-8 -d out src/main/java/cl/sharkpos/*.java && javac -encoding UTF-8 -cp out -d out pruebas/Pruebas.java && java -cp out Pruebas`
