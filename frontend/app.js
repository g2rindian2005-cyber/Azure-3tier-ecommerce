// AzureKart Frontend (Tier 1) — served by Nginx on the Frontend VM.
// API calls go to /api/... which Nginx reverse-proxies via the Internal
// Load Balancer to the Backend VM. Login session lives in localStorage.

const state = {
  products: [], cart: new Map(), orders: [],
  user: null, token: localStorage.getItem("azurekart_token") || "",
  wishlist: new Set(JSON.parse(localStorage.getItem("azurekart_wishlist") || "[]")),
  wishlistOnly: false, coupon: "",
};

const $ = (id) => document.getElementById(id);
const rupees = (n) => "₹" + Number(n).toLocaleString("en-IN");
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* Real product photos, mapped by product name (case-insensitive).
   Unknown/admin-added products fall back to a category photo, then emoji. */
const PRODUCT_IMAGES = {
  "wireless headphones": "https://kirstyleecircus.com.au/images/headphones.jpg",
  "smart watch": "https://monoscram.com/wp-content/uploads/2024/01/brandon-romanchuk-4RmyqApaLjw-unsplash.jpg",
  "running shoes": "https://cdn.prod.website-files.com/65a6294a580c5ed45b48f81a/65eeff68809007162783fd79_1093-p-1080.webp",
  "cotton t-shirt": "https://shutterandlens.in/wp-content/uploads/2025/07/12-2.jpg",
  "steel water bottle": "https://www.doubtcomm.in/assets/waterbottle.png",
  "desk lamp": "https://pngimg.com/uploads/lamp/lamp_PNG108698.png",
  "bluetooth speaker": "https://assets.dc-onesource.com/5/5/552d2c315963f24bd3cc785c07360d6b.jpg",
  "yoga mat": "https://cdn.prod.website-files.com/636e2d3ecb67ad0d21d33190/638237ed73b91e49cb781f5b_physical-main.webp",
};
const CATEGORY_IMAGES = {
  electronics: PRODUCT_IMAGES["bluetooth speaker"],
  fashion: PRODUCT_IMAGES["cotton t-shirt"],
  home: PRODUCT_IMAGES["desk lamp"],
  fitness: PRODUCT_IMAGES["yoga mat"],
  sports: PRODUCT_IMAGES["running shoes"],
};
function productImage(p) {
  const name = String(p.name || "").trim().toLowerCase();
  if (PRODUCT_IMAGES[name]) return PRODUCT_IMAGES[name];
  for (const [key, url] of Object.entries(PRODUCT_IMAGES)) {
    if (name.includes(key) || key.includes(name)) return url;
  }
  return CATEGORY_IMAGES[String(p.category || "").trim().toLowerCase()] || "";
}
function productMedia(p, cls) {
  const url = productImage(p);
  const emoji = esc(p.emoji || "📦");
  if (!url) return `<div class="${cls}"><span class="media-emoji">${emoji}</span></div>`;
  return `<div class="${cls}"><span class="media-emoji">${emoji}</span>` +
    `<img src="${esc(url)}" alt="${esc(p.name)}" loading="lazy" ` +
    `onerror="this.remove()" onload="this.classList.add('loaded')"></div>`;
}

