package garden.crux.home

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONArray
import org.json.JSONObject

/** Direct visits belong to this Android profile. They carry no Home token or Files grant. */
private fun PhoneContact.summary() = JSONObject().put("id", id).put("label", label).put("ringing", ringing)
        .put("suggestion", if (hosted) "wait" else "call")

internal class VisitContacts(context: Context, scope: String? = null) {
    private val index = VisitContactIndex()
    private val namespace = scope?.let { "$PREFIX.$it" } ?: PREFIX
    private val prefs = context.applicationContext.getSharedPreferences(namespace, 0)
    val archive = scope?.let { java.io.File(context.noBackupFilesDir, "paired-$it") } ?: context.noBackupFilesDir
    private val store by lazy { KeyStore.getInstance("AndroidKeyStore").apply { load(null) } }
    private val key by lazy {
        (store.getKey(namespace, null) as? SecretKey) ?: KeyGenerator.getInstance("AES", "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(namespace, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    companion object {
        private const val PREFIX = "garden.crux.visits"
        private val lock = Any()
        private val idFormat = Regex("[a-f0-9]{24}")
        fun newId() = ByteArray(12).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
    }

    fun identity(id: String, fresh: Boolean): VisitWire.Identity = synchronized(lock) {
        require(idFormat.matches(id))
        val alias = "$namespace.$id"
        if (fresh) {
            check(!store.containsAlias(alias))
            KeyPairGenerator.getInstance("EC", "AndroidKeyStore").apply {
                initialize(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
                    .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA384,
                        KeyProperties.DIGEST_SHA512).build())
            }.generateKeyPair()
        }
        VisitWire.Identity(store.getKey(alias, null) as PrivateKey, store.getCertificate(alias) as X509Certificate)
    }

    fun discard(id: String) = synchronized(lock) {
        if (idFormat.matches(id) && all().none { it.id == id }) store.deleteEntry("$namespace.$id")
    }

    fun all(): List<PhoneContact> = synchronized(lock) {
        val saved = prefs.getString("contacts", null) ?: return emptyList()
        val bytes = Base64.getDecoder().decode(saved)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 0, 12))
        val (array, legacy) = index.decode(String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8))
        require(array.length() <= VisitDirectory.MAX)
        val rows = List(array.length()) {
            val item = array.getJSONObject(it)
            val end = VisitWire.decode(item.getString("address"))
            PhoneContact(item.getString("id"), end.peer, end.port, item.getString("pin"), item.getBoolean("hosted"),
                item.getString("label"), item.getBoolean("ringing"))
        }
        require(rows.map { it.id }.distinct().size == rows.size)
        if (legacy) write(rows)
        rows
    }

    private fun write(rows: List<PhoneContact>) {
        val array = JSONArray()
        for (row in rows) array.put(row.summary().put("address", VisitWire.invite(row.peer, row.port))
            .put("pin", row.pin).put("hosted", row.hosted))
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val bytes = cipher.iv + cipher.doFinal(index.encode(array).toByteArray())
        check(prefs.edit().putString("contacts", Base64.getEncoder().encodeToString(bytes)).commit())
    }

    fun status(): JSONObject {
        val rows = all()
        val out = JSONObject().put("saved", rows.isNotEmpty())
        if (rows.isNotEmpty()) out.put("contacts", JSONArray().also { a -> rows.forEach { a.put(it.summary()) } })
        if (rows.size == 1) out.put("suggestion", rows.single().summary().getString("suggestion"))
        return out
    }

    fun select(id: String) = VisitDirectory.select(all(), id)

    fun save(row: PhoneContact) = synchronized(lock) { write(VisitDirectory.add(all(), row)) }

    fun update(action: String, id: String, body: JSONObject) = synchronized(lock) {
        val rows = all()
        val field = if (action == "direct-rename") "label" else "enabled"
        write(VisitDirectory.change(rows, id, action, body.opt(field)))
        if (action == "direct-forget") discard(VisitDirectory.select(rows, id).id)
    }
}
