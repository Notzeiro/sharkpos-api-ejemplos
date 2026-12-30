package cl.sharkpos;

/** Error de la API o de la conexión (estado 0). El cuerpo trae code, message y solution en JSON. */
public final class SharkPosException extends RuntimeException {
    private static final long serialVersionUID = 1L;
    private final int estado;
    private final String cuerpo;

    SharkPosException(int estado, String cuerpo, Throwable causa) {
        super(estado == 0 ? "No se pudo conectar con SharkPOS API. Reintenta con la misma clave." : "SharkPOS API respondió " + estado + ": " + cuerpo, causa);
        this.estado = estado;
        this.cuerpo = cuerpo;
    }

    public int estado() { return estado; }
    public String cuerpo() { return cuerpo; }
}
