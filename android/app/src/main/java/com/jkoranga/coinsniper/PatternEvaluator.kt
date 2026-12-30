package com.jkoranga.coinsniper

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

data class Candle(
    val time: Long,
    val open: Double,
    val high: Double,
    val low: Double,
    val close: Double,
    val volume: Double,
    var change24h: Double? = null,
    val indicators: MutableMap<String, Double> = mutableMapOf()
)

data class PatternDef(
    val id: String,
    val name: String,
    val side: String,
    val tfs: List<String>,
    val enabled: Boolean,
    val notifyEnabled: Boolean,
    val conditions: List<JSONObject>
) {
    val isBull: Boolean get() = side != "bear"
}

/**
 * Pure Kotlin indicator engine matching src/utils/deltaScanner.js (EMA, Wilder RSI 14, Wilder DMI/ADX 14).
 */
object IndicatorCalc {

    private val EMA_PERIODS = intArrayOf(5, 9, 10, 15, 16, 17, 20, 25, 27, 30, 40, 45, 50, 60, 75, 80, 100, 120, 135, 150, 200, 300, 600)

    fun attachIndicators(candles: List<Candle>, change24h: Double? = null): List<Candle> {
        if (candles.isEmpty()) return candles
        for (p in EMA_PERIODS) attachEma(candles, p, "ema$p")
        attachRsi(candles, 14)
        attachDmi(candles, 14)
        if (change24h != null && change24h.isFinite()) {
            for (c in candles) c.change24h = change24h
        }
        return candles
    }

    private fun attachEma(candles: List<Candle>, period: Int, key: String) {
        if (candles.size < period) return
        val k = 2.0 / (period + 1.0)
        var sum = 0.0
        for (i in 0 until period) sum += candles[i].close
        var ema = sum / period
        candles[period - 1].indicators[key] = ema
        for (i in period until candles.size) {
            ema = candles[i].close * k + ema * (1.0 - k)
            candles[i].indicators[key] = ema
        }
    }

    private fun attachRsi(candles: List<Candle>, period: Int) {
        if (candles.size < period + 1) return
        var gains = 0.0
        var losses = 0.0
        for (i in 1..period) {
            val diff = candles[i].close - candles[i - 1].close
            if (diff >= 0) gains += diff else losses -= diff
        }
        var avgGain = gains / period
        var avgLoss = losses / period
        val firstRsi = if (avgLoss == 0.0) (if (avgGain == 0.0) 50.0 else 100.0) else 100.0 - 100.0 / (1.0 + avgGain / avgLoss)
        candles[period].indicators["rsi"] = firstRsi
        candles[period].indicators["rsi14"] = firstRsi
        for (i in period + 1 until candles.size) {
            val diff = candles[i].close - candles[i - 1].close
            avgGain = (avgGain * (period - 1) + if (diff > 0) diff else 0.0) / period
            avgLoss = (avgLoss * (period - 1) + if (diff < 0) -diff else 0.0) / period
            val v = if (avgLoss == 0.0) (if (avgGain == 0.0) 50.0 else 100.0) else 100.0 - 100.0 / (1.0 + avgGain / avgLoss)
            candles[i].indicators["rsi"] = v
            candles[i].indicators["rsi14"] = v
        }
    }

    private fun attachDmi(candles: List<Candle>, period: Int) {
        if (candles.size < period + 2) return
        val n = candles.size
        val dmPlus = DoubleArray(n)
        val dmMinus = DoubleArray(n)
        val tr = DoubleArray(n)
        for (i in 1 until n) {
            val c = candles[i]
            val p = candles[i - 1]
            val up = c.high - p.high
            val dn = p.low - c.low
            dmPlus[i] = if (up > dn && up > 0) up else 0.0
            dmMinus[i] = if (dn > up && dn > 0) dn else 0.0
            tr[i] = max(c.high - c.low, max(abs(c.high - p.close), abs(c.low - p.close)))
        }
        var smDmPlus = 0.0
        var smDmMinus = 0.0
        var smTr = 0.0
        for (i in 1..period) {
            smDmPlus += dmPlus[i]
            smDmMinus += dmMinus[i]
            smTr += tr[i]
        }
        val dxList = ArrayList<Double>()
        var diP = if (smTr > 0) smDmPlus / smTr * 100.0 else 0.0
        var diM = if (smTr > 0) smDmMinus / smTr * 100.0 else 0.0
        candles[period].indicators["diPlus"] = diP
        candles[period].indicators["diMinus"] = diM
        dxList.add(if (diP + diM > 0) abs(diP - diM) / (diP + diM) * 100.0 else 0.0)

        var adx: Double? = null
        for (i in period + 1 until n) {
            smDmPlus = smDmPlus - smDmPlus / period + dmPlus[i]
            smDmMinus = smDmMinus - smDmMinus / period + dmMinus[i]
            smTr = smTr - smTr / period + tr[i]
            diP = if (smTr > 0) smDmPlus / smTr * 100.0 else 0.0
            diM = if (smTr > 0) smDmMinus / smTr * 100.0 else 0.0
            candles[i].indicators["diPlus"] = diP
            candles[i].indicators["diMinus"] = diM
            val dx = if (diP + diM > 0) abs(diP - diM) / (diP + diM) * 100.0 else 0.0
            dxList.add(dx)
            if (dxList.size == period) {
                adx = dxList.average()
                candles[i].indicators["adx"] = adx
            } else if (dxList.size > period && adx != null) {
                adx = (adx * (period - 1) + dx) / period
                candles[i].indicators["adx"] = adx
            }
        }
    }
}

