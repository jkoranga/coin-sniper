plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val webAppUrl: String = (project.findProperty("COINS_SNIPER_WEB_URL") as? String)?.trim()
    ?.ifEmpty { "https://coin-sniper.vercel.app/" } ?: "https://coin-sniper.vercel.app/"
val razorpayKeyId: String = (project.findProperty("COINS_SNIPER_RAZORPAY_KEY_ID") as? String)?.trim() ?: ""
val backendUrl: String = (project.findProperty("COINS_SNIPER_BACKEND_URL") as? String)?.trim() ?: ""
val trialDays: Int = (project.findProperty("COINS_SNIPER_TRIAL_DAYS") as? String)?.trim()?.toIntOrNull() ?: 7

android {
    namespace = "com.coinsniper.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.coinsniper.app"
        minSdk = 24
        targetSdk = 35
        versionCode = 3
        versionName = "1.0.2"

        buildConfigField("String", "WEB_APP_URL", "\"$webAppUrl\"")
        buildConfigField("String", "RAZORPAY_KEY_ID", "\"$razorpayKeyId\"")
        buildConfigField("String", "BACKEND_URL", "\"$backendUrl\"")
        buildConfigField("int", "TRIAL_DAYS", "$trialDays")
        buildConfigField("int", "MONTHLY_PRICE_INR", "299")
        buildConfigField("int", "YEARLY_PRICE_INR", "2499")

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            isDebuggable = true
            applicationIdSuffix = ""
        }
    }

    buildFeatures {
        viewBinding = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.constraintlayout:constraintlayout:2.1.4")
    implementation("androidx.activity:activity-ktx:1.9.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.4")
    implementation("androidx.webkit:webkit:1.11.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")

    // Razorpay Standard Checkout SDK (UPI, Cards, Netbanking, Wallets)
    implementation("com.razorpay:checkout:1.6.41")
}
