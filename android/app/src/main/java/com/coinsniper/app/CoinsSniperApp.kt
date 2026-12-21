package com.coinsniper.app

import android.app.Application
import com.razorpay.Checkout

class CoinsSniperApp : Application() {
    override fun onCreate() {
        super.onCreate()
        if (AppConfig.isRazorpayConfigured) {
            // Preload Razorpay assets for faster checkout sheet launch
            Checkout.preload(applicationContext)
        }
    }
}
