# Database (Tier 3)

Azure SQL Database `ecommerce-db` (free serverless offer), reached only
through a Private Endpoint in `snet-data`. Public network access is
disabled after setup.

Run `schema.sql` once in the Azure Portal Query Editor to create the
`products`, `orders` and `order_items` tables with seed products.
