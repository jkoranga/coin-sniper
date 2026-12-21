package com.coinsniper.app

import android.content.Context
import android.content.SharedPreferences
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.math.max

enum class PlanType(
    val id: String,
    val displayName: String,
    val priceInr: Int,
    val durationDays: Int
) {
    TRIAL("trial", "Free Trial", 0, AppConfig.trialDays),
    MONTHLY("monthly", "Monthly Pro", AppConfig.monthlyPriceInr, 30),
    YEARLY("yearly", "Yearly Pro", AppConfig.yearlyPriceInr, 365);

    val pricePaise: Int get() = priceInr * 100

    companion object {
        fun fromId(id: String?): PlanType? = entries.firstOrNull { it.id == id }
    }
}

enum class AccessState {
    PRO_ACTIVE,
    TRIAL_ACTIVE,
    EXPIRED,
    NONE
}

data class SubscriptionStatus(
    val accessState: AccessState,
    val plan: PlanType?,
    val expiryMillis: Long,
    val paymentId: String?,
    val isDemoPurchase: Boolean,
    val trialUsed: Boolean
) {
    val hasAccess: Boolean
        get() = accessState == AccessState.PRO_ACTIVE || accessState == AccessState.TRIAL_ACTIVE

    val daysRemaining: Int
        get() {
            if (!hasAccess) return 0
            val diff = expiryMillis - System.currentTimeMillis()
            if (diff <= 0L) return 0
            return max(1, TimeUnit.MILLISECONDS.toDays(diff).toInt() + if (diff % TimeUnit.DAYS.toMillis(1) > 0) 1 else 0)
        }

    val formattedExpiry: String
        get() = if (expiryMillis <= 0L) "—" else SimpleDateFormat("dd MMM yyyy", Locale.getDefault()).format(Date(expiryMillis))
}

/**
 * Manages local trial and subscription state.
 *
 * Security note: For production monetization, always pair Razorpay checkout with
 * server-side HMAC-SHA256 signature verification and user authentication via
 * [BackendVerificationClient] so entitlements cannot be forged or lost on reinstall.
 */
class SubscriptionManager(context: Context) {

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun getStatus(): SubscriptionStatus {
        val plan = PlanType.fromId(prefs.getString(KEY_PLAN_ID, null))
        val expiry = prefs.getLong(KEY_EXPIRY_MILLIS, 0L)
        val paymentId = prefs.getString(KEY_PAYMENT_ID, null)
        val isDemo = prefs.getBoolean(KEY_IS_DEMO, false)
        val trialUsed = prefs.getBoolean(KEY_TRIAL_USED, false)
        val now = System.currentTimeMillis()

        val state = when {
            plan == null || expiry <= 0L -> AccessState.NONE
            now >= expiry -> AccessState.EXPIRED
            plan == PlanType.TRIAL -> AccessState.TRIAL_ACTIVE
            else -> AccessState.PRO_ACTIVE
        }

        return SubscriptionStatus(
            accessState = state,
            plan = plan,
            expiryMillis = expiry,
            paymentId = paymentId,
            isDemoPurchase = isDemo,
            trialUsed = trialUsed
        )
    }

    fun startFreeTrial(): SubscriptionStatus {
        val now = System.currentTimeMillis()
        val expiry = now + TimeUnit.DAYS.toMillis(AppConfig.trialDays.toLong())
        prefs.edit()
            .putString(KEY_PLAN_ID, PlanType.TRIAL.id)
            .putLong(KEY_STARTED_MILLIS, now)
            .putLong(KEY_EXPIRY_MILLIS, expiry)
            .putString(KEY_PAYMENT_ID, null)
            .putBoolean(KEY_IS_DEMO, false)
            .putBoolean(KEY_TRIAL_USED, true)
            .apply()
        return getStatus()
    }

    fun activatePaidPlan(
        plan: PlanType,
        paymentId: String,
        orderId: String? = null,
        isDemo: Boolean = false
    ): SubscriptionStatus {
        val now = System.currentTimeMillis()
        val currentExpiry = prefs.getLong(KEY_EXPIRY_MILLIS, 0L)
        val baseTime = if (getStatus().accessState == AccessState.PRO_ACTIVE && currentExpiry > now) {
            currentExpiry
        } else {
            now
        }
        val newExpiry = baseTime + TimeUnit.DAYS.toMillis(plan.durationDays.toLong())
        prefs.edit()
            .putString(KEY_PLAN_ID, plan.id)
            .putLong(KEY_STARTED_MILLIS, now)
            .putLong(KEY_EXPIRY_MILLIS, newExpiry)
            .putString(KEY_PAYMENT_ID, paymentId)
            .putString(KEY_ORDER_ID, orderId)
            .putBoolean(KEY_IS_DEMO, isDemo)
            .putBoolean(KEY_TRIAL_USED, true)
            .apply()
        return getStatus()
    }

    fun clearSubscription() {
        prefs.edit()
            .remove(KEY_PLAN_ID)
            .remove(KEY_STARTED_MILLIS)
            .remove(KEY_EXPIRY_MILLIS)
            .remove(KEY_PAYMENT_ID)
            .remove(KEY_ORDER_ID)
            .remove(KEY_IS_DEMO)
            .apply()
    }

    fun saveCustomerContact(email: String, phone: String) {
        prefs.edit()
            .putString(KEY_EMAIL, email.trim())
            .putString(KEY_PHONE, phone.trim())
            .apply()
    }

    fun getSavedEmail(): String = prefs.getString(KEY_EMAIL, "").orEmpty()
    fun getSavedPhone(): String = prefs.getString(KEY_PHONE, "").orEmpty()

    companion object {
        private const val PREFS_NAME = "coins_sniper_billing"
        private const val KEY_PLAN_ID = "plan_id"
        private const val KEY_STARTED_MILLIS = "started_millis"
        private const val KEY_EXPIRY_MILLIS = "expiry_millis"
        private const val KEY_PAYMENT_ID = "payment_id"
        private const val KEY_ORDER_ID = "order_id"
        private const val KEY_IS_DEMO = "is_demo"
        private const val KEY_TRIAL_USED = "trial_used"
        private const val KEY_EMAIL = "customer_email"
        private const val KEY_PHONE = "customer_phone"
    }
}