async function api(path, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (state.token) headers.Authorization = "Bearer " + state.token;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function toast(text) {
  const el = $("toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.hidden = true), 2600);
}

/* ---------------- auth ---------------- */
function setSession(token, user) {
  state.token = token; state.user = user;
  localStorage.setItem("azurekart_token", token);
  localStorage.removeItem("azurekart_guest");
  $("authOverlay").hidden = true;
  renderAccount();
  prefillCheckout();
  loadOrders().catch(() => {});
  toast(`Welcome, ${user.name.split(" ")[0]}! 👋`);
}

function clearSession(showLogin) {
  state.token = ""; state.user = null; state.orders = [];
  localStorage.removeItem("azurekart_token");
  renderAccount(); renderOrders(); renderAdmin();
  if (showLogin) $("authOverlay").hidden = false;
}

function renderAccount() {
  const area = $("accountArea");
  $("adminNav").hidden = !(state.user && state.user.role === "admin");
  if (state.user) {
    const initial = esc(state.user.name.trim().charAt(0).toUpperCase() || "U");
    area.innerHTML = `
      <span class="avatar">${initial}</span>
      <span class="account-name">${esc(state.user.name)}</span>
      <button id="logoutBtn" type="button">Logout</button>`;
    $("logoutBtn").addEventListener("click", () => {
      clearSession(true);
      toast("Logged out. See you again!");
    });
    $("heroTitle").textContent = `Welcome back, ${state.user.name.split(" ")[0]}!`;
  } else {
    area.innerHTML = `<button id="loginBtn" type="button" class="primary">Login</button>`;
    $("loginBtn").addEventListener("click", () => ($("authOverlay").hidden = false));
    $("heroTitle").textContent = "AzureKart";
  }
}

function prefillCheckout() {
  if (!state.user) return;
  const form = $("checkoutForm");
  form.customer.value = state.user.name;
  form.email.value = state.user.email;
}

function authTab(register) {
  $("tabLogin").classList.toggle("active", !register);
  $("tabRegister").classList.toggle("active", register);
  $("loginForm").hidden = register;
  $("registerForm").hidden = !register;
  $("authError").textContent = "";
}
$("tabLogin").addEventListener("click", () => authTab(false));
$("tabRegister").addEventListener("click", () => authTab(true));

document.querySelectorAll("[data-pw-toggle]").forEach((btn) =>
  btn.addEventListener("click", () => {
    const input = btn.parentElement.querySelector("input");
    input.type = input.type === "password" ? "text" : "password";
    btn.textContent = input.type === "password" ? "👁" : "🙈";
  })
);

$("regPassword").addEventListener("input", (e) => {
  const v = e.target.value;
  let score = 0;
  if (v.length >= 6) score++;
  if (v.length >= 10) score++;
  if (/[A-Z]/.test(v) && /[a-z]/.test(v)) score++;
  if (/\d/.test(v)) score++;
  if (/[^A-Za-z0-9]/.test(v)) score++;
  const labels = ["Too weak", "Weak", "Okay", "Good", "Strong", "Excellent"];
  const colors = ["#ff5c7a", "#ff5c7a", "#ffb900", "#ffb900", "#22c55e", "#00c2ff"];
  $("strengthBar").style.width = (score / 5) * 100 + "%";
  $("strengthBar").style.background = colors[score];
  $("strengthText").textContent = v ? "Password strength: " + labels[score] : "";
});

async function doLogin(email, password) {
  const data = await api("/api/auth/login", {
    method: "POST", body: JSON.stringify({ email, password }),
  });
  setSession(data.token, data.user);
}

$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try { await doLogin(f.get("email"), f.get("password")); }
  catch (err) { $("authError").textContent = err.message; }
});

$("registerForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    const data = await api("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ name: f.get("name"), email: f.get("email"), password: f.get("password") }),
    });
    setSession(data.token, data.user);
  } catch (err) { $("authError").textContent = err.message; }
});

$("demoCustomer").addEventListener("click", () =>
  doLogin("demo@azurekart.in", "demo1234").catch((err) => ($("authError").textContent = err.message)));
$("demoAdmin").addEventListener("click", () =>
  doLogin("admin@azurekart.in", "admin123").catch((err) => ($("authError").textContent = err.message)));
$("guestBtn").addEventListener("click", () => {
  localStorage.setItem("azurekart_guest", "1");
  $("authOverlay").hidden = true;
  toast("Browsing as guest. Login anytime to see your orders.");
});

/* ---------------- products ---------------- */
function skeletons() {
  $("products").innerHTML = Array.from({ length: 8 }, () => '<div class="skeleton"></div>').join("");
}

