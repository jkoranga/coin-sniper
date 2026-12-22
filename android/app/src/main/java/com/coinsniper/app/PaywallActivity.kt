package com.coinsniper.app

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import com.coinsniper.app.databinding.ActivityPaywallBinding
import com.razorpay.Checkout
import com.razorpay.PaymentData
import com.razorpay.PaymentResultWithDataListener
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.text.NumberFormat
import java.util.Locale
import java.util.UUID

class PaywallActivity : AppCompatActivity(), PaymentResultWithDataListener {

    private lateinit var binding: ActivityPaywallBinding
    private lateinit var subscriptionManager: SubscriptionManager

    private var selectedPlan: PlanType = PlanType.YEARLY
    private var pendingPlan: PlanType? = null
    private var pendingOrderId: String? = null

    private val inrFormat: NumberFormat by lazy {
        NumberFormat.getNumberInstance(Locale("en", "IN"))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityPaywallBinding.inflate(layoutInflater)
        setContentView(binding.root)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, binding.root).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        ViewCompat.setOnApplyWindowInsetsListener(binding.root) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            windowInsets
        }
        ViewCompat.requestApplyInsets(binding.root)

        subscriptionManager = SubscriptionManager(this)

        binding.etEmail.setText(subscriptionManager.getSavedEmail())
        binding.etPhone.setText(subscriptionManager.getSavedPhone())

        val yearlyPerMonth = AppConfig.yearlyPriceInr / 12
        binding.tvYearlyPrice.text = "₹${inrFormat.format(AppConfig.yearlyPriceInr)}"
        binding.tvYearlySub.text = "365 days access · Just ₹${inrFormat.format(yearlyPerMonth)}/month"
        binding.tvMonthlyPrice.text = "₹${inrFormat.format(AppConfig.monthlyPriceInr)}"
        binding.btnStartTrial.text = getString(R.string.cta_trial_format, AppConfig.trialDays)

        binding.tvDemoBanner.visibility =
            if (AppConfig.isRazorpayConfigured) View.GONE else View.VISIBLE

        binding.cardPlanYearly.setOnClickListener { selectPlan(PlanType.YEARLY) }
        binding.cardPlanMonthly.setOnClickListener { selectPlan(PlanType.MONTHLY) }

        binding.btnSubscribe.setOnClickListener { startCheckout(selectedPlan) }
        binding.btnStartTrial.setOnClickListener { activateTrial() }
        binding.btnClose.setOnClickListener { finish() }
        binding.btnOpenScanner.setOnClickListener { navigateToScanner() }
        binding.btnResetDemo.setOnClickListener { confirmResetDemo() }

        selectPlan(PlanType.YEARLY)
        refreshStatusUi()
    }

    private fun selectPlan(plan: PlanType) {
        selectedPlan = plan
        val isYearly = plan == PlanType.YEARLY

        binding.cardPlanYearly.setBackgroundResource(
            if (isYearly) R.drawable.bg_plan_selected else R.drawable.bg_card
        )
        binding.cardPlanMonthly.setBackgroundResource(
            if (!isYearly) R.drawable.bg_plan_selected else R.drawable.bg_card
        )

        binding.tvYearlyPrice.setTextColor(
            ContextCompat.getColor(this, if (isYearly) R.color.brand_orange else R.color.text_primary)
        )
        binding.tvMonthlyPrice.setTextColor(
            ContextCompat.getColor(this, if (!isYearly) R.color.brand_orange else R.color.text_primary)
        )

        binding.btnSubscribe.text =
            "Subscribe · ₹${inrFormat.format(plan.priceInr)}"
    }

    private fun refreshStatusUi() {
        val status = subscriptionManager.getStatus()
        binding.btnClose.visibility = if (status.hasAccess) View.VISIBLE else View.GONE
        binding.btnStartTrial.visibility = if (!status.trialUsed) View.VISIBLE else View.GONE

        if (status.hasAccess) {
            binding.cardCurrentStatus.visibility = View.VISIBLE
            val isTrial = status.accessState == AccessState.TRIAL_ACTIVE
            binding.tvStatusBadge.text = when {
                isTrial -> "FREE TRIAL"
                status.isDemoPurchase -> "DEMO PRO"
                else -> "PRO ACTIVE"
            }
            binding.tvStatusBadge.setBackgroundResource(
                if (isTrial) R.drawable.bg_pill_orange else R.drawable.bg_pill_lime
            )
            binding.tvStatusBadge.setTextColor(
                ContextCompat.getColor(this, if (isTrial) R.color.brand_orange else R.color.accent_lime)
            )
            binding.tvStatusDays.text = "${status.daysRemaining}d left"
            binding.tvStatusDetails.text =
                "${status.plan?.displayName ?: "Pro"} · Valid until ${status.formattedExpiry}"

            if (!status.paymentId.isNullOrBlank()) {
                binding.tvPaymentId.visibility = View.VISIBLE
                binding.tvPaymentId.text = "Payment ID: ${status.paymentId}"
            } else {
                binding.tvPaymentId.visibility = View.GONE
            }

            binding.btnResetDemo.visibility =
                if (status.isDemoPurchase || isTrial) View.VISIBLE else View.GONE
        } else {
            binding.cardCurrentStatus.visibility = View.GONE
        }
    }

    private fun activateTrial() {
        subscriptionManager.startFreeTrial()
        Toast.makeText(
            this,
            "${AppConfig.trialDays}-day free trial activated!",
            Toast.LENGTH_SHORT
        ).show()
        navigateToScanner()
    }

    private fun startCheckout(plan: PlanType) {
        val email = binding.etEmail.text?.toString()?.trim().orEmpty()
        val phone = binding.etPhone.text?.toString()?.trim().orEmpty()
        subscriptionManager.saveCustomerContact(email, phone)

        if (!AppConfig.isRazorpayConfigured) {
            showDemoCheckoutDialog(plan, email, phone)
            return
        }

        pendingPlan = plan

        if (AppConfig.isBackendConfigured) {
            setLoading(true)
            lifecycleScope.launch {
                val result = BackendVerificationClient.createOrder(plan, email, phone)
                setLoading(false)
                result.onSuccess { order ->
                    pendingOrderId = order.orderId
                    openRazorpaySheet(plan, email, phone, order.orderId, order.amountPaise, order.currency)
                }.onFailure { err ->
                    AlertDialog.Builder(this@PaywallActivity)
                        .setTitle("Order Creation Failed")
                        .setMessage(err.localizedMessage ?: "Unable to connect to payment server.")
                        .setPositiveButton("OK", null)
                        .show()
                }
            }
        } else {
            pendingOrderId = null
            openRazorpaySheet(plan, email, phone, null, plan.pricePaise, "INR")
        }
    }

    private fun openRazorpaySheet(
        plan: PlanType,
        email: String,
        phone: String,
        orderId: String?,
        amountPaise: Int,
        currency: String
    ) {
        val checkout = Checkout()
        checkout.setKeyID(AppConfig.razorpayKeyId)

        try {
            val options = JSONObject().apply {
                put("name", getString(R.string.app_name))
                put("description", "${plan.displayName} (${plan.durationDays} days)")
                put("currency", currency)
                put("amount", amountPaise)
                if (!orderId.isNullOrBlank()) {
                    put("order_id", orderId)
                }
                put("theme", JSONObject().apply {
                    put("color", "#F97316")
                    put("backdrop_color", "#070B10")
                })
                put("retry", JSONObject().apply {
                    put("enabled", true)
                    put("max_count", 3)
                })
                val prefill = JSONObject()
                if (email.isNotBlank()) prefill.put("email", email)
                if (phone.isNotBlank()) prefill.put("contact", phone)
                if (prefill.length() > 0) {
                    put("prefill", prefill)
                }
                put("notes", JSONObject().apply {
                    put("plan_id", plan.id)
                    put("app", "coins-sniper-android")
                })
            }
            checkout.open(this, options)
        } catch (e: Exception) {
            Toast.makeText(this, "Checkout error: ${e.localizedMessage}", Toast.LENGTH_LONG).show()
        }
    }

    private fun showDemoCheckoutDialog(plan: PlanType, email: String, phone: String) {
        val details = buildString {
            append("Razorpay Key ID is not configured yet, so this APK is running in safe Demo Checkout mode.\n\n")
            append("Plan: ${plan.displayName} (${plan.durationDays} days)\n")
            append("Amount: ₹${inrFormat.format(plan.priceInr)} (UPI / Card / Netbanking)\n")
            if (email.isNotBlank()) append("Email: $email\n")
            if (phone.isNotBlank()) append("Mobile: $phone\n")
            append("\nTo accept real payments, set COINS_SNIPER_RAZORPAY_KEY_ID in gradle.properties and rebuild.")
        }

        AlertDialog.Builder(this)
            .setTitle("Demo Payment · Razorpay")
            .setMessage(details)
            .setPositiveButton("Simulate Success") { _, _ ->
                val mockPaymentId = "pay_DEMO_${UUID.randomUUID().toString().take(10).uppercase()}"
                subscriptionManager.activatePaidPlan(
                    plan = plan,
                    paymentId = mockPaymentId,
                    orderId = "order_DEMO",
                    isDemo = true
                )
                Toast.makeText(this, "Demo payment successful!", Toast.LENGTH_SHORT).show()
                navigateToScanner()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun confirmResetDemo() {
        AlertDialog.Builder(this)
            .setTitle("Reset Plan")
            .setMessage("Clear the current local trial/demo plan to test the paywall again?")
            .setPositiveButton("Reset") { _, _ ->
                subscriptionManager.clearSubscription()
                refreshStatusUi()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    override fun onPaymentSuccess(razorpayPaymentId: String?, paymentData: PaymentData?) {
        val plan = pendingPlan ?: selectedPlan
        val paymentId = razorpayPaymentId ?: paymentData?.paymentId ?: "pay_unknown"
        val orderId = paymentData?.orderId ?: pendingOrderId
        val signature = paymentData?.signature.orEmpty()

        if (AppConfig.isBackendConfigured && !orderId.isNullOrBlank() && signature.isNotBlank()) {
            setLoading(true)
            lifecycleScope.launch {
                val verification = BackendVerificationClient.verifyPayment(plan, orderId, paymentId, signature)
                setLoading(false)
                verification.onSuccess { verified ->
                    if (verified) {
                        subscriptionManager.activatePaidPlan(plan, paymentId, orderId, isDemo = false)
                        Toast.makeText(this@PaywallActivity, "Payment verified! Welcome to Pro.", Toast.LENGTH_LONG).show()
                        navigateToScanner()
                    } else {
                        showError("Payment Verification Failed", "Signature check failed. Contact support with ID: $paymentId")
                    }
                }.onFailure { err ->
                    showError("Verification Error", "${err.localizedMessage}\nPayment ID: $paymentId")
                }
            }
        } else {
            subscriptionManager.activatePaidPlan(plan, paymentId, orderId, isDemo = false)
            Toast.makeText(this, "Payment successful! Pro unlocked.", Toast.LENGTH_LONG).show()
            navigateToScanner()
        }
    }

    override fun onPaymentError(errorCode: Int, response: String?, paymentData: PaymentData?) {
        val message = when (errorCode) {
            Checkout.PAYMENT_CANCELED -> "Payment cancelled."
            Checkout.NETWORK_ERROR -> "Network error during payment. Please retry."
            else -> response ?: "Payment failed (code $errorCode)."
        }
        Toast.makeText(this, message, Toast.LENGTH_LONG).show()
    }

    private fun showError(title: String, message: String) {
        AlertDialog.Builder(this)
            .setTitle(title)
            .setMessage(message)
            .setPositiveButton("OK", null)
            .show()
    }

    private fun setLoading(loading: Boolean) {
        binding.progressCheckout.visibility = if (loading) View.VISIBLE else View.GONE
        binding.btnSubscribe.isEnabled = !loading
        binding.btnStartTrial.isEnabled = !loading
    }

    private fun navigateToScanner() {
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        startActivity(intent)
        finish()
    }
}
