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
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.util.TypedValue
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
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var launcherContainer: ScrollView
    private lateinit var tokenInput: EditText
    private lateinit var openButton: Button
    private lateinit var lookupStatusText: TextView
    private lateinit var locationStatusPill: TextView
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
        refreshLauncherPermissionUi()
        if (fine || coarse) {
            pendingToken?.let { startForegroundLocationService(it, pendingApiBase) }
            notifyWebPermissionState()
        } else {
            notifyWebPermissionState()
            Toast.makeText(this, "Please allow Location permission for SAFAL Live Tracking", Toast.LENGTH_LONG).show()
        }
    }

    private val bgLocationLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        refreshLauncherPermissionUi()
        notifyWebPermissionState()
        pendingToken?.let { startForegroundLocationService(it, pendingApiBase) }
        promptBatteryOptimizationIfNeeded()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_NO)
        super.onCreate(savedInstanceState)

        buildRootViews()
        refreshLauncherPermissionUi()
        requestBasePermissions(forceAllTimePrompt = false)
        handleIncomingIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        refreshLauncherPermissionUi()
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

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics
        ).toInt()
    }

    private fun makeRoundedDrawable(
        fillHex: String,
        radiusDp: Int,
        strokeHex: String? = null,
        strokeDp: Int = 1
    ): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(radiusDp).toFloat()
            setColor(Color.parseColor(fillHex))
            if (strokeHex != null) {
                setStroke(dp(strokeDp), Color.parseColor(strokeHex))
            }
        }
    }

    private fun refreshLauncherPermissionUi() {
        if (!::locationStatusPill.isInitialized) return
        val hasLoc = hasLocationPermissionInternal()
        val hasAllTime = hasAllTimeLocationInternal()
        if (hasLoc) {
            locationStatusPill.text = if (hasAllTime) {
                "✓ Location Allowed All the Time · Screen-Off GPS Active"
            } else {
                "✓ Location Allowed · Live & Screen-Off GPS Active"
            }
            locationStatusPill.setTextColor(Color.parseColor("#065F46"))
            locationStatusPill.background = makeRoundedDrawable("#ECFDF5", 12, "#A7F3D0", 1)
        } else {
            locationStatusPill.text = "● Tap Here to Allow Location (1-Tap In-App)"
            locationStatusPill.setTextColor(Color.parseColor("#92400E"))
            locationStatusPill.background = makeRoundedDrawable("#FFFBEB", 12, "#F59E0B", 1)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun buildRootViews() {
        WindowCompat.setDecorFitsSystemWindows(window, true)
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.parseColor("#064D2B")
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.parseColor("#EAF4EE")
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = true
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#064D2B"))
        }

        ViewCompat.setOnApplyWindowInsetsListener(root) { v, windowInsets ->
            val bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            windowInsets
        }

        launcherContainer = ScrollView(this).apply {
            isFillViewport = true
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.MATCH_PARENT
            )
        }

        val outerWrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(20), dp(32), dp(20), dp(32))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(28), dp(24), dp(24))
            background = makeRoundedDrawable("#FFFFFF", 24, "#CFE3D5", 1)
            elevation = dp(6).toFloat()
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val badge = TextView(this).apply {
            text = "SAFAL EXPORT & IMPORT PVT LTD"
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#064D2B"))
            gravity = Gravity.CENTER
            setPadding(dp(14), dp(7), dp(14), dp(7))
            background = makeRoundedDrawable("#E7F5EC", 20, "#BCE0C8", 1)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                gravity = Gravity.CENTER_HORIZONTAL
            }
        }

        val title = TextView(this).apply {
            text = "SAFAL Driver App"
            textSize = 23f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#0B2818"))
            gravity = Gravity.CENTER
            setPadding(0, dp(16), 0, dp(6))
        }

        val subtitle = TextView(this).apply {
            text = "Enter your 10-digit Mobile Number OR Truck Number to automatically open your assigned trip & live route."
            textSize = 13.5f
            setTextColor(Color.parseColor("#475569"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(18))
        }

        locationStatusPill = TextView(this).apply {
            text = "● Tap Here to Allow Location (1-Tap In-App)"
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(18)
            }
            setOnClickListener {
                if (!hasLocationPermissionInternal()) {
                    requestBasePermissions(forceAllTimePrompt = false)
                } else if (!isDeviceLocationEnabledInternal()) {
                    promptTurnOnLocationIfOff()
                } else {
                    Toast.makeText(
                        this@MainActivity,
                        "Location is active! Enter Mobile/Truck No. below to start.",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        }

        val inputLabel = TextView(this).apply {
            text = "MOBILE NUMBER OR TRUCK NUMBER *"
            textSize = 11.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#064D2B"))
            setPadding(dp(2), 0, 0, dp(7))
        }

        tokenInput = EditText(this).apply {
            hint = "e.g. 9876543210 or TS08UA1234"
            setHintTextColor(Color.parseColor("#64748B"))
            setTextColor(Color.parseColor("#0F172A"))
            textSize = 16f
            setTypeface(null, Typeface.BOLD)
            setSingleLine(true)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
            background = makeRoundedDrawable("#F8FCF9", 14, "#087A3E", 2)
            setPadding(dp(16), dp(15), dp(16), dp(15))
            minHeight = dp(54)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(14)
            }
        }

        lookupStatusText = TextView(this).apply {
            text = ""
            textSize = 12.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#B91C1C"))
            gravity = Gravity.CENTER
            visibility = View.GONE
            setPadding(dp(8), dp(10), dp(8), dp(4))
        }

        openButton = Button(this).apply {
            text = "START LIVE TRACKING"
            textSize = 15f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            isAllCaps = true
            background = makeRoundedDrawable("#064D2B", 14)
            stateListAnimator = null
            minHeight = dp(52)
            setPadding(dp(16), dp(14), dp(16), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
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

        val helperNote = TextView(this).apply {
            text = "No password or login required. Works automatically with WhatsApp tracking links too."
            textSize = 11.5f
            setTextColor(Color.parseColor("#64748B"))
            gravity = Gravity.CENTER
            setPadding(0, dp(14), 0, 0)
        }

        card.addView(badge)
        card.addView(title)
        card.addView(subtitle)
        card.addView(locationStatusPill)
        card.addView(inputLabel)
        card.addView(tokenInput)
        card.addView(openButton)
        card.addView(lookupStatusText)
        card.addView(helperNote)
        outerWrap.addView(card)
        launcherContainer.addView(outerWrap)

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
        val slashTrackIdx = trimmed.indexOf("/track/")
        if (slashTrackIdx >= 0) {
            val after = trimmed.substring(slashTrackIdx + 7)
            val candidate = after.split("?", "#", " ", "\n", "\r", "\t").firstOrNull().orEmpty().trim('/')
            if (candidate.length >= 12) return candidate
        }
        val schemeIdx = trimmed.indexOf("safaldriver://track/")
        if (schemeIdx >= 0) {
            val after = trimmed.substring(schemeIdx + 20)
            val candidate = after.split("?", "#", " ", "\n", "\r", "\t").firstOrNull().orEmpty().trim('/')
            if (candidate.length >= 12) return candidate
        }
        return ""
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

    private fun showSafalLightDialog(
        titleText: String,
        messageText: String,
        positiveLabel: String,
        negativeLabel: String,
        onPositive: () -> Unit,
        onNegative: (() -> Unit)? = null
    ) {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(22), dp(22), dp(18))
            background = makeRoundedDrawable("#FFFFFF", 22, "#D1E4D7", 1)
        }

        val brand = TextView(this).apply {
            text = "SAFAL LIVE GPS"
            textSize = 10.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#087A3E"))
        }

        val titleTv = TextView(this).apply {
            text = titleText
            textSize = 18.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#0B2818"))
            setPadding(0, dp(4), 0, dp(8))
        }

        val msgTv = TextView(this).apply {
            text = messageText
            textSize = 13.5f
            setTextColor(Color.parseColor("#334155"))
            setPadding(0, 0, 0, dp(18))
        }

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
        }

        lateinit var dialog: AlertDialog

        val negBtn = Button(this).apply {
            text = negativeLabel
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#334155"))
            isAllCaps = false
            background = makeRoundedDrawable("#F1F5F9", 12, "#CBD5E1", 1)
            stateListAnimator = null
            setPadding(dp(16), dp(10), dp(16), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                marginEnd = dp(10)
            }
            setOnClickListener {
                dialog.dismiss()
                onNegative?.invoke()
            }
        }

        val posBtn = Button(this).apply {
            text = positiveLabel
            textSize = 13.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            isAllCaps = false
            background = makeRoundedDrawable("#064D2B", 12)
            stateListAnimator = null
            setPadding(dp(18), dp(10), dp(18), dp(10))
            setOnClickListener {
                dialog.dismiss()
                onPositive()
            }
        }

        btnRow.addView(negBtn)
        btnRow.addView(posBtn)

        card.addView(brand)
        card.addView(titleTv)
        card.addView(msgTv)
        card.addView(btnRow)

        dialog = AlertDialog.Builder(this)
            .setView(card)
            .setCancelable(true)
            .create()
        dialog.window?.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        dialog.show()
    }

    private fun promptTurnOnLocationIfOff() {
        if (locationOffDialogShown || isDeviceLocationEnabledInternal()) return
        locationOffDialogShown = true
        showSafalLightDialog(
            titleText = "Turn ON Phone Location",
            messageText = "SAFAL Live Tracking needs your phone Location turned ON so dispatch can track your truck even when the screen is off.",
            positiveLabel = "Turn ON Location",
            negativeLabel = "Later",
            onPositive = {
                locationOffDialogShown = false
                openDeviceLocationSettings()
            }
        )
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

        // Android 11+ opens the system Location permission page to grant Allow All the Time
        showSafalLightDialog(
            titleText = "Allow Location All the Time",
            messageText = "Tap \"Allow All the Time\" below — Android will open the 1-tap permission screen where you pick \"Allow all the time\".\n\nNote: Screen-off GPS already stays active with \"While using the app\" while your trip is running.",
            positiveLabel = "Allow All the Time",
            negativeLabel = "Continue App",
            onPositive = {
                bgLocationLauncher.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            },
            onNegative = {
                promptBatteryOptimizationIfNeeded()
            }
        )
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
