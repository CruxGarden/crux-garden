package garden.crux.home

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.net.URL
import java.security.KeyStore
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.net.ssl.*
import org.json.JSONObject

// Keep transport metadata separate from user content. Only consume the
// location after the live panel accepts this exact response.
internal class PanelReply(json: String, val location: PanelLocation) : JSONObject(json)

/** Requests are pinned before sending the device token. Home checks the grant for each route. */
class HomeLink(private val address:String, private val pin:String, private val token:String, val edit:Boolean, val manage:Boolean=false,
               val profileName:String?=null) {
    // A pairing has its own private device-side contact store. This local
    // namespace never goes to the WebView, Home or the other participant.
    internal val visitScope by lazy {
        MessageDigest.getInstance("SHA-256").digest(("visits:" + token).toByteArray())
            .joinToString("") { "%02x".format(it) }
    }
    internal var profile: PhoneProfile? = null

    companion object {
        private const val alias="garden.crux.paired"
        private fun key(): SecretKey {
            val keys=KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            (keys.getKey(alias,null) as? SecretKey)?.let { return it }
            return KeyGenerator.getInstance("AES","AndroidKeyStore").apply {
                init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            }.generateKey()
        }
        fun guide(context: Context) = context.getSharedPreferences(alias, 0).getString("guide", "").orEmpty()
        fun saveGuide(context: Context, value: String) {
            context.getSharedPreferences(alias, 0).edit().putString("guide", value).apply()
        }
        fun forget(context:Context) {
            context.getSharedPreferences(alias,0).edit().clear().apply()
        }
        fun load(context:Context):HomeLink? {
            val prefs=context.getSharedPreferences(alias,0)
            val data=prefs.getString("home",null)?:return null
            return runCatching {
                val bytes=Base64.decode(data,Base64.NO_WRAP)
                val cipher=Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE,key(),GCMParameterSpec(128,bytes.copyOfRange(0,12)))
                val json=JSONObject(String(cipher.doFinal(bytes,12,bytes.size-12),Charsets.UTF_8))
                HomeLink(json.getString("url"),json.getString("pin"),json.getString("token"),json.getBoolean("edit"),json.optBoolean("manage"),
                    json.optString("profileName").takeIf { it.isNotBlank() })
            }.getOrNull()
        }
        fun pair(context:Context,code:String):HomeLink {
            val parts=code.trim().split(":")
            require(parts.size==5 && parts[0]=="CG1" && android.util.Patterns.IP_ADDRESS.matcher(parts[1]).matches()
                    && parts[2].toInt() in 1..65535 && parts.drop(3).all { it.matches(Regex("[a-f0-9]{64}")) })
            val url="https://"+parts[1]+":"+parts[2]
            val reply=HomeLink(url,parts[3],parts[4],false).call("/api/pair",JSONObject())
            val info=reply.put("url",url).put("pin",parts[3])
            val cipher=Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE,key())
            val wire=cipher.iv+cipher.doFinal(info.toString().toByteArray())
            check(context.getSharedPreferences(alias,0).edit().putString("home",Base64.encodeToString(wire,Base64.NO_WRAP))
                .putString("guide", PhoneGuide.ACCESS.name).commit())
            return HomeLink(url,parts[3],reply.getString("token"),reply.getBoolean("edit"),reply.optBoolean("manage"),
                    reply.optString("profileName").takeIf { it.isNotBlank() })
        }
    }
    class Failure(val status:Int):Exception()
    internal val history = FileHistory(edit && manage)

    internal fun saveFiles(input: JSONObject): JSONObject {
        check(input.getString("op") !in listOf("undo", "redo"))
        return writeFiles(input, history.begin(input.getString("revision")))
    }

    internal fun replayFiles(direction: FileHistory.Direction, reviewed: FileHistory.Offer): JSONObject {
        val body = JSONObject().put("op", direction.op).put("revision", reviewed.revision)
        return writeFiles(body, history.begin(reviewed.revision, direction, reviewed))
    }

    private fun writeFiles(body: JSONObject, header: String?): JSONObject {
        val saved = call("/api/shelf", body, null, header)
        val receipt = saved.remove("history") as? JSONObject
        if (receipt != null) history.received(saved.opt("revision"), receipt::opt)
        return saved
    }

    fun call(path:String,body:JSONObject?=null):JSONObject = call(path,body,null)
    internal fun call(path:String,body:JSONObject?,upload:ReviewUpload?):JSONObject = call(path,body,upload,null)
    internal fun preview(id: String, revision: String, recheck: Boolean): JSONObject {
        val path = "/api/preview?id=" + android.net.Uri.encode(id) +
            "&revision=" + android.net.Uri.encode(revision)
        return call(path, null, null, null, recheck)
    }

    internal fun open(path:String, head:Boolean=false):HttpsURLConnection {
        require(path.startsWith("/api/"))
        val trust=object:X509TrustManager{
            override fun getAcceptedIssuers()=emptyArray<X509Certificate>()
            override fun checkClientTrusted(chain:Array<X509Certificate>,authType:String){throw CertificateException()}
            override fun checkServerTrusted(chain:Array<X509Certificate>,authType:String){
                val leaf=chain.firstOrNull()?:throw CertificateException()
                leaf.checkValidity()
                val digest=MessageDigest.getInstance("SHA-256").digest(leaf.encoded)
                if(digest.joinToString(""){"%02x".format(it)}!=pin)throw CertificateException("Home identity changed")
            }
        }
        val ctx=SSLContext.getInstance("TLS").apply {init(null,arrayOf(trust),null)}
        val conn=URL(address+path).openConnection(java.net.Proxy.NO_PROXY) as HttpsURLConnection
        return conn.apply {
            conn.sslSocketFactory=ctx.socketFactory
            conn.instanceFollowRedirects=false
            conn.connectTimeout=if (head) 5000 else 10000
            conn.readTimeout=if (head) 5000 else if(path=="/api/gyro") 150000 else 15000
            conn.useCaches=false
            conn.setRequestProperty("Authorization","Bearer "+token)
        }
    }

    private fun call(path:String,body:JSONObject?,upload:ReviewUpload?,historyHeader:String?,
                     head: Boolean = false):JSONObject{
        val conn=open(path,head)
        try{
            if (path.startsWith("/api/preview?")) {
                check(body == null && upload == null)
                conn.requestMethod = if (head) "HEAD" else "GET"
                conn.setRequestProperty("Accept-Encoding", "identity")
                conn.setRequestProperty("Cache-Control", "no-store")
                if (conn.responseCode != (if (head) 204 else 200)) throw Failure(conn.responseCode)
                if (head) return JSONObject()
                return PreviewData.read(conn.inputStream)
            }
            if(body!=null){
                conn.requestMethod="POST"
                conn.doOutput=true
                conn.setRequestProperty("Content-Type","application/json")
                if (historyHeader != null) {
                    check(path == "/api/shelf" && edit && manage)
                    conn.setRequestProperty("X-Home-History", historyHeader)
                }
                val bytes=body.toString().toByteArray()
                // A buffered POST can be retried after a lost response.
                if (path in setOf("/api/gyro", "/api/lights", "/api/agenda", "/api/shelf", "/api/people", "/api/shared"))
                    conn.setFixedLengthStreamingMode(bytes.size)
                if (upload == null) conn.outputStream.use{it.write(bytes)}
                else upload.send(bytes) { conn.outputStream }
            }
            if(conn.responseCode!=200)throw Failure(conn.responseCode)
            val location = PanelLocation.read(path, conn.getHeaderField("X-Home-Location"))
            val json = conn.inputStream.bufferedReader().use { it.readText() }
            return if (location == null) JSONObject(json) else PanelReply(json, location)
        }finally{conn.disconnect()}
    }
}
