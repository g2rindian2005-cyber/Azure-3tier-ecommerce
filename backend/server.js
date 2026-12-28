// AzureKart Backend API (Tier 2)
// Runs on the Backend VM, port 8080, no public IP.
// Data: Azure SQL Database (Tier 3) via Private Endpoint.
// The connection string comes from DB_CONNECTION_STRING (env file on the VM).
// Auth tokens are HMAC-signed with AUTH_SECRET, or a secret derived
// server-side from DB_CONNECTION_STRING when AUTH_SECRET is not set.
// Without DB_CONNECTION_STRING the API uses in-memory sample data so the
// code can be tested locally.

const http = require("http");
const crypto = require("crypto");
const { promisify } = require("util");

const scrypt = promisify(crypto.scrypt);
const PORT = process.env.PORT || 8080;
const CONNECTION_STRING = process.env.DB_CONNECTION_STRING || "";
const AUTH_SECRET =
  process.env.AUTH_SECRET ||
  (CONNECTION_STRING
    ? crypto.createHash("sha256").update("azurekart:" + CONNECTION_STRING).digest("hex")
    : crypto.randomBytes(32).toString("hex"));
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

let sql = null;
let pool = null;
let schemaReady = null;

const sampleProducts = [
  { id: 1, name: "Wireless Headphones", category: "Electronics", price: 2999, rating: 4.5, emoji: "🎧" },
  { id: 2, name: "Smart Watch", category: "Electronics", price: 4999, rating: 4.4, emoji: "⌚" },
  { id: 3, name: "Running Shoes", category: "Fashion", price: 3499, rating: 4.6, emoji: "👟" },
  { id: 4, name: "Cotton T-Shirt", category: "Fashion", price: 799, rating: 4.2, emoji: "👕" },
  { id: 5, name: "Steel Water Bottle", category: "Home", price: 599, rating: 4.7, emoji: "🍶" },
  { id: 6, name: "Desk Lamp", category: "Home", price: 1299, rating: 4.3, emoji: "💡" },
  { id: 7, name: "Bluetooth Speaker", category: "Electronics", price: 1999, rating: 4.5, emoji: "🔊" },
  { id: 8, name: "Yoga Mat", category: "Fitness", price: 999, rating: 4.6, emoji: "🧘" },
];

const DEMO_USERS = [
  { name: "Demo Customer", email: "demo@azurekart.in", password: "demo1234", role: "customer" },
  { name: "AzureKart Admin", email: "admin@azurekart.in", password: "admin123", role: "admin" },
];

const memory = {
  products: [...sampleProducts],
  orders: [],
  users: [],
  nextProductId: 9,
  nextOrderId: 1001,
  nextUserId: 1,
};

async function getPool() {
  if (!CONNECTION_STRING) return null;
  if (!sql) sql = require("mssql");
  if (!pool) pool = await sql.connect(CONNECTION_STRING);
  return pool;
}

// ---------- password hashing + tokens ----------
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await scrypt(password, salt, 64);
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

async function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const derived = await scrypt(password, parts[1], 64);
  const expected = Buffer.from(parts[2], "hex");
  return expected.length === derived.length && crypto.timingSafeEqual(expected, derived);
}

const b64url = (buf) => Buffer.from(buf).toString("base64url");

function signToken(user) {
  const payload = b64url(JSON.stringify({
    sub: user.id, email: user.email, role: user.role, exp: Date.now() + TOKEN_TTL_MS,
  }));
  const sig = crypto.createHmac("sha256", AUTH_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== "string") return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = crypto.createHmac("sha256", AUTH_SECRET).update(payload).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch { return null; }
}

function authUser(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const data = verifyToken(token);
  return data ? { id: data.sub, email: data.email, role: data.role } : null;
}

const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role });

