package com.jkoranga.coinsniper

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PatternEvaluatorTest {

    private fun buildTrendCandles(count: Int, step: Double = 1.0): List<Candle> {
        val list = mutableListOf<Candle>()
        var price = 100.0
        for (i in 0 until count) {
            val open = price
            val close = price + step
            val high = maxOf(open, close) + 0.5
            val low = minOf(open, close) - 0.5
            list.add(Candle(time = 1_700_000_000_000L + i * 60_000L, open = open, high = high, low = low, close = close, volume = 1000.0))
            price = close
        }
        return IndicatorCalc.attachIndicators(list, change24h = 4.5)
    }

    @Test
    fun ignoresPatternsWithoutExplicitNotifyEnabled() {
        val json = """
            [
              {"id":"p1","name":"Muted","side":"bull","tfs":["15m"],"enabled":true,"notifyEnabled":false,"conditions":[{"lhsField":"close","op":">","rhsMode":"number","rhsNum":1,"enabled":true}]},
              {"id":"p2","name":"MissingFlag","side":"bull","tfs":["15m"],"enabled":true,"conditions":[{"lhsField":"close","op":">","rhsMode":"number","rhsNum":1,"enabled":true}]},
              {"id":"p3","name":"Active","side":"bull","tfs":["15m"],"enabled":true,"notifyEnabled":true,"conditions":[{"lhsField":"close","op":">","rhsMode":"number","rhsNum":1,"enabled":true}]}
            ]
        """.trimIndent()
        val parsed = PatternEvaluator.parsePatterns(json)
        assertEquals(1, parsed.size)
        assertEquals("p3", parsed[0].id)
    }

    @Test
    fun evaluatesEmaAndRsiBullishPattern() {
        val candles = buildTrendCandles(40, step = 1.0)
        val json = """
            [{"id":"ema_up","name":"EMA 9 > EMA 20","side":"bull","tfs":["15m"],"enabled":true,"notifyEnabled":true,"conditions":[
              {"lhsField":"ema9","op":">","rhsMode":"field","rhsField":"ema20","enabled":true,"joinNext":"AND"},
              {"lhsField":"rsi","op":">","rhsMode":"number","rhsNum":60,"enabled":true}
            ]}]
        """.trimIndent()
        val p = PatternEvaluator.parsePatterns(json).first()
        assertTrue(PatternEvaluator.matches(p, candles))
    }

    @Test
    fun rejectsBearishConditionOnUptrend() {
        val candles = buildTrendCandles(40, step = 1.0)
        val json = """
            [{"id":"ema_dn","name":"EMA 9 < EMA 20","side":"bear","tfs":["15m"],"enabled":true,"notifyEnabled":true,"conditions":[
              {"lhsField":"ema9","op":"<","rhsMode":"field","rhsField":"ema20","enabled":true}
            ]}]
        """.trimIndent()
        val p = PatternEvaluator.parsePatterns(json).first()
        assertFalse(PatternEvaluator.matches(p, candles))
    }

    @Test
    fun evaluatesOrJoinAndChangePct() {
        val candles = buildTrendCandles(25, step = 2.0)
        val json = """
            [{"id":"chg","name":"Big Candle","side":"bull","tfs":["15m"],"enabled":true,"notifyEnabled":true,"conditions":[
              {"lhsField":"rsi","op":"<","rhsMode":"number","rhsNum":10,"enabled":true,"joinNext":"OR"},
              {"lhsField":"changePct","op":">","rhsMode":"number","rhsNum":0.5,"enabled":true}
            ]}]
        """.trimIndent()
        val p = PatternEvaluator.parsePatterns(json).first()
        assertTrue(PatternEvaluator.matches(p, candles))
    }
}
