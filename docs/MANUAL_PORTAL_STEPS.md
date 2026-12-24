# Manual Azure Portal Steps

Order matters — follow the steps in sequence.

## 1. Resource Group + Budget
- Resource groups -> Create: `rg-azure-3tier-ecommerce`, region Central India
- Cost Management: add a small budget alert on this resource group

## 2. VNet and Subnets
- Virtual networks -> Create: `vnet-3tier`, address space `10.0.0.0/16`
- Subnets:
  - `snet-appgw`    10.0.1.0/24 (Application Gateway only)
  - `snet-frontend` 10.0.2.0/24
  - `snet-backend`  10.0.3.0/24
  - `snet-data`     10.0.4.0/24 (database Private Endpoint)

## 3. NSG Rules
- `nsg-frontend`: allow :80 only from 10.0.1.0/24, attach to snet-frontend
- `nsg-backend`: allow :8080 only from 10.0.2.0/24, attach to snet-backend
- `nsg-data`: allow :1433 only from 10.0.3.0/24, attach to snet-data

## 4. Azure SQL Database
- SQL databases -> Create: database `ecommerce-db`, free serverless offer
- Create tables `products`, `orders`, `order_items` (see ../database)
- Add a Private Endpoint in `snet-data`, then disable public network access

## 5. Key Vault
- Key vaults -> Create (unique name)
- Secret `db-connection-string` with the database connection string

## 6. Backend Tier
- Virtual machine scale sets -> Create: `vmss-backend`, Ubuntu 24.04,
  small B-series size, subnet `snet-backend`, public IP: None
- Internal Load Balancer with health probe :8080 `/health`
- Enable Managed Identity on the VMSS; grant it Key Vault Secrets User
- Install the Node.js API (../backend), listening on :8080
- Use Azure Bastion for access during setup, delete it afterwards

## 7. Frontend Tier
- VM Scale Set `vmss-frontend`, subnet `snet-frontend`
- Nginx serving the website (../frontend)
- Website calls the backend through the Internal Load Balancer private IP

## 8. Application Gateway
- Application gateways -> Create: tier **Standard v2** (do NOT enable WAF),
  subnet `snet-appgw`, public IP, listener :80
- Backend pool: `vmss-frontend`, health probe `/`

## 9. Testing
- Open the gateway public IP, browse products, place an order
- Verify the order row in Azure SQL
- Verify backend has no public IP and SQL public access is disabled
- Take screenshots into ../screenshots

## 10. Cleanup
- Delete resource group `rg-azure-3tier-ecommerce` to stop all cost
