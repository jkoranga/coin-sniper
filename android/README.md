# Coins Sniper — Android APK with Razorpay Payments

Native Kotlin Android wrapper for **[Coins Sniper](https://coin-sniper.vercel.app/)** with a matching dark-mode subscription paywall, 7-day free trial, and **Razorpay** checkout (UPI, GPay, PhonePe, Cards, Netbanking, Wallets).

## Features
- **Live Scanner WebView**: Loads `https://coin-sniper.vercel.app/` with persistent cookies, DOM storage, dark theme, orange progress bar, offline recovery screen, and `Keep Screen On` support.
- **Native Dark-Mode Paywall**: Matches the Coins Sniper obsidian/orange/lime theme with selectable **Yearly Pro (₹2,499/yr)** and **Monthly Pro (₹299/mo)** plans plus a **7-day free trial**.
- **Razorpay SDK (`com.razorpay:checkout:1.6.41`)**: Includes `<queries>` declarations for Android 11+ UPI app detection.
- **Built-in Demo Mode**: When `COINS_SNIPER_RAZORPAY_KEY_ID` is empty, checkout runs a safe simulated payment sheet so you can test the complete user flow immediately.
- **Optional Server-Side Verification**: Includes `backend-example/server.js` for Razorpay order creation and HMAC-SHA256 signature verification.

## Quick Build (Debug APK)
```bash
gradle assembleDebug
```
Output APK: `app/build/outputs/apk/debug/app-debug.apk`

## Enabling Live Razorpay Payments
Edit `gradle.properties`:
```properties
COINS_SNIPER_RAZORPAY_KEY_ID=rzp_test_YOUR_KEY_HERE   # or rzp_live_...
COINS_SNIPER_BACKEND_URL=https://your-payment-server.example.com
COINS_SNIPER_TRIAL_DAYS=7
```
Then rebuild the APK (`gradle assembleDebug` or `gradle assembleRelease`).

> **Important Security Note**: Never ship your Razorpay `KEY_SECRET` inside the APK. Run `backend-example/server.js` (or deploy it to a hosted server) with `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` set as environment variables, and persist verified entitlements in your database for production use.

## Notes on Google Play vs Direct APK
- **Direct APK / Sideloading**: Razorpay works directly for subscriptions and UPI payments.
- **Google Play Store**: Digital subscriptions distributed on Google Play must use **Google Play Billing** to comply with Play policy.
