const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const bcrypt = require('bcryptjs');

const app = express();
app.use(cors());

// รับ JSON/URL-encoded ขนาดใหญ่
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

app.use(express.static('public'));

// โฟลเดอร์เก็บรูป
const UPLOAD_DIR = './public/uploads';
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, 'img-' + uniqueSuffix + path.extname(file.originalname));
  }
});
const upload = multer({ storage });

// สร้าง/เชื่อมต่อ SQLite DB
const db = new sqlite3.Database('./database.sqlite');

// ========== สร้างตาราง ==========
db.run(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    puk INTEGER DEFAULT 1000,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);

db.run(`
  CREATE TABLE IF NOT EXISTS diaries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT,
    content TEXT,
    author_id INTEGER,
    is_public BOOLEAN DEFAULT 0,
    price_type TEXT CHECK(price_type IN ('fixed', 'auction')),
    fixed_price INTEGER,
    auction_start_price INTEGER,
    auction_end_time TEXT,
    current_owner_id INTEGER,
    theme_color TEXT DEFAULT '#ff9a9e',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (author_id) REFERENCES users(id),
    FOREIGN KEY (current_owner_id) REFERENCES users(id)
  )
`);

db.run(`
  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    diary_id INTEGER,
    from_user_id INTEGER,
    to_user_id INTEGER,
    amount_puk INTEGER,
    type TEXT CHECK(type IN ('buy', 'auction')),
    timestamp TEXT DEFAULT CURRENT_TIMESTAMP,
    tx_hash TEXT UNIQUE,
    FOREIGN KEY (diary_id) REFERENCES diaries(id),
    FOREIGN KEY (from_user_id) REFERENCES users(id),
    FOREIGN KEY (to_user_id) REFERENCES users(id)
  )
`);

db.run(`
  CREATE TABLE IF NOT EXISTS puk_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    puk_balance INTEGER,
    change_amount INTEGER,
    type TEXT CHECK(type IN ('earn', 'spend', 'reward', 'auction', 'buy')),
    description TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`);

db.run(`
  CREATE TABLE IF NOT EXISTS achievements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE,
    description TEXT,
    icon TEXT,
    condition_type TEXT,
    condition_value INTEGER
  )
`);

db.run(`
  CREATE TABLE IF NOT EXISTS user_achievements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    achievement_id INTEGER,
    unlocked_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (achievement_id) REFERENCES achievements(id),
    UNIQUE(user_id, achievement_id)
  )
`);

// ========== แทรก Achievement เริ่มต้น ==========
const defaultAchievements = [
  { name: "นักเขียนหน้าใหม่", description: "เขียนไดอารี่ครั้งแรก", icon: "📝", condition_type: "write_count", condition_value: 1 },
  { name: "นักสะสม", description: "ซื้อไดอารี่ครั้งแรก", icon: "🛒", condition_type: "buy_count", condition_value: 1 },
  { name: "พ่อค้าแม่ค้า", description: "ขายไดอารี่ครั้งแรก", icon: "💰", condition_type: "first_sell", condition_value: 1 },
  { name: "เศรษฐี PUK", description: "มียอด PUK สะสมเกิน 5000", icon: "🤑", condition_type: "puk_earned", condition_value: 5000 },
  { name: "นักเขียนขยัน", description: "เขียนไดอารี่ครบ 10 เล่ม", icon: "📚", condition_type: "write_count", condition_value: 10 },
  { name: "นักช็อปตัวยง", description: "ซื้อไดอารี่ครบ 5 เล่ม", icon: "🛍️", condition_type: "buy_count", condition_value: 5 }
];

defaultAchievements.forEach(ach => {
  db.run(`
    INSERT OR IGNORE INTO achievements (name, description, icon, condition_type, condition_value)
    VALUES (?, ?, ?, ?, ?)
  `, [ach.name, ach.description, ach.icon, ach.condition_type, ach.condition_value]);
});

// Mock Blockchain — สร้าง tx_hash แบบง่าย
function generateTxHash() {
  return '0x' + Math.random().toString(16).substr(2, 16);
}

// ========== API ==========

// ลงทะเบียนผู้ใช้ใหม่
app.post('/api/register', async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }
  if (username.length < 3 || username.length > 30) {
    return res.status(400).json({ error: 'Username must be 3-30 characters' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters' });
  }

  try {
    const hashedPassword = await bcrypt.hash(password, 10);

    db.run(
      `INSERT INTO users (username, password_hash) VALUES (?, ?)`,
      [username, hashedPassword],
      function (err) {
        if (err) {
          if (err.message.includes('UNIQUE constraint failed')) {
            return res.status(400).json({ error: 'Username already exists' });
          }
          return res.status(500).json({ error: 'Database error' });
        }
        res.json({
          userId: this.lastID,
          username,
          message: 'User registered successfully!'
        });
      }
    );
  } catch (error) {
    res.status(500).json({ error: 'Server error during registration' });
  }
});

