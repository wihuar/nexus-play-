const TelegramBot = require('node-telegram-bot-api');

const BOT_TOKEN = process.env.BOT_TOKEN;
const MINI_APP_URL = process.env.MINI_APP_URL;

if (!BOT_TOKEN) {
  console.error('Error: BOT_TOKEN environment variable is missing.');
  process.exit(1);
}

if (!MINI_APP_URL || !MINI_APP_URL.startsWith('https://')) {
  console.error('Error: MINI_APP_URL must be a valid https:// URL.');
  process.exit(1);
}

const bot = new TelegramBot(BOT_TOKEN, { polling: true });

bot.onText(/\/start/, async (msg) => {
  try {
    const chatId = msg.chat.id;
    const firstName = msg.from?.first_name || 'Player';

    const welcomeText =
      `Welcome, ${firstName}!\n\n` +
      `Tap the button below to play 1v1 PvP or AI Computer Tic-Tac-Toe.\n` +
      `• Stake: 20 – 20,000 ETB\n` +
      `• Winner: 80% | Platform Commission: 20%\n` +
      `• Deposit: 20 – 20,000 ETB | Withdraw: 100 – 50,000 ETB`;

    await bot.sendMessage(chatId, welcomeText, {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: 'Open Mini App',
              web_app: { url: MINI_APP_URL }
            }
          ]
        ]
      }
    });
  } catch (err) {
    console.error('Failed to send /start message:', err.message);
  }
});

bot.on('polling_error', (err) => {
  console.error('Polling error:', err.message);
});

console.log('Telegram Bot is running...');
