// AzureKart Backend API (Tier 2)
// Runs on the Backend VM Scale Set, port 8080, no public IP.
// Data: Azure SQL Database (Tier 3) via Private Endpoint.
// The connection string comes from the DB_CONNECTION_STRING environment
// variable. On Azure it is read from Key Vault by the VM's Managed Identity
// at startup and exported before Node starts — never hardcode it here.
// Without DB_CONNECTION_STRING the API uses in-memory sample data so the
// code can be tested locally.

const http = require("http");

const PORT = process.env.PORT || 8080;
const CONNECTION_STRING = process.env.DB_CONNECTION_STRING || "";

let sql = null;
let pool = null;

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

const memory = {
  products: [...sampleProducts],
  orders: [],
  nextProductId: 9,
  nextOrderId: 1001,
};

async function getPool() {
  if (!CONNECTION_STRING) return null;
  if (!sql) sql = require("mssql");
  if (!pool) pool = await sql.connect(CONNECTION_STRING);
  return pool;
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
  });
}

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
  const result = await db
    .request()
    .input("name", sql.NVarChar, product.name)
    .input("category", sql.NVarChar, product.category)
    .input("price", sql.Decimal(10, 2), product.price)
    .query(
      "INSERT INTO products (name, category, price) OUTPUT INSERTED.id, INSERTED.name, INSERTED.category, INSERTED.price, INSERTED.rating, INSERTED.emoji VALUES (@name, @category, @price)"
    );
  return result.recordset[0];
}

async function deleteProduct(id) {
  const db = await getPool();
  if (!db) {
    memory.products = memory.products.filter((p) => p.id !== id);
    return;
  }
  await db.request().input("id", sql.Int, id).query("DELETE FROM products WHERE id = @id");
}

async function createOrder(order) {
  const total = order.items.reduce((sum, item) => sum + item.price * item.qty, 0);
  const db = await getPool();
  if (!db) {
    const created = {
      id: `AZ-2026-${memory.nextOrderId++}`,
      customer: order.customer,
      items: order.items,
      total,
      status: "Placed",
      createdAt: new Date().toISOString(),
    };
    memory.orders.unshift(created);
    return created;
  }
  const tx = new sql.Transaction(db);
  await tx.begin();
  try {
    const orderResult = await new sql.Request(tx)
      .input("customer", sql.NVarChar, order.customer)
      .input("total", sql.Decimal(10, 2), total)
      .query(
        "INSERT INTO orders (customer, total) OUTPUT INSERTED.id, INSERTED.status, INSERTED.created_at VALUES (@customer, @total)"
      );
    const row = orderResult.recordset[0];
    for (const item of order.items) {
      await new sql.Request(tx)
        .input("orderId", sql.Int, row.id)
        .input("productName", sql.NVarChar, item.name)
        .input("price", sql.Decimal(10, 2), item.price)
        .input("qty", sql.Int, item.qty)
        .query(
          "INSERT INTO order_items (order_id, product_name, price, qty) VALUES (@orderId, @productName, @price, @qty)"
        );
    }
    await tx.commit();
    return {
      id: `AZ-2026-${row.id}`,
      customer: order.customer,
      items: order.items,
      total,
      status: row.status,
      createdAt: row.created_at,
    };
  } catch (err) {
    await tx.rollback();
    throw err;
  }
}

async function listOrders() {
  const db = await getPool();
  if (!db) return memory.orders;
  const result = await db.request().query(
    "SELECT id, customer, total, status, created_at FROM orders ORDER BY id DESC"
  );
  return result.recordset.map((row) => ({
    id: `AZ-2026-${row.id}`,
    customer: row.customer,
    total: row.total,
    status: row.status,
    createdAt: row.created_at,
  }));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const path = url.pathname;

  if (req.method === "OPTIONS") return sendJson(res, 204, {});

  try {
    if (path === "/health") {
      return sendJson(res, 200, {
        status: "ok",
        tier: "backend",
        database: CONNECTION_STRING ? "azure-sql" : "in-memory-sample",
      });
    }
    if (path === "/api/products" && req.method === "GET") {
      return sendJson(res, 200, await listProducts());
    }
    if (path === "/api/products" && req.method === "POST") {
      const body = await readBody(req);
      if (!body.name || !body.category || !(Number(body.price) > 0)) {
        return sendJson(res, 400, { error: "name, category and a valid price are required" });
      }
      const created = await addProduct({
        name: String(body.name),
        category: String(body.category),
        price: Number(body.price),
      });
      return sendJson(res, 201, created);
    }
    const deleteMatch = path.match(/^\/api\/products\/(\d+)$/);
    if (deleteMatch && req.method === "DELETE") {
      await deleteProduct(Number(deleteMatch[1]));
      return sendJson(res, 200, { deleted: Number(deleteMatch[1]) });
    }
    if (path === "/api/orders" && req.method === "GET") {
      return sendJson(res, 200, await listOrders());
    }
    if (path === "/api/orders" && req.method === "POST") {
      const body = await readBody(req);
      if (!body.customer || !Array.isArray(body.items) || body.items.length === 0) {
        return sendJson(res, 400, { error: "customer and at least one item are required" });
      }
      const created = await createOrder(body);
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
  console.log(
    CONNECTION_STRING
      ? "Database: Azure SQL (Private Endpoint)"
      : "Database: in-memory sample data (set DB_CONNECTION_STRING for Azure SQL)"
  );
});