// API: ตรวจสอบว่า UserID มีอยู่จริงไหม
app.get('/api/validate-user/:id', (req, res) => {
  const userId = req.params.id;
  db.get(`SELECT id FROM users WHERE id = ?`, [userId], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ valid: !!row });
  });
});

// เข้าสู่ระบบ
app.post('/api/login', async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }

  db.get(`SELECT id, username, password_hash FROM users WHERE username = ?`, [username], async (err, user) => {
    if (err) return res.status(500).json({ error: 'Database error' });
    if (!user) return res.status(401).json({ error: 'Invalid username or password' });

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    res.json({
      userId: user.id,
      username: user.username,
      message: 'Login successful!'
    });
  });
});

// API: เพิ่ม PUK ให้ผู้ใช้ (สำหรับรางวัลจากเกม)
app.post('/api/user/:userId/add-puk', (req, res) => {
  const userId = req.params.userId;
  const { amount } = req.body;

  if (!amount || amount <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid PUK amount' });
  }

  db.serialize(() => {
    db.get(`SELECT puk FROM users WHERE id = ?`, [userId], (err, row) => {
      if (err) return res.status(500).json({ success: false, message: err.message });
      if (!row) return res.status(404).json({ success: false, message: 'User not found' });

      const newBalance = row.puk + amount;

      // อัปเดตยอด PUK
      db.run(`UPDATE users SET puk = ? WHERE id = ?`, [newBalance, userId], err => {
        if (err) return res.status(500).json({ success: false, message: err.message });

        // บันทึกประวัติ PUK
        logPukChange(userId, amount, 'reward', 'รางวัลจากเกม Minesweeper');

        // ตรวจสอบ Achievement
        checkAchievements(userId);

        res.json({ success: true, newBalance });
      });
    });
  });
});

// API: ดึงยอด PUK ของผู้ใช้
app.get('/api/user/:userId/balance', (req, res) => {
  const userId = req.params.userId;
  db.get(`SELECT puk FROM users WHERE id = ?`, [userId], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ puk: row ? row.puk : 0 });
  });
});

