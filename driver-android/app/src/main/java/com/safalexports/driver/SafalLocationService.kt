package com.safalexports.driver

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
import android.provider.Settings
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

class SafalLocationService : Service() {

    companion object {
        const val CHANNEL_ID = "safal_driver_tracking"
        const val ALERT_CHANNEL_ID = "safal_driver_location_alert"
        const val NOTIFICATION_ID = 7001
        const val ALARM_REQUEST_CODE = 7002
        const val ALERT_NOTIFICATION_ID = 7003
        const val ACTION_START = "com.safalexports.driver.ACTION_START"
        const val ACTION_STOP = "com.safalexports.driver.ACTION_STOP"
        const val ACTION_HEARTBEAT = "com.safalexports.driver.ACTION_HEARTBEAT"
        const val EXTRA_TOKEN = "extra_token"
        const val EXTRA_API_BASE = "extra_api_base"
        const val PREFS_NAME = "safal_driver_prefs"
        const val KEY_TOKEN = "active_token"
        const val KEY_API_BASE = "active_api_base"
        const val DEFAULT_API_BASE = "https://safalexports.com/api"
    }

    private var locationManager: LocationManager? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private val networkExecutor = Executors.newSingleThreadExecutor()
    private val heartbeatHandler = Handler(Looper.getMainLooper())

    private var activeToken: String = ""
    private var activeApiBase: String = DEFAULT_API_BASE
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
        override fun onProviderEnabled(provider: String) {
            if (isDeviceLocationEnabled()) {
                clearLocationOffAlert()
                startLocationUpdates()
            }
        }
        override fun onProviderDisabled(provider: String) {
            if (!isDeviceLocationEnabled()) {
                showLocationOffAlert()
            }
        }
    }

    private val heartbeatRunnable = object : Runnable {
        override fun run() {
            if (activeToken.isNotBlank()) {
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

        val nextToken = if (tokenFromIntent.isNotEmpty()) tokenFromIntent else prefs.getString(KEY_TOKEN, "").orEmpty()
        val tokenChanged = nextToken.isNotEmpty() && nextToken != activeToken
        activeToken = nextToken
        activeApiBase = if (apiFromIntent.isNotEmpty()) apiFromIntent else prefs.getString(KEY_API_BASE, DEFAULT_API_BASE).orEmpty()

        if (activeToken.isEmpty()) {
            stopSelf()
            return START_NOT_STICKY
        }

        if (tokenChanged) {
            consecutiveInvalidCount = 0
        }

        prefs.edit()
            .putString(KEY_TOKEN, activeToken)
            .putString(KEY_API_BASE, activeApiBase)
            .apply()

        createNotificationChannel()
        val notification = buildNotification("Live GPS Active • SAFAL Cold-Chain Transit")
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

        // Never let a coarse network fix replace a recent accurate GPS/Fused fix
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

    private fun isDeviceLocationEnabled(): Boolean {
        val lm = locationManager ?: (getSystemService(Context.LOCATION_SERVICE) as? LocationManager) ?: return false
        return try {
            LocationManagerCompat.isLocationEnabled(lm)
        } catch (_: Exception) {
            lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
        }
    }

    private fun showLocationOffAlert() {
        updateNotificationText("Location is OFF! Tap to turn ON phone Location")
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val settingsIntent = Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val pi = PendingIntent.getActivity(this, 7004, settingsIntent, flags)
            val alert = NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_dialog_alert)
                .setContentTitle("Phone Location is OFF!")
                .setContentText("Tap here to turn ON Location so SAFAL live tracking stays active.")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setOngoing(true)
                .setContentIntent(pi)
                .build()
            nm.notify(ALERT_NOTIFICATION_ID, alert)
        } catch (_: Exception) {}
    }

    private fun clearLocationOffAlert() {
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.cancel(ALERT_NOTIFICATION_ID)
        } catch (_: Exception) {}
    }

    private fun performHeartbeatTick() {
        acquireWakeLock()
        if (!isDeviceLocationEnabled()) {
            showLocationOffAlert()
            return
        }
        clearLocationOffAlert()
        val now = System.currentTimeMillis()
        // If passive listeners haven't given a fresh fix in > 18s (screen off / Doze), actively trigger a single GPS fix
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
        val intent = Intent(this, SafalLocationService::class.java).apply {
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
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SafalDriver::GpsWakeLock").apply {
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
        val token = activeToken
        if (token.isBlank()) return
        lastSentAtMs = System.currentTimeMillis()
        val apiBase = activeApiBase.trimEnd('/')
        val battery = getBatteryPercent()

        networkExecutor.execute {
            var conn: HttpURLConnection? = null
            try {
                val url = URL("$apiBase/tracking/driver/$token/ping")
                conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 10_000
                    readTimeout = 10_000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                }

                val payload = JSONObject().apply {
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
                    updateNotificationText("Live GPS Active ($accStr) • Sent $timeStr")
                } else if (code == 400) {
                    consecutiveInvalidCount = 0
                    updateNotificationText("GPS Signal Wait • Retrying fix...")
                } else if (code == 403 || code == 404) {
                    consecutiveInvalidCount++
                    // Only permanently stop after 5 consecutive confirmed revocations (~75s) so temporary shifts/restores don't wipe token
                    if (consecutiveInvalidCount >= 5) {
                        stopTrackingCleanly()
                        stopSelf()
                    }
                }
            } catch (_: Exception) {
                // Keep service running on transient mobile network drop; next interval retries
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
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().remove(KEY_TOKEN).apply()
        activeToken = ""
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Re-schedule heartbeat alarm if user swipes the app away from Recents while trip is active
        if (activeToken.isNotBlank()) {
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
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(
                CHANNEL_ID,
                "SAFAL Driver Live GPS",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Keeps SAFAL truck location active in background even when screen is locked."
            }
            nm.createNotificationChannel(channel)

            val alertChannel = NotificationChannel(
                ALERT_CHANNEL_ID,
                "SAFAL Location OFF Alert",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Alerts the driver immediately if phone Location is turned off during an active trip."
            }
            nm.createNotificationChannel(alertChannel)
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
            .setContentTitle("SAFAL Driver Tracking Active")
            .setContentText(contentText)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(pendingIntent)
            .build()
    }
}
