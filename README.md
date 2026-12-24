# Azure 3-Tier E-Commerce Platform

A 3-tier e-commerce application (AzureKart) built manually on Microsoft Azure
through the Azure Portal. No WAF.

## Architecture

```
User
  -> Application Gateway Standard v2 (public IP, no WAF)
  -> Frontend VM Scale Set        (snet-frontend 10.0.2.0/24, Nginx)
  -> Internal Load Balancer       (private, VNet only)
  -> Backend VM Scale Set         (snet-backend 10.0.3.0/24, no public IP, Node.js API :8080)
  -> Azure SQL Database           (snet-data 10.0.4.0/24, Private Endpoint, public access disabled)
```

- VNet `vnet-3tier` — `10.0.0.0/16` with gateway / frontend / backend / data subnets
- NSG per tier: frontend allows :80 only from the gateway subnet, backend allows
  :8080 only from the frontend subnet, data allows :1433 only from the backend subnet
- Database connection string stored in Azure Key Vault; the backend VM Scale Set
  reads it with its Managed Identity (Key Vault Secrets User role)
- Resource group: `rg-azure-3tier-ecommerce`, region: Central India

## Application features

- Product listing with search and category filter
- Cart and checkout with order placement
- Orders view with status
- Admin panel: add/delete products, view orders

## Repository structure

```
frontend/     AzureKart website (Tier 1)
backend/      Node.js API (Tier 2)
database/     Azure SQL schema and seed data (Tier 3)
docs/         Architecture and manual Azure Portal steps
screenshots/  Deployment screenshots
```

## Cost note

Built on an Azure free account. Application Gateway and VM Scale Set instances
use free-account credit, so resources are kept small and the resource group is
deleted after testing and screenshots.

## Author

Gokul Rathod — https://github.com/g2rindian2005-cyber