async function loadProducts() {
  skeletons();
  state.products = await api("/api/products");
  const categories = [...new Set(state.products.map((p) => p.category))];
  $("category").innerHTML = '<option value="">All categories</option>' +
    categories.map((c) => `<option>${esc(c)}</option>`).join("");
  $("searchSuggestions").innerHTML =
    state.products.map((p) => `<option value="${esc(p.name)}">`).join("");
  renderProducts();
  renderAdmin();
}

function renderProducts() {
  const query = $("search").value.toLowerCase();
  const category = $("category").value;
  const sort = $("sort").value;
  let visible = state.products.filter((p) =>
    (!category || p.category === category) &&
    (!state.wishlistOnly || state.wishlist.has(p.id)) &&
    p.name.toLowerCase().includes(query));
  if (sort === "low") visible = [...visible].sort((a, b) => a.price - b.price);
  if (sort === "high") visible = [...visible].sort((a, b) => b.price - a.price);
  if (sort === "rating") visible = [...visible].sort((a, b) => b.rating - a.rating);

  $("products").innerHTML = visible.length ? visible.map((p, i) => {
    const mrp = Math.round(p.price * 1.4);
    const off = Math.round((1 - p.price / mrp) * 100);
    const wished = state.wishlist.has(p.id);
    return `
    <article class="product" style="animation-delay:${i * 60}ms" onclick="openQuickView(${p.id})">
      <button class="heart ${wished ? "on" : ""}" aria-label="Wishlist"
        onclick="event.stopPropagation(); toggleWishlist(${p.id})">${wished ? "❤️" : "🤍"}</button>
      ${productMedia(p, "product-media")}
      <h3>${esc(p.name)}</h3>
      <div class="meta">${esc(p.category)} · ⭐ ${esc(p.rating)}</div>
      <div class="price">${rupees(p.price)}</div>
      <div class="mrp">${rupees(mrp)} <span class="off">${off}% off</span></div>
      <button class="add-btn primary" onclick="event.stopPropagation(); addToCart(${p.id}, this)">Add to Cart</button>
    </article>`;
  }).join("") : `<p>${state.wishlistOnly ? "Your wishlist is empty. Tap 🤍 on any product." : "No products found."}</p>`;
  $("wishlistCount").textContent = state.wishlist.size;
}

function toggleWishlist(id) {
  state.wishlist.has(id) ? state.wishlist.delete(id) : state.wishlist.add(id);
  localStorage.setItem("azurekart_wishlist", JSON.stringify([...state.wishlist]));
  renderProducts();
  toast(state.wishlist.has(id) ? "Added to wishlist ❤️" : "Removed from wishlist");
}

$("wishlistBtn").addEventListener("click", () => {
  state.wishlistOnly = !state.wishlistOnly;
  $("wishlistBtn").classList.toggle("active", state.wishlistOnly);
  switchView("shop");
  renderProducts();
});

