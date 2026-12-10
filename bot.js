const TelegramBot = require('node-telegram-bot-api');

function initBot({ getOrCreateUser }) {
  const token = process.env.BOT_TOKEN;
  const webAppUrl = process.env.WEBAPP_URL;

  if (!token) {
    console.warn('BOT_TOKEN not set; Telegram bot polling skipped.');
    return null;
  }

  const bot = new TelegramBot(token, { polling: true });

  bot.onText(/\/start/, (msg) => {
    const chatId = msg.chat.id;
    const user = getOrCreateUser(chatId);

    const opts = {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: '🏎️ Play Neon Car Race',
              web_app: { url: webAppUrl || 'https://example.com/' }
            }
          ]
        ]
      }
    };

    bot.sendMessage(
      chatId,
      `Welcome to <b>Neon Car Race</b>!\n` +
      `Wallet Balance: <b>${Number(user.balance || 0).toFixed(2)} ETB</b>\n` +
      `• Deposit: 20 – 20,000 ETB (Telebirr / CBE)\n` +
      `• Withdraw: 200 – 50,000 ETB\n` +
      `• 5-Player PvP: 1st Place wins 80% (20% platform fee)`,
      { parse_mode: 'HTML', ...opts }
    );
  });

  bot.onText(/\/balance/, (msg) => {
    const chatId = msg.chat.id;
    const user = getOrCreateUser(chatId);
    bot.sendMessage(chatId, `💰 Current Wallet Balance: <b>${Number(user.balance || 0).toFixed(2)} ETB</b>`, {
      parse_mode: 'HTML'
    });
  });

  async function sendTelegramMessage(userId, htmlText) {
    try {
      await bot.sendMessage(userId, htmlText, { parse_mode: 'HTML' });
    } catch (err) {
      console.error('Failed to send Telegram message:', err.message);
    }
  }

  return { bot, sendTelegramMessage };
}

module.exports = { initBot };