/**
 * Pure Kotlin pattern evaluator mirroring src/utils/patternEngine.js for true
 * on-device Android background pattern alerts (zero Cloudflare / server dependency).
 */
object PatternEvaluator {

    fun parsePatterns(json: String?): List<PatternDef> {
        if (json.isNullOrBlank()) return emptyList()
        return runCatching {
            val arr = JSONArray(json)
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val id = o.optString("id")
                    val name = o.optString("name", "Pattern")
                    val side = o.optString("side", "bull")
                    val enabled = o.optBoolean("enabled", false)
                    val notifyEnabled = o.optBoolean("notifyEnabled", false)
                    if (id.isBlank() || !enabled || !notifyEnabled) continue

                    val tfsArr = o.optJSONArray("tfs") ?: continue
                    val tfs = buildList {
                        for (j in 0 until tfsArr.length()) {
                            val tf = tfsArr.optString(j)
                            if (tf.isNotBlank()) add(tf)
                        }
                    }
                    val condArr = o.optJSONArray("conditions") ?: continue
                    val conds = buildList {
                        for (j in 0 until condArr.length()) {
                            val c = condArr.optJSONObject(j) ?: continue
                            if (c.optBoolean("enabled", true)) add(c)
                        }
                    }
                    if (tfs.isNotEmpty() && conds.isNotEmpty()) {
                        add(PatternDef(id, name, side, tfs, enabled, notifyEnabled, conds))
                    }
                }
            }
        }.getOrDefault(emptyList())
    }

    fun parseCandlesFromBridgeJson(rawJson: String): List<Candle> = runCatching {
        val arr = JSONObject(rawJson).optJSONArray("result") ?: return emptyList()
        buildList {
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                add(
                    Candle(
                        time = o.optLong("time", 0L),
                        open = o.optDouble("open", 0.0),
                        high = o.optDouble("high", 0.0),
                        low = o.optDouble("low", 0.0),
                        close = o.optDouble("close", 0.0),
                        volume = o.optDouble("volume", 0.0)
                    )
                )
            }
        }.filter { it.time > 0L && it.close.isFinite() }
    }.getOrDefault(emptyList())

    fun extractHtfTimeframes(pattern: PatternDef): Set<String> = buildSet {
        for (c in pattern.conditions) {
            if (!c.optBoolean("enabled", true)) continue
            val htf = c.optString("htfTf", "").trim()
            if (htf.isNotEmpty() && htf != "null") add(htf)
        }
    }

    fun extractHtfTimeframes(patterns: List<PatternDef>): Set<String> = buildSet {
        for (p in patterns) addAll(extractHtfTimeframes(p))
    }

    fun matches(
        pattern: PatternDef,
        candles: List<Candle>,
        htfCandles: Map<String, List<Candle>> = emptyMap()
    ): Boolean {
        if (!pattern.enabled || !pattern.notifyEnabled || candles.size < 5) return false
        val active = pattern.conditions.filter { it.optBoolean("enabled", true) }
        if (active.isEmpty()) return false

        val triggers = active.filter { it.optBoolean("signalTrigger", false) }
        if (triggers.isNotEmpty()) {
            if (triggers.size != 1) return false
            val trigger = triggers[0]
            for (c in active) {
                if (c !== trigger && evalCond(c, candles, htfCandles) != true) return false
            }
            return evalCond(trigger, candles, htfCandles) == true
        }

        // Segment-aware AND/OR evaluation matching patternEngine.js
        val segResults = mutableListOf<Pair<Boolean, String>>()
        var i = 0
        while (i < active.size) {
            val gid = active[i].optString("groupId", "")
            val members = mutableListOf<JSONObject>()
            if (gid.isNotEmpty() && gid != "null") {
                while (i < active.size && active[i].optString("groupId", "") == gid) {
                    members.add(active[i])
                    i++
                }
            } else {
                members.add(active[i])
                i++
            }
            val segVal = evalSegment(members, candles, htfCandles) ?: return false
            val joinAfter = members.last().optString("joinNext", "AND").uppercase()
            segResults.add(segVal to joinAfter)
        }

        var acc = segResults.firstOrNull()?.first ?: return false
        for (j in 0 until segResults.size - 1) {
            val next = segResults[j + 1].first
            acc = if (segResults[j].second == "OR") (acc || next) else (acc && next)
        }
        return acc
    }

    private fun evalSegment(
        members: List<JSONObject>,
        candles: List<Candle>,
        htfCandles: Map<String, List<Candle>>
    ): Boolean? {
        var acc = evalCond(members[0], candles, htfCandles) ?: return null
        for (j in 1 until members.size) {
            val next = evalCond(members[j], candles, htfCandles) ?: return null
            val join = members[j - 1].optString("joinNext", "AND").uppercase()
            acc = if (join == "OR") (acc || next) else (acc && next)
        }
        return acc
    }

    private fun evalCond(
        cond: JSONObject,
        baseCandles: List<Candle>,
        htfCandles: Map<String, List<Candle>>
    ): Boolean? {
        val htfTf = cond.optString("htfTf", "").trim()
        val candles = if (htfTf.isNotEmpty() && htfTf != "null") {
            val resolved = htfCandles[htfTf] ?: return null
            if (resolved.size < 2) return null
            resolved
        } else {
            baseCandles
        }

        val lhsField = cond.optString("lhsField", "")
        if (lhsField.isBlank()) return null

        val op = normalizeOp(cond.optString("op", ">"))
        val rhsMode = cond.optString("rhsMode", "field")

        if (cond.optBoolean("rangeCheck", false)) {
            val from = min(cond.optInt("rangeFrom", -1), 0)
            val to = min(cond.optInt("rangeTo", -5), 0)
            val start = min(from, to)
            val end = max(from, to)
            val results = mutableListOf<Boolean>()
            for (off in start..end) {
                val r = evalSingleOffset(cond, candles, lhsField, op, rhsMode, off) ?: return null
                results.add(r)
            }
            return if (cond.optString("rangeMode", "all") == "any") results.any { it } else results.all { it }
        }

        val lhsOff = cond.optInt("lhsOffset", 0)
        return evalSingleOffset(cond, candles, lhsField, op, rhsMode, lhsOff)
    }

    private fun evalSingleOffset(
        cond: JSONObject,
        candles: List<Candle>,
        lhsField: String,
        op: String,
        rhsMode: String,
        lhsOffset: Int
    ): Boolean? {
        val len = candles.size
        val lhsIdx = len - 1 + lhsOffset
        if (lhsIdx !in candles.indices) return null

        if (rhsMode == "slope") {
            val n = max(1, cond.optInt("slopeLen", 5))
            val sk = max(0, cond.optInt("slopeSkip", 0))
            val nowIdx = lhsIdx - sk
            val pastIdx = lhsIdx - sk - n
            if (nowIdx !in candles.indices || pastIdx !in candles.indices) return null
            val nowV = getValue(candles, nowIdx, lhsField) ?: return null
            val pastV = getValue(candles, pastIdx, lhsField) ?: return null
            if (pastV == 0.0) return null
            val slopePct = (nowV / pastV - 1.0) * 100.0
            val thresh = cond.optDouble("slopeNum", 0.0)
            return compare(slopePct, op, thresh)
        }

        val lhsV = getValue(candles, lhsIdx, lhsField) ?: return null
        val rhsField = cond.optString("rhsField", lhsField).ifBlank { lhsField }
        val rhsOff = if (cond.optBoolean("rhsPinned", false)) cond.optInt("rhsPinnedOffset", 0)
        else cond.optInt("rhsOffset", 0) + (if (cond.optBoolean("rangeCheck", false)) lhsOffset else 0)
        val rhsIdx = len - 1 + rhsOff

        if (op == "crossUp" || op == "crossDown") {
            if (lhsIdx - 1 !in candles.indices) return null
            val curRhs = resolveRhsValue(cond, candles, rhsMode, rhsIdx, rhsField) ?: return null
            val prevLhs = getValue(candles, lhsIdx - 1, lhsField) ?: return null
            val prevRhs = when (rhsMode) {
                "number" -> cond.optDouble("rhsNum", 0.0)
                else -> {
                    if (rhsIdx - 1 !in candles.indices) return null
                    resolveRhsValue(cond, candles, rhsMode, rhsIdx - 1, rhsField) ?: return null
                }
            }
            return if (op == "crossUp") {
                prevLhs <= prevRhs && lhsV > curRhs
            } else {
                prevLhs >= prevRhs && lhsV < curRhs
            }
        }

        return when (rhsMode) {
            "number" -> compare(lhsV, op, cond.optDouble("rhsNum", 0.0))
            "mult" -> {
                val base = getValue(candles, rhsIdx, rhsField) ?: return null
                compare(lhsV, op, base * cond.optDouble("rhsMult", 1.0))
            }
            "pct" -> {
                val base = getValue(candles, rhsIdx, rhsField) ?: return null
                compare(lhsV, op, base * (1.0 + cond.optDouble("rhsPct", 0.0) / 100.0))
            }
            "pctdiff" -> {
                val base = getValue(candles, rhsIdx, rhsField) ?: return null
                if (base == 0.0) return null
                val diff = (lhsV / base - 1.0) * 100.0
                compare(diff, op, cond.optDouble("rhsNum", 0.0))
            }
            else -> {
                val base = getValue(candles, rhsIdx, rhsField) ?: return null
                compare(lhsV, op, base)
            }
        }
    }

    private fun resolveRhsValue(
        cond: JSONObject,
        candles: List<Candle>,
        rhsMode: String,
        rhsIdx: Int,
        rhsField: String
    ): Double? = when (rhsMode) {
        "number" -> cond.optDouble("rhsNum", 0.0)
        "mult" -> getValue(candles, rhsIdx, rhsField)?.let { it * cond.optDouble("rhsMult", 1.0) }
        "pct" -> getValue(candles, rhsIdx, rhsField)?.let { it * (1.0 + cond.optDouble("rhsPct", 0.0) / 100.0) }
        else -> getValue(candles, rhsIdx, rhsField)
    }

    private fun getValue(candles: List<Candle>, idx: Int, field: String): Double? {
        if (idx !in candles.indices) return null
        val c = candles[idx]
        val v: Double? = when (field) {
            "close" -> c.close
            "open" -> c.open
            "high" -> c.high
            "low" -> c.low
            "volume" -> c.volume
            "changePct" -> {
                if (idx - 1 < 0) null
                else {
                    val prev = candles[idx - 1].close
                    if (prev == 0.0) null else (c.close / prev - 1.0) * 100.0
                }
            }
            "change24h" -> c.change24h
            "bodyPct" -> if (c.high != c.low) abs(c.close - c.open) / (c.high - c.low) * 100.0 else 0.0
            "bodySizePct" -> if (c.open != 0.0) abs(c.close - c.open) / abs(c.open) * 100.0 else null
            "range" -> c.high - c.low
            "body" -> abs(c.close - c.open)
            "upperWick" -> c.high - max(c.close, c.open)
            "lowerWick" -> min(c.close, c.open) - c.low
            "greenLowerWickPct" -> if (c.close > c.open && c.open != 0.0) (c.open - c.low) / abs(c.open) * 100.0 else null
            "redLowerWickPct" -> if (c.close < c.open && c.close != 0.0) (c.close - c.low) / abs(c.close) * 100.0 else null
            "greenUpperWickPct" -> if (c.close > c.open && c.open != 0.0) (c.high - c.close) / abs(c.open) * 100.0 else null
            "redUpperWickPct" -> if (c.close < c.open && c.close != 0.0) (c.high - c.open) / abs(c.close) * 100.0 else null
            "isGreen" -> if (c.close > c.open) 1.0 else 0.0
            "isRed" -> if (c.close < c.open) 1.0 else 0.0
            else -> c.indicators[field]
        }
        return v?.takeIf { it.isFinite() }
    }

    private fun normalizeOp(raw: String): String = when (raw.trim()) {
        "=", "==" -> "=="
        "≠", "!=" -> "!="
        ">=" -> ">="
        "<=" -> "<="
        "<" -> "<"
        "crossUp" -> "crossUp"
        "crossDown" -> "crossDown"
        else -> ">"
    }

    private fun compare(a: Double, op: String, b: Double): Boolean = when (op) {
        ">" -> a > b
        ">=" -> a >= b
        "<" -> a < b
        "<=" -> a <= b
        "==" -> abs(a - b) < 1e-9
        "!=" -> abs(a - b) >= 1e-9
        else -> false
    }
}
