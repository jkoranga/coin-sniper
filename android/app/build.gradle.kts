import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

fun propOrEnv(propKey: String, envKey: String, default: String = ""): String {
    val envVal = System.getenv(envKey)?.trim()
    if (!envVal.isNullOrEmpty()) return envVal
    val propVal = (project.findProperty(propKey) as? String)?.trim()
    if (!propVal.isNullOrEmpty()) return propVal
    return default
}

val webAppUrl: String = propOrEnv("COINS_SNIPER_WEB_URL", "COINS_SNIPER_WEB_URL", "https://coin-sniper.vercel.app/")
val privacyUrl: String = propOrEnv("COINS_SNIPER_PRIVACY_URL", "COINS_SNIPER_PRIVACY_URL", "https://jkoranga.github.io/coin-sniper/privacy-policy.html")
val contactEmail: String = propOrEnv("COINS_SNIPER_CONTACT_EMAIL", "COINS_SNIPER_CONTACT_EMAIL", "jkoranga.dev@gmail.com")
val adsEnabled: Boolean = propOrEnv("COINS_SNIPER_ADS_ENABLED", "COINS_SNIPER_ADS_ENABLED", "false").toBoolean()
val admobAppId: String = propOrEnv("COINS_SNIPER_ADMOB_APP_ID", "COINS_SNIPER_ADMOB_APP_ID", "ca-app-pub-3940256099942544~3347511713")
val admobBannerId: String = propOrEnv("COINS_SNIPER_ADMOB_BANNER_ID", "COINS_SNIPER_ADMOB_BANNER_ID", "ca-app-pub-3940256099942544/6300978111")
val enablePaywall: Boolean = propOrEnv("COINS_SNIPER_ENABLE_PAYWALL", "COINS_SNIPER_ENABLE_PAYWALL", "false").toBoolean()
val razorpayKeyId: String = propOrEnv("COINS_SNIPER_RAZORPAY_KEY_ID", "COINS_SNIPER_RAZORPAY_KEY_ID", "")
val backendUrl: String = propOrEnv("COINS_SNIPER_BACKEND_URL", "COINS_SNIPER_BACKEND_URL", "")
val trialDays: Int = propOrEnv("COINS_SNIPER_TRIAL_DAYS", "COINS_SNIPER_TRIAL_DAYS", "7").toIntOrNull() ?: 7

// Load gitignored android/keystore.properties if present, else fall back to env vars
val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = Properties().apply {
    if (keystorePropsFile.exists()) {
        keystorePropsFile.inputStream().use { load(it) }
    }
}

val releaseKeystorePath: String? = (System.getenv("KEYSTORE_FILE") ?: keystoreProps.getProperty("storeFile"))?.trim()?.takeIf { it.isNotEmpty() }
val releaseStorePassword: String? = (System.getenv("KEYSTORE_PASSWORD") ?: keystoreProps.getProperty("storePassword"))?.trim()?.takeIf { it.isNotEmpty() }
val releaseKeyAlias: String? = (System.getenv("KEY_ALIAS") ?: keystoreProps.getProperty("keyAlias"))?.trim()?.takeIf { it.isNotEmpty() }
val releaseKeyPassword: String? = (System.getenv("KEY_PASSWORD") ?: keystoreProps.getProperty("keyPassword"))?.trim()?.takeIf { it.isNotEmpty() }
val releaseKeystoreFile = releaseKeystorePath?.let { file(it).takeIf { f -> f.exists() } ?: rootProject.file(it).takeIf { f -> f.exists() } }
val hasReleaseSigning = releaseKeystoreFile != null && !releaseStorePassword.isNullOrEmpty() && !releaseKeyAlias.isNullOrEmpty() && !releaseKeyPassword.isNullOrEmpty()

android {
    namespace = "com.jkoranga.coinsniper"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.jkoranga.coinsniper"
        minSdk = 24
        targetSdk = 36
        versionCode = 14
        versionName = "2.6.1"

        buildConfigField("String", "WEB_APP_URL", "\"$webAppUrl\"")
        buildConfigField("String", "PRIVACY_URL", "\"$privacyUrl\"")
        buildConfigField("String", "CONTACT_EMAIL", "\"$contactEmail\"")
        buildConfigField("boolean", "ADS_ENABLED", "$adsEnabled")
        buildConfigField("String", "ADMOB_BANNER_ID", "\"$admobBannerId\"")
        buildConfigField("boolean", "ENABLE_PAYWALL", "$enablePaywall")
        buildConfigField("String", "RAZORPAY_KEY_ID", "\"$razorpayKeyId\"")
        buildConfigField("String", "BACKEND_URL", "\"$backendUrl\"")
        buildConfigField("int", "TRIAL_DAYS", "$trialDays")
        buildConfigField("int", "MONTHLY_PRICE_INR", "299")
        buildConfigField("int", "YEARLY_PRICE_INR", "2499")

        manifestPlaceholders["ADMOB_APP_ID"] = admobAppId

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = releaseKeystoreFile
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            signingConfig = if (hasReleaseSigning) {
                signingConfigs.getByName("release")
            } else {
                // Allows CI dry-run verification without secrets; add GitHub Secrets for Play Store upload
                signingConfigs.getByName("debug")
            }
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
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.constraintlayout:constraintlayout:2.2.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // Unit testing
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
