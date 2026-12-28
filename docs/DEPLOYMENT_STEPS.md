# AzureKart — Complete Deployment Steps (Manual Azure Portal)

Azure 3-Tier E-Commerce: **User → Application Gateway (Standard v2, no WAF) → Frontend VM (Nginx) → Internal Load Balancer → Backend VM (Node.js API) → Azure SQL (Private Endpoint)**

Manual Portal only: no Terraform, no CI/CD, no DevOps, no WAF, no Key Vault (env file instead).
Only Application Gateway is public. Frontend VM, backend VM and SQL stay private.

> Cost warning: Application Gateway is the biggest credit burner. Create it last,
> test + take screenshots in the same sitting, then delete the resource group.
> Never leave it running overnight on a free account.

## Fixed values (use exactly these)

| Thing | Value |
|---|---|
| Resource group | `rg` |
| Region (everything) | Central India |
| VNet address space | `10.0.0.0/16` |
| `appgat-sub` | `10.0.0.0/24` (Application Gateway only) |
| `frontend-sub` | `10.0.1.0/24` |
| `backend-sub` | `10.0.2.0/24` |
| `db-subnet` | `10.0.3.0/24` (SQL Private Endpoint) |
| `nsg-frontend` | Allow TCP 80 from `10.0.0.0/24` |
| `nsg-backend` | Allow TCP 8080 from `10.0.1.0/24` |
| SQL database | `ecommarce-db` (spelled exactly like this) |
| SQL server | `azureadmin05.database.windows.net` |
| Backend VM | Ubuntu 24.04, B1s, `azureuser`, subnet `backend-sub`, Public IP: **None** |
| Internal LB | `lb-balancer`, Internal, Standard, frontend IP **Static `10.0.2.10`** |
| LB rule / probe | TCP 8080 → 8080, health probe port 8080 |
| Frontend VM | `vm-frontend424` (`10.0.1.4`), Ubuntu 24.04, B1s, subnet `frontend-sub`, Public IP: **None** |
| Application Gateway | `myapp-gataway`, Standard v2, **no WAF**, subnet `appgat-sub`, listener HTTP 80 |
| Repo | https://github.com/g2rindian2005-cyber/Azure-3tier-ecommerce |

Never put the SQL admin password in chat, screenshots, GitHub, or scripts you share.
Note it down privately the moment you create/reset it.

---

## Step 1 — Credit check + Resource Group

1. Portal search: **Cost Management** — check remaining free credit.
2. **Resource groups → Create**: name `rg`, region **Central India**.
3. **Review + create → Create**.

## Step 2 — VNet + 4 subnets

**Virtual networks → Create**, address space `10.0.0.0/16`, add subnets:

- `appgat-sub` — `10.0.0.0/24`
- `frontend-sub` — `10.0.1.0/24`
- `backend-sub` — `10.0.2.0/24`
- `db-subnet` — `10.0.3.0/24`

## Step 3 — NSGs

- `nsg-frontend`: inbound Allow TCP **80**, source `10.0.0.0/24` → attach to `frontend-sub`.
- `nsg-backend`: inbound Allow TCP **8080**, source `10.0.1.0/24` → attach to `backend-sub`.

## Step 4 — Azure SQL Database

1. **SQL databases → Create**: database `ecommarce-db`, free serverless offer,
   new server `azureadmin05`, Central India, SQL authentication.
2. Note the admin username + password privately. Do not screenshot the password.
3. Allow your client IP in the server firewall, open **Query editor**, log in,
   run `database/schema.sql` from the repo **once**.
4. Verify: `SELECT COUNT(*) AS total_products FROM products;` → **8**.
   "Already exists" means the schema already ran — do not run it again.

## Step 5 — Private Endpoint

1. SQL server → **Networking → Private endpoint**: name `pe-sql`, subnet `db-subnet`,
   Private DNS integration: **Yes**.
2. Then set **Public network access: Disable**.
   (Do this only after Step 4 — Query editor will not work after this.)

## Step 6 — Backend VM

**Virtual machines → Create**: Ubuntu 24.04 LTS, size B1s, username `azureuser`,
SSH key, VNet subnet `backend-sub`, **Public IP: None**.

You cannot SSH to a private IP (`10.0.2.x`) from your laptop — that always times out.
Configure the VM from Portal: VM → **Operations → Run command → RunShellScript**.

