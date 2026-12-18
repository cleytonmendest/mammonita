package app.mammonita.captura

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URI

class Resposta(val codigo: Int, val corpo: String)

/**
 * Chama as funções do webhook no Postgres pela API do Supabase, com a chave
 * pública do projeto. Quem autoriza é o token do celular, conferido pela função.
 */
class Api(private val url: String, private val chave: String) {

    /** Lança IOException quando não há rede; o chamador tenta de novo depois. */
    fun chamar(funcao: String, corpo: JSONObject): Resposta {
        val conexao = URI("$url/rest/v1/rpc/$funcao").toURL().openConnection() as HttpURLConnection
        try {
            conexao.requestMethod = "POST"
            conexao.connectTimeout = 15_000
            conexao.readTimeout = 30_000
            conexao.doOutput = true
            conexao.setRequestProperty("apikey", chave)
            conexao.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            conexao.setRequestProperty("Accept", "application/json")
            conexao.outputStream.use { it.write(corpo.toString().toByteArray(Charsets.UTF_8)) }

            val codigo = conexao.responseCode
            val fluxo = if (codigo in 200..299) conexao.inputStream else conexao.errorStream
            val texto = fluxo?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            return Resposta(codigo, texto)
        } finally {
            conexao.disconnect()
        }
    }
}
