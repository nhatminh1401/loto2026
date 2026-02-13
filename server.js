
const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT || 3000;

const rooms = new Map();

function makeRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function makeBag(max = 90) {
  const bag = Array.from({ length: max }, (_, i) => i + 1);
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  return bag;
}

// Generate Loto card (9 rows x 9 columns, 5 numbers per row)
function generateLotoCard() {
  const grid = Array.from({ length: 9 }, () => Array(9).fill(0));
  
  // Column ranges: 1-9, 10-19, 20-29, ..., 80-90
  const columnRanges = [
    [1, 9], [10, 19], [20, 29], [30, 39], [40, 49],
    [50, 59], [60, 69], [70, 79], [80, 90]
  ];
  
  // For each row, randomly select 5 columns to place numbers
  for (let row = 0; row < 9; row++) {
    const selectedCols = [];
    while (selectedCols.length < 5) {
      const col = Math.floor(Math.random() * 9);
      if (!selectedCols.includes(col)) selectedCols.push(col);
    }
    selectedCols.sort((a, b) => a - b);
    
    // Fill selected columns with random numbers from their range
    for (let col of selectedCols) {
      const [min, max] = columnRanges[col];
      let num;
      do {
        num = Math.floor(Math.random() * (max - min + 1)) + min;
        // Check if number already used in this column
        let used = false;
        for (let r = 0; r < 9; r++) {
          if (grid[r][col] === num) {
            used = true;
            break;
          }
        }
        if (!used) break;
      } while (true);
      grid[row][col] = num;
    }
  }
  
  return grid;
}

// Generate multiple unique cards
function generateMultipleCards(count = 20) {
  const cards = [];
  for (let i = 0; i < count; i++) {
    cards.push({
      id: i + 1,
      grid: generateLotoCard()
    });
  }
  return cards;
}

// Check if player has a winning row (all 5 numbers in a row marked)
function hasLotoWin(card, marksSet) {
  // Check each row - need all 5 numbers in the row to be marked
  for (let row = 0; row < 9; row++) {
    let count = 0;
    for (let col = 0; col < 9; col++) {
      const num = card[row][col];
      if (num !== 0 && marksSet.has(num)) {
        count++;
      }
    }
    // If all 5 numbers in this row are marked, it's a win
    if (count === 5) return true;
  }
  return false;
}

function roomSnapshot(roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return null;
  return {
    roomCode,
    started: room.started,
    drawn: room.drawn,
    bagCount: room.bag.length,
    winner: room.winner,
    players: Object.entries(room.players).map(([id, p]) => ({
      id,
      name: p.name,
    })),
    hostId: room.hostId,
    availableCards: room.availableCards,
  };
}

// === XÌ DÁCH GAME LOGIC ===
const xidachRooms = new Map();

