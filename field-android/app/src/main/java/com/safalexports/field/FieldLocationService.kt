package com.safalexports.field

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

class FieldLocationService : Service() {

    companion object {
        const val CHANNEL_ID = "safal_field_tracking"
        const val NOTIFICATION_ID = 8001
        const val ALARM_REQUEST_CODE = 8002
        const val ACTION_START = "com.safalexports.field.ACTION_START"
        const val ACTION_STOP = "com.safalexports.field.ACTION_STOP"
        const val ACTION_HEARTBEAT = "com.safalexports.field.ACTION_HEARTBEAT"
        const val EXTRA_TOKEN = "extra_auth_token"
        const val EXTRA_API_BASE = "extra_api_base"
        const val EXTRA_SESSION_ID = "extra_session_id"
        const val EXTRA_AREA_NAME = "extra_area_name"
        const val PREFS_NAME = "safal_field_prefs"
        const val KEY_TOKEN = "active_auth_token"
        const val KEY_API_BASE = "active_api_base"
        const val KEY_SESSION_ID = "active_session_id"
        const val KEY_AREA_NAME = "active_area_name"
        const val DEFAULT_API_BASE = "https://safalexports.com/api"
        const val DEFAULT_WEB_URL = "https://safalexports.com"
    }

    private var locationManager: LocationManager? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private val networkExecutor = Executors.newSingleThreadExecutor()
    private val heartbeatHandler = Handler(Looper.getMainLooper())

    private var activeAuthToken: String = ""
    private var activeApiBase: String = DEFAULT_API_BASE
    private var activeSessionId: String = ""
    private var activeAreaName: String = ""
    private var lastBestLocation: Location? = null
    private var lastFixReceivedAtMs: Long = 0L
    private var lastSentAtMs: Long = 0L
    private var consecutiveInvalidCount: Int = 0
    private var listenersStarted: Boolean = false

