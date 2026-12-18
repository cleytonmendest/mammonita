package app.mammonita.captura

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

// Regras da captura sem dependência do Android, testadas em LogicaTest.
// Os limites espelham os que o banco confere em receber_notificacoes
// (supabase/migrations/*_captura_celular.sql).

const val TEXTO_MAXIMO = 20_000
const val LOTE_MAXIMO = 50

/** Texto da notificação como aparece aberta: título, corpo e linhas do estilo caixa de entrada. */
fun montarTexto(titulo: String?, corpo: String?, linhas: List<String>): String =
    (listOf(titulo, corpo) + linhas)
        .mapNotNull { it?.trim()?.takeIf(String::isNotEmpty) }
        .joinToString("\n")
        .take(TEXTO_MAXIMO)

/**
 * A versão expandida de um campo quando ela tem texto; senão, a normal. Há banco
 * que manda a expandida vazia e deixa o valor da compra só na normal.
 */
fun expandidoOuNormal(expandido: CharSequence?, normal: CharSequence?): String? =
    (expandido?.takeUnless { it.isBlank() } ?: normal)?.toString()

/** Notificação que continua na tela: a chave com que foi guardada e o texto que tinha. */
data class Ativa(val chave: String, val texto: String)

/**
 * Chave de idempotência de uma postagem. A mesma notificação atualizada com o
 * mesmo texto reusa a chave, e o banco não cria linha nova; com texto diferente
 * ganha chave nova, porque o banco pode reusar a notificação para outra compra.
 */
fun chaveDaPostagem(anterior: Ativa?, texto: String, novaChave: () -> String): String =
    if (anterior != null && anterior.texto == texto) anterior.chave else novaChave()

sealed interface Pareamento {
    data class Valido(val url: String, val chave: String, val token: String) : Pareamento
    data class Invalido(val motivo: String) : Pareamento
}

private val FORMATO_DO_TOKEN = Regex("[A-Za-z0-9_-]{43}")

/**
 * Confere o link de pareamento. Só aceita o endereço com que o app foi compilado:
 * um link de outro servidor faria o celular mandar as notificações para lá.
 */
fun conferirPareamento(url: String?, chave: String?, token: String?, urlPermitida: String): Pareamento {
    if (urlPermitida.isBlank()) {
        return Pareamento.Invalido("Este app foi compilado sem o endereço do Mammonita.")
    }
    val endereco = url?.trim()?.trimEnd('/')
    if (endereco != urlPermitida.trimEnd('/')) {
        return Pareamento.Invalido("O link é de outro servidor, não do Mammonita. Nada foi alterado.")
    }
    if (chave.isNullOrBlank() || token == null || !FORMATO_DO_TOKEN.matches(token)) {
        return Pareamento.Invalido("O link está incompleto. Pareie de novo pela tela Celular do app web.")
    }
    return Pareamento.Valido(endereco, chave.trim(), token)
}

/** Notificação capturada que ainda não chegou ao servidor. */
data class Pendente(
    val chave: String,
    val pacote: String,
    val texto: String,
    val dados: String,
    val recebidaEm: Long,
)

/** Corpo da chamada a receber_notificacoes. A hora é a da notificação, não a do envio. */
fun corpoDoEnvio(token: String, pendentes: List<Pendente>): JSONObject {
    val notificacoes = JSONArray()
    for (p in pendentes) {
        notificacoes.put(
            JSONObject()
                .put("chave_idempotencia", p.chave)
                .put("pacote_android", p.pacote)
                .put("texto_original", p.texto)
                .put("dados_brutos", JSONObject(p.dados))
                .put("recebida_em", Instant.ofEpochMilli(p.recebidaEm).toString()),
        )
    }
    return JSONObject().put("token", token).put("notificacoes", notificacoes)
}

/** Pacotes que o sinal de vida devolve: os apps de origem ativos no app web. */
fun lerApps(corpo: String): Set<String> {
    val lista = JSONArray(corpo)
    return (0 until lista.length()).map { lista.getString(it) }.toSet()
}

/** A lista ganhou app: o que esse app já tem na tela ainda não foi lido. */
fun precisaRelerTela(antes: Set<String>, depois: Set<String>): Boolean = (depois - antes).isNotEmpty()

enum class Desfecho { OK, REVOGADO, RECUSADO, FALHA_TEMPORARIA }

/** O que fazer com a resposta da API do Supabase. */
fun desfecho(codigo: Int, corpo: String): Desfecho {
    if (codigo in 200..299) return Desfecho.OK
    if (codigo == 408 || codigo == 429 || codigo >= 500) return Desfecho.FALHA_TEMPORARIA
    val erro = runCatching { JSONObject(corpo) }.getOrNull()
    val revogado = erro?.optString("code") == "42501" && erro.optString("message").contains("revogado")
    return if (revogado) Desfecho.REVOGADO else Desfecho.RECUSADO
}