### 6.1 Install backend

```bash
#!/bin/bash
set -e
export HOME=/root
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y curl git ca-certificates gnupg
if ! node -v 2>/dev/null | grep -q '^v20'; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
mkdir -p /opt/azurekart
if [ -d /opt/azurekart/repo/.git ]; then
  git -c safe.directory=/opt/azurekart/repo -C /opt/azurekart/repo pull
else
  git clone https://github.com/g2rindian2005-cyber/Azure-3tier-ecommerce.git /opt/azurekart/repo
fi
cp -r /opt/azurekart/repo/backend/. /opt/azurekart/backend/
cd /opt/azurekart/backend
npm install --omit=dev
if [ ! -f /opt/azurekart/backend.env ]; then
  printf 'PORT=8080\n' > /opt/azurekart/backend.env
  chmod 600 /opt/azurekart/backend.env
fi
cat > /etc/systemd/system/azurekart-backend.service <<'EOF'
[Unit]
Description=AzureKart Backend API
After=network.target
[Service]
WorkingDirectory=/opt/azurekart/backend
EnvironmentFile=/opt/azurekart/backend.env
ExecStart=/usr/bin/node server.js
Restart=always
User=azureuser
[Install]
WantedBy=multi-user.target
EOF
chown -R azureuser:azureuser /opt/azurekart
systemctl daemon-reload
systemctl enable azurekart-backend
systemctl restart azurekart-backend
sleep 3
curl -s http://localhost:8080/health; echo
echo "BACKEND_READY"
```

### 6.2 Connect backend to Azure SQL

Run command again. Fill only the first two lines inside the Portal
(username = **Server admin login** from the SQL server Overview; never send the password in chat).
This creates tables if missing, seeds 8 products, writes the env file and verifies.

```bash
#!/bin/bash
set -e
SQL_USER='YAHAN_USERNAME'
SQL_PASS='YAHAN_PASSWORD'
SQL_SERVER='azureadmin05.database.windows.net'
SQL_DB='ecommarce-db'
if [ "$SQL_USER" = 'YAHAN_USERNAME' ] || [ "$SQL_PASS" = 'YAHAN_PASSWORD' ]; then
  echo "STOP: pehle username aur password dalo"; exit 1
fi
getent hosts "$SQL_SERVER" || true   # 10.0.3.x = Private Endpoint sahi hai
export SQL_USER SQL_PASS SQL_SERVER SQL_DB
node <<'NODE'
const sql = require('/opt/azurekart/backend/node_modules/mssql');
const config = { user: process.env.SQL_USER, password: process.env.SQL_PASS,
  server: process.env.SQL_SERVER, database: process.env.SQL_DB,
  options: { encrypt: true, trustServerCertificate: false },
  connectionTimeout: 60000, requestTimeout: 60000 };
(async () => {
  let pool = null;
  for (let i = 1; i <= 4 && !pool; i++) {   // Paused DB resume retry
    try { pool = await sql.connect(config); console.log('SQL CONNECTED, attempt', i); }
    catch (e) { console.log('Attempt', i, 'fail:', e.message);
      if (i === 4) process.exit(1);
      await new Promise(r => setTimeout(r, 20000)); }
  }
  await pool.request().query(`
    IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name='products')
    CREATE TABLE products (id INT IDENTITY(1,1) PRIMARY KEY, name NVARCHAR(120) NOT NULL,
      category NVARCHAR(60) NOT NULL, price DECIMAL(10,2) NOT NULL,
      rating DECIMAL(2,1) NOT NULL DEFAULT 4.0, emoji NVARCHAR(10) NOT NULL DEFAULT N'📦');
    IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name='orders')
    CREATE TABLE orders (id INT IDENTITY(1001,1) PRIMARY KEY, customer NVARCHAR(120) NOT NULL,
      total DECIMAL(10,2) NOT NULL, status NVARCHAR(30) NOT NULL DEFAULT 'Placed',
      created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME());
    IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name='order_items')
    CREATE TABLE order_items (id INT IDENTITY(1,1) PRIMARY KEY,
      order_id INT NOT NULL REFERENCES orders(id), product_name NVARCHAR(120) NOT NULL,
      price DECIMAL(10,2) NOT NULL, qty INT NOT NULL);
    IF NOT EXISTS (SELECT 1 FROM products)
    INSERT INTO products (name, category, price, rating, emoji) VALUES
      (N'Wireless Headphones', N'Electronics', 2999, 4.5, N'🎧'),
      (N'Smart Watch', N'Electronics', 4999, 4.4, N'⌚'),
      (N'Running Shoes', N'Fashion', 3499, 4.6, N'👟'),
      (N'Cotton T-Shirt', N'Fashion', 799, 4.2, N'👕'),
      (N'Steel Water Bottle', N'Home', 599, 4.7, N'🍶'),
      (N'Desk Lamp', N'Home', 1299, 4.3, N'💡'),
      (N'Bluetooth Speaker', N'Electronics', 1999, 4.5, N'🔊'),
      (N'Yoga Mat', N'Fitness', 999, 4.6, N'🧘');`);
  const r = await pool.request().query('SELECT COUNT(*) AS n FROM products');
  console.log('PRODUCTS IN DB:', r.recordset[0].n);
  await pool.close();
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
NODE
ESC_PASS=${SQL_PASS//\\/\\\\}; ESC_PASS=${ESC_PASS//\"/\\\"}; ESC_PASS=${ESC_PASS//\$/\\$}
printf 'PORT=8080\nDB_CONNECTION_STRING="Server=tcp:%s,1433;Initial Catalog=%s;User ID=%s;Password=%s;Encrypt=true;TrustServerCertificate=false;Connection Timeout=60;"\n' \
  "$SQL_SERVER" "$SQL_DB" "$SQL_USER" "$ESC_PASS" > /opt/azurekart/backend.env
chmod 600 /opt/azurekart/backend.env
systemctl restart azurekart-backend
sleep 3
curl -s http://localhost:8080/health; echo
curl -s http://localhost:8080/api/products; echo
echo "DB_CONNECTED"
```