// ---------- schema (users table + orders.user_id), auto-created ----------
async function ensureSchema(db) {
  if (!db) return;
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.request().query(`
        IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'users')
        CREATE TABLE users (
          id INT IDENTITY(1,1) PRIMARY KEY,
          name NVARCHAR(120) NOT NULL,
          email NVARCHAR(255) NOT NULL UNIQUE,
          password_hash NVARCHAR(255) NOT NULL,
          role NVARCHAR(20) NOT NULL DEFAULT 'customer',
          created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
        );
        IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('orders') AND name = 'user_id')
        ALTER TABLE orders ADD user_id INT NULL;
      `);
      for (const demo of DEMO_USERS) {
        const found = await db.request()
          .input("email", sql.NVarChar, demo.email)
          .query("SELECT id FROM users WHERE email = @email");
        if (!found.recordset.length) {
          await db.request()
            .input("name", sql.NVarChar, demo.name)
            .input("email", sql.NVarChar, demo.email)
            .input("hash", sql.NVarChar, await hashPassword(demo.password))
            .input("role", sql.NVarChar, demo.role)
            .query("INSERT INTO users (name, email, password_hash, role) VALUES (@name, @email, @hash, @role)");
        }
      }
    })().catch((err) => { schemaReady = null; throw err; });
  }
  return schemaReady;
}

async function seedMemoryUsers() {
  for (const demo of DEMO_USERS) {
    if (!memory.users.some((u) => u.email === demo.email)) {
      memory.users.push({
        id: memory.nextUserId++, name: demo.name, email: demo.email,
        password_hash: await hashPassword(demo.password), role: demo.role,
      });
    }
  }
}
if (!CONNECTION_STRING) seedMemoryUsers().catch(console.error);

// ---------- users ----------
async function findUserByEmail(email) {
  const db = await getPool();
  if (!db) return memory.users.find((u) => u.email === email) || null;
  await ensureSchema(db);
  const result = await db.request()
    .input("email", sql.NVarChar, email)
    .query("SELECT id, name, email, password_hash, role FROM users WHERE email = @email");
  return result.recordset[0] || null;
}

async function findUserById(id) {
  const db = await getPool();
  if (!db) return memory.users.find((u) => u.id === id) || null;
  await ensureSchema(db);
  const result = await db.request()
    .input("id", sql.Int, id)
    .query("SELECT id, name, email, password_hash, role FROM users WHERE id = @id");
  return result.recordset[0] || null;
}

async function createUser({ name, email, password }) {
  const hash = await hashPassword(password);
  const db = await getPool();
  if (!db) {
    const user = { id: memory.nextUserId++, name, email, password_hash: hash, role: "customer" };
    memory.users.push(user);
    return user;
  }
  await ensureSchema(db);
  const result = await db.request()
    .input("name", sql.NVarChar, name)
    .input("email", sql.NVarChar, email)
    .input("hash", sql.NVarChar, hash)
    .query(`INSERT INTO users (name, email, password_hash, role)
            OUTPUT INSERTED.id, INSERTED.name, INSERTED.email, INSERTED.role
            VALUES (@name, @email, @hash, 'customer')`);
  return result.recordset[0];
}

// ---------- products / orders ----------
async function listProducts() {
  const db = await getPool();
  if (!db) return memory.products;
  const result = await db.request().query(
    "SELECT id, name, category, price, rating, emoji FROM products ORDER BY id"
  );
  return result.recordset;
}

async function addProduct(product) {
  const db = await getPool();
  if (!db) {
    const created = { id: memory.nextProductId++, rating: 4.0, emoji: "📦", ...product };
    memory.products.push(created);
    return created;
  }
  const result = await db.request()
    .input("name", sql.NVarChar, product.name)
    .input("category", sql.NVarChar, product.category)
    .input("price", sql.Decimal(10, 2), product.price)
    .query(`INSERT INTO products (name, category, price)
            OUTPUT INSERTED.id, INSERTED.name, INSERTED.category, INSERTED.price, INSERTED.rating, INSERTED.emoji
            VALUES (@name, @category, @price)`);
  return result.recordset[0];
}

