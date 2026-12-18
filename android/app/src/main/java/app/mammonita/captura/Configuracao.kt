package app.mammonita.captura

import android.content.Context

/** Pareamento e estado do envio, nas preferências privadas do app (fora de backup). */
class Configuracao(contexto: Context) {
    private val prefs = contexto.getSharedPreferences("configuracao", Context.MODE_PRIVATE)

    val url: String? get() = prefs.getString("url", null)
    val chave: String? get() = prefs.getString("chave", null)
    val token: String? get() = prefs.getString("token", null)

    val pareado: Boolean get() = url != null && chave != null && token != null && !revogado

    var revogado: Boolean
        get() = prefs.getBoolean("revogado", false)
        set(valor) = prefs.edit().putBoolean("revogado", valor).apply()

    /** Pacotes que o servidor mandou capturar. Vazio até o primeiro sinal de vida. */
    var apps: Set<String>
        get() = prefs.getStringSet("apps", null)?.toSet().orEmpty()
        set(valor) = prefs.edit().putStringSet("apps", valor).apply()

    var ultimoContato: Long
        get() = prefs.getLong("ultimo_contato", 0)
        set(valor) = prefs.edit().putLong("ultimo_contato", valor).apply()

    var ultimoEnvio: Long
        get() = prefs.getLong("ultimo_envio", 0)
        set(valor) = prefs.edit().putLong("ultimo_envio", valor).apply()

    var ultimoErro: String?
        get() = prefs.getString("ultimo_erro", null)
        set(valor) = prefs.edit().putString("ultimo_erro", valor).apply()

    /** Grava na hora (commit), antes de agendar o primeiro envio. */
    fun parear(p: Pareamento.Valido) {
        prefs.edit()
            .putString("url", p.url)
            .putString("chave", p.chave)
            .putString("token", p.token)
            .putBoolean("revogado", false)
            .remove("ultimo_erro")
            .commit()
    }
}
