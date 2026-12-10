package com.safalexports.driver

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import androidx.core.location.LocationManagerCompat
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var launcherContainer: LinearLayout
    private lateinit var tokenInput: EditText
    private lateinit var openButton: Button
    private lateinit var lookupStatusText: TextView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private var pendingToken: String? = null
    private var pendingApiBase: String = SafalLocationService.DEFAULT_API_BASE
    private var bgPromptShown: Boolean = false
    private var batteryPromptShown: Boolean = false
    private var locationOffDialogShown: Boolean = false
    private val lookupExecutor = Executors.newSingleThreadExecutor()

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
            pendingToken?.let { startForegroundLocationService(it, pendingApiBase) }
            notifyWebPermissionState()
            promptAllTimeLocationIfNeeded(force = false)
        } else {
            notifyWebPermissionState()
            Toast.makeText(this, "Please allow Location permission for SAFAL Live Tracking", Toast.LENGTH_LONG).show()
        }
    }

    private val bgLocationLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        notifyWebPermissionState()
        pendingToken?.let { startForegroundLocationService(it, pendingApiBase) }
        promptBatteryOptimizationIfNeeded()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        buildRootViews()
        requestBasePermissions()
        handleIncomingIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        val prefs = getSharedPreferences(SafalLocationService.PREFS_NAME, Context.MODE_PRIVATE)
        val savedToken = prefs.getString(SafalLocationService.KEY_TOKEN, "").orEmpty()
        if (savedToken.isNotEmpty() && !isDeviceLocationEnabledInternal()) {
            promptTurnOnLocationIfOff()
        } else {
            locationOffDialogShown = false
        }
        if (savedToken.isNotEmpty() && hasLocationPermissionInternal()) {
            startForegroundLocationService(savedToken, SafalLocationService.DEFAULT_API_BASE)
        }
        notifyWebPermissionState()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun buildRootViews() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#F5FBF6"))
        }

        launcherContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(48, 64, 48, 64)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.MATCH_PARENT
            )
        }

        val badge = TextView(this).apply {
            text = "SAFAL EXPORT & IMPORT PVT LTD"
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#087A3E"))
            gravity = Gravity.CENTER
        }

        val title = TextView(this).apply {
            text = "SAFAL Driver App"
            textSize = 23f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
            gravity = Gravity.CENTER
            setPadding(0, 16, 0, 10)
        }

        val subtitle = TextView(this).apply {
            text = "Enter your 10-digit Mobile Number OR Truck Number to automatically open your trip & live GPS."
            textSize = 14f
            setTextColor(Color.parseColor("#475569"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, 28)
        }

        tokenInput = EditText(this).apply {
            hint = "Mobile No. (e.g. 9876543210) or Truck No."
            textSize = 16f
            setSingleLine(true)
            inputType = InputType.TYPE_CLASS_TEXT
            setBackgroundColor(Color.WHITE)
            setPadding(36, 32, 36, 32)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = 20
            }
        }

        lookupStatusText = TextView(this).apply {
            text = ""
            textSize = 12f
            setTextColor(Color.parseColor("#DC2626"))
            gravity = Gravity.CENTER
            visibility = View.GONE
            setPadding(0, 14, 0, 0)
        }

        openButton = Button(this).apply {
            text = "START LIVE TRACKING"
            textSize = 15f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#064D2B"))
            setPadding(32, 30, 32, 30)
            setOnClickListener {
                val raw = tokenInput.text?.toString().orEmpty().trim()
                val directToken = extractTrackTokenFromUrlOrMessage(raw)
                if (directToken.isNotEmpty()) {
                    openDriverTripUrl(directToken)
                } else if (raw.length < 4) {
                    lookupStatusText.text = "Please enter your 10-digit Mobile Number or Truck Number"
                    lookupStatusText.visibility = View.VISIBLE
                } else {
                    lookupAndOpenTrip(raw)
                }
            }
        }

        launcherContainer.addView(badge)
        launcherContainer.addView(title)
        launcherContainer.addView(subtitle)
        launcherContainer.addView(tokenInput)
        launcherContainer.addView(openButton)
        launcherContainer.addView(lookupStatusText)

        webView = WebView(this).apply {
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.MATCH_PARENT
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.setGeolocationEnabled(true)
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.mediaPlaybackRequiresUserGesture = false

            addJavascriptInterface(NativeBridge(), "SafalNativeAndroid")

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

        root.addView(launcherContainer)
        root.addView(webView)
        setContentView(root)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && ::launcherContainer.isInitialized && launcherContainer.visibility == View.VISIBLE) {
            val clipToken = extractTokenFromClipboard()
            if (clipToken.isNotEmpty()) {
                openDriverTripUrl(clipToken)
            }
        }
    }

    private fun handleIncomingIntent(intent: Intent?) {
        val dataUri = intent?.data?.toString()
        val tokenFromIntent = extractTrackTokenFromUrlOrMessage(dataUri.orEmpty())
        if (tokenFromIntent.isNotEmpty()) {
            openDriverTripUrl(tokenFromIntent)
            return
        }

        val clipToken = extractTokenFromClipboard()
        if (clipToken.isNotEmpty()) {
            openDriverTripUrl(clipToken)
            return
        }

        val prefs = getSharedPreferences(SafalLocationService.PREFS_NAME, Context.MODE_PRIVATE)
        val savedToken = prefs.getString(SafalLocationService.KEY_TOKEN, "").orEmpty()
        if (savedToken.isNotEmpty()) {
            openDriverTripUrl(savedToken)
        } else {
            launcherContainer.visibility = View.VISIBLE
            webView.visibility = View.GONE
        }
    }

    private fun extractTrackTokenFromUrlOrMessage(raw: String): String {
        val trimmed = raw.trim()
        val idx = trimmed.indexOf("/track/")
        if (idx < 0) return ""
        val after = trimmed.substring(idx + 7)
        val candidate = after.split("?", "#", " ", "\n", "\r", "\t").firstOrNull().orEmpty().trim('/')
        return if (candidate.length >= 12) candidate else ""
    }

    private fun extractTokenFromClipboard(): String {
        return try {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return ""
            val clip = cm.primaryClip ?: return ""
            if (clip.itemCount == 0) return ""
            val text = clip.getItemAt(0)?.coerceToText(this)?.toString().orEmpty()
            extractTrackTokenFromUrlOrMessage(text)
        } catch (_: Exception) {
            ""
        }
    }

    private fun lookupAndOpenTrip(query: String) {
        openButton.isEnabled = false
        openButton.text = "FINDING YOUR TRIP..."
        lookupStatusText.visibility = View.GONE

        lookupExecutor.execute {
            var conn: HttpURLConnection? = null
            try {
                val encoded = URLEncoder.encode(query.trim(), "UTF-8")
                val url = URL("${SafalLocationService.DEFAULT_API_BASE}/tracking/driver-lookup?q=$encoded")
                conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 10_000
                    readTimeout = 10_000
                }
                val code = conn.responseCode
                val body = if (code in 200..299) {
                    conn.inputStream.bufferedReader().use { it.readText() }
                } else {
                    conn.errorStream?.bufferedReader()?.use { it.readText() }.orEmpty()
                }
                val json = JSONObject(body.ifBlank { "{}" })
                val foundToken = json.optString("token", "")
                val errMsg = json.optString("error", "No active trip found. Check Mobile/Truck Number.")

                runOnUiThread {
                    openButton.isEnabled = true
                    openButton.text = "START LIVE TRACKING"
                    if (code in 200..299 && foundToken.isNotBlank()) {
                        openDriverTripUrl(foundToken)
                    } else {
                        lookupStatusText.text = errMsg
                        lookupStatusText.visibility = View.VISIBLE
                    }
                }
            } catch (_: Exception) {
                runOnUiThread {
                    openButton.isEnabled = true
                    openButton.text = "START LIVE TRACKING"
                    lookupStatusText.text = "Network error. Check mobile internet and try again."
                    lookupStatusText.visibility = View.VISIBLE
                }
            } finally {
                conn?.disconnect()
            }
        }
    }

    private fun openDriverTripUrl(token: String) {
        getSharedPreferences(SafalLocationService.PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(SafalLocationService.KEY_TOKEN, token)
            .apply()
        pendingToken = token
        if (hasLocationPermissionInternal()) {
            startForegroundLocationService(token, SafalLocationService.DEFAULT_API_BASE)
            promptBatteryOptimizationIfNeeded()
        }
        launcherContainer.visibility = View.GONE
        webView.visibility = View.VISIBLE
        webView.loadUrl("https://safalexports.com/track/$token")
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

    private fun isDeviceLocationEnabledInternal(): Boolean {
        val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return false
        return try {
            LocationManagerCompat.isLocationEnabled(lm)
        } catch (_: Exception) {
            lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
        }
    }

    private fun openDeviceLocationSettings() {
        try {
            startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))
        } catch (_: Exception) {}
    }

    private fun promptTurnOnLocationIfOff() {
        if (locationOffDialogShown || isDeviceLocationEnabledInternal()) return
        locationOffDialogShown = true
        AlertDialog.Builder(this)
            .setTitle("Turn ON Phone Location")
            .setMessage("SAFAL Live Tracking needs your phone Location turned ON so dispatch can track your truck even when the screen is off.")
            .setCancelable(true)
            .setPositiveButton("Turn ON Location") { _, _ ->
                locationOffDialogShown = false
                openDeviceLocationSettings()
            }
            .setNegativeButton("Later") { _, _ -> }
            .show()
    }

    private fun notifyWebPermissionState() {
        val fg = hasLocationPermissionInternal()
        val bg = hasAllTimeLocationInternal()
        val locEnabled = isDeviceLocationEnabledInternal()
        if (::webView.isInitialized) {
            webView.post {
                webView.evaluateJavascript(
                    "window.onSafalNativePermissionResult && window.onSafalNativePermissionResult($fg, $bg, $locEnabled);",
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

        // Android 11+ requires directing the user to Settings to select "Allow all the time"
        AlertDialog.Builder(this)
            .setTitle("Allow Location All the Time")
            .setMessage("Tap \"Allow All Time\" below, then select \"Allow all the time\" so SAFAL shows your live route continuously.")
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

    private fun startForegroundLocationService(token: String, apiBase: String) {
        pendingToken = token
        pendingApiBase = apiBase
        val hasFine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) {
            requestBasePermissions()
            return
        }
        val serviceIntent = Intent(this, SafalLocationService::class.java).apply {
            action = SafalLocationService.ACTION_START
            putExtra(SafalLocationService.EXTRA_TOKEN, token)
            putExtra(SafalLocationService.EXTRA_API_BASE, apiBase)
        }
        ContextCompat.startForegroundService(this, serviceIntent)
    }

    private fun stopForegroundLocationService() {
        val serviceIntent = Intent(this, SafalLocationService::class.java).apply {
            action = SafalLocationService.ACTION_STOP
        }
        startService(serviceIntent)
    }

    inner class NativeBridge {
        @JavascriptInterface
        fun isNativeApp(): Boolean = true

        @JavascriptInterface
        fun hasLocationPermission(): Boolean = hasLocationPermissionInternal()

        @JavascriptInterface
        fun hasAllTimeLocation(): Boolean = hasAllTimeLocationInternal()

        @JavascriptInterface
        fun isDeviceLocationEnabled(): Boolean = isDeviceLocationEnabledInternal()

        @JavascriptInterface
        fun openLocationSettings() {
            runOnUiThread {
                openDeviceLocationSettings()
            }
        }

        @JavascriptInterface
        fun requestAllTimeLocation() {
            runOnUiThread {
                requestBasePermissions(forceAllTimePrompt = true)
            }
        }

        @JavascriptInterface
        fun startForegroundTracking(token: String, apiBase: String) {
            runOnUiThread {
                val base = if (apiBase.isNotBlank()) apiBase else SafalLocationService.DEFAULT_API_BASE
                startForegroundLocationService(token.trim(), base)
            }
        }

        @JavascriptInterface
        fun stopForegroundTracking() {
            runOnUiThread {
                stopForegroundLocationService()
            }
        }

        @JavascriptInterface
        fun clearSavedToken() {
            runOnUiThread {
                getSharedPreferences(SafalLocationService.PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .remove(SafalLocationService.KEY_TOKEN)
                    .apply()
                stopForegroundLocationService()
                webView.visibility = View.GONE
                launcherContainer.visibility = View.VISIBLE
            }
        }
    }
}