Expected: `SQL CONNECTED`, `PRODUCTS IN DB: 8`, health `"database":"azure-sql"`, `DB_CONNECTED`.
Note: health alone is not proof — products must come from the database.
The `users` table and demo accounts are auto-created by the backend on startup.

## Step 7 — Internal Load Balancer

**Load balancers → Create**:

- Basics: resource group `rg`, name `lb-balancer`, Central India, SKU **Standard**,
  Type **Internal**, Tier Regional.
- Frontend IP configuration: subnet `backend-sub`, IP assignment **Static**, IP `10.0.2.10`.
  This IP is fixed — the frontend Nginx proxy points to `10.0.2.10:8080`. A different IP = 504.
- Backend pool: add the backend VM.
- Load balancing rule: TCP **8080 → 8080**.
- Health probe: port **8080** (HTTP `/health` preferred; TCP 8080 also works).
  A probe on port 80 will always fail — the API is on 8080.

## Step 8 — Frontend VM + Nginx

**Virtual machines → Create**: Ubuntu 24.04, B1s, `azureuser`, subnet `frontend-sub`,
**Public IP: None**. Then Run command → RunShellScript:

```bash
#!/bin/bash
set -e
export HOME=/root
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y nginx git curl
mkdir -p /opt/azurekart
if [ -d /opt/azurekart/repo/.git ]; then
  git -c safe.directory=/opt/azurekart/repo -C /opt/azurekart/repo pull
else
  git clone https://github.com/g2rindian2005-cyber/Azure-3tier-ecommerce.git /opt/azurekart/repo
fi
mkdir -p /var/www/azurekart
cp /opt/azurekart/repo/frontend/index.html /var/www/azurekart/
cp /opt/azurekart/repo/frontend/styles.css /var/www/azurekart/
cp /opt/azurekart/repo/frontend/app.js /var/www/azurekart/
cat > /etc/nginx/sites-available/azurekart <<'EOF'
server {
    listen 80;
    server_name _;
    root /var/www/azurekart;
    index index.html;
    location / { try_files $uri $uri/ /index.html; }
    location /api/ {
        proxy_pass http://10.0.2.10:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
    location /health { proxy_pass http://10.0.2.10:8080; }
}
EOF
ln -sf /etc/nginx/sites-available/azurekart /etc/nginx/sites-enabled/azurekart
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable nginx
systemctl restart nginx
sleep 2
curl -s -o /dev/null -w "WEBSITE %{http_code}\n" http://localhost/
curl -s http://localhost/health; echo
curl -s http://localhost/api/products; echo
echo "FRONTEND_READY"
```