async function deleteProduct(id) {
  const db = await getPool();
  if (!db) { memory.products = memory.products.filter((p) => p.id !== id); return; }
  await db.request().input("id", sql.Int, id).query("DELETE FROM products WHERE id = @id");
}

function orderTotals(order) {
  const subtotal = order.items.reduce((sum, i) => sum + Number(i.price) * Number(i.qty), 0);
  const discount = String(order.coupon || "").toUpperCase() === "AZURE10"
    ? Math.round(subtotal * 0.10) : 0;
  const delivery = subtotal - discount >= 999 ? 0 : 49;
  return { subtotal, discount, delivery, total: subtotal - discount + delivery };
}

async function createOrder(order, user) {
  const { subtotal, discount, delivery, total } = orderTotals(order);
  const db = await getPool();
  if (!db) {
    const created = {
      id: `AZ-2026-${memory.nextOrderId++}`,
      customer: order.customer, items: order.items,
      subtotal, discount, delivery, total,
      status: "Placed", createdAt: new Date().toISOString(),
      userId: user ? user.id : null,
    };
    memory.orders.unshift(created);
    return created;
  }
  await ensureSchema(db);
  const tx = new sql.Transaction(db);
  await tx.begin();
  try {
    const orderResult = await new sql.Request(tx)
      .input("customer", sql.NVarChar, order.customer)
      .input("total", sql.Decimal(10, 2), total)
      .input("userId", sql.Int, user ? user.id : null)
      .query(`INSERT INTO orders (customer, total, user_id)
              OUTPUT INSERTED.id, INSERTED.status, INSERTED.created_at
              VALUES (@customer, @total, @userId)`);
    const row = orderResult.recordset[0];
    for (const item of order.items) {
      await new sql.Request(tx)
        .input("orderId", sql.Int, row.id)
        .input("productName", sql.NVarChar, item.name)
        .input("price", sql.Decimal(10, 2), item.price)
        .input("qty", sql.Int, item.qty)
        .query(`INSERT INTO order_items (order_id, product_name, price, qty)
                VALUES (@orderId, @productName, @price, @qty)`);
    }
    await tx.commit();
    return {
      id: `AZ-2026-${row.id}`, customer: order.customer, items: order.items,
      subtotal, discount, delivery, total,
      status: row.status, createdAt: row.created_at, userId: user ? user.id : null,
    };
  } catch (err) { await tx.rollback(); throw err; }
}

async function listOrders(user) {
  if (!user) return []; // guests cannot list orders
  const db = await getPool();
  if (!db) {
    return user.role === "admin"
      ? memory.orders
      : memory.orders.filter((o) => o.userId === user.id);
  }
  await ensureSchema(db);
  const request = db.request();
  let where = "";
  if (user.role !== "admin") {
    request.input("userId", sql.Int, user.id);
    where = "WHERE user_id = @userId";
  }
  const result = await request.query(
    `SELECT id, customer, total, status, created_at, user_id FROM orders ${where} ORDER BY id DESC`
  );
  return result.recordset.map((row) => ({
    id: `AZ-2026-${row.id}`, customer: row.customer, total: row.total,
    status: row.status, createdAt: row.created_at, userId: row.user_id,
  }));
}

