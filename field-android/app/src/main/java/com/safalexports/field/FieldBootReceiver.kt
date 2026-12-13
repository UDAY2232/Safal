package com.safalexports.field

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class FieldBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            val prefs = context.getSharedPreferences(FieldLocationService.PREFS_NAME, Context.MODE_PRIVATE)
            val savedToken = prefs.getString(FieldLocationService.KEY_TOKEN, "").orEmpty().trim()
            val savedApi = prefs.getString(FieldLocationService.KEY_API_BASE, FieldLocationService.DEFAULT_API_BASE).orEmpty()
            val savedSession = prefs.getString(FieldLocationService.KEY_SESSION_ID, "").orEmpty()
            val savedArea = prefs.getString(FieldLocationService.KEY_AREA_NAME, "").orEmpty()
            val savedDuty = prefs.getBoolean(FieldLocationService.KEY_DUTY_MODE, false)
            val savedShiftEnd = prefs.getString(FieldLocationService.KEY_SHIFT_END, "").orEmpty()
            if (savedToken.isNotEmpty()) {
                val svc = Intent(context, FieldLocationService::class.java).apply {
                    this.action = FieldLocationService.ACTION_START
                    putExtra(FieldLocationService.EXTRA_TOKEN, savedToken)
                    putExtra(FieldLocationService.EXTRA_API_BASE, savedApi)
                    putExtra(FieldLocationService.EXTRA_SESSION_ID, savedSession)
                    putExtra(FieldLocationService.EXTRA_AREA_NAME, savedArea)
                    putExtra(FieldLocationService.EXTRA_DUTY_MODE, savedDuty)
                    putExtra(FieldLocationService.EXTRA_SHIFT_END, savedShiftEnd)
                }
                try {
                    ContextCompat.startForegroundService(context, svc)
                } catch (_: Exception) {}
            }
        }
    }
}