// API: ดึงไดอารี่ในคลังของผู้ใช้
app.get('/api/user/:userId/collection', (req, res) => {
  const userId = req.params.userId;

  db.all(`
    SELECT d.*, u.username as author_name,
           (CASE WHEN d.author_id = ? THEN 1 ELSE 0 END) as is_author
    FROM diaries d
    JOIN users u ON d.author_id = u.id
    WHERE d.current_owner_id = ? OR d.author_id = ?
    ORDER BY d.created_at DESC
  `, [userId, userId, userId], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// API: ดึงธุรกรรมของผู้ใช้
app.get('/api/user/:userId/transactions', (req, res) => {
  const userId = req.params.userId;

  db.all(`
    SELECT t.*, 
           from_u.username as from_username, 
           to_u.username as to_username
    FROM transactions t
    JOIN users from_u ON t.from_user_id = from_u.id
    JOIN users to_u ON t.to_user_id = to_u.id
    WHERE t.from_user_id = ? OR t.to_user_id = ?
    ORDER BY t.timestamp DESC
    LIMIT 10
  `, [userId, userId], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// API: ดึงประวัติ PUK ย้อนหลัง 30 วัน
app.get('/api/user/:userId/puk-history', (req, res) => {
  const userId = req.params.userId;
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const dateString = thirtyDaysAgo.toISOString().split('T')[0];

  db.all(`
    SELECT 
      DATE(created_at) as date,
      MAX(puk_balance) as balance
    FROM puk_history 
    WHERE user_id = ? AND DATE(created_at) >= ?
    GROUP BY DATE(created_at)
    ORDER BY date ASC
  `, [userId, dateString], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// API: ดึง Achievement ของผู้ใช้
app.get('/api/user/:userId/achievements', (req, res) => {
  const userId = req.params.userId;

  db.all(`
    SELECT a.name, a.description, a.icon, ua.unlocked_at
    FROM user_achievements ua
    JOIN achievements a ON ua.achievement_id = a.id
    WHERE ua.user_id = ?
    ORDER BY ua.unlocked_at DESC
  `, [userId], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// ดูไดอารี่สาธารณะ
app.get('/api/diaries/public', (req, res) => {
  db.all(`
    SELECT d.*, u.username as author_name, o.username as owner_name
    FROM diaries d
    JOIN users u ON d.author_id = u.id
    JOIN users o ON d.current_owner_id = o.id
    WHERE d.is_public = 1
  `, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// API: อัปโหลดรูป
app.post('/api/upload-image', upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const imageUrl = `/uploads/${req.file.filename}`;
  res.json({ imageUrl });
});

// API: สร้างไดอารี่ใหม่
app.post('/api/create-diary', (req, res) => {
  const {
    userId,
    title,
    content,
    isPublic,
    priceType,
    fixedPrice,
    auctionStartPrice,
    auctionDurationHours,
    themeColor
  } = req.body;

  let auctionEndTime = null;
  if (priceType === 'auction' && auctionDurationHours) {
    const endTime = new Date();
    endTime.setHours(endTime.getHours() + parseInt(auctionDurationHours));
    auctionEndTime = endTime.toISOString();
  }

  db.run(`
    INSERT INTO diaries (
      title, content, author_id, is_public, price_type, fixed_price,
      auction_start_price, auction_end_time, current_owner_id, theme_color
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [
    title, content, userId, isPublic ? 1 : 0, priceType, fixedPrice || null,
    auctionStartPrice || null, auctionEndTime, userId, themeColor || '#ff9a9e'
  ], function (err) {
    if (err) return res.status(500).json({ error: err.message });

    // บันทึกประวัติ PUK (ไม่เปลี่ยน — แต่บันทึกว่าเริ่มเขียน)
    logPukChange(userId, 0, 'reward', `สร้างไดอารี่ "${title}"`);

    // ตรวจสอบ Achievement
    checkAchievements(userId);

    res.json({ diaryId: this.lastID, message: 'Diary created successfully!' });
  });
});

// API: นำไดอารี่มาขายต่อหรือประมูลต่อ
app.post('/api/resell', (req, res) => {
  const {
    ownerId,
    diaryId,
    priceType,
    fixedPrice,
    auctionStartPrice,
    auctionDurationHours
  } = req.body;

  db.get(`SELECT id FROM diaries WHERE id = ? AND current_owner_id = ?`, [diaryId, ownerId], async (err, row) => {
    if (err) return res.status(500).json({ error: 'Database error' });
    if (!row) return res.status(403).json({ error: 'You are not the owner of this diary' });

    let auctionEndTime = null;
    if (priceType === 'auction' && auctionDurationHours) {
      const endTime = new Date();
      endTime.setHours(endTime.getHours() + parseInt(auctionDurationHours));
      auctionEndTime = endTime.toISOString();
    }

    db.run(`
      UPDATE diaries 
      SET is_public = 1,
          price_type = ?,
          fixed_price = ?,
          auction_start_price = ?,
          auction_end_time = ?
      WHERE id = ?
    `, [
      priceType,
      priceType === 'fixed' ? fixedPrice : null,
      priceType === 'auction' ? auctionStartPrice : null,
      auctionEndTime,
      diaryId
    ], function(err) {
      if (err) return res.status(500).json({ error: 'Failed to update diary' });

      // ตรวจสอบ Achievement "พ่อค้าแม่ค้า"
      checkAchievements(ownerId);

      res.json({ success: true, message: 'Diary is now on sale!' });
    });
  });
});

// ========== ฟังก์ชันช่วยเหลือ ==========

// ฟังก์ชัน: บันทึกประวัติ PUK
function logPukChange(userId, changeAmount, type, description = "") {
  db.get(`SELECT puk FROM users WHERE id = ?`, [userId], (err, user) => {
    if (err || !user) return;
    const newBalance = user.puk;
    db.run(`
      INSERT INTO puk_history (user_id, puk_balance, change_amount, type, description)
      VALUES (?, ?, ?, ?, ?)
    `, [userId, newBalance, changeAmount, type, description]);
  });
}

// ฟังก์ชัน: ตรวจสอบ Achievement
async function checkAchievements(userId) {
  return new Promise((resolve, reject) => {
    db.get(`
      SELECT 
        (SELECT COUNT(*) FROM diaries WHERE author_id = ?) as write_count,
        (SELECT COUNT(*) FROM transactions WHERE to_user_id = ? AND type = 'buy') as buy_count,
        (SELECT COUNT(*) FROM transactions WHERE from_user_id = ? AND type = 'buy') as sell_count,
        (SELECT puk FROM users WHERE id = ?) as current_puk
    `, [userId, userId, userId, userId], async (err, stats) => {
      if (err) return reject(err);

      db.all(`SELECT * FROM achievements`, (err, allAchievements) => {
        if (err) return reject(err);

        for (let ach of allAchievements) {
          let unlocked = false;

          switch (ach.condition_type) {
            case 'write_count':
              unlocked = stats.write_count >= ach.condition_value;
              break;
            case 'buy_count':
              unlocked = stats.buy_count >= ach.condition_value;
              break;
            case 'first_sell':
              unlocked = stats.sell_count >= 1;
              break;
            case 'puk_earned':
              unlocked = stats.current_puk >= ach.condition_value;
              break;
          }

          if (unlocked) {
            db.run(`
              INSERT OR IGNORE INTO user_achievements (user_id, achievement_id)
              VALUES (?, (SELECT id FROM achievements WHERE name = ?))
            `, [userId, ach.name]);
          }
        }
        resolve();
      });
    });
  });
}

// ซื้อแบบทันที
app.post('/api/buy', (req, res) => {
  const { buyerId, diaryId } = req.body;

  db.serialize(() => {
    db.get(`
      SELECT d.fixed_price, d.current_owner_id, u.puk as buyer_puk
      FROM diaries d
      JOIN users u ON u.id = ?
      WHERE d.id = ? AND d.is_public = 1
    `, [buyerId, diaryId], async (err, row) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!row) return res.status(404).json({ error: 'Diary not found or not for sale' });

      if (row.buyer_puk < row.fixed_price) {
        return res.status(400).json({ error: 'Not enough PUK' });
      }

      const sellerId = row.current_owner_id;
      const price = row.fixed_price;

      // อัปเดต PUK
      db.run(`UPDATE users SET puk = puk - ? WHERE id = ?`, [price, buyerId]);
      db.run(`UPDATE users SET puk = puk + ? WHERE id = ?`, [price, sellerId]);

      // บันทึกประวัติ PUK
      logPukChange(buyerId, -price, 'spend', `ซื้อไดอารี่ ID ${diaryId}`);
      logPukChange(sellerId, price, 'earn', `ขายไดอารี่ ID ${diaryId}`);

      // เปลี่ยนเจ้าของ + ซ่อนจากสาธารณะ
      db.run(`UPDATE diaries SET current_owner_id = ?, is_public = 0 WHERE id = ?`, [buyerId, diaryId]);

      // บันทึกธุรกรรม
      const txHash = generateTxHash();
      db.run(`
        INSERT INTO transactions (diary_id, from_user_id, to_user_id, amount_puk, type, tx_hash)
        VALUES (?, ?, ?, ?, 'buy', ?)
      `, [diaryId, sellerId, buyerId, price, txHash]);

      // ตรวจสอบ Achievement
      checkAchievements(buyerId);
      checkAchievements(sellerId);

      res.json({ success: true, txHash });
    });
  });
});

// ตรวจสอบและปิดการประมูลอัตโนมัติ
setInterval(() => {
  const now = new Date().toISOString();
  db.all(`
    SELECT id, auction_start_price, current_owner_id
    FROM diaries
    WHERE price_type = 'auction' AND auction_end_time <= ? AND id NOT IN (
      SELECT diary_id FROM transactions WHERE type = 'auction'
    )
  `, [now], (err, auctions) => {
    if (err) return;
    auctions.forEach(auction => {
      const winnerId = 1; // Admin
      const sellerId = auction.current_owner_id;
      const price = auction.auction_start_price;

      db.serialize(() => {
        db.run(`UPDATE users SET puk = puk + ? WHERE id = ?`, [price, sellerId]);
        db.run(`UPDATE diaries SET current_owner_id = ?, is_public = 0 WHERE id = ?`, [winnerId, auction.id]);
        
        // บันทึกประวัติ PUK
        logPukChange(sellerId, price, 'auction', `ประมูลไดอารี่ ID ${auction.id}`);

        const txHash = generateTxHash();
        db.run(`
          INSERT INTO transactions (diary_id, from_user_id, to_user_id, amount_puk, type, tx_hash)
          VALUES (?, ?, ?, ?, 'auction', ?)
        `, [auction.id, sellerId, winnerId, price, txHash]);

        // ตรวจสอบ Achievement
        checkAchievements(sellerId);

        console.log(`[AUCTION CLOSED] Diary #${auction.id} sold to User #${winnerId} for ${price} PUK`);
      });
    });
  });
}, 30000);

// ดูประวัติธุรกรรมของไดอารี่
app.get('/api/diary/:id/transactions', (req, res) => {
  const { id } = req.params;
  db.all(`
    SELECT t.*, from_u.username as from_username, to_u.username as to_username
    FROM transactions t
    JOIN users from_u ON t.from_user_id = from_u.id
    JOIN users to_u ON t.to_user_id = to_u.id
    WHERE t.diary_id = ?
    ORDER BY t.timestamp ASC
  `, [id], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

app.listen(PORT, HOST, () => {
  console.log(`🌈 Colorful Diary Server running on http://${HOST}:${PORT}`);
  console.log(`🖼️ อัปโหลดรูปที่: POST http://${HOST}:${PORT}/api/upload-image`);
  console.log(`✍️ สร้างไดอารี่ที่: POST http://${HOST}:${PORT}/api/create-diary`);
});