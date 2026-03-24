"""
Nexus Trading - Python Analysis Service
FastAPI backend providing stock/crypto data, technical indicators, signals, and AI analysis.
"""

import os
import json
import asyncio
from datetime import datetime, timedelta, timezone
from typing import Optional, List, Dict, Any
from pathlib import Path

import numpy as np
import pandas as pd
import pandas_ta as ta
import yfinance as yf
import requests
import httpx
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from dotenv import load_dotenv

load_dotenv()

# ── Configuration ──────────────────────────────────────────────────────────────
NEWS_API_KEY = os.getenv("NEWS_API_KEY", "")
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "llama3.2")
COINGECKO_BASE = "https://api.coingecko.com/api/v3"
WATCHLIST_FILE = Path(__file__).parent / "watchlist.json"

app = FastAPI(title="Nexus Trading API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Pydantic Models ────────────────────────────────────────────────────────────
class WatchlistUpdate(BaseModel):
    symbols: List[str]

# ── Helpers ────────────────────────────────────────────────────────────────────

CRYPTO_ID_MAP = {
    "BTC": "bitcoin", "ETH": "ethereum", "BNB": "binancecoin",
    "SOL": "solana", "ADA": "cardano", "XRP": "ripple",
    "DOT": "polkadot", "DOGE": "dogecoin", "AVAX": "avalanche-2",
    "MATIC": "matic-network", "LINK": "chainlink", "LTC": "litecoin",
    "UNI": "uniswap", "ATOM": "cosmos", "XLM": "stellar",
    "ALGO": "algorand", "VET": "vechain", "SAND": "the-sandbox",
    "MANA": "decentraland", "FTM": "fantom",
}

def is_crypto_symbol(symbol: str) -> bool:
    s = symbol.upper().replace("-USD", "").replace("USDT", "").replace("USD", "")
    return s in CRYPTO_ID_MAP

def get_coingecko_id(symbol: str) -> Optional[str]:
    s = symbol.upper().replace("-USD", "").replace("USDT", "").replace("USD", "")
    return CRYPTO_ID_MAP.get(s)

def fetch_stock_quote(symbol: str) -> Dict[str, Any]:
    ticker = yf.Ticker(symbol)
    info = ticker.fast_info
    hist = ticker.history(period="2d")
    if hist.empty:
        raise ValueError(f"No data for {symbol}")
    price = float(hist["Close"].iloc[-1])
    prev_close = float(hist["Close"].iloc[-2]) if len(hist) > 1 else price
    change = price - prev_close
    change_pct = (change / prev_close * 100) if prev_close else 0
    volume = float(hist["Volume"].iloc[-1]) if "Volume" in hist.columns else 0
    return {
        "symbol": symbol.upper(),
        "price": round(price, 4),
        "change": round(change, 4),
        "change_pct": round(change_pct, 4),
        "volume": int(volume),
        "currency": "USD",
        "type": "stock",
    }

def fetch_crypto_quote(symbol: str) -> Dict[str, Any]:
    cg_id = get_coingecko_id(symbol)
    if not cg_id:
        raise ValueError(f"Unknown crypto symbol: {symbol}")
    url = f"{COINGECKO_BASE}/simple/price"
    params = {
        "ids": cg_id,
        "vs_currencies": "usd",
        "include_24hr_change": "true",
        "include_24hr_vol": "true",
    }
    resp = requests.get(url, params=params, timeout=10)
    resp.raise_for_status()
    data = resp.json().get(cg_id, {})
    price = data.get("usd", 0)
    change_pct = data.get("usd_24h_change", 0) or 0
    change = price * change_pct / 100
    volume = data.get("usd_24h_vol", 0) or 0
    clean = symbol.upper().replace("-USD", "").replace("USDT", "")
    return {
        "symbol": clean,
        "price": round(price, 6),
        "change": round(change, 6),
        "change_pct": round(change_pct, 4),
        "volume": int(volume),
        "currency": "USD",
        "type": "crypto",
    }

def fetch_stock_history(symbol: str, period: str = "1mo", interval: str = "1d") -> pd.DataFrame:
    ticker = yf.Ticker(symbol)
    df = ticker.history(period=period, interval=interval)
    if df.empty:
        raise ValueError(f"No historical data for {symbol}")
    df.index = df.index.tz_localize(None) if df.index.tzinfo else df.index
    return df

def fetch_crypto_history(symbol: str, period: str = "1mo") -> pd.DataFrame:
    cg_id = get_coingecko_id(symbol)
    if not cg_id:
        raise ValueError(f"Unknown crypto symbol: {symbol}")
    days_map = {"1d": 1, "5d": 5, "1mo": 30, "3mo": 90, "6mo": 180, "1y": 365, "2y": 730}
    days = days_map.get(period, 30)
    url = f"{COINGECKO_BASE}/coins/{cg_id}/market_chart"
    resp = requests.get(url, params={"vs_currency": "usd", "days": days}, timeout=15)
    resp.raise_for_status()
    prices = resp.json().get("prices", [])
    volumes = resp.json().get("total_volumes", [])
    if not prices:
        raise ValueError(f"No price data for {symbol}")
    df_prices = pd.DataFrame(prices, columns=["timestamp", "Close"])
    df_volumes = pd.DataFrame(volumes, columns=["timestamp", "Volume"])
    df = df_prices.merge(df_volumes, on="timestamp")
    df["timestamp"] = pd.to_datetime(df["timestamp"], unit="ms")
    df.set_index("timestamp", inplace=True)
    df["Open"] = df["Close"].shift(1).fillna(df["Close"])
    df["High"] = df["Close"] * 1.005
    df["Low"] = df["Close"] * 0.995
    return df[["Open", "High", "Low", "Close", "Volume"]]

def compute_indicators(df: pd.DataFrame) -> Dict[str, Any]:
    result = {}
    close = df["Close"]
    high = df["High"]
    low = df["Low"]
    volume = df["Volume"] if "Volume" in df.columns else pd.Series(dtype=float)

    # RSI
    rsi14 = ta.rsi(close, length=14)
    rsi7 = ta.rsi(close, length=7)
    result["rsi_14"] = round(float(rsi14.iloc[-1]), 2) if rsi14 is not None and not rsi14.empty else None
    result["rsi_7"] = round(float(rsi7.iloc[-1]), 2) if rsi7 is not None and not rsi7.empty else None

    # MACD
    macd_df = ta.macd(close, fast=12, slow=26, signal=9)
    if macd_df is not None and not macd_df.empty:
        result["macd"] = round(float(macd_df["MACD_12_26_9"].iloc[-1]), 4)
        result["macd_signal"] = round(float(macd_df["MACDs_12_26_9"].iloc[-1]), 4)
        result["macd_hist"] = round(float(macd_df["MACDh_12_26_9"].iloc[-1]), 4)
    else:
        result["macd"] = result["macd_signal"] = result["macd_hist"] = None

    # Bollinger Bands
    bb = ta.bbands(close, length=20, std=2)
    if bb is not None and not bb.empty:
        result["bb_upper"] = round(float(bb["BBU_20_2.0"].iloc[-1]), 4)
        result["bb_middle"] = round(float(bb["BBM_20_2.0"].iloc[-1]), 4)
        result["bb_lower"] = round(float(bb["BBL_20_2.0"].iloc[-1]), 4)
        result["bb_pct"] = round(float(bb["BBP_20_2.0"].iloc[-1]), 4) if "BBP_20_2.0" in bb.columns else None
    else:
        result["bb_upper"] = result["bb_middle"] = result["bb_lower"] = result["bb_pct"] = None

    # EMAs
    for period in [9, 21, 50, 200]:
        ema = ta.ema(close, length=period)
        result[f"ema_{period}"] = round(float(ema.iloc[-1]), 4) if ema is not None and not ema.empty and not pd.isna(ema.iloc[-1]) else None

    # SMAs
    for period in [20, 50, 200]:
        sma = ta.sma(close, length=period)
        result[f"sma_{period}"] = round(float(sma.iloc[-1]), 4) if sma is not None and not sma.empty and not pd.isna(sma.iloc[-1]) else None

    # Stochastic
    stoch = ta.stoch(high, low, close, k=14, d=3)
    if stoch is not None and not stoch.empty:
        result["stoch_k"] = round(float(stoch["STOCHk_14_3_3"].iloc[-1]), 2)
        result["stoch_d"] = round(float(stoch["STOCHd_14_3_3"].iloc[-1]), 2)
    else:
        result["stoch_k"] = result["stoch_d"] = None

    # ATR
    atr = ta.atr(high, low, close, length=14)
    result["atr_14"] = round(float(atr.iloc[-1]), 4) if atr is not None and not atr.empty else None

    # OBV
    if not volume.empty:
        obv = ta.obv(close, volume)
        result["obv"] = round(float(obv.iloc[-1]), 0) if obv is not None and not obv.empty else None
    else:
        result["obv"] = None

    # ADX
    adx = ta.adx(high, low, close, length=14)
    if adx is not None and not adx.empty:
        result["adx"] = round(float(adx["ADX_14"].iloc[-1]), 2)
        result["adx_plus"] = round(float(adx["DMP_14"].iloc[-1]), 2)
        result["adx_minus"] = round(float(adx["DMN_14"].iloc[-1]), 2)
    else:
        result["adx"] = result["adx_plus"] = result["adx_minus"] = None

    # CCI
    cci = ta.cci(high, low, close, length=20)
    result["cci_20"] = round(float(cci.iloc[-1]), 2) if cci is not None and not cci.empty else None

    # Williams %R
    willr = ta.willr(high, low, close, length=14)
    result["willr_14"] = round(float(willr.iloc[-1]), 2) if willr is not None and not willr.empty else None

    # Volume analysis
    if not volume.empty and len(volume) >= 20:
        avg_vol = float(volume.rolling(20).mean().iloc[-1])
        curr_vol = float(volume.iloc[-1])
        result["volume_current"] = int(curr_vol)
        result["volume_avg_20"] = int(avg_vol)
        result["volume_ratio"] = round(curr_vol / avg_vol, 2) if avg_vol else None
    else:
        result["volume_current"] = result["volume_avg_20"] = result["volume_ratio"] = None

    # Current price
    result["current_price"] = round(float(close.iloc[-1]), 4)
    result["price_change_pct"] = round(float((close.iloc[-1] - close.iloc[-2]) / close.iloc[-2] * 100), 4) if len(close) > 1 else 0

    return result

def generate_signals(indicators: Dict[str, Any]) -> Dict[str, Any]:
    signals = []
    score = 0
    price = indicators.get("current_price", 0)

    # RSI signals
    rsi = indicators.get("rsi_14")
    if rsi is not None:
        if rsi < 30:
            signals.append({"indicator": "RSI(14)", "signal": "BUY", "value": rsi, "reason": f"Oversold: RSI={rsi:.1f} < 30"})
            score += 20
        elif rsi < 40:
            signals.append({"indicator": "RSI(14)", "signal": "BUY", "value": rsi, "reason": f"Near oversold: RSI={rsi:.1f}"})
            score += 10
        elif rsi > 70:
            signals.append({"indicator": "RSI(14)", "signal": "SELL", "value": rsi, "reason": f"Overbought: RSI={rsi:.1f} > 70"})
            score -= 20
        elif rsi > 60:
            signals.append({"indicator": "RSI(14)", "signal": "SELL", "value": rsi, "reason": f"Near overbought: RSI={rsi:.1f}"})
            score -= 10
        else:
            signals.append({"indicator": "RSI(14)", "signal": "NEUTRAL", "value": rsi, "reason": f"Neutral: RSI={rsi:.1f}"})

    # MACD signals
    macd = indicators.get("macd")
    macd_signal_val = indicators.get("macd_signal")
    macd_hist = indicators.get("macd_hist")
    if macd is not None and macd_signal_val is not None:
        if macd > macd_signal_val and macd_hist and macd_hist > 0:
            signals.append({"indicator": "MACD", "signal": "BUY", "value": macd_hist, "reason": f"MACD above signal line, histogram positive"})
            score += 15
        elif macd < macd_signal_val and macd_hist and macd_hist < 0:
            signals.append({"indicator": "MACD", "signal": "SELL", "value": macd_hist, "reason": f"MACD below signal line, histogram negative"})
            score -= 15
        else:
            signals.append({"indicator": "MACD", "signal": "NEUTRAL", "value": macd_hist, "reason": "MACD near signal line"})

    # Bollinger Bands signals
    bb_upper = indicators.get("bb_upper")
    bb_lower = indicators.get("bb_lower")
    bb_middle = indicators.get("bb_middle")
    if bb_upper and bb_lower and price:
        if price <= bb_lower:
            signals.append({"indicator": "Bollinger Bands", "signal": "BUY", "value": price, "reason": f"Price at/below lower band (${bb_lower:.2f})"})
            score += 15
        elif price >= bb_upper:
            signals.append({"indicator": "Bollinger Bands", "signal": "SELL", "value": price, "reason": f"Price at/above upper band (${bb_upper:.2f})"})
            score -= 15
        elif price > bb_middle:
            signals.append({"indicator": "Bollinger Bands", "signal": "NEUTRAL", "value": price, "reason": "Price above middle band"})
            score += 3
        else:
            signals.append({"indicator": "Bollinger Bands", "signal": "NEUTRAL", "value": price, "reason": "Price below middle band"})
            score -= 3

    # EMA trend signals
    ema_21 = indicators.get("ema_21")
    ema_50 = indicators.get("ema_50")
    ema_200 = indicators.get("ema_200")
    if ema_21 and ema_50 and price:
        if price > ema_21 > ema_50:
            signals.append({"indicator": "EMA Trend", "signal": "BUY", "value": ema_21, "reason": f"Price > EMA21 > EMA50 (bullish alignment)"})
            score += 15
        elif price < ema_21 < ema_50:
            signals.append({"indicator": "EMA Trend", "signal": "SELL", "value": ema_21, "reason": f"Price < EMA21 < EMA50 (bearish alignment)"})
            score -= 15
        else:
            signals.append({"indicator": "EMA Trend", "signal": "NEUTRAL", "value": ema_21, "reason": "Mixed EMA signals"})
    if ema_200 and price:
        if price > ema_200:
            signals.append({"indicator": "EMA200", "signal": "BUY", "value": ema_200, "reason": f"Price above 200 EMA (long-term bullish)"})
            score += 10
        else:
            signals.append({"indicator": "EMA200", "signal": "SELL", "value": ema_200, "reason": f"Price below 200 EMA (long-term bearish)"})
            score -= 10

    # Stochastic signals
    stoch_k = indicators.get("stoch_k")
    stoch_d = indicators.get("stoch_d")
    if stoch_k is not None and stoch_d is not None:
        if stoch_k < 20 and stoch_d < 20:
            signals.append({"indicator": "Stochastic", "signal": "BUY", "value": stoch_k, "reason": f"Oversold: K={stoch_k:.1f}, D={stoch_d:.1f}"})
            score += 12
        elif stoch_k > 80 and stoch_d > 80:
            signals.append({"indicator": "Stochastic", "signal": "SELL", "value": stoch_k, "reason": f"Overbought: K={stoch_k:.1f}, D={stoch_d:.1f}"})
            score -= 12
        elif stoch_k > stoch_d:
            signals.append({"indicator": "Stochastic", "signal": "BUY", "value": stoch_k, "reason": f"K crossing above D"})
            score += 5
        else:
            signals.append({"indicator": "Stochastic", "signal": "SELL", "value": stoch_k, "reason": f"K crossing below D"})
            score -= 5

    # ADX trend strength
    adx = indicators.get("adx")
    adx_plus = indicators.get("adx_plus")
    adx_minus = indicators.get("adx_minus")
    if adx and adx_plus and adx_minus:
        if adx > 25:
            if adx_plus > adx_minus:
                signals.append({"indicator": "ADX", "signal": "BUY", "value": adx, "reason": f"Strong uptrend: ADX={adx:.1f}, +DI > -DI"})
                score += 10
            else:
                signals.append({"indicator": "ADX", "signal": "SELL", "value": adx, "reason": f"Strong downtrend: ADX={adx:.1f}, -DI > +DI"})
                score -= 10
        else:
            signals.append({"indicator": "ADX", "signal": "NEUTRAL", "value": adx, "reason": f"Weak trend: ADX={adx:.1f} < 25"})

    # CCI signals
    cci = indicators.get("cci_20")
    if cci is not None:
        if cci < -100:
            signals.append({"indicator": "CCI(20)", "signal": "BUY", "value": cci, "reason": f"Oversold: CCI={cci:.1f}"})
            score += 8
        elif cci > 100:
            signals.append({"indicator": "CCI(20)", "signal": "SELL", "value": cci, "reason": f"Overbought: CCI={cci:.1f}"})
            score -= 8
        else:
            signals.append({"indicator": "CCI(20)", "signal": "NEUTRAL", "value": cci, "reason": f"Neutral: CCI={cci:.1f}"})

    # Williams %R signals
    willr = indicators.get("willr_14")
    if willr is not None:
        if willr < -80:
            signals.append({"indicator": "Williams %R", "signal": "BUY", "value": willr, "reason": f"Oversold: %R={willr:.1f}"})
            score += 8
        elif willr > -20:
            signals.append({"indicator": "Williams %R", "signal": "SELL", "value": willr, "reason": f"Overbought: %R={willr:.1f}"})
            score -= 8
        else:
            signals.append({"indicator": "Williams %R", "signal": "NEUTRAL", "value": willr, "reason": f"Neutral: %R={willr:.1f}"})

    # Volume confirmation
    vol_ratio = indicators.get("volume_ratio")
    if vol_ratio is not None:
        if vol_ratio > 1.5:
            signals.append({"indicator": "Volume", "signal": "CONFIRM", "value": vol_ratio, "reason": f"High volume confirmation: {vol_ratio:.1f}x average"})
            score = int(score * 1.1)  # amplify signal on high volume

    # Clamp score
    score = max(-100, min(100, score))

    # Determine recommendation
    if score >= 60:
        recommendation = "STRONG BUY"
    elif score >= 25:
        recommendation = "BUY"
    elif score <= -60:
        recommendation = "STRONG SELL"
    elif score <= -25:
        recommendation = "SELL"
    else:
        recommendation = "NEUTRAL"

    buy_count = sum(1 for s in signals if s["signal"] == "BUY")
    sell_count = sum(1 for s in signals if s["signal"] == "SELL")
    neutral_count = sum(1 for s in signals if s["signal"] in ("NEUTRAL", "CONFIRM"))

    return {
        "score": score,
        "recommendation": recommendation,
        "signals": signals,
        "summary": {
            "buy_signals": buy_count,
            "sell_signals": sell_count,
            "neutral_signals": neutral_count,
            "total_signals": len(signals),
        }
    }

async def call_ollama(symbol: str, indicators: Dict, signals_data: Dict) -> Dict[str, Any]:
    price = indicators.get("current_price", "N/A")
    rsi = indicators.get("rsi_14", "N/A")
    macd = indicators.get("macd", "N/A")
    ema21 = indicators.get("ema_21", "N/A")
    ema50 = indicators.get("ema_50", "N/A")
    ema200 = indicators.get("ema_200", "N/A")
    bb_upper = indicators.get("bb_upper", "N/A")
    bb_lower = indicators.get("bb_lower", "N/A")
    adx = indicators.get("adx", "N/A")
    score = signals_data.get("score", 0)
    rec = signals_data.get("recommendation", "NEUTRAL")

    prompt = f"""You are an expert trading analyst. Analyze the following technical data for {symbol} and provide a concise trading recommendation.

ASSET: {symbol}
CURRENT PRICE: ${price}

TECHNICAL INDICATORS:
- RSI(14): {rsi}
- MACD: {macd}
- EMA21: {ema21} | EMA50: {ema50} | EMA200: {ema200}
- Bollinger Upper: {bb_upper} | Lower: {bb_lower}
- ADX(14): {adx}

SIGNAL SCORE: {score}/100 → {rec}

Based on these indicators, provide:
1. RECOMMENDATION: (STRONG BUY / BUY / NEUTRAL / SELL / STRONG SELL)
2. ENTRY PRICE: suggested entry point
3. TARGET PRICE: price target with reasoning  
4. STOP LOSS: suggested stop loss level
5. RATIONALE: 2-3 sentences explaining your reasoning
6. RISK LEVEL: (LOW / MEDIUM / HIGH)

Keep your response concise and actionable."""

    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                f"{OLLAMA_URL}/api/generate",
                json={"model": OLLAMA_MODEL, "prompt": prompt, "stream": False},
            )
            resp.raise_for_status()
            data = resp.json()
            return {
                "available": True,
                "model": OLLAMA_MODEL,
                "analysis": data.get("response", ""),
                "generated_at": datetime.now(timezone.utc).isoformat(),
            }
    except Exception as e:
        return {
            "available": False,
            "model": OLLAMA_MODEL,
            "analysis": None,
            "error": f"Ollama not available: {str(e)}",
            "note": "Install and run Ollama (https://ollama.ai) with 'ollama run llama3.2' to enable AI analysis.",
        }

