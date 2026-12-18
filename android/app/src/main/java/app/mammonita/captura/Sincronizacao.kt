package app.mammonita.captura

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Sinal de vida e envio da fila. Roda a cada 15 minutos (o mínimo do Android) e
 * logo depois de cada captura. Sem rede ou com o servidor fora, tenta de novo
 * mais tarde; nada sai da fila sem o servidor confirmar.
 */
class Sincronizacao(contexto: Context, parametros: WorkerParameters) : Worker(contexto, parametros) {

    override fun doWork(): Result {
        val config = Configuracao(applicationContext)
        if (!config.pareado) return Result.success()
        val api = Api(config.url!!, config.chave!!)
        val token = config.token!!
        val banco = Banco.de(applicationContext)

        return try {
            val sinal = api.chamar("sinal_de_vida", JSONObject().put("token", token))
            tratar(config, sinal)?.let { return it }
            val apps = lerApps(sinal.corpo)
            val ganhouApp = precisaRelerTela(antes = config.apps, depois = apps)
            config.apps = apps
            config.ultimoContato = System.currentTimeMillis()
            // App que acabou de entrar na lista (inclusive no pareamento) pode já ter
            // notificação na tela; o laço abaixo envia o que a releitura guardar.
            if (ganhouApp) Ouvinte.relerTela()

            while (true) {
                val lote = banco.proximosPendentes(LOTE_MAXIMO)
                if (lote.isEmpty()) break
                val envio = api.chamar("receber_notificacoes", corpoDoEnvio(token, lote))
                tratar(config, envio)?.let { return it }
                banco.removerPendentes(lote.map { it.chave })
                config.ultimoEnvio = System.currentTimeMillis()
            }
            config.ultimoErro = null
            Result.success()
        } catch (_: IOException) {
            Result.retry()
        }
    }

    /** null quando a resposta foi boa; senão, o resultado do trabalho. */
    private fun tratar(config: Configuracao, resposta: Resposta): Result? =
        when (desfecho(resposta.codigo, resposta.corpo)) {
            Desfecho.OK -> null
            Desfecho.FALHA_TEMPORARIA -> Result.retry()
            Desfecho.REVOGADO -> {
                config.revogado = true
                Result.success()
            }
            Desfecho.RECUSADO -> {
                config.ultimoErro = "O servidor recusou o envio (HTTP ${resposta.codigo})."
                Result.failure()
            }
        }

    companion object {
        private val comRede = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        /** Agenda o sinal de vida a cada 15 minutos; não duplica se já existe. */
        fun agendar(contexto: Context) {
            val pedido = PeriodicWorkRequestBuilder<Sincronizacao>(15, TimeUnit.MINUTES)
                .setConstraints(comRede)
                .build()
            WorkManager.getInstance(contexto)
                .enqueueUniquePeriodicWork("sinal-de-vida", ExistingPeriodicWorkPolicy.KEEP, pedido)
        }

        /** Envia a fila assim que houver rede. Encadeia depois de um envio em andamento. */
        fun enviarAgora(contexto: Context) {
            val pedido = OneTimeWorkRequestBuilder<Sincronizacao>()
                .setConstraints(comRede)
                .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(contexto)
                .enqueueUniqueWork("envio", ExistingWorkPolicy.APPEND_OR_REPLACE, pedido)
        }
    }
}