function createBlackjackDeck() {
  const suits = ['♠', '♣', '♦', '♥'];
  const values = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const deck = [];
  for (let suit of suits) {
    for (let value of values) {
      deck.push({ suit, value });
    }
  }
  // Shuffle
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function calculateBlackjackScore(cards) {
  let score = 0;
  let aces = 0;
  
  for (let card of cards) {
    if (card.value === 'A') {
      aces++;
      score += 11;
    } else if (['J', 'Q', 'K'].includes(card.value)) {
      score += 10;
    } else {
      score += parseInt(card.value);
    }
  }
  
  // Adjust for aces
  while (score > 21 && aces > 0) {
    score -= 10;
    aces--;
  }
  
  return score;
}

function hasNaturalBlackjack(hand) {
  if (hand.length !== 2) return false;
  
  const hasAce = hand.some(card => card.value === 'A');
  const hasTen = hand.some(card => ['10', 'J', 'Q', 'K'].includes(card.value));
  
  return hasAce && hasTen;
}

// === TIẾN LÊN GAME LOGIC ===
const tienlenRooms = new Map();

function createDeck() {
  const suits = ['♠', '♣', '♦', '♥'];
  const values = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
  const deck = [];
  for (let suit of suits) {
    for (let value of values) {
      deck.push({ suit, value });
    }
  }
  // Shuffle
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

// Get card value rank (3 is lowest, 2 is highest)
function getCardValue(value) {
  const values = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
  return values.indexOf(value);
}

// Get suit rank (♥ Cơ > ♦ Rô > ♣ Chuồng > ♠ Bích)
function getSuitRank(suit) {
  const suits = ['♠', '♣', '♦', '♥'];
  return suits.indexOf(suit);
}

// Compare two cards
function compareCards(card1, card2) {
  const val1 = getCardValue(card1.value);
  const val2 = getCardValue(card2.value);
  if (val1 !== val2) return val1 - val2;
  return getSuitRank(card1.suit) - getSuitRank(card2.suit);
}

// Classify hand type
function classifyHand(cards) {
  const sorted = [...cards].sort(compareCards);
  const count = sorted.length;
  
  if (count === 0) return { type: 'invalid' };
  
  // Single
  if (count === 1) return { type: 'single', value: sorted[0] };
  
  // Pair
  if (count === 2) {
    if (sorted[0].value === sorted[1].value) {
      return { type: 'pair', value: sorted[1] }; // highest card
    }
    return { type: 'invalid' };
  }
  
  // Triple
  if (count === 3) {
    if (sorted[0].value === sorted[1].value && sorted[1].value === sorted[2].value) {
      return { type: 'triple', value: sorted[2] };
    }
    // Check straight
    const values = sorted.map(c => getCardValue(c.value));
    if (values[1] === values[0] + 1 && values[2] === values[1] + 1) {
      return { type: 'straight', count: 3, value: sorted[2] };
    }
    return { type: 'invalid' };
  }
  
  // Quad
  if (count === 4) {
    if (sorted[0].value === sorted[1].value && sorted[1].value === sorted[2].value && sorted[2].value === sorted[3].value) {
      return { type: 'quad', value: sorted[3] };
    }
    return { type: 'invalid' };
  }
  
  // Straight (5+ cards)
  if (count >= 3) {
    const values = sorted.map(c => getCardValue(c.value));
    let isStraight = true;
    for (let i = 1; i < values.length; i++) {
      if (values[i] !== values[i-1] + 1) {
        isStraight = false;
        break;
      }
    }
    if (isStraight) {
      return { type: 'straight', count, value: sorted[sorted.length - 1] };
    }
  }
  
  // Double sequence (pairs sequence - 3+ pairs)
  if (count >= 6 && count % 2 === 0) {
    let isDoubleSeq = true;
    const pairs = [];
    for (let i = 0; i < count; i += 2) {
      if (sorted[i].value !== sorted[i+1].value) {
        isDoubleSeq = false;
        break;
      }
      pairs.push(getCardValue(sorted[i].value));
    }
    if (isDoubleSeq && pairs.length >= 3) {
      // Check consecutive
      for (let i = 1; i < pairs.length; i++) {
        if (pairs[i] !== pairs[i-1] + 1) {
          isDoubleSeq = false;
          break;
        }
      }
      if (isDoubleSeq) {
        return { type: 'doubleSeq', count: pairs.length, value: sorted[sorted.length - 1] };
      }
    }
  }
  
  return { type: 'invalid' };
}

// Validate if current play beats last play
function canBeatLastPlay(currentCards, lastPlay) {
  if (!lastPlay) return true; // First play or new round
  
  const current = classifyHand(currentCards);
  const last = classifyHand(lastPlay.cards);
  
  if (current.type === 'invalid') return false;
  
  // Quad beats everything except bigger quad
  if (current.type === 'quad') {
    if (last.type === 'quad') {
      return compareCards(current.value, last.value) > 0;
    }
    return true; // Quad beats single, pair, triple, straight
  }
  
  // Can only beat quad with quad
  if (last.type === 'quad' && current.type !== 'quad') return false;
  
  // Must match type
  if (current.type !== last.type) return false;
  
  // Same type - compare value
  if (current.type === 'straight' || current.type === 'doubleSeq') {
    // Must have same count
    if (current.count !== last.count) return false;
  }
  
  // Compare highest card: first by value, then by suit
  // For straight/doubleSeq: if same value, compare suit of highest card
  // Example: 3♠-4♠-5♠ loses to 3♥-4♥-5♥ (both end at 5, but ♥ > ♠)
  return compareCards(current.value, last.value) > 0;
}


io.on("connection", (socket) => {
  socket.on("room:create", ({ name }, cb) => {
    let code = makeRoomCode();
    while (rooms.has(code)) code = makeRoomCode();

    const availableCards = generateMultipleCards(20);
    const room = {
      hostId: socket.id,
      players: {},
      drawn: [],
      bag: makeBag(90),
      started: false,
      winner: null,
      availableCards,
    };
    rooms.set(code, room);

    socket.join(code);

    cb?.({ ok: true, roomCode: code, room: roomSnapshot(code), availableCards });
    io.to(code).emit("room:update", roomSnapshot(code));
  });

  socket.on("room:selectCard", ({ roomCode, name, cardId }, cb) => {
    const code = (roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return cb?.({ ok: false, error: "Phòng không tồn tại" });
    
    // Check if card is already taken
    for (const player of Object.values(room.players)) {
      if (player.cardId === cardId) {
        return cb?.({ ok: false, error: "Tờ này đã có người chọn" });
      }
    }
    
    const selectedCard = room.availableCards.find(c => c.id === cardId);
    if (!selectedCard) return cb?.({ ok: false, error: "Tờ không hợp lệ" });
    
    room.players[socket.id] = { 
      name: name?.trim() || "Player", 
      card: selectedCard.grid, 
      cardId,
      marks: new Set() 
    };
    
    cb?.({ ok: true, card: selectedCard.grid });
    io.to(code).emit("room:update", roomSnapshot(code));
  });

  socket.on("room:join", ({ roomCode, name }, cb) => {
    const code = (roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return cb?.({ ok: false, error: "Phòng không tồn tại" });

    socket.join(code);

    cb?.({ ok: true, roomCode: code, room: roomSnapshot(code), availableCards: room.availableCards });
    io.to(code).emit("room:update", roomSnapshot(code));
  });

  socket.on("game:start", ({ roomCode }, cb) => {
    const code = (roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return cb?.({ ok: false, error: "Phòng không tồn tại" });
    if (room.hostId !== socket.id) return cb?.({ ok: false, error: "Chỉ host mới được bắt đầu" });
    if (Object.keys(room.players).length === 0) return cb?.({ ok: false, error: "Cần ít nhất 1 người chơi đã chọn tờ" });

    room.started = true;
    room.winner = null;
    room.drawn = [];
    room.bag = makeBag(90);

    for (const pid of Object.keys(room.players)) room.players[pid].marks = new Set();

    // Send each player their card
    for (const [pid, player] of Object.entries(room.players)) {
      io.to(pid).emit("game:started", { card: player.card });
    }

    cb?.({ ok: true });
    io.to(code).emit("room:update", roomSnapshot(code));
    io.to(code).emit("game:message", { text: "Game đã bắt đầu!" });
  });

  socket.on("game:draw", ({ roomCode }, cb) => {
    const code = (roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return cb?.({ ok: false, error: "Phòng không tồn tại" });
    if (room.hostId !== socket.id) return cb?.({ ok: false, error: "Chỉ host được bốc số" });
    if (!room.started) return cb?.({ ok: false, error: "Chưa bắt đầu game" });
    if (room.winner) return cb?.({ ok: false, error: "Đã có người thắng" });

    const next = room.bag.pop();
    if (!next) return cb?.({ ok: false, error: "Hết số" });

    room.drawn.push(next);

    io.to(code).emit("game:drawn", { number: next, drawn: room.drawn, bagCount: room.bag.length });
    io.to(code).emit("room:update", roomSnapshot(code));
    cb?.({ ok: true, number: next });
  });

  socket.on("game:kinh", ({ roomCode }, cb) => {
    const code = (roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);
    console.log(`[KINH] Room: ${code}, Started: ${room?.started}, Winner: ${room?.winner?.name || 'none'}`);
    
    if (!room || !room.started) return cb?.({ ok: false, error: "Game chưa bắt đầu" });
    if (room.winner) return cb?.({ ok: false, error: "Đã có người thắng" });
    
    const player = room.players[socket.id];
    if (!player) return cb?.({ ok: false, error: "Không tìm thấy người chơi" });
    
    console.log(`[KINH] Player ${player.name} calling Kinh`);
    
    // Broadcast notification that someone called Kinh
    io.to(code).emit("game:kinh-called", { name: player.name });
    
    // Check if this player actually has a full row
    if (hasLotoWin(player.card, player.marks)) {
      console.log(`[KINH] Player ${player.name} WON! Setting room.started=false`);
      room.winner = { id: socket.id, name: player.name };
      room.started = false; // Stop the game
      io.to(code).emit("game:winner", room.winner);
      io.to(code).emit("game:message", { text: `🎉 ${player.name} đã Thắng!` });
      io.to(code).emit("room:update", roomSnapshot(code));
      cb?.({ ok: true });
    } else {
      console.log(`[KINH] Player ${player.name} called Kinh incorrectly`);
      // False claim - penalize or just reject
      io.to(code).emit("game:message", { text: `❌ ${player.name} gọi Kinh sai!` });
      cb?.({ ok: false, error: "Bạn chưa có hàng nào đủ 5 số!" });
    }
  });

  socket.on("game:wait", ({ roomCode }) => {
    const code = (roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room || !room.started) return;
    
    const player = room.players[socket.id];
    if (!player) return;
    
    // Broadcast to all players in room
    io.to(code).emit("game:wait", { name: player.name });
  });

  socket.on("game:mark", ({ roomCode, number }, cb) => {
    const code = (roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return cb?.({ ok: false, error: "Phòng không tồn tại" });

    const player = room.players[socket.id];
    if (!player) return cb?.({ ok: false, error: "Bạn chưa vào phòng" });

    if (!room.started) return cb?.({ ok: false, error: "Chưa bắt đầu" });
    if (room.winner) return cb?.({ ok: false, error: "Game đã kết thúc" });

    const n = Number(number);
    if (!Number.isFinite(n)) return cb?.({ ok: false, error: "Số không hợp lệ" });
    if (n !== 0 && !room.drawn.includes(n)) return cb?.({ ok: false, error: "Số này chưa được bốc" });

    // Toggle mark
    if (player.marks.has(n)) {
      player.marks.delete(n);
      console.log(`[MARK] Player ${player.name} unmarked ${n}. Total marks: ${player.marks.size}`);
    } else {
      player.marks.add(n);
      console.log(`[MARK] Player ${player.name} marked ${n}. Total marks: ${player.marks.size}`);
    }

    cb?.({ ok: true });
    // Don't check for winner here - only when player calls Kinh
  });

  socket.on("game:reset", ({ roomCode }, cb) => {
    const code = (roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return cb?.({ ok: false, error: "Phòng không tồn tại" });
    if (room.hostId !== socket.id) return cb?.({ ok: false, error: "Chỉ host mới được reset game" });

    // Generate new cards
    room.availableCards = generateMultipleCards(20);
    
    // Clear all players
    room.players = {};
    room.started = false;
    room.winner = null;
    room.drawn = [];
    room.bag = makeBag(90);

    cb?.({ ok: true, availableCards: room.availableCards });
    io.to(code).emit("game:reset", { availableCards: room.availableCards });
    io.to(code).emit("room:update", roomSnapshot(code));
  });

  socket.on("room:leave", ({ roomCode }, cb) => {
    const code = (roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return cb?.({ ok: true });

    socket.leave(code);
    delete room.players[socket.id];

    if (room.hostId === socket.id) {
      const remainingIds = Object.keys(room.players);
      if (remainingIds.length > 0) {
        room.hostId = remainingIds[0];
        io.to(code).emit("game:message", { text: `Host mới: ${room.players[room.hostId].name}` });
      } else {
        rooms.delete(code);
        return cb?.({ ok: true });
      }
    }

    io.to(code).emit("room:update", roomSnapshot(code));
    cb?.({ ok: true });
  });
  
  socket.on("room:kick", ({ roomCode, targetId }) => {
    const code = (roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room || room.hostId !== socket.id) return;
    
    const targetPlayer = room.players[targetId];
    if (!targetPlayer) return;
    
    delete room.players[targetId];
    io.to(targetId).emit("room:kicked");
    io.sockets.sockets.get(targetId)?.leave(code);
    io.to(code).emit("room:update", roomSnapshot(code));
  });

  socket.on("disconnect", () => {
    for (const [code, room] of rooms.entries()) {
      if (room.players[socket.id]) {
        delete room.players[socket.id];

        if (room.hostId === socket.id) {
          const remainingIds = Object.keys(room.players);
          if (remainingIds.length > 0) {
            room.hostId = remainingIds[0];
            io.to(code).emit("game:message", { text: `Host mới: ${room.players[room.hostId].name}` });
          } else {
            rooms.delete(code);
            continue;
          }
        }
        io.to(code).emit("room:update", roomSnapshot(code));
      }
    }
  });
  
  socket.on("tienlen:create", ({ name }, cb) => {
    let code = makeRoomCode();
    while (tienlenRooms.has(code)) code = makeRoomCode();
    
    const room = {
      hostId: null, // Will be set when first player joins
      players: [],
      started: false,
      currentTurn: 0,
      lastPlay: null,
      consecutivePasses: 0,
      lastWinner: null // Index of last winner
    };
    
    tienlenRooms.set(code, room);
    console.log(`[Tiến Lên] Tạo phòng ${code} bởi ${name}`);
    console.log(`[Tiến Lên] Số phòng hiện tại: ${tienlenRooms.size}`);
    
    cb({ ok: true, roomCode: code });
  });
  
  socket.on("tienlen:join", ({ roomCode, name }, cb) => {
    const code = roomCode.trim().toUpperCase();
    console.log(`[Tiến Lên] ${name} cố gắng join phòng ${code}`);
    console.log(`[Tiến Lên] Số phòng hiện tại: ${tienlenRooms.size}`);
    console.log(`[Tiến Lên] Danh sách phòng:`, Array.from(tienlenRooms.keys()));
    const room = tienlenRooms.get(code);
    
    if (!room) {
      console.log(`[Tiến Lên] Phòng ${code} không tồn tại!`);
      return cb({ ok: false, error: "Phòng không tồn tại" });
    }
    if (room.started) return cb({ ok: false, error: "Game đã bắt đầu" });
    
    // Check if player already exists (by name) - remove old entry
    const existingPlayerIndex = room.players.findIndex(p => p.name === name);
    if (existingPlayerIndex !== -1) {
      console.log(`[Tiến Lên] ${name} đã tồn tại, thay thế socket ID cũ`);
      const wasHost = room.hostId === room.players[existingPlayerIndex].id;
      room.players[existingPlayerIndex].id = socket.id;
      if (wasHost) {
        console.log(`[Tiến Lên] Cập nhật hostId cho ${name}`);
        room.hostId = socket.id;
      }
      socket.join(code);
    } else {
      // New player
      if (room.players.length >= 4) return cb({ ok: false, error: "Phòng đã đầy" });
      
      // Set first player as host
      if (room.players.length === 0) {
        room.hostId = socket.id;
      }
      
      room.players.push({ id: socket.id, name: name || `Player ${room.players.length + 1}`, hand: [], passed: false });
      socket.join(code);
      console.log(`[Tiến Lên] Thêm player mới. Tổng: ${room.players.length}/4`);
    }
    
    const isHost = room.hostId === socket.id;
    console.log(`[Tiến Lên] ${name} isHost: ${isHost}`);
    cb({ ok: true, isHost, players: room.players.map(p => ({ name: p.name, isHost: p.id === room.hostId })) });
    
    io.to(code).emit("tienlen:playerJoined", { 
      players: room.players.map(p => ({ name: p.name, isHost: p.id === room.hostId })) 
    });
  });
  
  socket.on("tienlen:start", ({ roomCode }, cb) => {
    const code = roomCode.trim().toUpperCase();
    console.log(`[Tiến Lên] Bắt đầu game trong phòng ${code}`);
    const room = tienlenRooms.get(code);
    
    if (!room) {
      console.log(`[Tiến Lên] Lỗi: Phòng không tồn tại`);
      return cb({ ok: false, error: "Phòng không tồn tại" });
    }
    if (room.hostId !== socket.id) {
      console.log(`[Tiến Lên] Lỗi: Không phải host`);
      return cb({ ok: false, error: "Chỉ host mới được bắt đầu" });
    }
    if (room.players.length < 2) {
      console.log(`[Tiến Lên] Lỗi: Chỉ có ${room.players.length} người chơi`);
      return cb({ ok: false, error: "Cần ít nhất 2 người chơi" });
    }
    if (room.players.length > 4) {
      console.log(`[Tiến Lên] Lỗi: Quá nhiều người chơi`);
      return cb({ ok: false, error: "Tối đa 4 người chơi" });
    }
    
    // Deal 13 cards to each player
    const deck = createDeck();
    const numPlayers = room.players.length;
    for (let i = 0; i < numPlayers; i++) {
      room.players[i].hand = deck.slice(i * 13, (i + 1) * 13);
    }
    
    room.started = true;
    
    // Find who has 3♠ (first game) or use last winner
    let startPlayer = 0;
    if (!room.lastWinner) {
      // First game: find player with 3♠
      for (let i = 0; i < numPlayers; i++) {
        const has3Spade = room.players[i].hand.some(card => card.value === '3' && card.suit === '♠');
        if (has3Spade) {
          startPlayer = i;
          console.log(`[Tiến Lên] ${room.players[i].name} có 3♠, đánh trước`);
          break;
        }
      }
    } else {
      // Next games: last winner starts
      startPlayer = room.lastWinner;
      console.log(`[Tiến Lên] ${room.players[startPlayer].name} thắng ván trước, đánh trước`);
    }
    
    room.currentTurn = startPlayer;
    room.lastPlay = null;
    room.passCount = 0;
    
    // Notify each player
    room.players.forEach((player, idx) => {
      io.to(player.id).emit("tienlen:gameStarted", {
        hand: player.hand,
        position: idx,
        players: room.players.map(p => ({ name: p.name }))
      });
    });
    
    io.to(code).emit("tienlen:turnChanged", { playerName: room.players[room.currentTurn].name });
    cb({ ok: true });
  });
  
  socket.on("tienlen:play", ({ roomCode, cards }, cb) => {
    const code = roomCode.trim().toUpperCase();
    const room = tienlenRooms.get(code);
    
    if (!room || !room.started) return cb({ ok: false, error: "Game chưa bắt đầu" });
    
    const playerIdx = room.players.findIndex(p => p.id === socket.id);
    if (playerIdx === -1) return cb({ ok: false, error: "Bạn không trong phòng" });
    if (playerIdx !== room.currentTurn) return cb({ ok: false, error: "Chưa đến lượt bạn" });
    
    // Simple validation (just check if cards are in hand)
    const player = room.players[playerIdx];
    for (let card of cards) {
      const found = player.hand.find(c => c.value === card.value && c.suit === card.suit);
      if (!found) return cb({ ok: false, error: "Bạn không có lá bài này" });
    }
    
    // Validate if cards can beat last play
    if (!canBeatLastPlay(cards, room.lastPlay)) {
      return cb({ ok: false, error: "Bài của bạn nhỏ hơn bài trước đó" });
    }
    
    // Remove cards from hand
    for (let card of cards) {
      const idx = player.hand.findIndex(c => c.value === card.value && c.suit === card.suit);
      if (idx > -1) player.hand.splice(idx, 1);
    }
    
    room.lastPlay = { player: playerIdx, cards };
    room.passCount = 0; // Reset pass count when someone plays
    room.consecutivePasses = 0;
    
    // Broadcast
    io.to(code).emit("tienlen:cardsPlayed", { 
      playerName: player.name, 
      cards 
    });
    
    // Check win
    if (player.hand.length === 0) {
      room.started = false;
      room.lastWinner = playerIdx; // Save winner index for next game
      console.log(`[Tiến Lên] ${player.name} thắng! Sẽ đánh trước ván sau`);
      io.to(code).emit("tienlen:gameOver", { winner: player.name });
      return cb({ ok: true });
    }
    
    // Next turn
    room.currentTurn = (room.currentTurn + 1) % room.players.length;
    io.to(code).emit("tienlen:turnChanged", { playerName: room.players[room.currentTurn].name });
    
    cb({ ok: true });
  });
  
  socket.on("tienlen:pass", ({ roomCode }) => {
    const code = roomCode.trim().toUpperCase();
    const room = tienlenRooms.get(code);
    
    if (!room || !room.started) return;
    
    const playerIdx = room.players.findIndex(p => p.id === socket.id);
    if (playerIdx === -1 || playerIdx !== room.currentTurn) return;
    
    const player = room.players[playerIdx];
    
    // Increment pass count
    room.passCount = (room.passCount || 0) + 1;
    room.consecutivePasses++;
    
    // If all other players passed, reset lastPlay for new round
    if (room.passCount >= room.players.length - 1) {
      room.lastPlay = null;
      room.passCount = 0;
      room.consecutivePasses = 0;
      io.to(code).emit('tienlen:newRound', { message: 'Round mới' });
    } else if (room.consecutivePasses >= 3) {
      // Old logic fallback
      room.lastPlay = null;
      room.consecutivePasses = 0;
    }
    
    io.to(code).emit('tienlen:playerPassed', { playerName: player.name });
    
    // Next turn
    room.currentTurn = (room.currentTurn + 1) % room.players.length;
    io.to(code).emit("tienlen:turnChanged", { playerName: room.players[room.currentTurn].name });
  });
  
  socket.on("tienlen:restart", ({ roomCode }, cb) => {
    const code = roomCode.trim().toUpperCase();
    console.log(`[Tiến Lên] Yêu cầu restart phòng ${code}`);
    const room = tienlenRooms.get(code);
    
    if (!room) {
      console.log(`[Tiến Lên] Lỗi: Phòng không tồn tại`);
      return cb({ ok: false, error: "Phòng không tồn tại" });
    }
    if (room.hostId !== socket.id) {
      console.log(`[Tiến Lên] Lỗi: Không phải host`);
      return cb({ ok: false, error: "Chỉ host mới được bắt đầu lại" });
    }
    
    console.log(`[Tiến Lên] Đang restart game với ${room.players.length} người chơi...`);
    
    // Reset game state
    room.started = true;
    room.lastPlay = null;
    room.passCount = 0;
    room.consecutivePasses = 0;
    
    // Deal new cards (13 cards each)
    const deck = createDeck();
    const numPlayers = room.players.length;
    for (let i = 0; i < numPlayers; i++) {
      room.players[i].hand = deck.slice(i * 13, (i + 1) * 13);
      room.players[i].passed = false;
    }
    
    // Start turn: last winner or find 3♠
    let startPlayer = 0;
    if (room.lastWinner !== null && room.lastWinner < numPlayers) {
      startPlayer = room.lastWinner;
      console.log(`[Tiến Lên] ${room.players[startPlayer].name} thắng ván trước, đánh trước`);
    } else {
      // Find player with 3♠
      for (let i = 0; i < numPlayers; i++) {
        const has3Spade = room.players[i].hand.some(card => card.value === '3' && card.suit === '♠');
        if (has3Spade) {
          startPlayer = i;
          console.log(`[Tiến Lên] ${room.players[i].name} có 3♠, đánh trước`);
          break;
        }
      }
    }
    
    room.currentTurn = startPlayer
    
    // Notify all players
    room.players.forEach((player, idx) => {
      io.to(player.id).emit("tienlen:restarted", {
        hand: player.hand,
        position: idx
      });
    });
    
    io.to(code).emit("tienlen:turnChanged", { playerName: room.players[startPlayer].name });
    console.log(`[Tiến Lên] Restart thành công! Lượt của ${room.players[startPlayer].name}`);
    cb({ ok: true });
  });
  
  // === XÌ DÁCH EVENTS ===
  socket.on("xidach:create", ({ name }, cb) => {
    let code = makeRoomCode();
    while (xidachRooms.has(code)) code = makeRoomCode();
    
    const room = {
      hostId: null,
      players: [],
      started: false,
      deck: [],
      dealerCards: []
    };
    
    xidachRooms.set(code, room);
    console.log(`[Xì Dách] Tạo phòng ${code}`);
    cb({ ok: true, roomCode: code });
  });
  
  socket.on("xidach:join", ({ roomCode, name }, cb) => {
    const code = roomCode.trim().toUpperCase();
    const room = xidachRooms.get(code);
    
    if (!room) return cb({ ok: false, error: "Phòng không tồn tại" });
    if (room.started) return cb({ ok: false, error: "Game đã bắt đầu" });
    
    const existingPlayerIndex = room.players.findIndex(p => p.name === name);
    if (existingPlayerIndex !== -1) {
      const wasHost = room.hostId === room.players[existingPlayerIndex].id;
      room.players[existingPlayerIndex].id = socket.id;
      if (wasHost) room.hostId = socket.id;
      socket.join(code);
    } else {
      if (room.players.length >= 6) return cb({ ok: false, error: "Phòng đã đầy" });
      
      if (room.players.length === 0) room.hostId = socket.id;
      
      room.players.push({ 
        id: socket.id, 
        name: name || `Player ${room.players.length + 1}`, 
        hand: [], 
        score: 0,
        stood: false
      });
      socket.join(code);
    }
    
    const isHost = room.hostId === socket.id;
    cb({ ok: true, isHost, players: room.players.map(p => ({ name: p.name, isHost: p.id === room.hostId })) });
    
    io.to(code).emit("xidach:playerJoined", { 
      players: room.players.map(p => ({ name: p.name, isHost: p.id === room.hostId })) 
    });
  });
  
  socket.on("xidach:start", ({ roomCode }, cb) => {
    const code = roomCode.trim().toUpperCase();
    const room = xidachRooms.get(code);
    
    if (!room) return cb({ ok: false, error: "Phòng không tồn tại" });
    if (room.hostId !== socket.id) return cb({ ok: false, error: "Chỉ host mới được bắt đầu" });
    if (room.players.length < 2) return cb({ ok: false, error: "Cần ít nhất 2 người chơi (1 dealer + 1 player)" });
    
    // Initialize deck and deal cards
    room.deck = createBlackjackDeck();
    room.started = true;
    room.dealerDrawn = false;
    
    // Deal 2 cards to each player (excluding dealer)
    room.players.forEach(player => {
      const isDealer = player.id === room.hostId;
      
      if (!isDealer) {
        // Deal to clients
        player.hand = [room.deck.pop(), room.deck.pop()];
        player.score = calculateBlackjackScore(player.hand);
        player.stood = false;
        player.busted = false;
        player.hasBlackjack = hasNaturalBlackjack(player.hand);
        player.drawCount = 0; // Track number of additional draws (initial 2 cards don't count)
      } else {
        // Dealer doesn't get cards yet
        player.hand = [];
        player.score = 0;
        player.stood = false;
        player.busted = false;
        player.drawCount = 0;
        player.hasBlackjack = false;
      }
    });
    
    // Find first non-dealer player for first turn
    const firstClientIndex = room.players.findIndex(p => p.id !== room.hostId);
    room.currentTurn = firstClientIndex >= 0 ? firstClientIndex : 0;
    
    room.players.forEach(player => {
      const isDealer = player.id === room.hostId;
      const otherPlayers = room.players
        .filter(p => p.id !== player.id)
        .map(p => ({
          name: p.name,
          isDealer: p.id === room.hostId,
          cardCount: p.id === room.hostId ? 0 : 2
        }));
      
      io.to(player.id).emit("xidach:gameStarted", {
        hand: player.hand,
        score: player.score,
        isDealer,
        hasBlackjack: player.hasBlackjack,
        otherPlayers,
        currentTurn: room.players[room.currentTurn].name,
        allPlayers: room.players.map(p => p.name)
      });
    });
    
    cb({ ok: true });
  });
  
  socket.on("xidach:hit", ({ roomCode }) => {
    const code = roomCode.trim().toUpperCase();
    const room = xidachRooms.get(code);
    
    if (!room || !room.started) return;
    
    const player = room.players.find(p => p.id === socket.id);
    if (!player || player.stood) return;
    
    // Check if it's player's turn
    const playerIndex = room.players.findIndex(p => p.id === socket.id);
    if (playerIndex !== room.currentTurn) {
      io.to(socket.id).emit("xidach:notYourTurn", { message: "Chưa đến lượt của bạn" });
      return;
    }
    
    // Check draw limit (maximum 5 additional draws)
    if (player.drawCount >= 5) {
      io.to(socket.id).emit("xidach:drawLimitReached", { message: "Bạn đã rút tối đa 5 lần" });
      return;
    }
    
    // Draw a card
    const card = room.deck.pop();
    player.hand.push(card);
    player.drawCount++; // Increment draw count
    player.score = calculateBlackjackScore(player.hand);
    
    // Check for bust
    let shouldMoveToNext = false;
    if (player.score > 21) {
      player.busted = true;
      shouldMoveToNext = true;
    }
    
    // Check if reached draw limit
    if (player.drawCount >= 5) {
      player.stood = true; // Auto-stand when reaching limit
      shouldMoveToNext = true;
    }
    
    // Broadcast to all players with stood status
    io.to(code).emit("xidach:playerAction", {
      playerName: player.name,
      action: 'hit',
      cardCount: player.hand.length,
      stood: player.stood,
      drawCount: player.drawCount,
      maxDraws: 5
    });
    
    io.to(socket.id).emit("xidach:cardDrawn", {
      hand: player.hand,
      score: player.score,
      drawCount: player.drawCount,
      maxDraws: 5,
      canDraw: player.drawCount < 5 && player.score <= 21
    });
    
    if (shouldMoveToNext) {
      moveToNextTurn(room, code);
    }
  });
  
  socket.on("xidach:stand", ({ roomCode }) => {
    const code = roomCode.trim().toUpperCase();
    const room = xidachRooms.get(code);
    
    if (!room || !room.started) return;
    
    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;
    
    // Check if it's player's turn
    const playerIndex = room.players.findIndex(p => p.id === socket.id);
    if (playerIndex !== room.currentTurn) {
      io.to(socket.id).emit("xidach:notYourTurn", { message: "Chưa đến lượt của bạn" });
      return;
    }
    
    player.stood = true;
    
    // Broadcast to all players with stood status
    io.to(code).emit("xidach:playerAction", {
      playerName: player.name,
      action: 'stand',
      stood: true
    });
    
    // Move to next player
    moveToNextTurn(room, code);
  });
  
  function moveToNextTurn(room, code) {
    const clients = room.players.filter(p => p.id !== room.hostId);
    
    // Check if all clients have stood or busted
    const allClientsFinished = clients.every(p => p.stood || p.busted);
    
    if (allClientsFinished) {
      // All clients done, now it's dealer's turn
      const dealerIndex = room.players.findIndex(p => p.id === room.hostId);
      room.currentTurn = dealerIndex;
      
      io.to(code).emit("xidach:turnChanged", {
        currentTurn: room.players[dealerIndex].name
      });
      return;
    }
    
    // Find next client who hasn't finished (stood or busted)
    let nextTurn = room.currentTurn;
    let foundNext = false;
    
    for (let i = 1; i < room.players.length; i++) {
      const testIndex = (room.currentTurn + i) % room.players.length;
      const testPlayer = room.players[testIndex];
      
      // Skip dealer - clients go first
      if (testPlayer.id === room.hostId) {
        continue;
      }
      
      // Found a client who hasn't finished
      if (!testPlayer.stood && !testPlayer.busted) {
        nextTurn = testIndex;
        foundNext = true;
        break;
      }
    }
    
    // If no next client found but not all clients finished, something's wrong
    // Force check again and move to dealer if needed
    if (!foundNext) {
      const allClientsReallyFinished = clients.every(p => p.stood || p.busted);
      if (allClientsReallyFinished) {
        const dealerIndex = room.players.findIndex(p => p.id === room.hostId);
        room.currentTurn = dealerIndex;
        
        io.to(code).emit("xidach:turnChanged", {
          currentTurn: room.players[dealerIndex].name
        });
        return;
      }
    }
    
    room.currentTurn = nextTurn;
    
    // Notify all players about turn change
    io.to(code).emit("xidach:turnChanged", {
      currentTurn: room.players[nextTurn].name
    });
  }
  
  socket.on("xidach:reveal", ({ roomCode, targetName }, cb) => {
    const code = roomCode.trim().toUpperCase();
    const room = xidachRooms.get(code);
    
    if (!room || !room.started) return cb({ ok: false, error: "Game chưa bắt đầu" });
    if (room.hostId !== socket.id) return cb({ ok: false, error: "Chỉ dealer mới được xem bài" });
    
    const dealer = room.players.find(p => p.id === room.hostId);
    const targetPlayer = room.players.find(p => p.name === targetName);
    
    if (!targetPlayer || !dealer) return cb({ ok: false, error: "Không tìm thấy người chơi" });
    
    // Check if dealer has at least 15 points to reveal
    if (dealer.score < 15) {
      return cb({ ok: false, error: "Dealer cần có ít nhất 15 điểm để xem bài" });
    }
    
    // Compare scores
    let result;
    const dealerBlackjack = dealer.hand.length === 2 && dealer.score === 21;
    const playerBlackjack = targetPlayer.hand.length === 2 && targetPlayer.score === 21;
    
    if (targetPlayer.score > 21) {
      result = 'lose';
    } else if (dealer.score > 21) {
      result = 'win';
    } else if (targetPlayer.score > dealer.score) {
      result = 'win';
    } else if (targetPlayer.score < dealer.score) {
      result = 'lose';
    } else {
      result = 'tie';
    }
    
    // Send result only to dealer
    io.to(dealer.id).emit("xidach:revealed", {
      playerName: targetPlayer.name,
      hand: targetPlayer.hand,
      score: targetPlayer.score,
      result,
      isBlackjack: playerBlackjack
    });
    
    cb({ ok: true });
  });
  
  function compareResults(room, code) {
    const dealer = room.players.find(p => p.id === room.hostId);
    if (!dealer) return;
    
    const dealerScore = dealer.score;
    
    // Broadcast all players' final hands
    const allResults = room.players.map(p => ({
      name: p.name,
      hand: p.hand,
      score: p.score,
      isDealer: p.id === room.hostId
    }));
    
    io.to(code).emit("xidach:showAllHands", { players: allResults });
    
    // Determine results for each player (excluding dealer)
    room.players.forEach(player => {
      let result;
      const isDealer = player.id === room.hostId;
      
      if (isDealer) {
        // Dealer sees how many won/lost against them
        const wins = room.players.filter(p => {
          if (p.id === dealer.id) return false;
          if (p.score > 21) return false;
          if (dealerScore > 21) return true;
          return p.score > dealerScore;
        }).length;
        
        const losses = room.players.filter(p => {
          if (p.id === dealer.id) return false;
          if (p.score > 21) return true;
          if (dealerScore > 21) return false;
          return p.score < dealerScore;
        }).length;
        
        result = 'dealer';
        io.to(player.id).emit("xidach:result", {
          result: 'dealer',
          dealerScore,
          wins,
          losses,
          ties: room.players.length - 1 - wins - losses
        });
      } else {
        // Regular players compare with dealer
        if (player.score > 21) {
          result = 'lose';
        } else if (dealerScore > 21) {
          result = 'win';
        } else if (player.score > dealerScore) {
          result = 'win';
        } else if (player.score < dealerScore) {
          result = 'lose';
        } else {
          result = 'tie';
        }
        
        io.to(player.id).emit("xidach:result", {
          result,
          playerScore: player.score,
          dealerScore
        });
      }
    });
    
    room.started = false;
  }
  
  socket.on("xidach:newRound", ({ roomCode }) => {
    const code = roomCode.trim().toUpperCase();
    const room = xidachRooms.get(code);
    
    if (!room) return;
    if (room.hostId !== socket.id) return;
    
    // Reset for new round
    room.deck = createBlackjackDeck();
    room.started = true;
    room.dealerDrawn = false;
    
    // Find first non-dealer player for first turn
    const firstClientIndex = room.players.findIndex(p => p.id !== room.hostId);
    room.currentTurn = firstClientIndex >= 0 ? firstClientIndex : 0;
    
    // Deal 2 cards to each player (excluding dealer)
    const naturalBlackjacks = []; // Track players with natural blackjack
    
    room.players.forEach(player => {
      const isDealer = player.id === room.hostId;
      
      if (!isDealer) {
        // Deal to clients
        player.hand = [room.deck.pop(), room.deck.pop()];
        player.score = calculateBlackjackScore(player.hand);
        player.stood = false;
        player.busted = false;
        player.hasBlackjack = hasNaturalBlackjack(player.hand);
        player.drawCount = 0; // Track number of additional draws (initial 2 cards don't count)
        
        // Check for natural blackjack
        if (player.hasBlackjack) {
          naturalBlackjacks.push({
            playerId: player.id,
            playerName: player.name,
            hand: player.hand,
            score: player.score
          });
        }
      } else {
        // Dealer doesn't get cards yet
        player.hand = [];
        player.score = 0;
        player.stood = false;
        player.busted = false;
        player.drawCount = 0;
        player.hasBlackjack = false;
      }
      
      const otherPlayers = room.players
        .filter(p => p.id !== player.id)
        .map(p => ({
          name: p.name,
          isDealer: p.id === room.hostId,
          cardCount: p.id === room.hostId ? 0 : 2
        }));
      
      io.to(player.id).emit("xidach:gameStarted", {
        hand: player.hand,
        score: player.score,
        isDealer,
        hasBlackjack: player.hasBlackjack,
        otherPlayers,
        currentTurn: room.players[room.currentTurn].name,
        allPlayers: room.players.map(p => p.name)
      });
    });
    
    io.to(code).emit("xidach:newRound");
  });
});

server.listen(PORT, () => {
  console.log(`Loto multiplayer running: http://localhost:${PORT}`);
});
