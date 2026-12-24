# Backend (Tier 2)

Node.js API on port 8080, running on the Backend VM Scale Set
(`snet-backend`, no public IP) behind the Internal Load Balancer.

Endpoints: `GET /health`, `GET/POST /api/products`,
`DELETE /api/products/:id`, `GET/POST /api/orders`.

## Manual setup on the backend VM

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
cd backend && npm install
```

The database connection string must come from Key Vault, never from code.
On the VM, read it with the Managed Identity and export it before starting:

```bash
export DB_CONNECTION_STRING="<value read from Key Vault>"
node server.js
```

For a local test without Azure SQL, just run `node server.js` — the API
uses in-memory sample data and `/health` reports `in-memory-sample`.
