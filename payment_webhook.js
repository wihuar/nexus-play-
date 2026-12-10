const express = require('express');
const { recordTransaction, saveUserBalance } = require('./db');

function createPaymentWebhookRouter({ getOrCreateUser, sendTelegramMessage }) {
  const router = express.Router();

  async function handleGatewayCallback(gateway, req, res) {
    try {
      const body = req.body || {};
      const status = String(body.status || body.tradeStatus || '').toUpperCase();
      const type = String(body.type || 'deposit').toLowerCase() === 'withdraw' ? 'withdraw' : 'deposit';
      const userId = body.userId || body.customerId;
      const account = body.account || body.msisdn || body.accountNumber || '';
      const amount = Number(body.amount || body.totalAmount || 0);
      const reference = body.reference || body.outTradeNo || `${gateway.toUpperCase()}-CB-${Date.now()}`;

      if (!userId || isNaN(amount) || amount <= 0) {
        return res.status(400).json({ ok: false, error: 'Invalid webhook payload.' });
      }

      const isSuccess = ['SUCCESS', 'COMPLETED', 'CONFIRMED', 'PAID'].includes(status);
      if (!isSuccess) {
        await recordTransaction({
          reference,
          userId,
          type,
          method: gateway,
          account,
          amount,
          status: status || 'FAILED'
        });
        return res.status(200).json({ ok: true, status: 'IGNORED_NON_SUCCESS', reference });
      }

      const user = getOrCreateUser(userId);
      if (type === 'deposit') {
        user.balance = Number((user.balance + amount).toFixed(2));
        user.preferredMethod = gateway;
        if (account) user.preferredAccount = account;
      } else if (type === 'withdraw') {
        if (user.balance < amount) {
          return res.status(400).json({ ok: false, error: 'Insufficient balance for webhook withdrawal.' });
        }
        user.balance = Number((user.balance - amount).toFixed(2));
      }

      await recordTransaction({
        reference,
        userId,
        type,
        method: gateway,
        account,
        amount,
        status: 'CONFIRMED'
      });

      await saveUserBalance(userId, user.balance, gateway, account || user.preferredAccount);

      if (sendTelegramMessage) {
        const icon = type === 'deposit' ? '✅' : '⬆️';
        const label = type === 'deposit' ? 'Deposit Confirmed' : 'Withdrawal Confirmed';
        await sendTelegramMessage(
          userId,
          `${icon} <b>${label} (${gateway})</b>\n` +
            `Amount: <b>${amount.toFixed(2)} ETB</b>\n` +
            `Ref: <code>${reference}</code>\n` +
            `Balance: <b>${user.balance.toFixed(2)} ETB</b>`
        );
      }

      return res.json({
        ok: true,
        gateway,
        reference,
        balance: user.balance
      });
    } catch (err) {
      console.error(`${gateway} webhook error:`, err.message);
      return res.status(500).json({ ok: false, error: err.message });
    }
  }

  router.post('/telebirr', (req, res) => handleGatewayCallback('Telebirr', req, res));
  router.post('/cbe', (req, res) => handleGatewayCallback('CBE', req, res));

  return router;
}

module.exports = { createPaymentWebhookRouter };