# ── Endpoints ──────────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {"status": "ok", "service": "nexus-trading-python", "timestamp": datetime.now(timezone.utc).isoformat()}

@app.get("/api/quote/{symbol}")
async def get_quote(symbol: str):
    symbol = symbol.upper()
    try:
        return fetch_stock_quote(symbol)
    except Exception:
        try:
            return fetch_crypto_quote(symbol)
        except Exception as e:
            raise HTTPException(status_code=404, detail=f"Symbol not found: {symbol}. Error: {str(e)}")

@app.get("/api/history/{symbol}")
async def get_history(symbol: str, period: str = Query("1mo"), interval: str = Query("1d")):
    symbol = symbol.upper()
    try:
        df = fetch_stock_history(symbol, period, interval)
    except Exception:
        try:
            df = fetch_crypto_history(symbol, period)
        except Exception as e:
            raise HTTPException(status_code=404, detail=str(e))

    candles = []
    for ts, row in df.iterrows():
        candles.append({
            "time": int(pd.Timestamp(ts).timestamp()),
            "open": round(float(row["Open"]), 4),
            "high": round(float(row["High"]), 4),
            "low": round(float(row["Low"]), 4),
            "close": round(float(row["Close"]), 4),
            "volume": int(row["Volume"]) if "Volume" in row and not pd.isna(row["Volume"]) else 0,
        })
    return {"symbol": symbol, "period": period, "interval": interval, "candles": candles}

