-- AzureKart database schema (Tier 3: Azure SQL Database)
-- Run this once in the Azure Portal Query Editor after creating
-- the ecommerce-db database, before disabling public network access.

CREATE TABLE products (
    id       INT IDENTITY(1,1) PRIMARY KEY,
    name     NVARCHAR(120)  NOT NULL,
    category NVARCHAR(60)   NOT NULL,
    price    DECIMAL(10,2)  NOT NULL,
    rating   DECIMAL(2,1)   NOT NULL DEFAULT 4.0,
    emoji    NVARCHAR(10)   NOT NULL DEFAULT N'📦'
);

CREATE TABLE orders (
    id         INT IDENTITY(1001,1) PRIMARY KEY,
    customer   NVARCHAR(120)  NOT NULL,
    total      DECIMAL(10,2)  NOT NULL,
    status     NVARCHAR(30)   NOT NULL DEFAULT 'Placed',
    created_at DATETIME2      NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE order_items (
    id           INT IDENTITY(1,1) PRIMARY KEY,
    order_id     INT           NOT NULL REFERENCES orders(id),
    product_name NVARCHAR(120) NOT NULL,
    price        DECIMAL(10,2) NOT NULL,
    qty          INT           NOT NULL
);

INSERT INTO products (name, category, price, rating, emoji) VALUES
    (N'Wireless Headphones', N'Electronics', 2999, 4.5, N'🎧'),
    (N'Smart Watch',         N'Electronics', 4999, 4.4, N'⌚'),
    (N'Running Shoes',       N'Fashion',     3499, 4.6, N'👟'),
    (N'Cotton T-Shirt',      N'Fashion',      799, 4.2, N'👕'),
    (N'Steel Water Bottle',  N'Home',         599, 4.7, N'🍶'),
    (N'Desk Lamp',           N'Home',        1299, 4.3, N'💡'),
    (N'Bluetooth Speaker',   N'Electronics', 1999, 4.5, N'🔊'),
    (N'Yoga Mat',            N'Fitness',      999, 4.6, N'🧘');
