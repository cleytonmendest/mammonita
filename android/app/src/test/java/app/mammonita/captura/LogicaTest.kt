package app.mammonita.captura

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// Textos de notificação inventados. Os reais entram como casos de teste no parser (fase 3).
class LogicaTest {

    @Test
    fun `texto junta titulo corpo e linhas na ordem em que aparecem`() {
        val texto = montarTexto("Compra aprovada", "R\$ 30,00 em PADARIA", listOf("linha 1", "linha 2"))
        assertEquals("Compra aprovada\nR\$ 30,00 em PADARIA\nlinha 1\nlinha 2", texto)
    }

    @Test
    fun `corpo expandido vazio cede lugar ao corpo normal, onde o banco pos o valor`() {
        assertEquals("Compra de R\$ 30,00 em PADARIA", expandidoOuNormal("", "Compra de R\$ 30,00 em PADARIA"))
        assertEquals("Compra de R\$ 30,00 em PADARIA", expandidoOuNormal("  ", "Compra de R\$ 30,00 em PADARIA"))
        assertEquals("Texto expandido", expandidoOuNormal("Texto expandido", "Texto curto"))
        assertEquals(null, expandidoOuNormal(null, null))
    }

    @Test
    fun `texto pula partes vazias e tira espacos das pontas`() {
        assertEquals("Compra aprovada", montarTexto("  Compra aprovada ", "   ", emptyList()))
        assertEquals("", montarTexto(null, null, emptyList()))
    }

    @Test
    fun `texto mantem linhas repetidas porque podem ser duas compras iguais`() {
        val texto = montarTexto("2 compras", null, listOf("R\$ 10,00 em CAFE", "R\$ 10,00 em CAFE"))
        assertEquals("2 compras\nR\$ 10,00 em CAFE\nR\$ 10,00 em CAFE", texto)
    }

    @Test
    fun `texto para no limite que o banco aceita`() {
        assertEquals(TEXTO_MAXIMO, montarTexto("x".repeat(TEXTO_MAXIMO + 10), null, emptyList()).length)
    }

    @Test
    fun `notificacao nova ganha chave nova`() {
        assertEquals("nova", chaveDaPostagem(null, "Compra aprovada") { "nova" })
    }

    @Test
    fun `mesma notificacao atualizada com o mesmo texto reusa a chave`() {
        val anterior = Ativa("c1", "Compra aprovada")
        assertEquals("c1", chaveDaPostagem(anterior, "Compra aprovada") { "nova" })
    }

    @Test
    fun `mesma notificacao atualizada com texto diferente ganha chave nova`() {
        val anterior = Ativa("c1", "Compra aprovada R\$ 10,00")
        assertEquals("nova", chaveDaPostagem(anterior, "Compra aprovada R\$ 25,00") { "nova" })
    }

    private val permitida = "https://exemplo.supabase.co"
    private val token = "A".repeat(40) + "-_9"

    @Test
    fun `pareamento aceita o endereco do Mammonita`() {
        val p = conferirPareamento("$permitida/", "sb_publishable_x", token, permitida)
        assertEquals(Pareamento.Valido(permitida, "sb_publishable_x", token), p)
    }

    @Test
    fun `pareamento recusa link de outro servidor`() {
        assertTrue(conferirPareamento("https://atacante.example", "chave", token, permitida) is Pareamento.Invalido)
        assertTrue(conferirPareamento("http://exemplo.supabase.co", "chave", token, permitida) is Pareamento.Invalido)
        assertTrue(conferirPareamento(null, "chave", token, permitida) is Pareamento.Invalido)
    }

    @Test
    fun `pareamento recusa link incompleto ou token fora do formato`() {
        assertTrue(conferirPareamento(permitida, null, token, permitida) is Pareamento.Invalido)
        assertTrue(conferirPareamento(permitida, "chave", null, permitida) is Pareamento.Invalido)
        assertTrue(conferirPareamento(permitida, "chave", "curto", permitida) is Pareamento.Invalido)
        assertTrue(conferirPareamento(permitida, "chave", token.dropLast(1) + "=", permitida) is Pareamento.Invalido)
    }

    @Test
    fun `pareamento recusa tudo se o app foi compilado sem endereco`() {
        assertTrue(conferirPareamento(permitida, "chave", token, "") is Pareamento.Invalido)
    }

    @Test
    fun `envio leva os campos que receber_notificacoes espera com a hora da notificacao`() {
        val corpo = corpoDoEnvio(
            "tok",
            listOf(Pendente("c1", "com.nu.production", "Compra aprovada", """{"extras":{"a":"b"}}""", 1_765_976_400_000)),
        )
        assertEquals("tok", corpo.getString("token"))
        val n = corpo.getJSONArray("notificacoes").getJSONObject(0)
        assertEquals("c1", n.getString("chave_idempotencia"))
        assertEquals("com.nu.production", n.getString("pacote_android"))
        assertEquals("Compra aprovada", n.getString("texto_original"))
        assertEquals("b", n.getJSONObject("dados_brutos").getJSONObject("extras").getString("a"))
        assertEquals("2025-12-17T13:00:00Z", n.getString("recebida_em"))
    }

    @Test
    fun `sinal de vida devolve a lista de pacotes`() {
        assertEquals(setOf("com.itau", "com.nu.production"), lerApps("""["com.itau","com.nu.production"]"""))
        assertEquals(emptySet<String>(), lerApps("[]"))
    }

    @Test
    fun `tela e relida quando a lista ganha app, inclusive no primeiro sinal depois do pareamento`() {
        assertTrue(precisaRelerTela(antes = emptySet(), depois = setOf("com.itau", "com.nu.production")))
        assertTrue(precisaRelerTela(antes = setOf("com.itau"), depois = setOf("com.itau", "com.nu.production")))
    }

    @Test
    fun `tela nao e relida quando a lista so perde app ou fica igual`() {
        assertFalse(precisaRelerTela(antes = setOf("com.itau", "com.nu.production"), depois = setOf("com.itau")))
        assertFalse(precisaRelerTela(antes = setOf("com.itau"), depois = setOf("com.itau")))
    }

    @Test
    fun `resposta distingue celular revogado de recusa e de falha passageira`() {
        val revogado = JSONObject().put("code", "42501").put("message", "Celular não pareado ou revogado").toString()
        val semPermissao = JSONObject().put("code", "42501").put("message", "permission denied for function").toString()
        assertEquals(Desfecho.OK, desfecho(200, "3"))
        assertEquals(Desfecho.REVOGADO, desfecho(401, revogado))
        assertEquals(Desfecho.RECUSADO, desfecho(401, semPermissao))
        assertEquals(Desfecho.RECUSADO, desfecho(400, """{"code":"22023"}"""))
        assertEquals(Desfecho.RECUSADO, desfecho(401, "não é json"))
        assertEquals(Desfecho.FALHA_TEMPORARIA, desfecho(503, ""))
        assertEquals(Desfecho.FALHA_TEMPORARIA, desfecho(429, ""))
    }
}
