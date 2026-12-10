const LIVE_RACE_BRIDGE = (() => {
  let socketRef = null;
  let roomId = null;
  let playerId = null;
  let syncTimer = null;
  let finishedSent = false;

  const opponentSlotMap = new Map();

  function assignOpponentSlots(players, localUserId) {
    opponentSlotMap.clear();
    let slotCursor = 0;
    const localCarIdx = Array.isArray(window.cars)
      ? window.cars.findIndex((c) => c && c.hum)
      : 4;

    (players || []).forEach((p) => {
      if (String(p.userId) === String(localUserId)) return;
      if (slotCursor === localCarIdx) slotCursor++;
      if (slotCursor < 5) {
        opponentSlotMap.set(String(p.userId), slotCursor);
        slotCursor++;
      }
    });
  }

  function startSyncLoop() {
    stopSyncLoop();
    finishedSent = false;

    syncTimer = setInterval(() => {
      if (!socketRef || !roomId || !playerId) return;
      if (!Array.isArray(window.cars) || window.cars.length === 0) return;

      const me = window.cars.find((c) => c && c.hum) || window.cars[4];
      if (!me) return;

      socketRef.emit('player_state', {
        roomId,
        userId: String(playerId),
        p: Number(me.p || 0),
        x: Number(me.x || 0.5),
        v: Number(me.v || 0)
      });

      const finishLine = typeof window.L === 'number' ? window.L : 7500;
      if (!finishedSent && me.p >= finishLine) {
        finishedSent = true;
        socketRef.emit('race_finish', {
          roomId,
          userId: String(playerId)
        });
      }
    }, 50);
  }

  function stopSyncLoop() {
    if (syncTimer) {
      clearInterval(syncTimer);
      syncTimer = null;
    }
  }

  function applyOpponentState(payload) {
    if (!payload || !Array.isArray(window.cars)) return;
    if (String(payload.userId) === String(playerId)) return;

    const idx = opponentSlotMap.get(String(payload.userId));
    if (idx === undefined || !window.cars[idx]) return;

    const oppCar = window.cars[idx];
    oppCar.hum = false;
    oppCar.p = Number(payload.p ?? oppCar.p);
    oppCar.x = Number(payload.x ?? oppCar.x);
    oppCar.v = Number(payload.v ?? oppCar.v);
  }

  function attach({ socket, userId, onWinner }) {
    socketRef = socket;
    playerId = userId;
    if (!socketRef) return;

    socketRef.on('room_update', (room) => {
      if (!room) return;
      roomId = room.id;
      assignOpponentSlots(room.players, playerId);
    });

    socketRef.on('race_start', (data) => {
      roomId = (data && data.roomId) || roomId;
      assignOpponentSlots(data && data.players, playerId);
      if (typeof window.go === 'function') {
        window.go(1);
      }
      startSyncLoop();
    });

    socketRef.on('opponent_state', (payload) => {
      applyOpponentState(payload);
    });

    socketRef.on('pvp_winner', (data) => {
      stopSyncLoop();
      if (typeof onWinner === 'function') {
        onWinner(data);
      }
    });
  }

  return {
    attach,
    startSyncLoop,
    stopSyncLoop,
    setRoom: (id) => {
      roomId = id;
    }
  };
})();