package cl.sharkpos;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Base64;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** Comprueba la firma de los webhooks (Standard Webhooks). */
public final class SharkPosWebhook {
    private static final long TOLERANCIA_SEGUNDOS = 300;

    private SharkPosWebhook() { }

    /** El cuerpo va tal como llegó; id, hora y firma son las cabeceras webhook-id, webhook-timestamp y webhook-signature. */
    public static boolean valido(String secreto, String id, String hora, String firma, String cuerpo) {
        try {
            if (Math.abs(Instant.now().getEpochSecond() - Long.parseLong(hora)) > TOLERANCIA_SEGUNDOS) return false;
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(Base64.getDecoder().decode(secreto.startsWith("whsec_") ? secreto.substring(6) : secreto), "HmacSHA256"));
            byte[] esperada = ("v1," + Base64.getEncoder().encodeToString(mac.doFinal((id + "." + hora + "." + cuerpo).getBytes(StandardCharsets.UTF_8))))
                    .getBytes(StandardCharsets.UTF_8);
            boolean valida = false;
            for (String parte : firma.split(" ")) valida |= MessageDigest.isEqual(esperada, parte.getBytes(StandardCharsets.UTF_8));
            return valida;
        } catch (GeneralSecurityException | IllegalArgumentException | NullPointerException e) {
            return false;
        }
    }
}
