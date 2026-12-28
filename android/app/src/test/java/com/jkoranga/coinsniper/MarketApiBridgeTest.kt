package com.jkoranga.coinsniper

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MarketApiBridgeTest {

    @Test
    fun mapsTimeframesCorrectly() {
        assertEquals("1", MarketApiBridge.mapToBybitInterval("1m"))
        assertEquals("15", MarketApiBridge.mapToBybitInterval("15m"))
        assertEquals("60", MarketApiBridge.mapToBybitInterval("1h"))
        assertEquals("240", MarketApiBridge.mapToBybitInterval("4h"))
        assertEquals("D", MarketApiBridge.mapToBybitInterval("1d"))
        assertEquals("1d", MarketApiBridge.mapToBinanceInterval("D"))
        assertEquals(900L, MarketApiBridge.intervalSeconds("15m"))
    }

    @Test
    fun parsesBybitTickerPayload() {
        val sample = """
            {"retCode":0,"result":{"list":[
              {"symbol":"BTCUSDT","lastPrice":"98500.5","turnover24h":"125000000","price24hPcnt":"0.032"},
              {"symbol":"BTC-25DEC","lastPrice":"99000","turnover24h":"500000","price24hPcnt":"0.01"},
              {"symbol":"ZEROUSDT","lastPrice":"1.0","turnover24h":"0","price24hPcnt":"0"}
            ]}}
        """.trimIndent()

        val list = MarketApiBridge.parseSymbolsPayload("bybit", sample)
        assertEquals(1, list.size)
        assertEquals("BTCUSDT", list[0].symbol)
        assertEquals(98500.5, list[0].markPrice, 0.001)
        assertEquals(3.2, list[0].change24h, 0.001)
    }

    @Test
    fun normalizesBinanceKlines() {
        val sample = """
            [[1700000000000,"100.0","105.0","99.0","104.0","1234.5"]]
        """.trimIndent()
        val arr = MarketApiBridge.normalizeCandles("binance", sample)
        assertEquals(1, arr.length())
        assertEquals(1700000000000L, arr.getJSONObject(0).getLong("time"))
        assertEquals(104.0, arr.getJSONObject(0).getDouble("close"), 0.001)
    }

    @Test
    fun sanitizesCacheKeysSafely() {
        assertEquals("BTCUSDT_15M", OfflineCacheStore.sanitizeKey("btcusdt/15m"))
        assertTrue(MarketApiBridge.FALLBACK_SYMBOLS.contains("BTCUSDT"))
    }
}