/* ---------------- quick view ---------------- */
let quickViewId = null;
function openQuickView(id) {
  const p = state.products.find((x) => x.id === id);
  if (!p) return;
  quickViewId = id;
  const mrp = Math.round(p.price * 1.4);
  $("quickViewBody").innerHTML = `
    ${productMedia(p, "qv-media")}
    <h3 style="text-align:center">${esc(p.name)}</h3>
    <p class="meta" style="text-align:center">${esc(p.category)} · ⭐ ${esc(p.rating)} · In stock</p>
    <p class="price" style="text-align:center">${rupees(p.price)}
      <span class="mrp">${rupees(mrp)}</span> <span class="off">${Math.round((1 - p.price / mrp) * 100)}% off</span></p>
    <div class="qv-grid">
      <label>Quantity
        <span class="qty-controls">
          <button type="button" onclick="qvQty(-1)">−</button>
          <strong id="qvQtyValue">1</strong>
          <button type="button" onclick="qvQty(1)">+</button>
        </span>
      </label>
      <div>
        <div class="pin-row">
          <input id="pinInput" inputmode="numeric" maxlength="6" placeholder="Enter PIN code">
          <button type="button" onclick="checkPin()">Check</button>
        </div>
        <p id="pinMessage" class="message"></p>
      </div>
      <button class="primary" onclick="buyNow()">⚡ Buy Now</button>
      <button onclick="addToCart(${p.id}, this); closeQuickView()">Add to Cart</button>
    </div>`;
  $("quickView").hidden = false;
}
function closeQuickView() { $("quickView").hidden = true; }
$("closeQuickView").addEventListener("click", closeQuickView);
$("quickView").addEventListener("click", (e) => { if (e.target === e.currentTarget) closeQuickView(); });
function qvQty(delta) {
  const el = $("qvQtyValue");
  el.textContent = Math.max(1, Number(el.textContent) + delta);
}
function checkPin() {
  const pin = $("pinInput").value.trim();
  if (!/^\d{6}$/.test(pin)) { $("pinMessage").textContent = "Please enter a valid 6-digit PIN code."; return; }
  const date = new Date(Date.now() + 3 * 86400000)
    .toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
  $("pinMessage").textContent = `✅ Delivery available to ${pin} by ${date}. Free above ₹999.`;
}
function buyNow() {
  const qty = Number($("qvQtyValue").textContent) || 1;
  addToCart(quickViewId, null, qty);
  closeQuickView();
  openCart();
}

/* ---------------- cart ---------------- */
function addToCart(id, btn, qty = 1) {
  const product = state.products.find((p) => p.id === id);
  if (!product) return;
  const item = state.cart.get(id) || { ...product, qty: 0 };
  item.qty += qty;
  state.cart.set(id, item);
  renderCart();
  flyToCart(product.emoji || "📦", btn);
  toast(`${product.name} added to cart 🛒`);
}

function flyToCart(emoji, fromEl) {
  const cartBtn = $("cartBtn");
  cartBtn.classList.remove("bounce");
  void cartBtn.offsetWidth;
  cartBtn.classList.add("bounce");
  if (!fromEl) return;
  const from = fromEl.getBoundingClientRect();
  const to = cartBtn.getBoundingClientRect();
  const dot = document.createElement("div");
  dot.className = "fly-dot";
  dot.textContent = emoji;
  dot.style.left = from.left + from.width / 2 + "px";
  dot.style.top = from.top + "px";
  document.body.appendChild(dot);
  requestAnimationFrame(() => {
    dot.style.left = to.left + to.width / 2 + "px";
    dot.style.top = to.top + "px";
    dot.style.transform = "scale(.25)";
    dot.style.opacity = ".35";
  });
  setTimeout(() => dot.remove(), 800);
}

function changeQty(id, delta) {
  const item = state.cart.get(id);
  if (!item) return;
  item.qty += delta;
  if (item.qty <= 0) state.cart.delete(id);
  renderCart();
}

function cartTotals() {
  const items = [...state.cart.values()];
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  const discount = state.coupon === "AZURE10" ? Math.round(subtotal * 0.10) : 0;
  const delivery = items.length && subtotal - discount < 999 ? 49 : 0;
  return { items, subtotal, discount, delivery, total: subtotal - discount + delivery };
}

