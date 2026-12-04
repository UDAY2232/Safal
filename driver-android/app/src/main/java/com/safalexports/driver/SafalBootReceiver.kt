package com.safalexports.driver

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class SafalBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            val prefs = context.getSharedPreferences(SafalLocationService.PREFS_NAME, Context.MODE_PRIVATE)
            val savedToken = prefs.getString(SafalLocationService.KEY_TOKEN, "").orEmpty().trim()
            val savedApi = prefs.getString(SafalLocationService.KEY_API_BASE, SafalLocationService.DEFAULT_API_BASE).orEmpty()
            if (savedToken.isNotEmpty()) {
                val svc = Intent(context, SafalLocationService::class.java).apply {
                    this.action = SafalLocationService.ACTION_START
                    putExtra(SafalLocationService.EXTRA_TOKEN, savedToken)
                    putExtra(SafalLocationService.EXTRA_API_BASE, savedApi)
                }
                try {
                    ContextCompat.startForegroundService(context, svc)
                } catch (_: Exception) {}
            }
        }
    }
}
