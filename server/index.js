require('dotenv').config();
const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const WebSocket = require('ws');
const axios = require('axios');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const http = require('http');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const PYTHON_API_URL = process.env.PYTHON_API_URL || 'http://localhost:8000';

app.use(cors());
app.use(express.json());

// Rate limiter: max 200 requests per minute per IP
const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use(limiter);

// Serve static files
app.use(express.static(path.join(__dirname, '../public')));

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'nexus-trading-server', timestamp: new Date().toISOString() });
});

// Proxy all /api/* to Python service
app.use('/api', createProxyMiddleware({
  target: PYTHON_API_URL,
  changeOrigin: true,
  pathRewrite: { '^/api': '/api' },
  on: {
    error: (err, req, res) => {
      console.error('Proxy error:', err.message);
      res.status(502).json({ error: 'Python service unavailable', details: err.message });
    }
  }
}));

// Catch-all: serve index.html for SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
});

const server = http.createServer(app);

// WebSocket server for live price streaming
const wss = new WebSocket.Server({ server, path: '/ws' });
const subscriptions = new Map(); // clientId -> Set of symbols

wss.on('connection', (ws) => {
  const clientId = Date.now().toString();
  ws.nexusClientId = clientId;
  subscriptions.set(clientId, new Set());
  console.log(`WS client connected: ${clientId}`);

  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.action === 'subscribe' && msg.symbol) {
        subscriptions.get(clientId)?.add(msg.symbol.toUpperCase());
        console.log(`${clientId} subscribed to ${msg.symbol}`);
      } else if (msg.action === 'unsubscribe' && msg.symbol) {
        subscriptions.get(clientId)?.delete(msg.symbol.toUpperCase());
      }
    } catch (e) {
      console.error('WS message parse error:', e.message);
    }
  });

  ws.on('close', () => {
    subscriptions.delete(clientId);
    console.log(`WS client disconnected: ${clientId}`);
  });

  ws.on('error', (err) => console.error('WS error:', err.message));
});

// Broadcast live quotes every 5 seconds
async function broadcastQuotes() {
  const allSymbols = new Set();
  for (const syms of subscriptions.values()) {
    for (const s of syms) allSymbols.add(s);
  }

  for (const symbol of allSymbols) {
    try {
      const resp = await axios.get(`${PYTHON_API_URL}/api/quote/${symbol}`, { timeout: 4000 });
      const payload = JSON.stringify({ type: 'quote', symbol, data: resp.data });
      for (const [clientId, syms] of subscriptions.entries()) {
        if (syms.has(symbol)) {
          // Find the specific WebSocket client associated with this clientId
          for (const client of wss.clients) {
            if (client.nexusClientId === clientId && client.readyState === WebSocket.OPEN) {
              client.send(payload);
            }
          }
        }
      }
    } catch (e) {
      // Python service might not be running yet; silently skip
    }
  }
}

setInterval(broadcastQuotes, 5000);

server.listen(PORT, () => {
  console.log(`Nexus Trading Server running on http://localhost:${PORT}`);
  console.log(`Proxying /api/* to ${PYTHON_API_URL}`);
  console.log(`WebSocket available at ws://localhost:${PORT}/ws`);
});
