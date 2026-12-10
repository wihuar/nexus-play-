const { recordPvPMatch, saveUserBalance } = require('./db');

const rooms = new Map();
const WINNER_SHARE = 0.80; // 80% to 1st place winner
const OWNER_SHARE = 0.20;  // 20% to platform owner

function initMultiplayer(io, { getOrCreateUser, sendTelegramMessage }) {
  io.on('connection', (socket) => {
    socket.on('join_5p_room', async ({ userId, username, stake }) => {
      try {
        const entryStake = Number(stake);
        const uid = String(userId);
        const user = getOrCreateUser(uid);

        if (user.balance < entryStake) {
          return socket.emit('room_error', { error: 'Insufficient balance to join 5P PvP room.' });
        }

        user.balance = Number((user.balance - entryStake).toFixed(2));
        await saveUserBalance(uid, user.balance);

        let targetRoom = null;
        for (const room of rooms.values()) {
          if (room.status === 'WAITING' && room.stake === entryStake && room.players.length < 5) {
            targetRoom = room;
            break;
          }
        }

        if (!targetRoom) {
          const roomId = `PVP5-${entryStake}-${Date.now()}`;
          const totalPot = Number((entryStake * 5).toFixed(2));
          targetRoom = {
            id: roomId,
            stake: entryStake,
            totalPot,
            prizePool: Number((totalPot * WINNER_SHARE).toFixed(2)),
            ownerFee: Number((totalPot * OWNER_SHARE).toFixed(2)),
            status: 'WAITING',
            players: []
          };
          rooms.set(roomId, targetRoom);
        }

        targetRoom.players.push({
          userId: uid,
          username: username || `Player_${uid}`,
          socketId: socket.id
        });

        socket.join(targetRoom.id);
        io.to(targetRoom.id).emit('room_update', targetRoom);

        await recordPvPMatch({
          roomId: targetRoom.id,
          stake: targetRoom.stake,
          prizePool: targetRoom.prizePool,
          winnerUserId: null,
          status: targetRoom.players.length === 5 ? 'RACING' : 'WAITING',
          players: targetRoom.players
        });

        if (targetRoom.players.length === 5) {
          targetRoom.status = 'RACING';
          io.to(targetRoom.id).emit('race_start', {
            roomId: targetRoom.id,
            players: targetRoom.players,
            prizePool: targetRoom.prizePool,
            ownerFee: targetRoom.ownerFee
          });
        }
      } catch (err) {
        socket.emit('room_error', { error: err.message });
      }
    });

    socket.on('player_state', (payload) => {
      if (!payload || !payload.roomId) return;
      socket.to(payload.roomId).emit('opponent_state', payload);
    });

    socket.on('race_finish', async ({ roomId, userId }) => {
      const room = rooms.get(roomId);
      if (!room || room.status === 'FINISHED') return;

      room.status = 'FINISHED';
      const winnerId = String(userId);
      const winner = getOrCreateUser(winnerId);
      winner.balance = Number((winner.balance + room.prizePool).toFixed(2));
      await saveUserBalance(winnerId, winner.balance);

      if (process.env.OWNER_USER_ID) {
        const owner = getOrCreateUser(String(process.env.OWNER_USER_ID));
        owner.balance = Number((owner.balance + room.ownerFee).toFixed(2));
        await saveUserBalance(String(process.env.OWNER_USER_ID), owner.balance);
      }

      await recordPvPMatch({
        roomId: room.id,
        stake: room.stake,
        prizePool: room.prizePool,
        winnerUserId: winnerId,
        status: 'FINISHED',
        players: room.players
      });

      io.to(room.id).emit('pvp_winner', {
        roomId: room.id,
        winnerId,
        prizePool: room.prizePool,
        ownerFee: room.ownerFee,
        winnerBalance: winner.balance
      });

      if (sendTelegramMessage) {
        await sendTelegramMessage(
          winnerId,
          `🏆 <b>1st Place Winner!</b>\n` +
          `Prize Won (80%): <b>${room.prizePool.toFixed(2)} ETB</b>\n` +
          `Platform Fee (20%): ${room.ownerFee.toFixed(2)} ETB\n` +
          `New Wallet Balance: <b>${winner.balance.toFixed(2)} ETB</b>`
        );
      }
    });
  });
}

module.exports = { initMultiplayer };