# Keep WebView JS bridge methods
-keepclassmembers class com.safalexports.app.MainActivity$FieldBridge {
    @android.webkit.JavascriptInterface <methods>;
}
