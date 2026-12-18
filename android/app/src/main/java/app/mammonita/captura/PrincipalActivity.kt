package app.mammonita.captura

import android.app.Activity
import android.app.AlertDialog
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.Window
import android.view.WindowInsets
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** Tela de estado: o que falta liberar para a captura funcionar e como anda o envio. */
class PrincipalActivity : Activity() {

    private lateinit var conteudo: LinearLayout

    override fun onCreate(estadoSalvo: Bundle?) {
        requestWindowFeature(Window.FEATURE_NO_TITLE)
        super.onCreate(estadoSalvo)
        conteudo = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(16), dp(20), dp(24))
        }
        val rolagem = ScrollView(this).apply { addView(conteudo) }
        rolagem.setOnApplyWindowInsetsListener { vista, insets ->
            val barras = insets.getInsets(WindowInsets.Type.systemBars())
            vista.setPadding(barras.left, barras.top, barras.right, barras.bottom)
            insets
        }
        setContentView(rolagem)

        if (Configuracao(this).pareado) Sincronizacao.agendar(this)
        tratarLink(intent)
    }

    override fun onNewIntent(novo: Intent) {
        super.onNewIntent(novo)
        tratarLink(novo)
    }

    override fun onResume() {
        super.onResume()
        desenhar()
    }

    private fun tratarLink(recebido: Intent?) {
        val dados = recebido?.data ?: return
        if (dados.scheme != "mammonita" || dados.host != "parear") return
        // Consome o link: girar a tela não abre a pergunta de novo.
        intent = Intent(this, PrincipalActivity::class.java)

        val pareamento = conferirPareamento(
            url = dados.getQueryParameter("url"),
            chave = dados.getQueryParameter("chave"),
            token = dados.getQueryParameter("token"),
            urlPermitida = BuildConfig.URL_SUPABASE,
        )
        when (pareamento) {
            is Pareamento.Invalido -> AlertDialog.Builder(this)
                .setTitle("Não deu para parear")
                .setMessage(pareamento.motivo)
                .setPositiveButton("Fechar", null)
                .show()
            is Pareamento.Valido -> AlertDialog.Builder(this)
                .setTitle("Parear este celular?")
                .setMessage("Este celular vai mandar as notificações dos bancos para o Mammonita em ${host(pareamento.url)}.")
                .setPositiveButton("Parear") { _, _ ->
                    Configuracao(this).parear(pareamento)
                    Sincronizacao.agendar(this)
                    Sincronizacao.enviarAgora(this)
                    desenhar()
                }
                .setNegativeButton("Cancelar", null)
                .show()
        }
    }

    private fun desenhar() {
        val config = Configuracao(this)
        conteudo.removeAllViews()
        titulo("Mammonita: captura")

        secao(
            "Pareamento",
            when {
                config.revogado -> "Este celular foi revogado. Pareie de novo pela tela Celular do app web."
                config.pareado -> "Pareado com ${host(config.url.orEmpty())}."
                else -> "Ainda não pareado. No navegador deste celular, entre no app web, abra a tela Celular e toque em “Parear este celular”."
            },
        )

        val temAcesso = getSystemService(NotificationManager::class.java)
            .isNotificationListenerAccessGranted(ComponentName(this, Ouvinte::class.java))
        secao(
            "Acesso às notificações",
            if (temAcesso) "Liberado." else "Falta liberar. Sem isso o app não vê as notificações dos bancos.",
        )
        if (!temAcesso) {
            botao("Liberar acesso às notificações") { abrirAcessoANotificacoes() }
            texto("Se o Android disser que a configuração é restrita: abra as informações do app, toque em ⋮ e em “Permitir configurações restritas”, e tente de novo.")
            botao("Abrir informações do app") {
                startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
            }
        }

        val semRestricao = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)
        secao(
            "Bateria",
            if (semRestricao) "Sem restrição." else "Com restrição. O Android pode parar a captura em segundo plano.",
        )
        if (!semRestricao) {
            botao("Tirar a restrição de bateria") {
                startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
            }
        }

        secao(
            "Apps capturados",
            config.apps.sorted().joinToString("\n").ifEmpty {
                "Nenhum ainda. A lista vem do app web a cada sinal de vida."
            },
        )

        val envio = buildString {
            append("Último contato: ${quando(config.ultimoContato)}\n")
            append("Último envio: ${quando(config.ultimoEnvio)}\n")
            append("Na fila: ${Banco.de(this@PrincipalActivity).contarPendentes()}")
            config.ultimoErro?.let { append("\nÚltimo erro: $it") }
        }
        secao("Envio", envio)
        if (config.pareado) {
            botao("Enviar agora") {
                Sincronizacao.enviarAgora(this)
                Toast.makeText(this, "Envio agendado. Atualize a tela em instantes.", Toast.LENGTH_SHORT).show()
            }
            botao("Atualizar") { desenhar() }
        }
    }

    private fun abrirAcessoANotificacoes() {
        val detalhe = Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
            .putExtra(
                Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                ComponentName(this, Ouvinte::class.java).flattenToString(),
            )
        try {
            startActivity(detalhe)
        } catch (_: ActivityNotFoundException) {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }
    }

    private fun titulo(valor: String) {
        conteudo.addView(TextView(this).apply {
            text = valor
            textSize = 22f
            setTypeface(typeface, Typeface.BOLD)
        })
    }

    private fun secao(nome: String, valor: String) {
        conteudo.addView(TextView(this).apply {
            text = nome
            textSize = 16f
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(20), 0, dp(4))
        })
        texto(valor)
    }

    private fun texto(valor: String) {
        conteudo.addView(TextView(this).apply {
            text = valor
            textSize = 15f
            setPadding(0, dp(2), 0, dp(4))
        })
    }

    private fun botao(rotulo: String, acao: () -> Unit) {
        conteudo.addView(Button(this).apply {
            text = rotulo
            isAllCaps = false
            setOnClickListener { acao() }
        })
    }

    private fun dp(valor: Int) = (valor * resources.displayMetrics.density).toInt()

    private fun host(url: String) = Uri.parse(url).host ?: url

    private fun quando(ms: Long): String =
        if (ms == 0L) "nunca" else FORMATO.format(Instant.ofEpochMilli(ms))

    private companion object {
        val FORMATO: DateTimeFormatter = DateTimeFormatter.ofPattern("dd/MM HH:mm").withZone(ZoneId.systemDefault())
    }
}
