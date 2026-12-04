package com.safalexports.driver

import android.Manifest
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
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class SafalLocationService : Service() {

    companion object {
        const val CHANNEL_ID = "safal_driver_tracking"
        const val NOTIFICATION_ID = 7001
        const val ACTION_START = "com.safalexports.driver.ACTION_START"
        const val ACTION_STOP = "com.safalexports.driver.ACTION_STOP"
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
    private var lastSentAtMs: Long = 0L

    private val locationListener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            lastBestLocation = location
            sendLocationPing(location)
        }

        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
        override fun onProviderEnabled(provider: String) {}
        override fun onProviderDisabled(provider: String) {}
    }

    private val heartbeatRunnable = object : Runnable {
        override fun run() {
            if (activeToken.isNotBlank()) {
                val loc = lastBestLocation ?: getLastKnownBestLocation()
                if (loc != null && System.currentTimeMillis() - lastSentAtMs >= 10_000L) {
                    sendLocationPing(loc)
                }
                heartbeatHandler.postDelayed(this, 12_000L)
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

        activeToken = if (tokenFromIntent.isNotEmpty()) tokenFromIntent else prefs.getString(KEY_TOKEN, "").orEmpty()
        activeApiBase = if (apiFromIntent.isNotEmpty()) apiFromIntent else prefs.getString(KEY_API_BASE, DEFAULT_API_BASE).orEmpty()

        if (activeToken.isEmpty()) {
            stopSelf()
            return START_NOT_STICKY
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
        startLocationUpdates()
        heartbeatHandler.removeCallbacks(heartbeatRunnable)
        heartbeatHandler.postDelayed(heartbeatRunnable, 12_000L)

        return START_STICKY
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
            try {
                lm.requestLocationUpdates(provider, 8_000L, 10f, locationListener, Looper.getMainLooper())
            } catch (_: Exception) {}
        }

        getLastKnownBestLocation()?.let {
            lastBestLocation = it
            sendLocationPing(it)
        }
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
                if (best == null || candidate.time > best.time) {
                    best = candidate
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
                if (code == 403 || code == 404) {
                    // Link revoked or expired -> stop background service cleanly
                    stopTrackingCleanly()
                    stopSelf()
                }
            } catch (_: Exception) {
                // Keep service running on transient mobile network drop; next interval retries
            } finally {
                conn?.disconnect()
            }
        }
    }

    private fun stopTrackingCleanly() {
        heartbeatHandler.removeCallbacks(heartbeatRunnable)
        try {
            locationManager?.removeUpdates(locationListener)
        } catch (_: Exception) {}
        releaseWakeLock()
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().remove(KEY_TOKEN).apply()
        activeToken = ""
    }

    override fun onDestroy() {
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
                "SAFAL Driver Live GPS",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Keeps SAFAL truck location active in background even when screen is locked."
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
            .setContentTitle("SAFAL Driver Tracking Active")
            .setContentText(contentText)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(pendingIntent)
            .build()
    }
}
