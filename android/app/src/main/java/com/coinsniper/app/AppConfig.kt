package com.coinsniper.app

object AppConfig {
    val webAppUrl: String = BuildConfig.WEB_APP_URL
    val razorpayKeyId: String = BuildConfig.RAZORPAY_KEY_ID
    val backendUrl: String = BuildConfig.BACKEND_URL.trimEnd('/')
    val trialDays: Int = BuildConfig.TRIAL_DAYS

    val monthlyPriceInr: Int = BuildConfig.MONTHLY_PRICE_INR
    val yearlyPriceInr: Int = BuildConfig.YEARLY_PRICE_INR

    val monthlyPricePaise: Int get() = monthlyPriceInr * 100
    val yearlyPricePaise: Int get() = yearlyPriceInr * 100

    /** Returns true when a real Razorpay Test (rzp_test_*) or Live (rzp_live_*) key is set. */
    val isRazorpayConfigured: Boolean
        get() = razorpayKeyId.startsWith("rzp_test_") || razorpayKeyId.startsWith("rzp_live_")

    /** Returns true when a backend verification server URL is configured. */
    val isBackendConfigured: Boolean
        get() = backendUrl.startsWith("https://") || backendUrl.startsWith("http://")
}
