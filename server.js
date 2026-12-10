require('dotenv').config();
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { initDB } = require('./db');
const { createPaymentsRouter } = require('./payments');
const { createPaymentWebhookRouter } = require('./payment_webhook');
const { initMultiplayer } = require('./multiplayer');
const { initBot } = require('./bot');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const usersStore = new Map();
function getOrCreateUser(userId) {
  const key = String(userId);
  if (!usersStore.has(key)) {
    usersStore.set(key, {
      userId: key,
      balance: 0.00,
      preferredMethod: 'Telebirr',
      preferredAccount: ''
    });
  }
  return usersStore.get(key);
}

let sendTelegramMessage = null;
const botInstance = initBot({ getOrCreateUser });
if (botInstance && botInstance.sendTelegramMessage) {
  sendTelegramMessage = botInstance.sendTelegramMessage;
}

app.use('/api/payments', createPaymentsRouter({ getOrCreateUser, sendTelegramMessage }));
app.use('/api/webhook', createPaymentWebhookRouter({ getOrCreateUser, sendTelegramMessage }));
initMultiplayer(io, { getOrCreateUser, sendTelegramMessage });

const PORT = process.env.PORT || 3000;
initDB().finally(() => {
  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
});