// ---------- http ----------
function sendJson(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
    });
  });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const path = url.pathname;
  if (req.method === "OPTIONS") return sendJson(res, 204, {});

  try {
    if (path === "/health") {
      return sendJson(res, 200, {
        status: "ok", tier: "backend",
        database: CONNECTION_STRING ? "azure-sql" : "in-memory-sample",
      });
    }

    // ----- auth -----
    if (path === "/api/auth/register" && req.method === "POST") {
      const body = await readBody(req);
      const name = String(body.name || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (name.length < 2) return sendJson(res, 400, { error: "Please enter your full name." });
      if (!EMAIL_RE.test(email)) return sendJson(res, 400, { error: "Please enter a valid email address." });
      if (password.length < 6) return sendJson(res, 400, { error: "Password must be at least 6 characters." });
      if (await findUserByEmail(email)) {
        return sendJson(res, 409, { error: "An account with this email already exists. Please login." });
      }
      const user = await createUser({ name, email, password });
      return sendJson(res, 201, { token: signToken(user), user: publicUser(user) });
    }

    if (path === "/api/auth/login" && req.method === "POST") {
      const body = await readBody(req);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!EMAIL_RE.test(email) || !password) {
        return sendJson(res, 400, { error: "Please enter your email and password." });
      }
      const user = await findUserByEmail(email);
      if (!user || !(await verifyPassword(password, user.password_hash))) {
        return sendJson(res, 401, { error: "Invalid email or password." });
      }
      return sendJson(res, 200, { token: signToken(user), user: publicUser(user) });
    }

    if (path === "/api/auth/me" && req.method === "GET") {
      const auth = authUser(req);
      if (!auth) return sendJson(res, 401, { error: "Please login to continue." });
      const user = await findUserById(auth.id);
      if (!user) return sendJson(res, 401, { error: "Session expired. Please login again." });
      return sendJson(res, 200, { user: publicUser(user) });
    }

    // ----- products -----
    if (path === "/api/products" && req.method === "GET") {
      return sendJson(res, 200, await listProducts());
    }
    if (path === "/api/products" && req.method === "POST") {
      const auth = authUser(req);
      if (!auth) return sendJson(res, 401, { error: "Please login as admin to add products." });
      if (auth.role !== "admin") return sendJson(res, 403, { error: "Only admin can add products." });
      const body = await readBody(req);
      if (!body.name || !body.category || !(Number(body.price) > 0)) {
        return sendJson(res, 400, { error: "name, category and a valid price are required" });
      }
      const created = await addProduct({
        name: String(body.name), category: String(body.category), price: Number(body.price),
      });
      return sendJson(res, 201, created);
    }
    const deleteMatch = path.match(/^\/api\/products\/(\d+)$/);
    if (deleteMatch && req.method === "DELETE") {
      const auth = authUser(req);
      if (!auth) return sendJson(res, 401, { error: "Please login as admin to delete products." });
      if (auth.role !== "admin") return sendJson(res, 403, { error: "Only admin can delete products." });
      await deleteProduct(Number(deleteMatch[1]));
      return sendJson(res, 200, { deleted: Number(deleteMatch[1]) });
    }

    // ----- orders -----
    if (path === "/api/orders" && req.method === "GET") {
      return sendJson(res, 200, await listOrders(authUser(req)));
    }
    if (path === "/api/orders" && req.method === "POST") {
      const body = await readBody(req);
      if (!body.customer || !Array.isArray(body.items) || body.items.length === 0) {
        return sendJson(res, 400, { error: "customer and at least one item are required" });
      }
      const items = body.items.map((i) => ({
        name: String(i.name || "Item"), price: Number(i.price) || 0, qty: Math.max(1, Number(i.qty) || 1),
      }));
      const created = await createOrder({ ...body, items }, authUser(req));
      return sendJson(res, 201, created);
    }

    return sendJson(res, 404, { error: "not found" });
  } catch (err) {
    console.error(err);
    return sendJson(res, 500, { error: "server error" });
  }
});

server.listen(PORT, () => {
  console.log(`AzureKart backend listening on port ${PORT}`);
  console.log(CONNECTION_STRING
    ? "Database: Azure SQL (Private Endpoint)"
    : "Database: in-memory sample data (set DB_CONNECTION_STRING for Azure SQL)");
  // Best-effort: create users table + seed demo accounts early.
  if (CONNECTION_STRING) {
    getPool().then(ensureSchema).catch((err) =>
      console.error("Schema setup will retry on first request:", err.message));
  }
});
