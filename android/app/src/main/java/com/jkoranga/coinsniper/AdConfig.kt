package com.jkoranga.coinsniper

import android.app.Activity

/**
 * Future-ready AdMob & Google UMP (User Messaging Platform) consent hook.
 *
 * Initial 12-tester / 14-day Google Play Closed Test build is strictly AD-FREE
 * (COINS_SNIPER_ADS_ENABLED=false in gradle.properties).
 * When ready to monetize in production:
 * 1. Add com.google.android.gms:play-services-ads and com.google.android.ump:user-messaging-platform.
 * 2. Update docs/app-ads.txt with your real AdMob publisher ID.
 * 3. Set COINS_SNIPER_ADS_ENABLED=true and replace test IDs with live IDs in GitHub Secrets.
 */
object AdConfig {
    val isAdsEnabled: Boolean get() = AppConfig.adsEnabled
    val bannerUnitId: String get() = AppConfig.admobBannerId

    fun requestUmpConsentIfNeeded(activity: Activity, onReady: () -> Unit) {
        // Ad-free closed test mode: immediately proceed without showing any ad consent popup.
        if (!isAdsEnabled) {
            onReady()
            return
        }
        onReady()
    }
}
