# Keep JavascriptInterface bridge methods for WebView <-> native communication
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
-keepattributes *Annotation*

# Keep WorkManager workers & Foreground Service classes
-keep class com.jkoranga.coinsniper.BackgroundScannerWorker { *; }
-keep class com.jkoranga.coinsniper.ScannerForegroundService { *; }

# Keep model classes serialized cleanly
-keep class com.jkoranga.coinsniper.** { *; }
