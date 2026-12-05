# Keep SAFAL WebView JavascriptInterface methods intact
-keepclassmembers class com.safalexports.driver.MainActivity$NativeBridge {
    @android.webkit.JavascriptInterface <methods>;
}