@app.get("/api/indicators/{symbol}")
async def get_indicators(symbol: str, period: str = Query("3mo"), interval: str = Query("1d")):
    symbol = symbol.upper()
    try:
        df = fetch_stock_history(symbol, period, interval)
    except Exception:
        try:
            df = fetch_crypto_history(symbol, period)
        except Exception as e:
            raise HTTPException(status_code=404, detail=str(e))

    if len(df) < 20:
        raise HTTPException(status_code=400, detail="Insufficient data to compute indicators")

    try:
        inds = compute_indicators(df)
        return {"symbol": symbol, "period": period, "interval": interval, "indicators": inds}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Indicator computation failed: {str(e)}")

@app.get("/api/signals/{symbol}")
async def get_signals(symbol: str, period: str = Query("3mo"), interval: str = Query("1d")):
    symbol = symbol.upper()
    try:
        df = fetch_stock_history(symbol, period, interval)
    except Exception:
        try:
            df = fetch_crypto_history(symbol, period)
        except Exception as e:
            raise HTTPException(status_code=404, detail=str(e))

    if len(df) < 20:
        raise HTTPException(status_code=400, detail="Insufficient data")

    inds = compute_indicators(df)
    sigs = generate_signals(inds)
    return {"symbol": symbol, "indicators": inds, **sigs}

