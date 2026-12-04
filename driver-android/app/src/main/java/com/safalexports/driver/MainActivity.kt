package com.safalexports.driver

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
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

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var launcherContainer: LinearLayout
    private lateinit var tokenInput: EditText
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private var pendingToken: String? = null
    private var pendingApiBase: String = SafalLocationService.DEFAULT_API_BASE
    private var bgPromptShown: Boolean = false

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
            text = "SAFAL Driver Live GPS App"
            textSize = 22f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
            gravity = Gravity.CENTER
            setPadding(0, 16, 0, 12)
        }

        val subtitle = TextView(this).apply {
            text = "Open your WhatsApp Driver Tracking link directly, or paste the link / token below to start uninterrupted background GPS tracking."
            textSize = 13f
            setTextColor(Color.parseColor("#475569"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, 32)
        }

        tokenInput = EditText(this).apply {
            hint = "Paste WhatsApp link or Trip Token..."
            textSize = 14f
            setBackgroundColor(Color.WHITE)
            setPadding(32, 28, 32, 28)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = 24
            }
        }

        val openButton = Button(this).apply {
            text = "Open Live Trip"
            textSize = 14f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#064D2B"))
            setPadding(32, 28, 32, 28)
            setOnClickListener {
                val token = extractToken(tokenInput.text?.toString().orEmpty())
                if (token.isEmpty()) {
                    Toast.makeText(this@MainActivity, "Enter valid SAFAL tracking link or token", Toast.LENGTH_SHORT).show()
                } else {
                    openDriverTripUrl(token)
                }
            }
        }

        launcherContainer.addView(badge)
        launcherContainer.addView(title)
        launcherContainer.addView(subtitle)
        launcherContainer.addView(tokenInput)
        launcherContainer.addView(openButton)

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

    private fun handleIncomingIntent(intent: Intent?) {
        val dataUri = intent?.data?.toString()
        val tokenFromIntent = extractToken(dataUri.orEmpty())
        if (tokenFromIntent.isNotEmpty()) {
            openDriverTripUrl(tokenFromIntent)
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

    private fun extractToken(raw: String): String {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return ""
        val idx = trimmed.indexOf("/track/")
        return if (idx >= 0) {
            trimmed.substring(idx + 7).substringBefore("?").substringBefore("#").trim('/')
        } else {
            trimmed.substringBefore("?").trim('/')
        }
    }

    private fun openDriverTripUrl(token: String) {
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

    private fun notifyWebPermissionState() {
        val fg = hasLocationPermissionInternal()
        val bg = hasAllTimeLocationInternal()
        if (::webView.isInitialized) {
            webView.post {
                webView.evaluateJavascript(
                    "window.onSafalNativePermissionResult && window.onSafalNativePermissionResult($fg, $bg);",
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
            .setNegativeButton("Later", null)
            .show()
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
    }
}