function renderCart() {
  const { items, subtotal, discount, delivery, total } = cartTotals();
  $("cartCount").textContent = items.reduce((s, i) => s + i.qty, 0);
  $("cartItems").innerHTML = items.length ? items.map((i) => `
    <div class="cart-item">
      <span class="cart-item-main">${productMedia(i, "cart-thumb")}<span>${esc(i.name)}<br><small>${rupees(i.price)} × ${i.qty} = ${rupees(i.price * i.qty)}</small></span></span>
      <span class="qty-controls">
        <button onclick="changeQty(${i.id}, -1)">−</button><strong>${i.qty}</strong>
        <button onclick="changeQty(${i.id}, 1)">+</button>
      </span>
    </div>`).join("") : "<p>Your cart is empty.</p>";
  const remaining = Math.max(0, 999 - (subtotal - discount));
  $("freeDeliveryText").textContent = remaining
    ? `Add ${rupees(remaining)} more for FREE delivery 🚚`
    : "🎉 You unlocked FREE delivery!";
  $("freeDeliveryBar").style.width = Math.min(100, ((subtotal - discount) / 999) * 100) + "%";
  $("billSubtotal").textContent = rupees(subtotal);
  $("billDiscountRow").hidden = !discount;
  $("billDiscount").textContent = "−" + rupees(discount);
  $("billDelivery").textContent = delivery ? rupees(delivery) : "FREE";
  $("cartTotal").textContent = rupees(total);
}

$("applyCoupon").addEventListener("click", () => {
  const code = $("couponInput").value.trim().toUpperCase();
  if (code === "AZURE10") {
    state.coupon = code;
    $("couponMessage").textContent = "✅ AZURE10 applied — 10% off!";
  } else {
    state.coupon = "";
    $("couponMessage").textContent = "This coupon is not valid.";
  }
  renderCart();
});

function openCart() { $("cartDrawer").hidden = false; $("drawerBackdrop").hidden = false; }
function closeCart() { $("cartDrawer").hidden = true; $("drawerBackdrop").hidden = true; }
$("cartBtn").addEventListener("click", openCart);
$("closeCart").addEventListener("click", closeCart);
$("drawerBackdrop").addEventListener("click", closeCart);

/* ---------------- orders ---------------- */
function timeline(status) {
  const steps = ["Placed", "Packed", "Shipped", "Delivered"];
  const idx = Math.max(0, steps.indexOf(status));
  return `<div class="timeline">${steps.map((s, i) =>
    `<div class="step ${i <= idx ? "done" : ""}"><div class="dot"></div>${s}</div>`).join("")}</div>`;
}

function renderOrders() {
  if (!state.user) {
    $("ordersList").innerHTML = "<p>Login to see your orders. Guest orders are confirmed on screen after checkout.</p>";
    return;
  }
  $("ordersList").innerHTML = state.orders.length ? state.orders.map((o, i) => `
    <div class="order" style="animation-delay:${i * 60}ms">
      <strong>Order ${esc(o.id)}</strong> · ${esc(o.status)}<br>
      Customer: ${esc(o.customer)} · Total: ${rupees(o.total)}
      ${o.createdAt ? `<br><small>${esc(new Date(o.createdAt).toLocaleString("en-IN"))}</small>` : ""}
      ${timeline(o.status)}
    </div>`).join("") : "<p>No orders yet. Your placed orders will appear here.</p>";
}

async function loadOrders() {
  state.orders = state.user ? await api("/api/orders") : [];
  renderOrders();
  renderAdmin();
}

function confetti() {
  const box = $("confetti");
  const colors = ["#00c2ff", "#8b5cf6", "#ffb900", "#22c55e", "#ff5c7a"];
  for (let i = 0; i < 90; i++) {
    const piece = document.createElement("i");
    piece.style.left = Math.random() * 100 + "vw";
    piece.style.background = colors[i % colors.length];
    piece.style.animationDuration = 1.8 + Math.random() * 1.6 + "s";
    piece.style.animationDelay = Math.random() * .5 + "s";
    box.appendChild(piece);
    setTimeout(() => piece.remove(), 4200);
  }
}