@app.get("/api/analyze/{symbol}")
async def analyze_symbol(symbol: str):
    symbol = symbol.upper()
    try:
        df = fetch_stock_history(symbol, "3mo", "1d")
    except Exception:
        try:
            df = fetch_crypto_history(symbol, "3mo")
        except Exception as e:
            raise HTTPException(status_code=404, detail=str(e))

    if len(df) < 20:
        raise HTTPException(status_code=400, detail="Insufficient data")

    inds = compute_indicators(df)
    sigs = generate_signals(inds)
    ai = await call_ollama(symbol, inds, sigs)
    return {
        "symbol": symbol,
        "indicators": inds,
        "score": sigs["score"],
        "recommendation": sigs["recommendation"],
        "signals": sigs["signals"],
        "summary": sigs["summary"],
        "ai_analysis": ai,
        "analyzed_at": datetime.now(timezone.utc).isoformat(),
    }

@app.get("/api/news/{query}")
async def get_news(query: str):
    if not NEWS_API_KEY:
        return {"articles": [], "error": "NEWS_API_KEY not configured", "note": "Add a NewsAPI key to .env"}
    url = "https://newsapi.org/v2/everything"
    params = {
        "q": query,
        "apiKey": NEWS_API_KEY,
        "language": "en",
        "sortBy": "publishedAt",
        "pageSize": 10,
    }
    try:
        resp = requests.get(url, params=params, timeout=10)
        resp.raise_for_status()
        data = resp.json()
        articles = [
            {
                "title": a.get("title"),
                "description": a.get("description"),
                "url": a.get("url"),
                "source": a.get("source", {}).get("name"),
                "publishedAt": a.get("publishedAt"),
                "urlToImage": a.get("urlToImage"),
            }
            for a in data.get("articles", [])
        ]
        return {"articles": articles, "totalResults": data.get("totalResults", 0)}
    except Exception as e:
        return {"articles": [], "error": str(e)}

