package app.mammonita.captura

import android.app.Notification
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * Recebe as notificações do celular e guarda só as dos apps que o servidor
 * mandou capturar. Guarda primeiro no banco local e depois agenda o envio.
 */
class Ouvinte : NotificationListenerService() {

    override fun onListenerConnected() {
        Sincronizacao.agendar(this)
        val naTela = activeNotifications ?: return
        Banco.de(this).manterSomente(naTela.map { it.key }.toSet())
        // Pega o que chegou enquanto o app não ouvia; o que já foi guardado não repete.
        if (naTela.count(::capturar) > 0) Sincronizacao.enviarAgora(this)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        if (capturar(sbn)) Sincronizacao.enviarAgora(this)
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification) {
        Banco.de(this).esquecer(sbn.key)
    }

    /** true quando guardou uma postagem nova. */
    private fun capturar(sbn: StatusBarNotification): Boolean {
        val config = Configuracao(this)
        if (!config.pareado || sbn.packageName !in config.apps) return false

        val extras = sbn.notification.extras
        val texto = montarTexto(
            titulo = (extras.getCharSequence(Notification.EXTRA_TITLE_BIG)
                ?: extras.getCharSequence(Notification.EXTRA_TITLE))?.toString(),
            corpo = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
                ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString(),
            linhas = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)?.map { it.toString() }.orEmpty(),
        )

        val banco = Banco.de(this)
        val anterior = banco.ativa(sbn.key)
        val chave = chaveDaPostagem(anterior, texto) { UUID.randomUUID().toString() }
        if (chave == anterior?.chave) return false

        banco.registrar(
            sbn.key,
            Pendente(chave, sbn.packageName, texto, dadosBrutos(sbn).toString(), sbn.postTime),
        )
        return true
    }

    /** Tudo o que a notificação traz em texto, para calibrar o parser depois. Imagens ficam de fora. */
    private fun dadosBrutos(sbn: StatusBarNotification): JSONObject {
        val n = sbn.notification
        return JSONObject()
            .put(
                "sbn",
                JSONObject()
                    .put("key", sbn.key)
                    .put("id", sbn.id)
                    .put("tag", sbn.tag)
                    .put("post_time", sbn.postTime)
                    .put("ongoing", sbn.isOngoing)
                    .put("group_key", sbn.groupKey),
            )
            .put(
                "notification",
                JSONObject()
                    .put("when", n.`when`)
                    .put("category", n.category)
                    .put("channel_id", n.channelId)
                    .put("group", n.group)
                    .put("flags", n.flags)
                    .put("ticker", n.tickerText?.toString()),
            )
            .put("extras", emJson(n.extras))
    }

    @Suppress("DEPRECATION") // Bundle.get: a única forma de ler um extra sem saber o tipo.
    private fun emJson(bundle: Bundle): JSONObject {
        val objeto = JSONObject()
        for (nome in bundle.keySet()) {
            valorEmJson(bundle.get(nome))?.let { objeto.put(nome, it) }
        }
        return objeto
    }

    private fun valorEmJson(valor: Any?): Any? = when (valor) {
        is CharSequence -> valor.toString().take(5_000)
        is Boolean, is Int, is Long -> valor
        is Number -> valor.toDouble().takeIf { it.isFinite() }
        is Bundle -> emJson(valor)
        is Array<*> -> JSONArray().also { lista -> valor.forEach { item -> valorEmJson(item)?.let(lista::put) } }
        else -> null
    }
}
