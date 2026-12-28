package com.jkoranga.coinsniper

import android.app.Application

class CoinsSniperApp : Application() {
    override fun onCreate() {
        super.onCreate()
        AlertNotifier.ensureChannels(this)
    }
}