@app.get("/api/search/{query}")
async def search_symbols(query: str):
    results = []
    q = query.upper()
    # Check crypto map
    for sym, cg_id in CRYPTO_ID_MAP.items():
        if q in sym or q in cg_id.upper():
            results.append({"symbol": sym, "name": cg_id.replace("-", " ").title(), "type": "crypto"})
    # Try yfinance search
    try:
        ticker = yf.Ticker(query)
        info = ticker.info
        name = info.get("longName") or info.get("shortName") or query.upper()
        results.insert(0, {"symbol": query.upper(), "name": name, "type": "stock"})
    except Exception:
        pass
    return {"results": results[:10]}

@app.get("/api/crypto/top")
async def get_top_crypto():
    url = f"{COINGECKO_BASE}/coins/markets"
    params = {
        "vs_currency": "usd",
        "order": "market_cap_desc",
        "per_page": 20,
        "page": 1,
        "sparkline": False,
        "price_change_percentage": "24h",
    }
    try:
        resp = requests.get(url, params=params, timeout=15)
        resp.raise_for_status()
        coins = resp.json()
        return {
            "coins": [
                {
                    "id": c["id"],
                    "symbol": c["symbol"].upper(),
                    "name": c["name"],
                    "price": c["current_price"],
                    "change_pct_24h": c.get("price_change_percentage_24h"),
                    "market_cap": c.get("market_cap"),
                    "volume_24h": c.get("total_volume"),
                    "image": c.get("image"),
                }
                for c in coins
            ]
        }
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"CoinGecko error: {str(e)}")

@app.get("/api/watchlist")
async def get_watchlist():
    if WATCHLIST_FILE.exists():
        return json.loads(WATCHLIST_FILE.read_text())
    return {"symbols": ["AAPL", "MSFT", "GOOGL", "BTC", "ETH"]}

@app.post("/api/watchlist")
async def update_watchlist(payload: WatchlistUpdate):
    data = {"symbols": [s.upper() for s in payload.symbols]}
    WATCHLIST_FILE.write_text(json.dumps(data, indent=2))
    return data