$("checkoutForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const items = [...state.cart.values()].map((i) => ({ name: i.name, price: i.price, qty: i.qty }));
  if (!items.length) { $("orderMessage").textContent = "Your cart is empty."; return; }
  const form = new FormData(e.target);
  try {
    const order = await api("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        customer: form.get("customer"), email: form.get("email"),
        address: form.get("address"), coupon: state.coupon, items,
      }),
    });
    state.cart.clear(); state.coupon = ""; $("couponInput").value = "";
    renderCart(); closeCart();
    $("successText").innerHTML =
      `Order ID: <strong>${esc(order.id)}</strong> · Total: <strong>${rupees(order.total)}</strong><br>` +
      (state.user ? "Track it anytime in My Orders." : "Login with your account next time to track orders.");
    $("successTimeline").innerHTML = timeline(order.status || "Placed");
    $("successModal").hidden = false;
    confetti();
    if (state.user) await loadOrders();
  } catch (err) {
    $("orderMessage").textContent = err.message || "Order failed. Please try again.";
  }
});
$("successClose").addEventListener("click", () => {
  $("successModal").hidden = true;
  if (state.user) switchView("orders");
});

/* ---------------- admin ---------------- */
function renderAdmin() {
  $("statProducts").textContent = state.products.length;
  $("statOrders").textContent = state.orders.length;
  $("statRevenue").textContent = rupees(state.orders.reduce((s, o) => s + Number(o.total), 0));
  $("adminProducts").innerHTML = state.products.map((p) => `
    <div class="admin-row">
      <span class="cart-item-main">${productMedia(p, "cart-thumb")}<span>${esc(p.name)} — ${rupees(p.price)}</span></span>
      <button onclick="deleteProduct(${p.id})">Delete</button>
    </div>`).join("");
}

async function deleteProduct(id) {
  try {
    await api(`/api/products/${id}`, { method: "DELETE" });
    state.cart.delete(id);
    await loadProducts(); renderCart();
    toast("Product deleted.");
  } catch (err) { $("adminMessage").textContent = err.message; }
}

$("addProductForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  try {
    await api("/api/products", {
      method: "POST",
      body: JSON.stringify({ name: form.get("name"), category: form.get("category"), price: Number(form.get("price")) }),
    });
    e.target.reset();
    $("adminMessage").textContent = "✅ Product added.";
    await loadProducts();
  } catch (err) { $("adminMessage").textContent = err.message; }
});

/* ---------------- navigation / misc ---------------- */
function switchView(view) {
  document.querySelectorAll(".nav-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.view === view));
  ["shop", "orders", "admin"].forEach((v) => ($("view-" + v).hidden = v !== view));
  if (view === "orders" || view === "admin") loadOrders().catch(() => {});
}
document.querySelectorAll(".nav-btn").forEach((btn) =>
  btn.addEventListener("click", () => switchView(btn.dataset.view)));

$("search").addEventListener("input", renderProducts);
$("category").addEventListener("change", renderProducts);
$("sort").addEventListener("change", renderProducts);

setInterval(() => {
  const end = new Date(); end.setHours(23, 59, 59, 999);
  let diff = Math.max(0, end - Date.now());
  const h = String(Math.floor(diff / 3600000)).padStart(2, "0");
  const m = String(Math.floor(diff % 3600000 / 60000)).padStart(2, "0");
  const s = String(Math.floor(diff % 60000 / 1000)).padStart(2, "0");
  $("countdown").textContent = `${h}:${m}:${s}`;
}, 1000);

/* ---------------- init ---------------- */
(async () => {
  renderAccount();
  renderCart();
  if (state.token) {
    try {
      const data = await api("/api/auth/me");
      state.user = data.user;
      renderAccount(); prefillCheckout();
    } catch { clearSession(false); }
  }
  if (!state.user && !localStorage.getItem("azurekart_guest")) {
    $("authOverlay").hidden = false;
  }
  try {
    const health = await api("/health");
    $("apiStatus").textContent = `✅ Backend connected (${health.database})`;
    await loadProducts();
    await loadOrders();
  } catch {
    $("apiStatus").textContent = "⚠️ Backend not reachable yet. Check the Internal Load Balancer and backend VM.";
    $("products").innerHTML = "<p>Products could not be loaded. Please refresh in a moment.</p>";
  }
})();
