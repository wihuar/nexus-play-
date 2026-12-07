const MINI_APP_URL = process.env.MINI_APP_URL || 'https://nexus-play-xxs8.onrender.com';
const BOT_TOKEN = process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '';

function createBot(context = {}) {
const { db, io } = context;

if (!BOT_TOKEN) {
console.warn('BOT_TOKEN / TELEGRAM_BOT_TOKEN not set; Telegram bot commands will remain idle.');
return null;
}

const apiBase = https://api.telegram.org/bot${BOT_TOKEN};
let offset = 0;
let isPolling = false;

async function tgCall(method, payload = {}) {
if (typeof fetch !== 'function') {
throw new Error('Global fetch is not available in this Node.js runtime');
}
const res = await fetch(${apiBase}/${method}, {
method: 'POST',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify(payload)
});
const data = await res.json();
if (!data.ok) {
throw new Error(Telegram API ${method} failed: ${data.description || 'Unknown error'});
}
return data.result;
}

async function runQuery(sql, params = []) {
if (!db) throw new Error('Database module not passed to bot');
if (typeof db.query === 'function') {
return db.query(sql, params);
}
if (db.pool && typeof db.pool.query === 'function') {
return db.pool.query(sql, params);
}
throw new Error('No query method available on db');
}

async function syncTelegramUser(tgUser) {
if (!tgUser || !tgUser.id) return null;
const tgStr = String(tgUser.id);
const chosenName =
tgUser.username ||
[tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ').trim() ||
tg_${tgStr};

const existing = await runQuery(  
  'SELECT * FROM users WHERE telegram_id = $1 LIMIT 1',  
  [tgStr]  
);  
if (existing.rows && existing.rows[0]) {  
  return existing.rows[0];  
}  

try {  
  const inserted = await runQuery(  
    `INSERT INTO users (telegram_id, username, balance, locked_balance)  
     VALUES ($1, $2, 0.00, 0.00)  
     RETURNING *`,  
    [tgStr, chosenName]  
  );  
  return inserted.rows[0];  
} catch (_) {  
  const fallbackName = `${chosenName}_${tgStr}`;  
  const retried = await runQuery(  
    `INSERT INTO users (telegram_id, username, balance, locked_balance)  
     VALUES ($1, $2, 0.00, 0.00)  
     ON CONFLICT (telegram_id) DO UPDATE SET telegram_id = EXCLUDED.telegram_id  
     RETURNING *`,  
    [tgStr, fallbackName]  
  );  
  return retried.rows[0];  
}

}

async function sendMiniAppWelcome(chatId, tgUser) {
let dbUser = null;
try {
dbUser = await syncTelegramUser(tgUser);
} catch (err) {
console.error('Bot sync error:', err.message);
}

const balanceText = dbUser ? Number(dbUser.balance || 0).toFixed(2) : '0.00';  
const text = [  
  '<b>Welcome to Nexus Play PvP Arena!</b>',  
  '',  
  `<b>Balance:</b> ${balanceText} ETB`,  
  '<b>Payout Split:</b> 80% Winner / 20% Platform',  
  '<b>Payments:</b> Telebirr & CBE',  
  '',  
  'Tap below to open the Mini App, join PvP matches, or manage your wallet.'  
].join('\n');  

await tgCall('sendMessage', {  
  chat_id: chatId,  
  text,  
  parse_mode: 'HTML',  
  reply_markup: {  
    inline_keyboard: [  
      [  
        {  
          text: 'Open Nexus Play Mini App',  
          web_app: { url: MINI_APP_URL }  
        }  
      ],  
      [  
        {  
          text: 'Open in Browser',  
          url: MINI_APP_URL  
        }  
      ]  
    ]  
  }  
});

}

async function sendWalletInfo(chatId, tgUser) {
const dbUser = await syncTelegramUser(tgUser);
const bal = dbUser ? Number(dbUser.balance || 0).toFixed(2) : '0.00';
const wins = dbUser ? Number(dbUser.wins || 0) : 0;
const losses = dbUser ? Number(dbUser.losses || 0) : 0;

await tgCall('sendMessage', {  
  chat_id: chatId,  
  text: [  
    '<b>Nexus Play Wallet</b>',  
    `<b>Available Balance:</b> ${bal} ETB`,  
    `<b>Record:</b> ${wins}W - ${losses}L`,  
    '',  
    'Use the Mini App Wallet tab to deposit or withdraw via Telebirr / CBE.'  
  ].join('\n'),  
  parse_mode: 'HTML',  
  reply_markup: {  
    inline_keyboard: [  
      [  
        {  
          text: 'Open Wallet in Mini App',  
          web_app: { url: MINI_APP_URL }  
        }  
      ]  
    ]  
  }  
});

}

async function handleUpdate(update) {
const msg = update.message;
if (!msg || !msg.text) return;

const chatId = msg.chat.id;  
const text = msg.text.trim();  
const command = text.split(/\s+/)[0].split('@')[0].toLowerCase();  

if (command === '/start' || command === '/play') {  
  await sendMiniAppWelcome(chatId, msg.from);  
} else if (command === '/wallet' || command === '/balance') {  
  await sendWalletInfo(chatId, msg.from);  
} else if (command === '/help') {  
  await tgCall('sendMessage', {  
    chat_id: chatId,  
    text: [  
      '<b>Nexus Play Bot Commands</b>',  
      '/start - Launch Nexus Play Mini App',  
      '/play - Open PvP Arena',  
      '/wallet - Check balance & stats',  
      '/help - Show this help menu'  
    ].join('\n'),  
    parse_mode: 'HTML'  
  });  
}

}

async function pollLoop() {
if (isPolling) return;
isPolling = true;

try {  
  await tgCall('deleteWebhook', { drop_pending_updates: false });  
} catch (_) {}  

while (isPolling) {  
  try {  
    const updates = await tgCall('getUpdates', {  
      offset,  
      timeout: 25,  
      allowed_updates: ['message']  
    });  

    if (Array.isArray(updates)) {  
      for (const upd of updates) {  
        offset = upd.update_id + 1;  
        try {  
          await handleUpdate(upd);  
        } catch (err) {  
          console.error('Bot update handling error:', err.message);  
        }  
      }  
    }  
  } catch (err) {  
    console.error('Bot polling error:', err.message);  
    await new Promise((r) => setTimeout(r, 4000));  
  }  
}

}

pollLoop();

if (io) {
io.on('connection', () => {});
}

return {
sendMiniAppWelcome,
sendWalletInfo
};
}

module.exports = createBot;
module.exports.initBot = createBot;
