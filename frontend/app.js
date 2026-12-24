// AzureKart Frontend (Tier 1)
// Served by Nginx on the Frontend VM Scale Set.
// API calls go to /api/... which Nginx reverse-proxies to the Internal
// Load Balancer in front of the Backend VM Scale Set (see nginx-azurekart.conf).

const state = { products: [], cart: new Map(), orders: [] };

const $ = (id) => document.getElementById(id);
const rupees = (n) => "₹" + Number(n).toLocaleString("en-IN");

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!res.ok) throw new Error(`API ${path} failed: ${res.status}`);
  return res.json();
}

async function loadProducts() {
  state.products = await api("/api/products");
  const categories = [...new Set(state.products.map((p) => p.category))];
  $("category").innerHTML =
    '<option value="">All categories</option>' +
    categories.map((c) => `<option>${c}</option>`).join("");
  renderProducts();
  renderAdmin();
}

function renderProducts() {
  const query = $("search").value.toLowerCase();
  const category = $("category").value;
  const visible = state.products.filter(
    (p) =>
      (!category || p.category === category) &&
      p.name.toLowerCase().includes(query)
  );
  $("products").innerHTML = visible.length
    ? visible
        .map(
          (p) => `
      <div class="product">
        <div class="emoji">${p.emoji || "📦"}</div>
        <h3>${p.name}</h3>
        <div class="meta">${p.category} · ⭐ ${p.rating}</div>
        <div class="price">${rupees(p.price)}</div>
        <button onclick="addToCart(${p.id})">Add to Cart</button>
      </div>`
        )
        .join("")
    : "<p>No products found.</p>";
}

function addToCart(id) {
  const product = state.products.find((p) => p.id === id);
  const item = state.cart.get(id) || { ...product, qty: 0 };
  item.qty += 1;
  state.cart.set(id, item);
  renderCart();
}

function changeQty(id, delta) {
  const item = state.cart.get(id);
  if (!item) return;
  item.qty += delta;
  if (item.qty <= 0) state.cart.delete(id);
  renderCart();
}

function renderCart() {
  const items = [...state.cart.values()];
  $("cartCount").textContent = items.reduce((sum, i) => sum + i.qty, 0);
  $("cartItems").innerHTML = items.length
    ? items
        .map(
          (i) => `
      <div class="cart-item">
        <span>${i.emoji || "📦"} ${i.name}<br><small>${rupees(i.price)} × ${i.qty}</small></span>
        <span>
          <button onclick="changeQty(${i.id}, -1)">−</button>
          <button onclick="changeQty(${i.id}, 1)">+</button>
        </span>
      </div>`
        )
        .join("")
    : "<p>Your cart is empty.</p>";
  $("cartTotal").textContent = rupees(
    items.reduce((sum, i) => sum + i.price * i.qty, 0)
  );
}

async function loadOrders() {
  state.orders = await api("/api/orders");
  $("ordersList").innerHTML = state.orders.length
    ? state.orders
        .map(
          (o) => `
      <div class="order">
        <strong>Order ${o.id}</strong> · ${o.status}<br>
        Customer: ${o.customer} · Total: ${rupees(o.total)}
      </div>`
        )
        .join("")
    : "<p>No orders yet.</p>";
  renderAdmin();
}

function renderAdmin() {
  $("statProducts").textContent = state.products.length;
  $("statOrders").textContent = state.orders.length;
  $("statRevenue").textContent = rupees(
    state.orders.reduce((sum, o) => sum + Number(o.total), 0)
  );
  $("adminProducts").innerHTML = state.products
    .map(
      (p) => `
    <div class="admin-row">
      <span>${p.emoji || "📦"} ${p.name} — ${rupees(p.price)}</span>
      <button onclick="deleteProduct(${p.id})">Delete</button>
    </div>`
    )
    .join("");
}

async function deleteProduct(id) {
  await api(`/api/products/${id}`, { method: "DELETE" });
  state.cart.delete(id);
  await loadProducts();
  renderCart();
}

document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    ["shop", "orders", "admin"].forEach((view) => {
      $("view-" + view).hidden = view !== btn.dataset.view;
    });
    if (btn.dataset.view === "orders" || btn.dataset.view === "admin") {
      await loadOrders();
    }
  });
});

$("search").addEventListener("input", renderProducts);
$("category").addEventListener("change", renderProducts);
$("cartBtn").addEventListener("click", () => ($("cartDrawer").hidden = false));
$("closeCart").addEventListener("click", () => ($("cartDrawer").hidden = true));

$("checkoutForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const items = [...state.cart.values()].map((i) => ({
    name: i.name,
    price: i.price,
    qty: i.qty,
  }));
  if (!items.length) {
    $("orderMessage").textContent = "Your cart is empty.";
    return;
  }
  const customer = new FormData(event.target).get("customer");
  try {
    const order = await api("/api/orders", {
      method: "POST",
      body: JSON.stringify({ customer, items }),
    });
    state.cart.clear();
    renderCart();
    $("orderMessage").textContent = `✅ Order placed! Order ID: ${order.id}`;
    await loadOrders();
  } catch {
    $("orderMessage").textContent = "Order failed. Please try again.";
  }
});

$("addProductForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  await api("/api/products", {
    method: "POST",
    body: JSON.stringify({
      name: form.get("name"),
      category: form.get("category"),
      price: Number(form.get("price")),
    }),
  });
  event.target.reset();
  await loadProducts();
});

(async () => {
  try {
    const health = await api("/health");
    $("apiStatus").textContent = `✅ Backend connected (${health.database})`;
    await loadProducts();
    await loadOrders();
  } catch {
    $("apiStatus").textContent =
      "⚠️ Backend not reachable yet. Check the Internal Load Balancer and backend VMSS.";
  }
  renderCart();
})();