Expected: website `200`, health ok with `azure-sql`, 8 products.
That proves: **Frontend → Internal LB → Backend → Azure SQL**.

## Step 9 — Application Gateway (last, burns credit)

**Application gateways → Create**:

- Basics: resource group `rg`, name `myapp-gataway`, Central India,
  Tier **Standard V2** (do not choose WAF), instance count `1`,
  subnet `appgat-sub`.
- Frontends: Public IP, create new.
- Backends: backend pool with the **frontend VM** (`vm-frontend424`, `10.0.1.4`).
  ⚠️ Do not select the backend VM (`10.0.2.x`) here — that gives **502 Bad Gateway**.
- Configuration: routing rule, listener HTTP port **80**, backend settings HTTP port **80**.
- Review + create → Create (takes a few minutes).

Check **Monitoring → Backend health**: server must be `10.0.1.4` and **Healthy**.
Then open `http://<gateway-public-ip>` in the browser.

## Step 10 — Final test

1. Dark premium login page opens. One-tap demo logins:
   - Customer: `demo@azurekart.in` / `demo1234`
   - Admin: `admin@azurekart.in` / `admin123`
   - Or Create Account with your own email — the account is saved in Azure SQL,
     password hashed with scrypt, never plain text.
2. Products show real photos. Add to cart, apply coupon `AZURE10`, place an order.
3. My Orders shows the order with status timeline. Admin login shows the Admin panel.

## Updating code later

Backend VM Run command:

```bash
#!/bin/bash
set -e
export HOME=/root
git -c safe.directory=/opt/azurekart/repo -C /opt/azurekart/repo pull
cp -r /opt/azurekart/repo/backend/. /opt/azurekart/backend/
cd /opt/azurekart/backend && npm install --omit=dev
chown -R azureuser:azureuser /opt/azurekart
systemctl restart azurekart-backend
sleep 4
curl -s http://localhost:8080/health; echo
echo "BACKEND_UPDATED"
```

Frontend VM Run command:

```bash
#!/bin/bash
set -e
export HOME=/root
git -c safe.directory=/opt/azurekart/repo -C /opt/azurekart/repo pull
cp /opt/azurekart/repo/frontend/index.html /var/www/azurekart/
cp /opt/azurekart/repo/frontend/styles.css /var/www/azurekart/
cp /opt/azurekart/repo/frontend/app.js /var/www/azurekart/
systemctl restart nginx
echo "FRONTEND_UPDATED"
```

Then hard-refresh the browser: **Ctrl + Shift + R**.

## Troubleshooting (real errors from this build)

| Symptom | Cause | Fix |
|---|---|---|
| SSH to `10.0.2.x` times out | Private IP, laptop cannot route to VNet | Use Portal Run command; do not add a public IP |
| `git pull` dubious ownership | Repo owned by `azureuser`, Run command is root | `git -c safe.directory=/opt/azurekart/repo -C /opt/azurekart/repo pull` and `export HOME=/root` |
| Frontend `/api` returns **504** | Nginx points to wrong LB IP, or LB/probe wrong | LB frontend IP must be static `10.0.2.10`; rule + probe on 8080 |
| Products `server error` once, then fine | Free serverless SQL was Paused and resuming | Wait and retry; check backend `journalctl -u azurekart-backend -n 40` |
| Gateway **502 Bad Gateway** | Backend pool has backend VM (`10.0.2.x`) instead of frontend VM | Pool target must be `vm-frontend424` (`10.0.1.4`); check Backend health |
| Login + Register forms both visible | CSS `display:grid` overriding `hidden` | Fixed in repo (`[hidden]{display:none!important}`); pull + copy `styles.css` |

## Screenshots, then delete (same sitting)

Take these screenshots for portfolio/interview proof:

1. Resource group `rg` full resource list
2. VNet with 4 subnets
3. Query editor / backend output showing 8 products
4. Backend VM Overview — Public IP: None
5. Internal LB frontend IP `10.0.2.10`, rule + probe 8080
6. Application Gateway Backend health — Healthy
7. AzureKart website on the gateway public IP with real product photos
8. Order placed confirmation + My Orders timeline

Then delete the whole resource group `rg` so credit stops burning.
Code stays safe in GitHub and can be recreated from this file anytime.

---
Created by Gokul Rathod · AzureKart — Azure 3-Tier E-Commerce Platform
