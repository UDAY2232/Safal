package com.safalexports.field

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private var pendingToken: String? = null
    private var pendingApiBase: String = FieldLocationService.DEFAULT_API_BASE
    private var pendingSessionId: String = ""
    private var pendingAreaName: String = ""
    private var bgPromptShown: Boolean = false
    private var batteryPromptShown: Boolean = false

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback ?: return@registerForActivityResult
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        callback.onReceiveValue(uris)
        filePathCallback = null
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        val fine = grants[Manifest.permission.ACCESS_FINE_LOCATION] == true
        val coarse = grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        if (fine || coarse) {
            pendingToken?.let {
                startForegroundFieldService(it, pendingApiBase, pendingSessionId, pendingAreaName)
            }
            notifyWebPermissionState()
            promptAllTimeLocationIfNeeded(force = false)
        } else {
            notifyWebPermissionState()
            Toast.makeText(
                this,
                "Please allow Location permission so SAFAL can track field work inside allotted areas.",
                Toast.LENGTH_LONG
            ).show()
        }
    }

    private val bgLocationLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        notifyWebPermissionState()
        pendingToken?.let {
            startForegroundFieldService(it, pendingApiBase, pendingSessionId, pendingAreaName)
        }
        promptBatteryOptimizationIfNeeded()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        CookieManager.getInstance().setAcceptCookie(true)

        webView = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.MATCH_PARENT
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.setGeolocationEnabled(true)
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.mediaPlaybackRequiresUserGesture = false

            addJavascriptInterface(FieldBridge(), "SafalFieldBridge")

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val url = request?.url?.toString() ?: return false
                    if (url.startsWith("tel:") || url.startsWith("https://wa.me/") || url.startsWith("whatsapp:")) {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                        return true
                    }
                    return false
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onGeolocationPermissionsShowPrompt(
                    origin: String?,
                    callback: GeolocationPermissions.Callback?
                ) {
                    callback?.invoke(origin, true, false)
                }

                override fun onShowFileChooser(
                    webView: WebView?,
                    callback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    filePathCallback?.onReceiveValue(null)
                    filePathCallback = callback
                    val intent = fileChooserParams?.createIntent() ?: return false
                    fileChooserLauncher.launch(intent)
                    return true
                }
            }
        }

        root.addView(webView)
        setContentView(root)

        requestBasePermissions()
        webView.loadUrl(FieldLocationService.DEFAULT_WEB_URL)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }

    override fun onResume() {
        super.onResume()
        val prefs = getSharedPreferences(FieldLocationService.PREFS_NAME, Context.MODE_PRIVATE)
        val savedToken = prefs.getString(FieldLocationService.KEY_TOKEN, "").orEmpty()
        val savedApi = prefs.getString(FieldLocationService.KEY_API_BASE, FieldLocationService.DEFAULT_API_BASE).orEmpty()
        val savedSession = prefs.getString(FieldLocationService.KEY_SESSION_ID, "").orEmpty()
        val savedArea = prefs.getString(FieldLocationService.KEY_AREA_NAME, "").orEmpty()
        if (savedToken.isNotEmpty() && hasLocationPermissionInternal()) {
            startForegroundFieldService(savedToken, savedApi, savedSession, savedArea)
        }
    }

    private fun hasLocationPermissionInternal(): Boolean {
        val fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    private fun hasAllTimeLocationInternal(): Boolean {
        if (!hasLocationPermissionInternal()) return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    private fun notifyWebPermissionState() {
        val fg = hasLocationPermissionInternal()
        val bg = hasAllTimeLocationInternal()
        if (::webView.isInitialized) {
            webView.post {
                webView.evaluateJavascript(
                    "window.onSafalFieldPermissionResult && window.onSafalFieldPermissionResult($fg, $bg);",
                    null
                )
            }
        }
    }

    private fun promptAllTimeLocationIfNeeded(force: Boolean) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        if (hasAllTimeLocationInternal()) return
        if (!hasLocationPermissionInternal()) return
        if (!force && bgPromptShown) return
        bgPromptShown = true

        if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q) {
            bgLocationLauncher.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            return
        }

        AlertDialog.Builder(this)
            .setTitle("Allow Location All the Time")
            .setMessage("Tap \"Allow All Time\" below and choose \"Allow all the time\" so SAFAL continues tracking your field work even when your screen is OFF.")
            .setCancelable(true)
            .setPositiveButton("Allow All Time") { _, _ ->
                bgLocationLauncher.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            }
            .setNegativeButton("Later") { _, _ ->
                promptBatteryOptimizationIfNeeded()
            }
            .show()
    }

    @SuppressLint("BatteryLife")
    private fun promptBatteryOptimizationIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
        if (batteryPromptShown) return
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
        if (pm.isIgnoringBatteryOptimizations(packageName)) return
        batteryPromptShown = true

        try {
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:$packageName")
            }
            startActivity(intent)
        } catch (_: Exception) {}
    }

    private fun requestBasePermissions(forceAllTimePrompt: Boolean = false) {
        val needed = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.ACCESS_FINE_LOCATION)
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.ACCESS_COARSE_LOCATION)
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (needed.isNotEmpty()) {
            permissionLauncher.launch(needed.toTypedArray())
        } else {
            promptAllTimeLocationIfNeeded(force = forceAllTimePrompt)
        }
    }

    private fun startForegroundFieldService(authToken: String, apiBase: String, sessionId: String, areaName: String) {
        pendingToken = authToken
        pendingApiBase = apiBase
        pendingSessionId = sessionId
        pendingAreaName = areaName

        if (!hasLocationPermissionInternal()) {
            requestBasePermissions(forceAllTimePrompt = true)
            return
        }

        val svc = Intent(this, FieldLocationService::class.java).apply {
            action = FieldLocationService.ACTION_START
            putExtra(FieldLocationService.EXTRA_TOKEN, authToken)
            putExtra(FieldLocationService.EXTRA_API_BASE, apiBase)
            putExtra(FieldLocationService.EXTRA_SESSION_ID, sessionId)
            putExtra(FieldLocationService.EXTRA_AREA_NAME, areaName)
        }
        ContextCompat.startForegroundService(this, svc)
        promptAllTimeLocationIfNeeded(force = false)
        promptBatteryOptimizationIfNeeded()
    }

    private fun stopForegroundFieldService() {
        pendingToken = null
        val svc = Intent(this, FieldLocationService::class.java).apply {
            action = FieldLocationService.ACTION_STOP
        }
        startService(svc)
    }

    inner class FieldBridge {
        @JavascriptInterface
        fun isNativeApp(): Boolean = true

        @JavascriptInterface
        fun hasLocationPermission(): Boolean = hasLocationPermissionInternal()

        @JavascriptInterface
        fun hasAllTimeLocation(): Boolean = hasAllTimeLocationInternal()

        @JavascriptInterface
        fun isTrackingActive(): Boolean {
            val prefs = getSharedPreferences(FieldLocationService.PREFS_NAME, Context.MODE_PRIVATE)
            return prefs.getString(FieldLocationService.KEY_TOKEN, "").orEmpty().isNotBlank()
        }

        @JavascriptInterface
        fun requestAllTimeLocation() {
            runOnUiThread {
                requestBasePermissions(forceAllTimePrompt = true)
            }
        }

        @JavascriptInterface
        fun startFieldTracking(authToken: String, apiBase: String, sessionId: String, areaName: String) {
            runOnUiThread {
                val base = if (apiBase.isNotBlank()) apiBase else FieldLocationService.DEFAULT_API_BASE
                startForegroundFieldService(authToken.trim(), base.trim(), sessionId.trim(), areaName.trim())
            }
        }

        @JavascriptInterface
        fun stopFieldTracking() {
            runOnUiThread {
                stopForegroundFieldService()
            }
        }
    }
}
