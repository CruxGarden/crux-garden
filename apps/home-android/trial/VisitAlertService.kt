package garden.crux.home

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import java.lang.ref.WeakReference

/** The owner may explicitly wait for one invitation while another app is open.
 * No credentials, call data or remote actions in intents. No restart on boot,
 * wake lock, full-screen intent, access to media, or automatic answer. */
class VisitAlertService : Service() {
    internal interface Session {
        val ticket: String
        fun started()
        fun cancel()
    }

    companion object {
        private const val CHANNEL = "visit-wait"
        private const val RING = "visit-request"
        private const val ID = 631
        private const val STOP = "stop"
        private var pending: WeakReference<Session>? = null
        private var running: VisitAlertService? = null

        internal fun available(context: Context): Boolean {
            val manager = context.getSystemService(NotificationManager::class.java)
            if (!manager.areNotificationsEnabled()) return false
            manager.createNotificationChannel(NotificationChannel(CHANNEL,
                "Waiting for a visit", NotificationManager.IMPORTANCE_LOW))
            manager.createNotificationChannel(NotificationChannel(RING,
                "Incoming visits", NotificationManager.IMPORTANCE_HIGH))
            return listOf(CHANNEL, RING).all {
                manager.getNotificationChannel(it)?.importance != NotificationManager.IMPORTANCE_NONE
            }
        }

        internal fun begin(context: Context, session: Session) {
            check(available(context))
            pending = WeakReference(session)
            context.startForegroundService(Intent(context, VisitAlertService::class.java)
                .setAction(session.ticket))
        }

        internal fun notifyIncoming(session: Session) {
            val service = running ?: return
            if (pending?.get() === session && service.ticket == session.ticket) {
                service.getSystemService(NotificationManager::class.java)
                    .notify(ID + 1, service.notification(session.ticket, true))
            }
        }

        internal fun end(session: Session) {
            if (pending?.get() !== session) return
            pending = null
            running?.takeIf { it.ticket == session.ticket }?.finish()
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var ticket = ""
    private val cutoff = Runnable { finish() }

    private fun notification(id: String, incoming: Boolean): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, GardenTrial::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE)
        val dismiss = PendingIntent.getService(this, 0, Intent(this, VisitAlertService::class.java)
            .setAction(STOP + id), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, if (incoming) RING else CHANNEL)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentTitle(if (incoming) "Visit request" else "Waiting for a visit")
            .setContentText(if (incoming) "Open Home to review." else "Camera and microphone are off.")
            .setContentIntent(open)
            .setOngoing(!incoming)
            .setTimeoutAfter(if (incoming) 35000L else 155000L)
            .addAction(Notification.Action.Builder(null, if (incoming) "Decline" else "Stop", dismiss).build())
            .build()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val session = pending?.get()
        when {
            session == null -> finish()
            intent?.action == STOP + session.ticket -> session.cancel()
            intent?.action == session.ticket -> {
                ticket = session.ticket
                running = this
                try {
                    startForeground(ID, notification(ticket, false))
                    handler.removeCallbacks(cutoff)
                    // Leave headroom before Android's short-service deadline.
                    handler.postDelayed(cutoff, 160000L)
                    session.started()
                } catch (_: RuntimeException) {
                    session.cancel()
                }
            }
            else -> if (running == null) stopSelfResult(startId)
        }
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?) = null
    override fun onTimeout(startId: Int) = finish()
    override fun onTimeout(startId: Int, fgsType: Int) = finish()

    private fun finish() {
        clear()
        stopSelf()
    }

    private fun clear() {
        handler.removeCallbacks(cutoff)
        if (running !== this) return
        running = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        getSystemService(NotificationManager::class.java).cancel(ID + 1)
        pending?.get()?.takeIf { it.ticket == ticket }?.cancel()
    }

    override fun onDestroy() {
        clear()
        super.onDestroy()
    }
}
