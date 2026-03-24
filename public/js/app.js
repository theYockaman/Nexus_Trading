'use strict';
/* ============================================================
   NEXUS TRADING - Frontend Application
   TradingApp class: full implementation with charts, WebSocket,
   indicators, signals, AI analysis, portfolio, news.
   ============================================================ */

class TradingApp {
  constructor() {
    this.API_BASE = '/api';
    this.WS_URL = `ws://${window.location.host}/ws`;
    this.currentSymbol = 'AAPL';
    this.watchlist = JSON.parse(localStorage.getItem('nexus_watchlist') || '["AAPL","MSFT","GOOGL","BTC","ETH"]');
    this.portfolio = JSON.parse(localStorage.getItem('nexus_portfolio') || '[]');
    this.charts = {};
    this.chartSeries = {};
    this.ws = null;
    this.wsReconnectTimer = null;
    this.refreshInterval = null;
    this.currentPeriod = '1mo';
    this.currentInterval = '1d';
    this.lastCandles = [];
    this.lastIndicators = {};
    this.activeTab = 'dashboard';
    this.init();
  }

  // ── Initialization ───────────────────────────────────────────
  init() {
    this.initEventListeners();
    this.connectWebSocket();
    this.loadWatchlist();
    this.selectSymbol(this.currentSymbol);
    this.startAutoRefresh();
    this.renderPortfolio();
  }

