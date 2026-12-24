# Frontend (Tier 1)

AzureKart website: plain HTML/CSS/JavaScript, served by Nginx on the
Frontend VM Scale Set (`snet-frontend`). API calls to `/api/...` are
reverse-proxied by Nginx to the Internal Load Balancer in front of the
Backend tier.

## Manual setup on the frontend VM

```bash
sudo apt update && sudo apt install -y nginx
sudo mkdir -p /var/www/azurekart
# copy index.html, styles.css, app.js into /var/www/azurekart
# edit nginx-azurekart.conf: replace 10.0.3.10 with your Internal
# Load Balancer private IP, then:
sudo cp nginx-azurekart.conf /etc/nginx/sites-available/azurekart
sudo ln -s /etc/nginx/sites-available/azurekart /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl restart nginx
```
