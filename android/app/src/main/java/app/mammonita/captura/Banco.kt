package app.mammonita.captura

import android.content.ContentValues
import android.content.Context
import android.database.DatabaseUtils
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/**
 * Banco local do celular. pendente: notificações capturadas que ainda não
 * chegaram ao servidor (sobrevive a ficar sem internet e a reiniciar).
 * ativa: chave e texto de cada notificação que continua na tela, para saber
 * se uma atualização é a mesma postagem.
 */
class Banco private constructor(contexto: Context) :
    SQLiteOpenHelper(contexto, "captura.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """create table pendente (
                 chave text primary key,
                 pacote text not null,
                 texto text not null,
                 dados text not null,
                 recebida_em integer not null)""",
        )
        db.execSQL("create table ativa (sbn_key text primary key, chave text not null, texto text not null)")
    }

    override fun onUpgrade(db: SQLiteDatabase, antiga: Int, nova: Int) = Unit

    fun ativa(sbnKey: String): Ativa? =
        readableDatabase.rawQuery("select chave, texto from ativa where sbn_key = ?", arrayOf(sbnKey)).use {
            if (it.moveToFirst()) Ativa(it.getString(0), it.getString(1)) else null
        }

    /** Guarda a postagem para envio e lembra a chave enquanto a notificação estiver na tela. */
    fun registrar(sbnKey: String, pendente: Pendente) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.insertWithOnConflict(
                "pendente",
                null,
                ContentValues().apply {
                    put("chave", pendente.chave)
                    put("pacote", pendente.pacote)
                    put("texto", pendente.texto)
                    put("dados", pendente.dados)
                    put("recebida_em", pendente.recebidaEm)
                },
                SQLiteDatabase.CONFLICT_IGNORE,
            )
            db.insertWithOnConflict(
                "ativa",
                null,
                ContentValues().apply {
                    put("sbn_key", sbnKey)
                    put("chave", pendente.chave)
                    put("texto", pendente.texto)
                },
                SQLiteDatabase.CONFLICT_REPLACE,
            )
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun esquecer(sbnKey: String) {
        writableDatabase.delete("ativa", "sbn_key = ?", arrayOf(sbnKey))
    }

    /** Ao reconectar, esquece as notificações que saíram da tela enquanto o app não ouvia. */
    fun manterSomente(sbnKeys: Set<String>) {
        val guardadas = readableDatabase.rawQuery("select sbn_key from ativa", null).use { c ->
            buildList { while (c.moveToNext()) add(c.getString(0)) }
        }
        guardadas.filterNot(sbnKeys::contains).forEach(::esquecer)
    }

    fun proximosPendentes(limite: Int): List<Pendente> =
        readableDatabase.rawQuery(
            "select chave, pacote, texto, dados, recebida_em from pendente order by recebida_em limit ?",
            arrayOf(limite.toString()),
        ).use { c ->
            buildList {
                while (c.moveToNext()) {
                    add(Pendente(c.getString(0), c.getString(1), c.getString(2), c.getString(3), c.getLong(4)))
                }
            }
        }

    fun removerPendentes(chaves: List<String>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            chaves.forEach { db.delete("pendente", "chave = ?", arrayOf(it)) }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun contarPendentes(): Long = DatabaseUtils.queryNumEntries(readableDatabase, "pendente")

    companion object {
        @Volatile
        private var instancia: Banco? = null

        fun de(contexto: Context): Banco =
            instancia ?: synchronized(this) {
                instancia ?: Banco(contexto.applicationContext).also { instancia = it }
            }
    }
}