  // ── Event Listeners ──────────────────────────────────────────
  initEventListeners() {
    // Navigation tabs
    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.addEventListener('click', () => this.setActiveTab(btn.dataset.tab));
    });

    // Search
    const searchInput = document.getElementById('searchInput');
    const searchBtn = document.getElementById('searchBtn');
    if (searchInput) {
      searchInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') this.handleSearch(searchInput.value.trim());
      });
      searchInput.addEventListener('input', e => {
        const q = e.target.value.trim();
        if (q.length >= 2) this.handleSearch(q);
        else document.getElementById('searchResults')?.classList.add('hidden');
      });
      searchInput.addEventListener('blur', () => {
        setTimeout(() => document.getElementById('searchResults')?.classList.add('hidden'), 200);
      });
    }
    if (searchBtn) searchBtn.addEventListener('click', () => {
      this.handleSearch(document.getElementById('searchInput')?.value?.trim() || '');
    });

    // Watchlist add form
    const addForm = document.getElementById('addSymbolForm');
    if (addForm) {
      addForm.addEventListener('submit', e => {
        e.preventDefault();
        const input = document.getElementById('newSymbolInput');
        const sym = input?.value?.trim().toUpperCase();
        if (sym) { this.addToWatchlist(sym); input.value = ''; }
      });
    }

    // Refresh watchlist button
    document.getElementById('refreshWatchlist')?.addEventListener('click', () => this.loadWatchlist());

    // Timeframe buttons
    document.querySelectorAll('.tf-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tf-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.currentPeriod = btn.dataset.period;
        this.currentInterval = btn.dataset.interval;
        this.fetchHistory(this.currentSymbol, this.currentPeriod, this.currentInterval);
      });
    });

    // AI Analysis button
    document.getElementById('runAiBtn')?.addEventListener('click', () => {
      this.fetchAIAnalysis(this.currentSymbol);
    });

    // Deep analysis button
    document.getElementById('deepAnalyzeBtn')?.addEventListener('click', () => {
      this.fetchAIAnalysis(this.currentSymbol, true);
    });

    // Refresh news button
    document.getElementById('refreshNewsBtn')?.addEventListener('click', () => {
      this.fetchNews(this.currentSymbol);
    });

    // Portfolio add position
    document.getElementById('addPositionBtn')?.addEventListener('click', () => {
      document.getElementById('addPositionModal')?.classList.remove('hidden');
    });

    document.getElementById('closeModalBtn')?.addEventListener('click', () => {
      document.getElementById('addPositionModal')?.classList.add('hidden');
    });

    document.getElementById('cancelPositionBtn')?.addEventListener('click', () => {
      document.getElementById('addPositionModal')?.classList.add('hidden');
    });

    document.getElementById('addPositionForm')?.addEventListener('submit', e => {
      e.preventDefault();
      const symbol = document.getElementById('portSymbol')?.value?.trim().toUpperCase();
      const shares = parseFloat(document.getElementById('portShares')?.value);
      const buyPrice = parseFloat(document.getElementById('portBuyPrice')?.value);
      const date = document.getElementById('portDate')?.value;
      const notes = document.getElementById('portNotes')?.value?.trim();
      if (symbol && shares > 0 && buyPrice > 0) {
        this.addPortfolioEntry(symbol, shares, buyPrice, date, notes);
        document.getElementById('addPositionModal')?.classList.add('hidden');
        document.getElementById('addPositionForm')?.reset();
      }
    });

    // Window resize → resize charts
    window.addEventListener('resize', () => this.resizeCharts());
  }

  // ── WebSocket ────────────────────────────────────────────────
  connectWebSocket() {
    if (this.ws && this.ws.readyState === WebSocket.CONNECTING) return;
    try {
      this.ws = new WebSocket(this.WS_URL);

      this.ws.onopen = () => {
        console.log('WebSocket connected');
        this.updateWsStatus(true);
        // Re-subscribe to all watchlist symbols
        this.watchlist.forEach(s => this.subscribeToSymbol(s));
        if (this.wsReconnectTimer) { clearTimeout(this.wsReconnectTimer); this.wsReconnectTimer = null; }
      };

      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          this.handleWsMessage(data);
        } catch (e) { /* ignore parse errors */ }
      };

      this.ws.onclose = () => {
        this.updateWsStatus(false);
        console.log('WebSocket disconnected, reconnecting in 5s...');
        this.wsReconnectTimer = setTimeout(() => this.connectWebSocket(), 5000);
      };

      this.ws.onerror = () => {
        this.updateWsStatus(false);
        this.ws.close();
      };
    } catch (e) {
      this.updateWsStatus(false);
      this.wsReconnectTimer = setTimeout(() => this.connectWebSocket(), 5000);
    }
  }

  updateWsStatus(connected) {
    const dot = document.getElementById('wsStatus');
    const text = document.getElementById('wsStatusText');
    if (dot) dot.className = `status-dot ${connected ? 'connected' : 'disconnected'}`;
    if (text) text.textContent = connected ? 'Live' : 'Disconnected';
  }

  subscribeToSymbol(symbol) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ action: 'subscribe', symbol: symbol.toUpperCase() }));
    }
  }

  handleWsMessage(data) {
    if (data.type === 'quote' && data.symbol && data.data) {
      const q = data.data;
      // Update watchlist item if visible
      const item = document.querySelector(`[data-symbol="${data.symbol}"]`);
      if (item) {
        const priceEl = item.querySelector('.watchlist-price');
        const changeEl = item.querySelector('.watchlist-change');
        if (priceEl) priceEl.textContent = this.formatPrice(q.price);
        if (changeEl) {
          const cls = q.change_pct >= 0 ? 'price-up' : 'price-down';
          const sign = q.change_pct >= 0 ? '+' : '';
          changeEl.textContent = `${sign}${q.change_pct?.toFixed(2)}%`;
          changeEl.className = `watchlist-change ${cls}`;
        }
      }
      // If it's the current symbol, update cards
      if (data.symbol === this.currentSymbol) {
        this.updateOverviewCards(q);
      }
    }
  }

  // ── Watchlist ────────────────────────────────────────────────
  async loadWatchlist() {
    const container = document.getElementById('watchlistContainer');
    if (!container) return;
    container.innerHTML = '';
    for (const symbol of this.watchlist) {
      const item = this.renderWatchlistItem(symbol, null);
      container.appendChild(item);
      // Fetch quote in background
      this.fetchQuoteForWatchlist(symbol);
    }
  }

  async fetchQuoteForWatchlist(symbol) {
    try {
      const resp = await fetch(`${this.API_BASE}/quote/${symbol}`);
      if (resp.ok) {
        const data = await resp.json();
        this.updateWatchlistItem(symbol, data);
        this.subscribeToSymbol(symbol);
      }
    } catch (e) { /* server may not be running */ }
  }

  renderWatchlistItem(symbol, quoteData) {
    const div = document.createElement('div');
    div.className = `watchlist-item${symbol === this.currentSymbol ? ' active' : ''}`;
    div.dataset.symbol = symbol;

    const price = quoteData?.price;
    const changePct = quoteData?.change_pct;
    const type = quoteData?.type || '';
    const changeClass = changePct >= 0 ? 'price-up' : 'price-down';
    const sign = changePct >= 0 ? '+' : '';

    div.innerHTML = `
      <div class="watchlist-item-left">
        <span class="watchlist-symbol">${symbol}</span>
        <span class="watchlist-type">${type}</span>
      </div>
      <div class="watchlist-item-right">
        <span class="watchlist-price">${price != null ? this.formatPrice(price) : '—'}</span>
        <span class="watchlist-change ${changePct != null ? changeClass : ''}">${changePct != null ? `${sign}${changePct.toFixed(2)}%` : '—'}</span>
      </div>
      <button class="watchlist-remove" data-symbol="${symbol}" title="Remove">✕</button>
    `;

    div.addEventListener('click', e => {
      if (e.target.closest('.watchlist-remove')) {
        e.stopPropagation();
        this.removeFromWatchlist(symbol);
      } else {
        this.selectSymbol(symbol);
      }
    });

    return div;
  }

  updateWatchlistItem(symbol, quoteData) {
    const item = document.querySelector(`[data-symbol="${symbol}"]`);
    if (!item) return;
    const priceEl = item.querySelector('.watchlist-price');
    const changeEl = item.querySelector('.watchlist-change');
    const typeEl = item.querySelector('.watchlist-type');
    if (priceEl) priceEl.textContent = this.formatPrice(quoteData.price);
    if (typeEl) typeEl.textContent = quoteData.type || '';
    if (changeEl) {
      const cls = quoteData.change_pct >= 0 ? 'price-up' : 'price-down';
      const sign = quoteData.change_pct >= 0 ? '+' : '';
      changeEl.textContent = `${sign}${quoteData.change_pct?.toFixed(2)}%`;
      changeEl.className = `watchlist-change ${cls}`;
    }
  }

  addToWatchlist(symbol) {
    symbol = symbol.toUpperCase();
    if (!this.watchlist.includes(symbol)) {
      this.watchlist.push(symbol);
      localStorage.setItem('nexus_watchlist', JSON.stringify(this.watchlist));
      this.loadWatchlist();
      this.subscribeToSymbol(symbol);
      this.showToast(`Added ${symbol} to watchlist`, 'success');
    } else {
      this.showToast(`${symbol} already in watchlist`, 'info');
    }
  }

  removeFromWatchlist(symbol) {
    this.watchlist = this.watchlist.filter(s => s !== symbol);
    localStorage.setItem('nexus_watchlist', JSON.stringify(this.watchlist));
    document.querySelector(`[data-symbol="${symbol}"]`)?.remove();
    this.showToast(`Removed ${symbol} from watchlist`, 'info');
  }

  // ── Symbol Selection & Data Loading ─────────────────────────
  selectSymbol(symbol) {
    symbol = symbol.toUpperCase();
    this.currentSymbol = symbol;

    // Update active state in watchlist
    document.querySelectorAll('.watchlist-item').forEach(el => {
      el.classList.toggle('active', el.dataset.symbol === symbol);
    });

    // Update chart title
    const titleEl = document.getElementById('chartSymbolTitle');
    if (titleEl) titleEl.textContent = symbol;

    this.loadAllData(symbol);
  }

  async loadAllData(symbol) {
    // Load in parallel: quote + history + signals
    await Promise.allSettled([
      this.fetchQuote(symbol),
      this.fetchHistory(symbol, this.currentPeriod, this.currentInterval),
      this.fetchSignals(symbol),
    ]);
  }

  // ── API Calls ────────────────────────────────────────────────
  async fetchQuote(symbol) {
    try {
      const resp = await fetch(`${this.API_BASE}/quote/${symbol}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      this.updateOverviewCards(data);
      return data;
    } catch (e) {
      console.warn(`Quote fetch failed for ${symbol}:`, e.message);
    }
  }

  updateOverviewCards(data) {
    if (!data) return;
    const price = data.price;
    const change = data.change;
    const changePct = data.change_pct;
    const volume = data.volume;

    const priceEl = document.getElementById('cardPriceValue');
    if (priceEl) {
      priceEl.textContent = this.formatPrice(price);
      priceEl.className = `card-value ${changePct >= 0 ? 'price-up' : 'price-down'}`;
    }

    const changeEl = document.getElementById('cardChangeValue');
    if (changeEl) {
      const sign = changePct >= 0 ? '+' : '';
      changeEl.textContent = `${sign}${changePct?.toFixed(2)}%`;
      changeEl.className = `card-value ${changePct >= 0 ? 'price-up' : 'price-down'}`;
    }
    const changeSubEl = document.getElementById('cardChangeSub');
    if (changeSubEl) {
      const sign = change >= 0 ? '+' : '';
      changeSubEl.textContent = `${sign}${this.formatPrice(change)}`;
      changeSubEl.className = `card-sub ${change >= 0 ? 'price-up' : 'price-down'}`;
    }

    const volEl = document.getElementById('cardVolumeValue');
    if (volEl) volEl.textContent = this.formatNumber(volume);

    // Chart display
    const cpEl = document.getElementById('chartPriceDisplay');
    if (cpEl) { cpEl.textContent = this.formatPrice(price); cpEl.className = `chart-price ${changePct >= 0 ? 'price-up' : 'price-down'}`; }
    const ccEl = document.getElementById('chartChangeDisplay');
    if (ccEl) {
      const sign = changePct >= 0 ? '+' : '';
      ccEl.textContent = `${sign}${changePct?.toFixed(2)}%`;
      ccEl.className = `chart-change ${changePct >= 0 ? 'price-up' : 'price-down'}`;
    }
  }

  async fetchHistory(symbol, period = '1mo', interval = '1d') {
    try {
      const resp = await fetch(`${this.API_BASE}/history/${symbol}?period=${period}&interval=${interval}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      if (data.candles && data.candles.length > 0) {
        this.lastCandles = data.candles;
        this.renderChart(data.candles);
        this.renderVolumeChart(data.candles);
      }
      return data;
    } catch (e) {
      console.warn(`History fetch failed for ${symbol}:`, e.message);
    }
  }

  async fetchIndicators(symbol) {
    try {
      const resp = await fetch(`${this.API_BASE}/indicators/${symbol}?period=3mo`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      if (data.indicators) {
        this.lastIndicators = data.indicators;
        this.renderIndicatorTable(data.indicators);
        this.addEMAOverlay(data.indicators);
      }
      return data;
    } catch (e) {
      console.warn(`Indicators fetch failed for ${symbol}:`, e.message);
    }
  }

  async fetchSignals(symbol) {
    try {
      const resp = await fetch(`${this.API_BASE}/signals/${symbol}?period=3mo`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      if (data.indicators) {
        this.lastIndicators = data.indicators;
        this.renderIndicatorTable(data.indicators);
        this.addEMAOverlay(data.indicators);
      }
      this.renderSignalsPanel(data);
      // Update signal score card
      const scoreEl = document.getElementById('cardSignalValue');
      const subEl = document.getElementById('cardSignalSub');
      if (scoreEl) {
        scoreEl.textContent = data.score ?? '—';
        scoreEl.className = `card-value ${(data.score ?? 0) > 0 ? 'price-up' : (data.score ?? 0) < 0 ? 'price-down' : ''}`;
      }
      if (subEl) {
        subEl.textContent = data.recommendation ?? '—';
        subEl.className = `card-sub ${this.getSignalClass(data.recommendation)}`;
      }
      return data;
    } catch (e) {
      console.warn(`Signals fetch failed for ${symbol}:`, e.message);
    }
  }

  async fetchAIAnalysis(symbol, isDeepAnalysis = false) {
    const contentEl = document.getElementById(isDeepAnalysis ? 'fullAiContent' : 'aiContent');
    if (!contentEl) return;

    contentEl.innerHTML = `
      <div class="ai-loading">
        <div class="ai-spinner"></div>
        <span>Analyzing ${symbol} with AI...</span>
      </div>
    `;

    try {
      const resp = await fetch(`${this.API_BASE}/analyze/${symbol}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      this.renderAIAnalysis(data, isDeepAnalysis);
      if (isDeepAnalysis) this.renderAnalysisTab(data);
      return data;
    } catch (e) {
      contentEl.innerHTML = `<p class="text-dim">Failed to load AI analysis: ${e.message}</p>`;
      this.showToast('AI analysis failed', 'error');
    }
  }

  async fetchNews(query) {
    const newsFeed = document.getElementById('newsFeed');
    if (!newsFeed) return;
    newsFeed.innerHTML = '<div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row"></div>';
    try {
      const resp = await fetch(`${this.API_BASE}/news/${encodeURIComponent(query)}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      this.renderNewsPanel(data.articles || [], data.error);
      return data;
    } catch (e) {
      newsFeed.innerHTML = `<p class="text-dim">Failed to load news: ${e.message}</p>`;
    }
  }

  // ── Charts ───────────────────────────────────────────────────
  renderChart(candles) {
    const container = document.getElementById('mainChart');
    if (!container || typeof LightweightCharts === 'undefined') return;

    // Destroy old chart
    if (this.charts.main) {
      this.charts.main.remove();
      this.charts.main = null;
      this.chartSeries = {};
    }

    const chart = LightweightCharts.createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight || 400,
      layout: {
        background: { color: '#111827' },
        textColor: '#94a3b8',
      },
      grid: {
        vertLines: { color: '#1e2a3a' },
        horzLines: { color: '#1e2a3a' },
      },
      crosshair: {
        mode: LightweightCharts.CrosshairMode.Normal,
        vertLine: { color: '#00d4ff', labelBackgroundColor: '#00d4ff' },
        horzLine: { color: '#00d4ff', labelBackgroundColor: '#00d4ff' },
      },
      rightPriceScale: {
        borderColor: '#1e2a3a',
        textColor: '#94a3b8',
      },
      timeScale: {
        borderColor: '#1e2a3a',
        textColor: '#94a3b8',
        timeVisible: true,
        secondsVisible: false,
      },
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: '#00ff88',
      downColor: '#ff4466',
      borderUpColor: '#00ff88',
      borderDownColor: '#ff4466',
      wickUpColor: '#00ff88',
      wickDownColor: '#ff4466',
    });

    const formattedCandles = candles.map(c => ({
      time: c.time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));

    candleSeries.setData(formattedCandles);

    this.charts.main = chart;
    this.chartSeries.candle = candleSeries;

    chart.timeScale().fitContent();

    // Add EMAs if we have indicators
    if (this.lastIndicators && Object.keys(this.lastIndicators).length > 0) {
      this.addEMAOverlay(this.lastIndicators);
    }
  }

  renderVolumeChart(candles) {
    const container = document.getElementById('volumeChart');
    if (!container || typeof LightweightCharts === 'undefined') return;

    if (this.charts.volume) {
      this.charts.volume.remove();
      this.charts.volume = null;
    }

    const chart = LightweightCharts.createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight || 100,
      layout: {
        background: { color: '#111827' },
        textColor: '#94a3b8',
      },
      grid: {
        vertLines: { color: '#1e2a3a' },
        horzLines: { visible: false },
      },
      rightPriceScale: {
        borderColor: '#1e2a3a',
        textColor: '#94a3b8',
        scaleMargins: { top: 0.1, bottom: 0 },
      },
      timeScale: {
        borderColor: '#1e2a3a',
        visible: false,
      },
    });

    const volumeSeries = chart.addHistogramSeries({
      color: '#00d4ff',
      priceFormat: { type: 'volume' },
      priceScaleId: 'right',
    });

    const volumeData = candles.map(c => ({
      time: c.time,
      value: c.volume,
      color: c.close >= c.open ? 'rgba(0,255,136,0.5)' : 'rgba(255,68,102,0.5)',
    }));

    volumeSeries.setData(volumeData);
    this.charts.volume = chart;
    chart.timeScale().fitContent();
  }

  addEMAOverlay(indicators) {
    if (!this.charts.main || !this.chartSeries.candle) return;

    const ema21 = indicators.ema_21;
    const ema50 = indicators.ema_50;

    // Remove old EMA series
    if (this.chartSeries.ema21) {
      try { this.charts.main.removeSeries(this.chartSeries.ema21); } catch (e) {}
      this.chartSeries.ema21 = null;
    }
    if (this.chartSeries.ema50) {
      try { this.charts.main.removeSeries(this.chartSeries.ema50); } catch (e) {}
      this.chartSeries.ema50 = null;
    }

    // We only have the last EMA value, not a full series
    // Create single-point lines as annotation
    if (ema21 && this.lastCandles.length > 0) {
      const series = this.charts.main.addLineSeries({
        color: '#ffd700',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: true,
        title: 'EMA21',
      });
      // Use last 2 candles to draw a flat line at the EMA value
      const last = this.lastCandles.slice(-2);
      series.setData(last.map(c => ({ time: c.time, value: ema21 })));
      this.chartSeries.ema21 = series;
    }

    if (ema50 && this.lastCandles.length > 0) {
      const series = this.charts.main.addLineSeries({
        color: '#a855f7',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: true,
        title: 'EMA50',
      });
      const last = this.lastCandles.slice(-2);
      series.setData(last.map(c => ({ time: c.time, value: ema50 })));
      this.chartSeries.ema50 = series;
    }
  }

  addSignalMarkers(signals, candles) {
    if (!this.chartSeries.candle || !candles || candles.length === 0) return;
    const markers = [];
    const lastCandle = candles[candles.length - 1];
    signals.forEach(s => {
      if (s.signal === 'BUY') {
        markers.push({
          time: lastCandle.time,
          position: 'belowBar',
          color: '#00ff88',
          shape: 'arrowUp',
          text: s.indicator,
        });
      } else if (s.signal === 'SELL') {
        markers.push({
          time: lastCandle.time,
          position: 'aboveBar',
          color: '#ff4466',
          shape: 'arrowDown',
          text: s.indicator,
        });
      }
    });
    if (markers.length > 0) {
      try { this.chartSeries.candle.setMarkers(markers.slice(0, 3)); } catch (e) {}
    }
  }

  resizeCharts() {
    const mainContainer = document.getElementById('mainChart');
    const volContainer = document.getElementById('volumeChart');
    if (this.charts.main && mainContainer) {
      this.charts.main.applyOptions({ width: mainContainer.clientWidth });
    }
    if (this.charts.volume && volContainer) {
      this.charts.volume.applyOptions({ width: volContainer.clientWidth });
    }
  }

  // ── Indicators Table ─────────────────────────────────────────
  renderIndicatorTable(indicators) {
    const container = document.getElementById('indicatorsTableContainer');
    if (!container) return;

    const rows = [
      { name: 'RSI (14)', key: 'rsi_14', fmt: v => v?.toFixed(1), signal: v => v < 30 ? 'BUY' : v > 70 ? 'SELL' : 'NEUTRAL' },
      { name: 'RSI (7)', key: 'rsi_7', fmt: v => v?.toFixed(1), signal: v => v < 30 ? 'BUY' : v > 70 ? 'SELL' : 'NEUTRAL' },
      { name: 'MACD', key: 'macd', fmt: v => v?.toFixed(4), signal: v => v > 0 ? 'BUY' : 'SELL' },
      { name: 'MACD Signal', key: 'macd_signal', fmt: v => v?.toFixed(4), signal: () => 'NEUTRAL' },
      { name: 'MACD Histogram', key: 'macd_hist', fmt: v => v?.toFixed(4), signal: v => v > 0 ? 'BUY' : 'SELL' },
      { name: 'BB Upper', key: 'bb_upper', fmt: v => this.formatPrice(v), signal: () => 'NEUTRAL' },
      { name: 'BB Middle', key: 'bb_middle', fmt: v => this.formatPrice(v), signal: () => 'NEUTRAL' },
      { name: 'BB Lower', key: 'bb_lower', fmt: v => this.formatPrice(v), signal: () => 'NEUTRAL' },
      { name: 'EMA (9)', key: 'ema_9', fmt: v => this.formatPrice(v), signal: (v, inds) => inds.current_price > v ? 'BUY' : 'SELL' },
      { name: 'EMA (21)', key: 'ema_21', fmt: v => this.formatPrice(v), signal: (v, inds) => inds.current_price > v ? 'BUY' : 'SELL' },
      { name: 'EMA (50)', key: 'ema_50', fmt: v => this.formatPrice(v), signal: (v, inds) => inds.current_price > v ? 'BUY' : 'SELL' },
      { name: 'EMA (200)', key: 'ema_200', fmt: v => this.formatPrice(v), signal: (v, inds) => inds.current_price > v ? 'BUY' : 'SELL' },
      { name: 'SMA (20)', key: 'sma_20', fmt: v => this.formatPrice(v), signal: (v, inds) => inds.current_price > v ? 'BUY' : 'SELL' },
      { name: 'SMA (50)', key: 'sma_50', fmt: v => this.formatPrice(v), signal: (v, inds) => inds.current_price > v ? 'BUY' : 'SELL' },
      { name: 'SMA (200)', key: 'sma_200', fmt: v => this.formatPrice(v), signal: (v, inds) => inds.current_price > v ? 'BUY' : 'SELL' },
      { name: 'Stoch K', key: 'stoch_k', fmt: v => v?.toFixed(1), signal: v => v < 20 ? 'BUY' : v > 80 ? 'SELL' : 'NEUTRAL' },
      { name: 'Stoch D', key: 'stoch_d', fmt: v => v?.toFixed(1), signal: v => v < 20 ? 'BUY' : v > 80 ? 'SELL' : 'NEUTRAL' },
      { name: 'ATR (14)', key: 'atr_14', fmt: v => v?.toFixed(4), signal: () => 'NEUTRAL' },
      { name: 'ADX (14)', key: 'adx', fmt: v => v?.toFixed(1), signal: v => v > 25 ? 'BUY' : 'NEUTRAL' },
      { name: 'CCI (20)', key: 'cci_20', fmt: v => v?.toFixed(1), signal: v => v < -100 ? 'BUY' : v > 100 ? 'SELL' : 'NEUTRAL' },
      { name: 'Williams %R', key: 'willr_14', fmt: v => v?.toFixed(1), signal: v => v < -80 ? 'BUY' : v > -20 ? 'SELL' : 'NEUTRAL' },
      { name: 'Volume Ratio', key: 'volume_ratio', fmt: v => v != null ? `${v?.toFixed(2)}x` : null, signal: v => v > 1.5 ? 'BUY' : 'NEUTRAL' },
      { name: 'OBV', key: 'obv', fmt: v => this.formatNumber(v), signal: () => 'NEUTRAL' },
    ];

    let html = `
      <table class="indicators-table">
        <thead>
          <tr>
            <th>Indicator</th>
            <th>Value</th>
            <th>Signal</th>
          </tr>
        </thead>
        <tbody>
    `;

    rows.forEach(row => {
      const val = indicators[row.key];
      if (val == null) return;
      const formatted = row.fmt(val) ?? '—';
      const sig = row.signal(val, indicators);
      const sigClass = sig === 'BUY' ? 'ind-buy' : sig === 'SELL' ? 'ind-sell' : 'ind-neutral';
      html += `
        <tr>
          <td class="indicator-name">${row.name}</td>
          <td class="indicator-value">${formatted}</td>
          <td class="indicator-signal ${sigClass}">${sig}</td>
        </tr>
      `;
    });

    html += '</tbody></table>';
    container.innerHTML = html;
  }

  // ── Signals Panel ────────────────────────────────────────────
  renderSignalsPanel(data) {
    const badge = document.getElementById('recommendationBadge');
    if (badge) {
      const rec = data.recommendation || 'NEUTRAL';
      badge.textContent = rec;
      badge.className = `badge ${this.getSignalClass(rec)}`;
    }

    const buyCount = document.getElementById('buyCount');
    const sellCount = document.getElementById('sellCount');
    const neutralCount = document.getElementById('neutralCount');
    if (data.summary) {
      if (buyCount) buyCount.textContent = data.summary.buy_signals ?? 0;
      if (sellCount) sellCount.textContent = data.summary.sell_signals ?? 0;
      if (neutralCount) neutralCount.textContent = data.summary.neutral_signals ?? 0;
    }

    const listEl = document.getElementById('signalsList');
    if (!listEl || !data.signals) return;

    listEl.innerHTML = data.signals.map(s => {
      const badgeClass = s.signal === 'BUY' ? 'signal-badge-buy'
        : s.signal === 'SELL' ? 'signal-badge-sell'
        : s.signal === 'CONFIRM' ? 'signal-badge-confirm'
        : 'signal-badge-neutral';
      const valStr = s.value != null ? ` (${typeof s.value === 'number' ? s.value.toFixed(2) : s.value})` : '';
      return `
        <div class="signal-item">
          <span class="signal-indicator">${s.indicator}</span>
          <span class="signal-badge ${badgeClass}">${s.signal}</span>
          <span class="signal-reason">${s.reason}${valStr}</span>
        </div>
      `;
    }).join('');

    // Add markers to chart
    if (this.lastCandles.length > 0) {
      this.addSignalMarkers(data.signals, this.lastCandles);
    }
  }

  // ── AI Analysis Panel ─────────────────────────────────────────
  renderAIAnalysis(data, isDeepAnalysis = false) {
    const contentId = isDeepAnalysis ? 'fullAiContent' : 'aiContent';
    const el = document.getElementById(contentId);
    if (!el) return;

    const ai = data.ai_analysis;
    if (!ai) { el.innerHTML = '<p class="text-dim">No AI analysis data.</p>'; return; }

    if (!ai.available) {
      el.innerHTML = `
        <div class="ai-placeholder">
          <p class="text-dim">${ai.error || 'Ollama not available'}</p>
          <p class="text-dim" style="margin-top:8px;font-size:0.78rem;">${ai.note || ''}</p>
        </div>
      `;
      return;
    }

    const text = ai.analysis || '';
    const formatted = text
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/^(\d+\.\s)/gm, '<br><strong>$1</strong>')
      .replace(/\n/g, '<br>');

    el.innerHTML = `
      <div class="ai-result">${formatted}</div>
      <div class="ai-meta">
        <span class="ai-model-badge">🤖 ${ai.model}</span>
        <span class="text-dim">Generated ${ai.generated_at ? new Date(ai.generated_at).toLocaleTimeString() : 'now'}</span>
      </div>
    `;
  }

  renderAnalysisTab(data) {
    const inds = data.indicators || {};
    const price = inds.current_price || 0;
    const ema21 = inds.ema_21;
    const ema50 = inds.ema_50;
    const ema200 = inds.ema_200;
    const adx = inds.adx;
    const rsi = inds.rsi_14;
    const atr = inds.atr_14;
    const volRatio = inds.volume_ratio;

    let trend = 'Sideways';
    if (ema21 && ema50) {
      if (price > ema21 && ema21 > ema50) trend = '📈 Uptrend — Price > EMA21 > EMA50';
      else if (price < ema21 && ema21 < ema50) trend = '📉 Downtrend — Price < EMA21 < EMA50';
    }
    if (ema200) {
      trend += price > ema200 ? ' | Above 200 EMA (long-term bullish)' : ' | Below 200 EMA (long-term bearish)';
    }
    if (adx) trend += ` | ADX: ${adx.toFixed(1)} (${adx > 25 ? 'Strong' : 'Weak'} trend)`;

    let momentum = 'Neutral';
    if (rsi != null) {
      momentum = rsi < 30 ? `🟢 Oversold — RSI: ${rsi.toFixed(1)}` : rsi > 70 ? `🔴 Overbought — RSI: ${rsi.toFixed(1)}` : `⚪ Neutral — RSI: ${rsi.toFixed(1)}`;
    }
    const macd = inds.macd;
    if (macd != null) momentum += macd > 0 ? ' | MACD Positive' : ' | MACD Negative';

    let volatility = 'Unknown';
    if (atr != null && price) {
      const atrPct = (atr / price * 100).toFixed(2);
      volatility = atrPct > 3 ? `🔴 High — ATR: ${atrPct}%` : atrPct > 1.5 ? `🟡 Medium — ATR: ${atrPct}%` : `🟢 Low — ATR: ${atrPct}%`;
    }

    let volumeInfo = 'No volume data';
    if (volRatio != null) {
      volumeInfo = volRatio > 1.5 ? `🟢 Above average (${volRatio.toFixed(1)}x)` : volRatio < 0.7 ? `🔴 Below average (${volRatio.toFixed(1)}x)` : `⚪ Average (${volRatio.toFixed(1)}x)`;
    }

    const trendEl = document.getElementById('trendAnalysis');
    const momentumEl = document.getElementById('momentumAnalysis');
    const volEl = document.getElementById('volatilityAnalysis');
    const volumeEl = document.getElementById('volumeAnalysis');

    if (trendEl) { trendEl.textContent = trend; trendEl.className = 'analysis-value'; }
    if (momentumEl) { momentumEl.textContent = momentum; momentumEl.className = 'analysis-value'; }
    if (volEl) { volEl.textContent = volatility; volEl.className = 'analysis-value'; }
    if (volumeEl) { volumeEl.textContent = volumeInfo; volumeEl.className = 'analysis-value'; }

    // Show AI report
    const reportEl = document.getElementById('fullAiContent');
    if (reportEl && data.ai_analysis?.available) {
      this.renderAIAnalysis(data, true);
    }
  }

  // ── News ──────────────────────────────────────────────────────
  renderNewsPanel(articles, error) {
    const el = document.getElementById('newsFeed');
    if (!el) return;
    if (!articles || articles.length === 0) {
      el.innerHTML = `
        <div class="news-placeholder">
          <p>${error || 'No news articles found.'}</p>
          ${error ? '<p class="text-dim" style="margin-top:8px;font-size:0.78rem;">Add your NewsAPI key to the .env file.</p>' : ''}
        </div>
      `;
      return;
    }
    el.innerHTML = articles.map(a => {
      const date = a.publishedAt ? new Date(a.publishedAt).toLocaleDateString() : '';
      return `
        <a class="news-article" href="${a.url || '#'}" target="_blank" rel="noopener">
          ${a.urlToImage ? `<img class="news-image" src="${a.urlToImage}" alt="" onerror="this.style.display='none'" loading="lazy" />` : ''}
          <div class="news-body">
            <div class="news-title">${this.escapeHtml(a.title || '')}</div>
            <div class="news-desc">${this.escapeHtml(a.description || '')}</div>
            <div class="news-meta">
              <span class="news-source">${this.escapeHtml(a.source || '')}</span>
              <span>${date}</span>
            </div>
          </div>
        </a>
      `;
    }).join('');
  }

  // ── Portfolio ─────────────────────────────────────────────────
  addPortfolioEntry(symbol, shares, buyPrice, date = '', notes = '') {
    this.portfolio.push({ symbol, shares, buyPrice, date, notes, currentPrice: null });
    localStorage.setItem('nexus_portfolio', JSON.stringify(this.portfolio));
    this.renderPortfolio();
    this.showToast(`Added ${shares} ${symbol} @ $${buyPrice}`, 'success');
    // Fetch current price
    this.fetchQuoteForPortfolio(this.portfolio.length - 1, symbol);
  }

  async fetchQuoteForPortfolio(index, symbol) {
    try {
      const resp = await fetch(`${this.API_BASE}/quote/${symbol}`);
      if (resp.ok) {
        const data = await resp.json();
        if (this.portfolio[index]) {
          this.portfolio[index].currentPrice = data.price;
          localStorage.setItem('nexus_portfolio', JSON.stringify(this.portfolio));
          this.renderPortfolio();
        }
      }
    } catch (e) {}
  }

  removePortfolioEntry(index) {
    const sym = this.portfolio[index]?.symbol;
    this.portfolio.splice(index, 1);
    localStorage.setItem('nexus_portfolio', JSON.stringify(this.portfolio));
    this.renderPortfolio();
    if (sym) this.showToast(`Removed ${sym} from portfolio`, 'info');
  }

  renderPortfolio() {
    const tableEl = document.getElementById('portfolioTable');
    if (!tableEl) return;

    if (this.portfolio.length === 0) {
      tableEl.innerHTML = '<p class="text-dim text-center" style="padding:20px;">No positions yet. Add a position to get started.</p>';
      this.updatePortfolioPnL();
      return;
    }

    let html = `
      <table class="portfolio-table">
        <thead>
          <tr>
            <th>Symbol</th>
            <th>Shares</th>
            <th>Buy Price</th>
            <th>Current</th>
            <th>Cost Basis</th>
            <th>Value</th>
            <th>P&L</th>
            <th>P&L %</th>
            <th>Date</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
    `;

    this.portfolio.forEach((p, i) => {
      const cost = p.shares * p.buyPrice;
      const currentPrice = p.currentPrice || p.buyPrice;
      const value = p.shares * currentPrice;
      const pnl = value - cost;
      const pnlPct = cost > 0 ? (pnl / cost * 100) : 0;
      const pnlClass = pnl >= 0 ? 'price-up' : 'price-down';
      const sign = pnl >= 0 ? '+' : '';
      html += `
        <tr>
          <td style="font-weight:700;">${p.symbol}</td>
          <td>${p.shares}</td>
          <td>$${this.formatPrice(p.buyPrice)}</td>
          <td class="${p.currentPrice ? pnlClass : ''}">${p.currentPrice ? '$' + this.formatPrice(p.currentPrice) : '—'}</td>
          <td>$${this.formatPrice(cost)}</td>
          <td>$${this.formatPrice(value)}</td>
          <td class="${pnlClass}">${sign}$${this.formatPrice(Math.abs(pnl))}</td>
          <td class="${pnlClass}">${sign}${pnlPct.toFixed(2)}%</td>
          <td class="text-dim">${p.date || '—'}</td>
          <td><button class="port-remove-btn" onclick="app.removePortfolioEntry(${i})">Remove</button></td>
        </tr>
      `;
    });

    html += '</tbody></table>';
    tableEl.innerHTML = html;
    this.updatePortfolioPnL();
  }

  updatePortfolioPnL() {
    let totalCost = 0, totalValue = 0;
    this.portfolio.forEach(p => {
      totalCost += p.shares * p.buyPrice;
      totalValue += p.shares * (p.currentPrice || p.buyPrice);
    });
    const totalPnL = totalValue - totalCost;
    const pnlPct = totalCost > 0 ? (totalPnL / totalCost * 100) : 0;
    const pnlClass = totalPnL >= 0 ? 'price-up' : 'price-down';
    const sign = totalPnL >= 0 ? '+' : '';

    const tvEl = document.getElementById('portTotalValue');
    const tcEl = document.getElementById('portTotalCost');
    const tpEl = document.getElementById('portTotalPnL');
    const ppEl = document.getElementById('portPnLPct');

    if (tvEl) tvEl.textContent = `$${this.formatPrice(totalValue)}`;
    if (tcEl) tcEl.textContent = `$${this.formatPrice(totalCost)}`;
    if (tpEl) { tpEl.textContent = `${sign}$${this.formatPrice(Math.abs(totalPnL))}`; tpEl.className = `port-stat-value ${pnlClass}`; }
    if (ppEl) { ppEl.textContent = `${sign}${pnlPct.toFixed(2)}%`; ppEl.className = `port-stat-value ${pnlClass}`; }
  }

  // ── Search ────────────────────────────────────────────────────
  async handleSearch(query) {
    if (!query || query.length < 1) return;
    const resultsEl = document.getElementById('searchResults');
    if (!resultsEl) return;
    try {
      const resp = await fetch(`${this.API_BASE}/search/${encodeURIComponent(query)}`);
      if (!resp.ok) return;
      const data = await resp.json();
      if (!data.results || data.results.length === 0) {
        resultsEl.innerHTML = '<div class="search-result-item"><span class="text-dim">No results found</span></div>';
        resultsEl.classList.remove('hidden');
        return;
      }
      resultsEl.innerHTML = data.results.map(r => `
        <div class="search-result-item" data-symbol="${r.symbol}">
          <div>
            <div class="search-result-symbol">${r.symbol}</div>
            <div class="search-result-name">${r.name}</div>
          </div>
          <span class="search-result-type">${r.type}</span>
        </div>
      `).join('');
      resultsEl.querySelectorAll('.search-result-item').forEach(item => {
        item.addEventListener('click', () => {
          const sym = item.dataset.symbol;
          if (sym) {
            this.addToWatchlist(sym);
            this.selectSymbol(sym);
            resultsEl.classList.add('hidden');
            const input = document.getElementById('searchInput');
            if (input) input.value = '';
          }
        });
      });
      resultsEl.classList.remove('hidden');
    } catch (e) {
      console.warn('Search error:', e.message);
    }
  }

  // ── Tab Management ────────────────────────────────────────────
  setActiveTab(tab) {
    this.activeTab = tab;
    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    document.querySelectorAll('.tab-content').forEach(sec => {
      sec.classList.toggle('active', sec.id === `tab-${tab}`);
    });
    // Load tab-specific data
    if (tab === 'news') this.fetchNews(this.currentSymbol);
    if (tab === 'portfolio') { this.renderPortfolio(); this.updatePortfolioPnL(); }
  }

  // ── Auto Refresh ──────────────────────────────────────────────
  startAutoRefresh() {
    this.stopAutoRefresh();
    this.refreshInterval = setInterval(() => {
      this.fetchQuote(this.currentSymbol);
      this.watchlist.forEach(s => this.fetchQuoteForWatchlist(s));
    }, 30000);
  }

  stopAutoRefresh() {
    if (this.refreshInterval) { clearInterval(this.refreshInterval); this.refreshInterval = null; }
  }

  // ── Loading Helpers ───────────────────────────────────────────
  showLoading(elementId) {
    const el = document.getElementById(elementId);
    if (el) el.innerHTML = '<div class="skeleton-row"></div><div class="skeleton-row"></div>';
  }

  hideLoading(elementId) {
    const el = document.getElementById(elementId);
    if (el) el.querySelectorAll('.skeleton-row, .skeleton-item').forEach(s => s.remove());
  }

  // ── Toast Notifications ───────────────────────────────────────
  showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    const icons = { success: '✓', error: '✕', info: 'ℹ', warning: '⚠' };
    toast.innerHTML = `<span>${icons[type] || 'ℹ'}</span><span>${this.escapeHtml(message)}</span>`;
    container.appendChild(toast);
    setTimeout(() => { if (toast.parentNode) toast.parentNode.removeChild(toast); }, 3200);
  }

  // ── Formatting Utilities ──────────────────────────────────────
  formatNumber(n) {
    if (n == null || isNaN(n)) return '—';
    const abs = Math.abs(n);
    if (abs >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (abs >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return n.toLocaleString();
  }

  formatPrice(p) {
    if (p == null || isNaN(p)) return '—';
    const abs = Math.abs(p);
    if (abs >= 1000) return p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (abs >= 1) return p.toFixed(2);
    if (abs >= 0.01) return p.toFixed(4);
    return p.toFixed(6);
  }

  formatChange(change, pct) {
    if (change == null) return '—';
    const sign = change >= 0 ? '+' : '';
    return `${sign}${this.formatPrice(change)} (${sign}${pct?.toFixed(2)}%)`;
  }

  getSignalClass(recommendation) {
    if (!recommendation) return 'badge-neutral';
    const r = recommendation.toUpperCase().replace(' ', '-');
    const map = {
      'STRONG-BUY': 'badge-strong-buy',
      'BUY': 'badge-buy',
      'NEUTRAL': 'badge-neutral',
      'SELL': 'badge-sell',
      'STRONG-SELL': 'badge-strong-sell',
    };
    return map[r] || 'badge-neutral';
  }

  escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }
}

// Bootstrap the app when DOM is ready
let app;
document.addEventListener('DOMContentLoaded', () => {
  app = new TradingApp();
});