    private val locationListener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            if (!shouldAcceptCandidate(location)) return
            lastBestLocation = location
            lastFixReceivedAtMs = System.currentTimeMillis()
            sendLocationPing(location)
        }

        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
        override fun onProviderEnabled(provider: String) {}
        override fun onProviderDisabled(provider: String) {}
    }

    private val heartbeatRunnable = object : Runnable {
        override fun run() {
            if (activeAuthToken.isNotBlank()) {
                performHeartbeatTick()
                heartbeatHandler.postDelayed(this, 15_000L)
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopTrackingCleanly()
            stopSelf()
            return START_NOT_STICKY
        }

        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val tokenFromIntent = intent?.getStringExtra(EXTRA_TOKEN)?.trim().orEmpty()
        val apiFromIntent = intent?.getStringExtra(EXTRA_API_BASE)?.trim().orEmpty()
        val sessionFromIntent = intent?.getStringExtra(EXTRA_SESSION_ID)?.trim().orEmpty()
        val areaFromIntent = intent?.getStringExtra(EXTRA_AREA_NAME)?.trim().orEmpty()

        val nextToken = if (tokenFromIntent.isNotEmpty()) tokenFromIntent else prefs.getString(KEY_TOKEN, "").orEmpty()
        val tokenChanged = nextToken.isNotEmpty() && nextToken != activeAuthToken
        activeAuthToken = nextToken
        activeApiBase = if (apiFromIntent.isNotEmpty()) apiFromIntent else prefs.getString(KEY_API_BASE, DEFAULT_API_BASE).orEmpty()
        activeSessionId = if (sessionFromIntent.isNotEmpty()) sessionFromIntent else prefs.getString(KEY_SESSION_ID, "").orEmpty()
        activeAreaName = if (areaFromIntent.isNotEmpty()) areaFromIntent else prefs.getString(KEY_AREA_NAME, "Assigned Territory").orEmpty()

        if (activeAuthToken.isEmpty()) {
            stopSelf()
            return START_NOT_STICKY
        }

        if (tokenChanged) {
            consecutiveInvalidCount = 0
        }

        prefs.edit()
            .putString(KEY_TOKEN, activeAuthToken)
            .putString(KEY_API_BASE, activeApiBase)
            .putString(KEY_SESSION_ID, activeSessionId)
            .putString(KEY_AREA_NAME, activeAreaName)
            .apply()

        createNotificationChannel()
        val label = if (activeAreaName.isNotBlank()) activeAreaName else "Assigned Territory"
        val notification = buildNotification("Live GPS Active ($label) • Screen-OFF tracking ON")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        acquireWakeLock()

        if (intent?.action == ACTION_HEARTBEAT && listenersStarted) {
            performHeartbeatTick()
        } else {
            startLocationUpdates()
            heartbeatHandler.removeCallbacks(heartbeatRunnable)
            heartbeatHandler.postDelayed(heartbeatRunnable, 15_000L)
        }

        scheduleDozeAlarm()
        return START_STICKY
    }

    private fun shouldAcceptCandidate(candidate: Location): Boolean {
        val current = lastBestLocation ?: return true
        val now = System.currentTimeMillis()
        val currentAgeMs = now - lastFixReceivedAtMs
        val candidateProvider = candidate.provider.orEmpty().lowercase(Locale.ROOT)
        val currentProvider = current.provider.orEmpty().lowercase(Locale.ROOT)
        val candidateAcc = if (candidate.hasAccuracy()) candidate.accuracy else 999f
        val currentAcc = if (current.hasAccuracy()) current.accuracy else 999f

        if (candidateProvider == LocationManager.NETWORK_PROVIDER &&
            (currentProvider == LocationManager.GPS_PROVIDER || currentProvider == "fused") &&
            currentAgeMs < 60_000L &&
            currentAcc <= 60f &&
            candidateAcc > 70f
        ) {
            return false
        }
        return true
    }

    private fun performHeartbeatTick() {
        val now = System.currentTimeMillis()
        if (now - lastFixReceivedAtMs > 18_000L) {
            requestFreshSingleFix()
        }
        val loc = lastBestLocation ?: getLastKnownBestLocation()
        if (loc != null && now - lastSentAtMs >= 14_000L) {
            sendLocationPing(loc)
        }
    }

    private fun requestFreshSingleFix() {
        val lm = locationManager ?: (getSystemService(Context.LOCATION_SERVICE) as? LocationManager) ?: return
        val hasFine = ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) return

        val preferredProvider = when {
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && lm.isProviderEnabled(LocationManager.FUSED_PROVIDER) -> LocationManager.FUSED_PROVIDER
            lm.isProviderEnabled(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
            lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
            else -> return
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                lm.getCurrentLocation(preferredProvider, null, ContextCompat.getMainExecutor(this)) { loc ->
                    if (loc != null && shouldAcceptCandidate(loc)) {
                        lastBestLocation = loc
                        lastFixReceivedAtMs = System.currentTimeMillis()
                        sendLocationPing(loc)
                    }
                }
            } else {
                @Suppress("DEPRECATION")
                lm.requestSingleUpdate(preferredProvider, object : LocationListener {
                    override fun onLocationChanged(location: Location) {
                        if (shouldAcceptCandidate(location)) {
                            lastBestLocation = location
                            lastFixReceivedAtMs = System.currentTimeMillis()
                            sendLocationPing(location)
                        }
                    }
                    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
                    override fun onProviderEnabled(provider: String) {}
                    override fun onProviderDisabled(provider: String) {}
                }, Looper.getMainLooper())
            }
        } catch (_: Exception) {}
    }

    private fun scheduleDozeAlarm() {
        try {
            val am = getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            val pi = buildHeartbeatPendingIntent()
            val triggerAt = System.currentTimeMillis() + 30_000L
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi)
            } else {
                am.set(AlarmManager.RTC_WAKEUP, triggerAt, pi)
            }
        } catch (_: Exception) {}
    }

    private fun cancelDozeAlarm() {
        try {
            val am = getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            am.cancel(buildHeartbeatPendingIntent())
        } catch (_: Exception) {}
    }

    private fun buildHeartbeatPendingIntent(): PendingIntent {
        val intent = Intent(this, FieldLocationService::class.java).apply {
            action = ACTION_HEARTBEAT
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PendingIntent.getForegroundService(this, ALARM_REQUEST_CODE, intent, flags)
        } else {
            PendingIntent.getService(this, ALARM_REQUEST_CODE, intent, flags)
        }
    }

    private fun acquireWakeLock() {
        try {
            if (wakeLock?.isHeld == true) return
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SafalField::GpsWakeLock").apply {
                acquire(24 * 60 * 60 * 1000L)
            }
        } catch (_: Exception) {}
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
            wakeLock = null
        } catch (_: Exception) {}
    }

    private fun startLocationUpdates() {
        val lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        locationManager = lm

        val hasFine = ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) return

        try {
            lm.removeUpdates(locationListener)
        } catch (_: Exception) {}

        val providers = listOfNotNull(
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && lm.isProviderEnabled(LocationManager.FUSED_PROVIDER)) LocationManager.FUSED_PROVIDER else null,
            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) LocationManager.GPS_PROVIDER else null,
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) LocationManager.NETWORK_PROVIDER else null
        )

        for (provider in providers) {
            val minDist = if (provider == LocationManager.NETWORK_PROVIDER) 60f else 5f
            val minTime = if (provider == LocationManager.NETWORK_PROVIDER) 30_000L else 6_000L
            try {
                lm.requestLocationUpdates(provider, minTime, minDist, locationListener, Looper.getMainLooper())
            } catch (_: Exception) {}
        }

        listenersStarted = true

        getLastKnownBestLocation()?.let {
            lastBestLocation = it
            lastFixReceivedAtMs = System.currentTimeMillis()
            sendLocationPing(it)
        }
        requestFreshSingleFix()
    }

    private fun getLastKnownBestLocation(): Location? {
        val lm = locationManager ?: return null
        val hasFine = ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) return null

        var best: Location? = null
        for (p in lm.getProviders(true)) {
            try {
                val candidate = lm.getLastKnownLocation(p) ?: continue
                if (best == null) {
                    best = candidate
                } else {
                    val timeDiff = candidate.time - best.time
                    val candidateAcc = if (candidate.hasAccuracy()) candidate.accuracy else 999f
                    val bestAcc = if (best.hasAccuracy()) best.accuracy else 999f
                    if (timeDiff > 30_000L || (timeDiff > -15_000L && candidateAcc < bestAcc)) {
                        best = candidate
                    }
                }
            } catch (_: Exception) {}
        }
        return best
    }

    private fun getBatteryPercent(): Int? {
        return try {
            val bm = getSystemService(Context.BATTERY_SERVICE) as BatteryManager
            val level = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
            if (level in 0..100) level else null
        } catch (_: Exception) {
            null
        }
    }

    private fun sendLocationPing(location: Location) {
        val authToken = activeAuthToken
        if (authToken.isBlank()) return
        lastSentAtMs = System.currentTimeMillis()
        val apiBase = activeApiBase.trimEnd('/')
        val battery = getBatteryPercent()

        networkExecutor.execute {
            var conn: HttpURLConnection? = null
            try {
                val url = URL("$apiBase/field/tracking/ping")
                conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 10_000
                    readTimeout = 10_000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("Authorization", "Bearer $authToken")
                }

                val payload = JSONObject().apply {
                    if (activeSessionId.isNotBlank()) {
                        put("sessionId", activeSessionId)
                    }
                    put("lat", location.latitude)
                    put("lng", location.longitude)
                    put("accuracy", location.accuracy.toDouble())
                    if (location.hasSpeed() && location.speed > 0f) {
                        put("speed", location.speed.toDouble())
                    }
                    if (location.hasBearing()) {
                        put("bearing", location.bearing.toDouble())
                    }
                    if (battery != null) {
                        put("batteryLevel", battery)
                    }
                    put("source", "ANDROID_APK")
                }

                OutputStreamWriter(conn.outputStream).use { writer ->
                    writer.write(payload.toString())
                    writer.flush()
                }
                val code = conn.responseCode
                if (code in 200..299) {
                    consecutiveInvalidCount = 0
                    val timeStr = SimpleDateFormat("hh:mm:ss a", Locale.getDefault()).format(Date())
                    val accStr = if (location.hasAccuracy()) "±${location.accuracy.toInt()}m" else "GPS"
                    val areaPrefix = if (activeAreaName.isNotBlank()) "$activeAreaName • " else ""
                    updateNotificationText("${areaPrefix}Live GPS ($accStr) • Sent $timeStr")
                } else if (code == 401 || code == 403 || code == 404) {
                    consecutiveInvalidCount++
                    if (consecutiveInvalidCount >= 3) {
                        stopTrackingCleanly()
                        stopSelf()
                    }
                }
            } catch (_: Exception) {
                // Retry next cycle on transient mobile network outage
            } finally {
                conn?.disconnect()
            }
        }
    }

    private fun updateNotificationText(text: String) {
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(NOTIFICATION_ID, buildNotification(text))
        } catch (_: Exception) {}
    }

    private fun stopTrackingCleanly() {
        listenersStarted = false
        heartbeatHandler.removeCallbacks(heartbeatRunnable)
        cancelDozeAlarm()
        try {
            locationManager?.removeUpdates(locationListener)
        } catch (_: Exception) {}
        releaseWakeLock()
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .remove(KEY_TOKEN)
            .remove(KEY_SESSION_ID)
            .remove(KEY_AREA_NAME)
            .apply()
        activeAuthToken = ""
        activeSessionId = ""
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (activeAuthToken.isNotBlank()) {
            scheduleDozeAlarm()
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        listenersStarted = false
        heartbeatHandler.removeCallbacks(heartbeatRunnable)
        try {
            locationManager?.removeUpdates(locationListener)
        } catch (_: Exception) {}
        releaseWakeLock()
        super.onDestroy()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "SAFAL Field Staff Live GPS",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Keeps SAFAL field employee GPS tracking active in background when screen is off."
            }
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(contentText: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val pendingIntent = PendingIntent.getActivity(this, 0, openIntent, pendingFlags)

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle("SAFAL Field Shift GPS Active")
            .setContentText(contentText)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(pendingIntent)
            .build()
    }
}
