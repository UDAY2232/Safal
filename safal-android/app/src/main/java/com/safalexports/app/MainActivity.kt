package com.safalexports.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.Spannable
import android.text.SpannableString
import android.text.style.StyleSpan
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingWebPermissionRequest: PermissionRequest? = null

    private var pendingToken: String? = null
    private var pendingApiBase: String = FieldLocationService.DEFAULT_API_BASE
    private var pendingSessionId: String = ""
    private var pendingAreaName: String = ""
    private var pendingDutyMode: Boolean = false
    private var pendingShiftEnd: String = ""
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
        val cam = grants[Manifest.permission.CAMERA] == true ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        pendingWebPermissionRequest?.let { req ->
            runOnUiThread {
                try {
                    if (cam) req.grant(req.resources) else req.deny()
                } catch (_: Exception) {}
            }
            pendingWebPermissionRequest = null
        }
        if (fine || coarse) {
            pendingToken?.let {
                startForegroundFieldService(it, pendingApiBase, pendingSessionId, pendingAreaName, pendingDutyMode, pendingShiftEnd)
            }
        }
        notifyWebPermissionState()
    }

    private val bgLocationLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        notifyWebPermissionState()
        pendingToken?.let {
            startForegroundFieldService(it, pendingApiBase, pendingSessionId, pendingAreaName, pendingDutyMode, pendingShiftEnd)
        }
        promptBatteryOptimizationIfNeeded()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_NO)
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, true)
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.parseColor("#064D2B")
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.parseColor("#FFFFFF")
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = true
        }

        val root = FrameLayout(this).apply {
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

        CookieManager.getInstance().setAcceptCookie(true)

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#031B0E"))
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.setGeolocationEnabled(true)
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = true
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true

            addJavascriptInterface(FieldBridge(), "SafalFieldBridge")

            setDownloadListener { url, _, _, _, _ ->
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (_: Exception) {
                    Toast.makeText(this@MainActivity, "Cannot open download URL", Toast.LENGTH_SHORT).show()
                }
            }

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val url = request?.url?.toString() ?: return false
                    if (
                        url.startsWith("tel:") ||
                        url.startsWith("mailto:") ||
                        url.startsWith("geo:") ||
                        url.startsWith("https://wa.me/") ||
                        url.startsWith("whatsapp:") ||
                        url.endsWith(".apk")
                    ) {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                        } catch (_: Exception) {}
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

                override fun onPermissionRequest(request: PermissionRequest?) {
                    if (request == null) return
                    val needsCamera = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                    if (needsCamera && ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                        pendingWebPermissionRequest = request
                        permissionLauncher.launch(arrayOf(Manifest.permission.CAMERA))
                        return
                    }
                    runOnUiThread {
                        try {
                            request.grant(request.resources)
                        } catch (_: Exception) {}
                    }
                }

                override fun onShowFileChooser(
                    webView: WebView?,
                    callback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    filePathCallback?.onReceiveValue(null)
                    filePathCallback = callback
                    val intent = fileChooserParams?.createIntent() ?: return false
                    return try {
                        fileChooserLauncher.launch(intent)
                        true
                    } catch (_: Exception) {
                        filePathCallback = null
                        false
                    }
                }
            }
        }

        root.addView(webView)
        setContentView(root)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)
        }

        requestBasePermissions(forceAllTimePrompt = false)
        val initialUrl = resolveStartUrl(intent)
        webView.loadUrl(initialUrl)
    }

    private fun resolveStartUrl(incoming: Intent?): String {
        val raw = incoming?.data?.toString().orEmpty()
        if (raw.startsWith("https://safalexports.com/")) return raw
        if (raw.startsWith("safal://app")) return FieldLocationService.DEFAULT_WEB_URL
        return FieldLocationService.DEFAULT_WEB_URL
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val raw = intent.data?.toString().orEmpty()
        if (raw.startsWith("https://safalexports.com/") && ::webView.isInitialized) {
            webView.loadUrl(raw)
        }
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
        val savedDuty = prefs.getBoolean(FieldLocationService.KEY_DUTY_MODE, false)
        val savedShiftEnd = prefs.getString(FieldLocationService.KEY_SHIFT_END, "").orEmpty()
        if (savedToken.isNotEmpty() && hasLocationPermissionInternal()) {
            startForegroundFieldService(savedToken, savedApi, savedSession, savedArea, savedDuty, savedShiftEnd)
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

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(22), dp(22), dp(18))
            background = makeRoundedDrawable("#FFFFFF", 22, "#D1E4D7", 1)
        }
        val brand = TextView(this).apply {
            text = "SAFAL APP PERMISSIONS"
            textSize = 10.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#087A3E"))
        }
        val titleTv = TextView(this).apply {
            text = "Allow Location All the Time"
            textSize = 18.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#0B2818"))
            setPadding(0, dp(4), 0, dp(8))
        }
        val msgTv = TextView(this).apply {
            text = "Tap \"Allow All the Time\" below and choose \"Allow all the time\" so SAFAL continues tracking hub attendance and dispatches even when your screen is OFF."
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
            text = "Later"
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
                promptBatteryOptimizationIfNeeded()
            }
        }
        val posBtn = Button(this).apply {
            text = "Allow All the Time"
            textSize = 13.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            isAllCaps = false
            background = makeRoundedDrawable("#064D2B", 12)
            stateListAnimator = null
            setPadding(dp(18), dp(10), dp(18), dp(10))
            setOnClickListener {
                dialog.dismiss()
                bgLocationLauncher.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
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
        } else if (forceAllTimePrompt) {
            promptAllTimeLocationIfNeeded(force = true)
        }
    }

    private fun startForegroundFieldService(
        authToken: String,
        apiBase: String,
        sessionId: String,
        areaName: String,
        dutyMode: Boolean = false,
        shiftEnd: String = ""
    ) {
        pendingToken = authToken
        pendingApiBase = apiBase
        pendingSessionId = sessionId
        pendingAreaName = areaName
        pendingDutyMode = dutyMode
        pendingShiftEnd = shiftEnd

        if (!hasLocationPermissionInternal()) {
            requestBasePermissions(forceAllTimePrompt = false)
            return
        }

        val svc = Intent(this, FieldLocationService::class.java).apply {
            action = FieldLocationService.ACTION_START
            putExtra(FieldLocationService.EXTRA_TOKEN, authToken)
            putExtra(FieldLocationService.EXTRA_API_BASE, apiBase)
            putExtra(FieldLocationService.EXTRA_SESSION_ID, sessionId)
            putExtra(FieldLocationService.EXTRA_AREA_NAME, areaName)
            putExtra(FieldLocationService.EXTRA_DUTY_MODE, dutyMode)
            putExtra(FieldLocationService.EXTRA_SHIFT_END, shiftEnd)
        }
        ContextCompat.startForegroundService(this, svc)
    }

    private fun stopForegroundFieldService() {
        pendingToken = null
        pendingDutyMode = false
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
        fun isDutyTrackingActive(): Boolean {
            val prefs = getSharedPreferences(FieldLocationService.PREFS_NAME, Context.MODE_PRIVATE)
            return prefs.getString(FieldLocationService.KEY_TOKEN, "").orEmpty().isNotBlank() &&
                prefs.getBoolean(FieldLocationService.KEY_DUTY_MODE, false)
        }

        @JavascriptInterface
        fun requestAllTimeLocation() {
            runOnUiThread {
                requestBasePermissions(forceAllTimePrompt = true)
            }
        }

        @JavascriptInterface
        fun requestCameraPermission() {
            runOnUiThread {
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                    permissionLauncher.launch(arrayOf(Manifest.permission.CAMERA))
                }
            }
        }

        @JavascriptInterface
        fun showBrandedNotification(title: String, message: String, type: String, linkUrl: String) {
            runOnUiThread {
                showSafalBrandedTrayNotification(title, message, linkUrl)
            }
        }

        @JavascriptInterface
        fun startDutyTracking(authToken: String, apiBase: String, shiftEndLabel: String) {
            runOnUiThread {
                val base = if (apiBase.isNotBlank()) apiBase else FieldLocationService.DEFAULT_API_BASE
                val prefs = getSharedPreferences(FieldLocationService.PREFS_NAME, Context.MODE_PRIVATE)
                val existingSession = prefs.getString(FieldLocationService.KEY_SESSION_ID, "").orEmpty()
                startForegroundFieldService(authToken.trim(), base.trim(), existingSession, "SAFAL Hub Duty", true, shiftEndLabel.trim())
            }
        }

        @JavascriptInterface
        fun startFieldTracking(authToken: String, apiBase: String, sessionId: String, areaName: String) {
            runOnUiThread {
                val base = if (apiBase.isNotBlank()) apiBase else FieldLocationService.DEFAULT_API_BASE
                startForegroundFieldService(authToken.trim(), base.trim(), sessionId.trim(), areaName.trim(), true, pendingShiftEnd)
            }
        }

        @JavascriptInterface
        fun stopFieldTracking() {
            runOnUiThread {
                stopForegroundFieldService()
            }
        }
    }

    private fun showSafalBrandedTrayNotification(rawTitle: String, rawMessage: String, linkUrl: String) {
        val channelId = "safal_erp_alerts"
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                channelId,
                "SAFAL Business Alerts & Notices",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Instant PO, Dispatch, Attendance & Official SAFAL Notices"
                enableVibration(true)
                enableLights(true)
                lightColor = Color.parseColor("#064D2B")
            }
            nm.createNotificationChannel(ch)
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ActivityCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }

        val cleanTitle = rawTitle.trim().ifEmpty { "Live Update" }
        val cleanBody = rawMessage.trim().ifEmpty { "New update in your SAFAL account." }
        val styledTitle = SpannableString("SAFAL Export & Import · $cleanTitle").apply {
            setSpan(StyleSpan(Typeface.BOLD), 0, length, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
        }

        val targetUrl = if (linkUrl.startsWith("http")) linkUrl else "https://safalexports.com/app"
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            data = Uri.parse(targetUrl)
        }
        val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val pi = PendingIntent.getActivity(this, (System.currentTimeMillis() % 10000).toInt(), openIntent, piFlags)
        val largeLogo = try {
            BitmapFactory.decodeResource(resources, R.mipmap.ic_launcher)
        } catch (_: Exception) {
            null
        }

        val notif = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .apply { if (largeLogo != null) setLargeIcon(largeLogo) }
            .setColor(Color.parseColor("#064D2B"))
            .setContentTitle(styledTitle)
            .setContentText(cleanBody)
            .setSubText("SAFAL Official Alert")
            .setStyle(NotificationCompat.BigTextStyle().setBigContentTitle(styledTitle).bigText(cleanBody))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build()

        NotificationManagerCompat.from(this).notify((System.currentTimeMillis() % 900000).toInt() + 9000, notif)
    }
}
