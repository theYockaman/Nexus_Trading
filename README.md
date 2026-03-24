# ⬡ NEXUS TRADING

[![Node.js](https://img.shields.io/badge/Node.js-18+-green?logo=node.js)](https://nodejs.org)
[![Python](https://img.shields.io/badge/Python-3.10+-blue?logo=python)](https://python.org)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.104-teal?logo=fastapi)](https://fastapi.tiangolo.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow)](LICENSE)

> **Professional trading strategy platform** with real-time price streaming, technical analysis, AI-powered trade recommendations, and portfolio tracking.

---

## ✨ Features

- 📈 **Live Price Streaming** — WebSocket-powered real-time quotes for stocks & crypto
- 🕯️ **Interactive Charts** — Candlestick charts with volume, EMA overlays, and signal markers (LightweightCharts)
- 📊 **Technical Indicators** — RSI, MACD, Bollinger Bands, EMA/SMA, Stochastic, ADX, CCI, Williams %R, ATR, OBV
- 🤖 **AI Analysis** — Ollama-powered trading recommendations (llama3.2)
- 📰 **Market News** — NewsAPI integration for real-time financial news
- 💼 **Portfolio Tracker** — Track positions, cost basis, and live P&L
- 🔍 **Symbol Search** — Search stocks and crypto
- 🌙 **Dark Theme** — Professional dark dashboard with glassmorphism effects
- 📱 **Responsive** — Works on desktop and tablet

---

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────┐
│                   Browser (SPA)                      │
│   HTML + CSS + app.js (LightweightCharts + WS)      │
└────────────────────┬────────────────────────────────┘
                     │ HTTP / WebSocket
┌────────────────────▼────────────────────────────────┐
│          Node.js Server (Express)  :3000             │
│   - Static file serving                             │
│   - WebSocket (ws://.../ws)                         │
│   - Proxy /api/* → Python :8000                     │
└────────────────────┬────────────────────────────────┘
                     │ HTTP
┌────────────────────▼────────────────────────────────┐
│         Python FastAPI Service  :8000               │
│   - yfinance (stock data)                           │
│   - CoinGecko (crypto data)                         │
│   - pandas-ta (technical indicators)                │
│   - Ollama (AI analysis)                            │
│   - NewsAPI (market news)                           │
└─────────────────────────────────────────────────────┘
```

---

## 📋 Prerequisites

| Requirement | Version | Notes |
|-------------|---------|-------|
| Node.js | 18+ | For the Express server |
| Python | 3.10+ | For the FastAPI service |
| pip | 23+ | Python package manager |
| Ollama | Latest | Optional — for AI analysis |

---

## 🚀 Installation

### 1. Clone the repository
```bash
git clone https://github.com/your-username/Nexus_Trading.git
cd Nexus_Trading
```

### 2. Set up the Node.js server
```bash
cd server
cp .env.example .env
npm install
```

### 3. Set up the Python service
```bash
cd ../python
cp .env.example .env
python -m venv venv
source venv/bin/activate   # Windows: venv\Scripts\activate
pip install -r requirements.txt
```

### 4. Configure environment variables

**`server/.env`**
```env
PORT=3000
PYTHON_API_URL=http://localhost:8000
```

**`python/.env`**
```env
NEWS_API_KEY=your_newsapi_key_here    # from newsapi.org
OLLAMA_URL=http://localhost:11434
OLLAMA_MODEL=llama3.2
```

---

## ▶️ Running the Platform

Open **two terminals**:

**Terminal 1 — Python FastAPI:**
```bash
cd python
source venv/bin/activate
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

**Terminal 2 — Node.js server:**
```bash
cd server
npm start
```

Open your browser at **http://localhost:3000**

---

## 🤖 AI Analysis with Ollama

Install Ollama and pull the model:
```bash
# Install: https://ollama.ai
ollama pull llama3.2
ollama run llama3.2
```

Then click **"Analyze with AI"** in the dashboard for an AI-powered trading recommendation including:
- Entry price suggestion
- Price target
- Stop loss level
- Risk assessment

---

## 📡 API Reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/health` | Service health check |
| `GET` | `/api/quote/{symbol}` | Real-time quote (stock/crypto) |
| `GET` | `/api/history/{symbol}?period=1mo&interval=1d` | OHLCV candlestick data |
| `GET` | `/api/indicators/{symbol}?period=3mo` | All technical indicators |
| `GET` | `/api/signals/{symbol}` | Trading signals + score |
| `GET` | `/api/analyze/{symbol}` | Full analysis + AI recommendation |
| `GET` | `/api/news/{query}` | Market news articles |
| `GET` | `/api/search/{query}` | Symbol search |
| `GET` | `/api/crypto/top` | Top 20 crypto by market cap |
| `GET` | `/api/watchlist` | Get saved watchlist |
| `POST` | `/api/watchlist` | Update watchlist |
| `WS` | `ws://localhost:3000/ws` | Live price streaming |

### WebSocket Protocol
```json
// Subscribe to a symbol
{ "action": "subscribe", "symbol": "AAPL" }

// Unsubscribe
{ "action": "unsubscribe", "symbol": "AAPL" }

// Incoming quote message
{ "type": "quote", "symbol": "AAPL", "data": { "price": 175.23, "change_pct": 0.54 } }
```

---

## 📊 Trading Strategy

The platform computes a composite **Signal Score** from -100 to +100:

| Score | Recommendation |
|-------|---------------|
| ≥ 60 | 🟢 STRONG BUY |
| 25–59 | 🟩 BUY |
| -24–24 | ⚪ NEUTRAL |
| -59–-25 | 🟥 SELL |
| ≤ -60 | 🔴 STRONG SELL |

**Indicators used:**
- **Trend**: EMA21/50/200 alignment, ADX strength
- **Momentum**: RSI(14), MACD, Stochastic, CCI, Williams %R
- **Volatility**: Bollinger Bands, ATR
- **Volume**: OBV, Volume ratio vs 20-period average

High volume amplifies the signal strength by 10%.

---

## 🌍 Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | Node.js server port |
| `PYTHON_API_URL` | `http://localhost:8000` | FastAPI service URL |
| `NEWS_API_KEY` | `""` | NewsAPI.org API key |
| `OLLAMA_URL` | `http://localhost:11434` | Ollama server URL |
| `OLLAMA_MODEL` | `llama3.2` | Ollama model to use |

---

## 📸 Screenshots

> *Dashboard with live candlestick charts, technical indicators, and AI-powered signals*

```
┌─────────────────────────────────────────────────────────────┐
│ ⬡ NEXUSTRADING  Dashboard  Portfolio  Analysis  News  🔍   │
├────────────┬────────────────────────────────────────────────┤
│ Watchlist  │  Price    Change    Volume    Signal Score     │
│ AAPL  ▲   │  $175.23  +0.54%   45.2M     62  BUY          │
│ MSFT  ▲   │                                                 │
│ GOOGL ▼   │  ┌─────────────────── Chart ─────────────────┐ │
│ BTC   ▲   │  │   Candlestick + EMA overlays + Signals    │ │
│ ETH   ▼   │  └────────────────────────────────────────── ┘ │
│            │  Indicators: RSI=45  MACD=+0.23  ADX=31      │
│ + Add      │  Signals: 5 BUY | 2 NEUTRAL | 1 SELL         │
└────────────┴────────────────────────────────────────────────┘
```

---

## 📄 License

MIT © 2024 Nexus Trading
