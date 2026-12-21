package com.coinsniper.app

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

data class CreatedOrder(
    val orderId: String,
    val amountPaise: Int,
    val currency: String
)

/**
 * Optional backend client for secure Razorpay order creation & HMAC-SHA256 signature verification.
 * Activate by setting `COINS_SNIPER_BACKEND_URL=https://your-server.example.com` in gradle.properties.
 * See `backend-example/server.js` for the matching Node.js/Express reference server.
 */
object BackendVerificationClient {

    suspend fun createOrder(plan: PlanType, email: String, phone: String): Result<CreatedOrder> =
        withContext(Dispatchers.IO) {
            runCatching {
                val payload = JSONObject().apply {
                    put("planId", plan.id)
                    put("amount", plan.pricePaise)
                    put("currency", "INR")
                    put("email", email)
                    put("phone", phone)
                }
                val response = postJson("${AppConfig.backendUrl}/api/create-order", payload)
                val orderId = response.getString("orderId")
                val amount = response.optInt("amount", plan.pricePaise)
                val currency = response.optString("currency", "INR")
                CreatedOrder(orderId, amount, currency)
            }
        }

    suspend fun verifyPayment(
        plan: PlanType,
        orderId: String,
        paymentId: String,
        signature: String
    ): Result<Boolean> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = JSONObject().apply {
                put("planId", plan.id)
                put("razorpay_order_id", orderId)
                put("razorpay_payment_id", paymentId)
                put("razorpay_signature", signature)
            }
            val response = postJson("${AppConfig.backendUrl}/api/verify-payment", payload)
            response.optBoolean("verified", false)
        }
    }

    private fun postJson(endpoint: String, body: JSONObject): JSONObject {
        val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 12_000
            readTimeout = 12_000
            doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            setRequestProperty("Accept", "application/json")
        }
        try {
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(body.toString())
                writer.flush()
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.let { s ->
                BufferedReader(InputStreamReader(s, Charsets.UTF_8)).use { it.readText() }
            }.orEmpty()
            if (code !in 200..299) {
                throw IllegalStateException("Server returned HTTP $code: $text")
            }
            return JSONObject(text)
        } finally {
            conn.disconnect()
        }
    }
}
