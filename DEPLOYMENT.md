# MedFlowAI — Runbook triển khai production trên AWS EC2 + RDS

Tài liệu vận hành cho cấu hình đã hoàn tất:

- EC2 `t3.large` (2 vCPU, 8 GB RAM), Ubuntu 24.04 LTS, Elastic IP `52.220.7.198`, đã cài Docker, Docker Compose, Nginx, Git; mã nguồn tại `/opt/medflow`.
- RDS PostgreSQL 16 `db.t4g.micro`, database `medflow`, đã chạy migration `002..068` + seed `003` (66 bảng, 15 tài khoản). **Không chạy lại migration/seed; không tạo container PostgreSQL trên EC2.**
- Domain `medflowai.online` (DNS Cloudflare trỏ về Elastic IP).
- SMTP: giữ Gmail SMTP (không dùng SES).
- Model huấn luyện cục bộ nằm trên host, **không commit lên GitHub**.

Kiến trúc đích:

```
User -> Cloudflare/HTTPS medflowai.online -> EC2
  nginx :443 (React dist /var/www/medflow + reverse proxy /api, /hubs)
  backend ASP.NET Core :5000 (Production, loopback-only)
  ai-service FastAPI :8000 (NLP + ML local models, gọi Ollama :11434)
  Ollama :11434 (local, model medflow-gemma4:e4b-v1)
  backend -> RDS PostgreSQL 16 (TLS, VerifyFull + RDS CA bundle)
```

## 0. Xác nhận từ source tại commit `9dc32725`

- `medflow-ai-service/app/main.py`: `LLM_PROVIDER = "ollama"`, `make_llm()` chỉ trả `OllamaClient`. Không còn đường Gemini trong inference.
- `app/ollama_client.py` đọc biến môi trường:
  - `OLLAMA_URL` (mặc định `http://localhost:11434`)
  - `OLLAMA_MODEL` (mặc định `medflow-gemma4:e4b-v1`)
  - `OLLAMA_TIMEOUT_S` (mặc định `30`)
- `app/main.py` đọc `NLP_MODEL_DIR` (mặc định `models/nlp/v2`) và `ML_MODEL_DIR` (mặc định `models/ml`).
- File `app/gemini_client.py` và package `google-genai` vẫn còn trong repo (test legacy import `redact`/`load_env_file`), nhưng không được dùng trong luồng `/chat` hay `/analyze`. Không cần `GEMINI_API_KEY`.
- Model Ollama: `medflow-ai-service/models/llm/medflow-gemma4-e4b-v1/` (gitignored) chứa:
  - `Modelfile` (`FROM ./medflow-gemma4-e4b-v1-Q4_K_M.gguf`, `temperature 0.2`, `num_ctx 4096`)
  - `medflow-gemma4-e4b-v1-Q4_K_M.gguf` (~5,33 GB)
  - ngoài ra có adapter LoRA (`adapter_model.safetensors`, `medflow-gemma4-e4b-lora-f16.gguf`) và file đánh giá — chỉ cần `Modelfile` + GGUF Q4_K_M để `ollama create`.
- Backend có endpoint hạ tầng mới `GET /health` (anonymous, trả `{"status":"ok"}`, không kiểm tra DB/nghiệp vụ) để Compose healthcheck hoạt động.

## 1. Chuẩn bị trên EC2 và model

```bash
ssh ubuntu@52.220.7.198
cd /opt/medflow
git status
df -h /opt/medflow   # cần >= 20 GB trống cho models + Ollama blob + images + data
free -h
```

Cài gói cần cho deploy (nếu chưa có):

```bash
sudo apt-get update
sudo apt-get install -y nginx rsync certbot python3-certbot-nginx
```

Copy model từ máy phát triển lên EC2 (model không có trên GitHub). Từ máy local:

```bash
rsync -avP medflow-ai-service/models/ ubuntu@52.220.7.198:/opt/medflow/medflow-ai-service/models/
```

Trên EC2 kiểm tra tối thiểu:

```bash
ls -la /opt/medflow/medflow-ai-service/models/nlp/v2/manifest.json
ls -la /opt/medflow/medflow-ai-service/models/ml/manifest.json
ls -la /opt/medflow/medflow-ai-service/models/llm/medflow-gemma4-e4b-v1/Modelfile
ls -la /opt/medflow/medflow-ai-service/models/llm/medflow-gemma4-e4b-v1/medflow-gemma4-e4b-v1-Q4_K_M.gguf
```

Thư mục data cho file kết quả cận lâm sàng (backend chạy user uid `1654` — `APP_UID` của image `mcr.microsoft.com/dotnet/aspnet:10.0`):

```bash
sudo mkdir -p /opt/medflow/data/diagnostic-results /opt/medflow/certs
sudo chown -R 1654:1654 /opt/medflow/data/diagnostic-results
sudo chmod 750 /opt/medflow/data/diagnostic-results
```

## 2. RDS: tạo user ứng dụng và CA bundle (không chạy lại migration)

### 2.1. RDS CA bundle

Tải CA bundle chính thức của AWS vào thư mục `certs/` (Compose mount read-only vào `/etc/ssl/certs/medflow` trong backend):

```bash
sudo curl -fsSL https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem \
  -o /opt/medflow/certs/global-bundle.pem
sudo chmod 644 /opt/medflow/certs/global-bundle.pem
```

Connection string production trong `.env.prod` dùng:

```
SSL Mode=VerifyFull;Root Certificate=/etc/ssl/certs/medflow/global-bundle.pem
```

Không dùng `Trust Server Certificate=true`. Dùng đúng RDS endpoint hostname (không dùng IP) để validate certificate.

### 2.2. Tạo role `medflow_app` (một lần)

Script idempotent: `database/scripts/create_app_user.sql`. Chạy bằng tài khoản master `medflow` (chủ bảng, đã chạy migration). Tạo mật khẩu mạnh:

```bash
APP_PW="$(openssl rand -hex 24)"
psql "host=<RDS_ENDPOINT> port=5432 dbname=medflow user=medflow sslmode=verify-full sslrootcert=/opt/medflow/certs/global-bundle.pem" \
  -v app_password="$APP_PW" \
  -f /opt/medflow/database/scripts/create_app_user.sql
```

Script tạo role `medflow_app` (không superuser/createdb/createrole), cấp `CONNECT` database, `USAGE` schema `public`, `SELECT/INSERT/UPDATE/DELETE` trên toàn bộ bảng, `USAGE/SELECT/UPDATE` trên toàn bộ sequence, `EXECUTE` function, và `ALTER DEFAULT PRIVILEGES FOR ROLE medflow` cho bảng/sequence tạo sau này. Không chạy lại migration/seed.

Kiểm tra phân quyền (chạy bằng `medflow_app`, chỉ đọc):

```bash
psql "host=<RDS_ENDPOINT> port=5432 dbname=medflow user=medflow_app sslmode=verify-full sslrootcert=/opt/medflow/certs/global-bundle.pem" \
  -c "select count(*) from users; select count(*) from diagnostic_orders;"
```

Ghi chú: nếu bảng thực tế không thuộc role `medflow` (kiểm tra `select tablename, tableowner from pg_tables where schemaname='public' limit 5;`), sửa role trong `ALTER DEFAULT PRIVILEGES FOR ROLE ...` và chạy lại script bằng chủ bảng tương ứng.

## 3. Cấu hình `.env.prod`

```bash
cd /opt/medflow
cp .env.prod.example .env.prod
chmod 600 .env.prod
nano .env.prod
```

Bắt buộc thay tất cả giá trị `CHANGE_ME_*`:

- `ConnectionStrings__DefaultConnection`: RDS endpoint, user `medflow_app`, mật khẩu vừa tạo, giữ `SSL Mode=VerifyFull;Root Certificate=/etc/ssl/certs/medflow/global-bundle.pem`.
- `Jwt__Secret` (`openssl rand -hex 32`), `Auth__OtpSecret`, `Identity__HashKey`, `Ekyc__EncryptionKeyBase64` (base64 32 byte), `Ekyc__HmacKey`.
- `Smtp__Username` + `Smtp__Password` (Gmail App Password), `SePay__WebhookApiKey`.
- `Cors__AllowedOrigins__0=https://medflowai.online`; `Scan__PublicBaseUrl=https://medflowai.online`.
- `ReverseProxy__KnownProxies__0=172.28.0.1` khớp subnet cố định `172.28.0.0/24` trong `docker-compose.prod.yml` để backend tin header `X-Forwarded-For`/`X-Forwarded-Proto` từ nginx (dùng cho rate limit và audit IP).
- `Ekyc__TokenId/TokenKey/AccessToken/PublicKeyCa`: chỉ điền khi bật VNPT eKYC thật; hiện để trống/commented được.

Kiểm tra không commit nhầm: `.gitignore` đã chặn `.env.prod`, `.env.*` (trừ `.env.example`, `.env.prod.example`), `/certs/`, `/data/`, models.

## 4. Build và chạy stack Docker

```bash
cd /opt/medflow
docker compose --env-file .env.prod -f docker-compose.prod.yml config > /dev/null
docker compose --env-file .env.prod -f docker-compose.prod.yml build backend ai-service
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d
docker compose --env-file .env.prod -f docker-compose.prod.yml ps
```

Lưu ý:
- `docker-compose.prod.yml` chỉ có `backend`, `ai-service`, `ollama`; không có PostgreSQL. Stack dev `docker-compose.yml` giữ nguyên, độc lập.
- Cổng chỉ bind loopback: `127.0.0.1:5000`, `127.0.0.1:8000`, `127.0.0.1:11434`. Không publish ra Internet.
- Backend mount `./certs` read-only và `./data/diagnostic-results` persistent.
- AI service mount read-only `./medflow-ai-service/models/nlp/v2` và `./medflow-ai-service/models/ml`.
- Image AI cài PyTorch CPU-only (`--index-url https://download.pytorch.org/whl/cpu`), chạy uvicorn 1 worker, user uid `10001`, không chứa model.
- Log rotation json-file `max-size: 10m`, `max-file: 5`; `restart: unless-stopped`.

## 5. Tạo model Ollama `medflow-gemma4:e4b-v1`

Ollama lưu model trong volume `ollama-data`; thư mục host `models/llm` được mount read-only tại `/models/llm` trong container ollama. Sau khi stack chạy (hoặc chỉ cần container ollama):

```bash
cd /opt/medflow
# -w (workdir) = thư mục chứa Modelfile + GGUF để FROM ./... luôn phân giải đúng.
docker compose --env-file .env.prod -f docker-compose.prod.yml exec -w /models/llm/medflow-gemma4-e4b-v1 ollama \
  ollama create medflow-gemma4:e4b-v1 -f Modelfile

docker compose --env-file .env.prod -f docker-compose.prod.yml exec ollama ollama list
curl -fsS http://127.0.0.1:11434/api/tags
```

- `Modelfile` dùng `FROM ./medflow-gemma4-e4b-v1-Q4_K_M.gguf`; chạy lệnh với `-w /models/llm/medflow-gemma4-e4b-v1` để đường dẫn tương đối luôn trỏ đúng file GGUF cạnh Modelfile, `ollama create` copy GGUF thành blob trong volume (cần thêm ~5,3 GB trống ngoài file nguồn).
- Sau khi tạo model, restart AI service để bước pre-load thành công:

```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml restart ai-service
curl -fsS http://127.0.0.1:8000/health
```

Kỳ vọng `/health`:

```json
{"status":"ok","nlp_loaded":true,"ml_loaded":true,"llm_configured":true,"llm_provider":"ollama","llm_model":"medflow-gemma4:e4b-v1"}
```

Nếu `llm_configured=false` hoặc câu trả lời chat là `answer_source=fallback`: kiểm tra model đã tạo chưa, `docker logs medflow-ai-service`, `docker logs medflow-ollama`. Khi chưa có Ollama/model, `/chat` vẫn trả fallback theo thiết kế source.

## 6. Frontend build và deploy

Yêu cầu Node cho Vite 8.3 (`package-lock.json` engines): `^20.19.0 || ^22.12.0 || >=24.0.0`. Khuyến nghị Node 22 LTS trên EC2:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
node -v   # v22.x (>= 22.12)
```

`scripts/deploy.sh` (đã có quyền thực thi) kiểm tra Node, chạy `npm ci`, `npm run build`, `rsync -a --delete dist/ /var/www/medflow/`, rồi `nginx -t` + reload nếu site đã bật:

```bash
cd /opt/medflow
./scripts/deploy.sh frontend
# hoặc build lại backend/ai rồi deploy frontend:
./scripts/deploy.sh all
# hoặc chỉ Docker:
./scripts/deploy.sh backend
```

`VITE_API_BASE_URL` mặc định là `/api/v1` (cùng origin qua nginx), không đặt biến khác; không chạy `npm run dev` trên production.

## 7. Nginx, TLS và DNS/Cloudflare

```bash
cd /opt/medflow
sudo cp nginx/medflow.conf /etc/nginx/sites-available/medflow.conf
sudo ln -sf /etc/nginx/sites-available/medflow.conf /etc/nginx/sites-enabled/medflow.conf
sudo mkdir -p /var/www/certbot
sudo rm -f /etc/nginx/sites-enabled/default
```

Trỏ bản ghi DNS `medflowai.online` (A) về `52.220.7.198`.

- **Khuyến nghị khi dùng Let's Encrypt**: Cloudflare DNS-only (mây xám) để `certbot` xác thực HTTP-01 trực tiếp, sau đó bật proxy nếu muốn:

```bash
sudo certbot certonly --webroot -w /var/www/certbot -d medflowai.online --email <email> --agree-tos --non-interactive
sudo nginx -t && sudo systemctl reload nginx
```

- **Nếu bật Cloudflare proxy (mây cam)**: dùng Cloudflare Origin Certificate đặt ở `/etc/letsencrypt/live/medflowai.online/{fullchain,privkey}.pem` (hoặc chỉnh 2 dòng `ssl_certificate*` trong `nginx/medflow.conf`), Cloudflare SSL mode `Full (strict)`.
- **Lưu ý X-Forwarded-For khi Cloudflare proxy**: nginx thấy `REMOTE_ADDR` là IP Cloudflare; backend với `ForwardLimit=1` sẽ lấy IP Cloudflare thay vì IP người dùng thật. Muốn rate limit/audit theo IP thật, hoặc dùng DNS-only, hoặc cấu hình `ngx_http_realip_module` với dải IP Cloudflare và `real_ip_header CF-Connecting-IP` trong nginx.
- `nginx/medflow.conf` proxy `/api/` (giữ nguyên prefix `/api/v1/...`) và `/hubs/` (WebSocket upgrade, timeout 3600s), `client_max_body_size 70m` (upload kết quả tối đa 60 MB), SPA fallback `try_files $uri $uri/ /index.html`, redirect HTTP -> HTTPS, giữ `/.well-known/acme-challenge/` trên HTTP.

Security group EC2 chỉ mở inbound `22` (giới hạn IP quản trị), `80`, `443`. Không mở `5000`, `8000`, `11434`, `5432`. Docker publish `127.0.0.1` không phơi ra interface public, nhưng vẫn phải đóng đúng security group (Docker có thể bỏ qua UFW).

## 8. Vận hành, healthcheck, log

```bash
cd /opt/medflow
COMPOSE="docker compose --env-file .env.prod -f docker-compose.prod.yml"

$COMPOSE ps
curl -fsS http://127.0.0.1:5000/health          # {"status":"ok"}
curl -fsS http://127.0.0.1:8000/health          # nlp_loaded/ml_loaded/llm_configured
curl -fsS http://127.0.0.1:11434/api/tags       # model medflow-gemma4:e4b-v1
$COMPOSE logs -f --tail=100 backend
$COMPOSE logs -f --tail=100 ai-service
$COMPOSE logs -f --tail=100 ollama
$COMPOSE restart backend
$COMPOSE up -d --build backend ai-service
docker stats --no-stream
free -h; df -h
```

Healthcheck compose:
- backend: `curl -fsS http://127.0.0.1:5000/health`
- ai-service: Python `urllib` gọi `/health`
- ollama: `ollama list`

## 9. Rủi ro RAM/CPU trên EC2 8 GB

Tổng nhu cầu ước tính:
- Ollama `medflow-gemma4:e4b-v1` (Gemma 4 E4B, Q4_K_M ~5,3 GB weights) + KV cache/overhead: có thể 6–7 GB RSS khi generation 4096 ctx.
- AI service: PyTorch CPU + NLP XLM-R (~1,1 GB weights trên disk): 1,5–3 GB RSS khi load/inference; ML logistic regression không đáng kể.
- Backend ASP.NET Core + background jobs: ~0,3–0,8 GB; nginx/OS ~0,5 GB.

Do đó 3 service cùng chạy trên 8 GB có thể **OOM hoặc swap nặng**, đặc biệt lúc pre-load model và chat đồng thời. Giảm thiểu (không tạo thêm hạ tầng):
- Tạo swap 4 GB trên EC2 (chỉ dùng khi thiếu RAM; load lần đầu chậm):

```bash
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

- Giữ `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`, `OLLAMA_KEEP_ALIVE=30m` (đã cấu hình trong compose).
- Chạy `docker stats`, `free -h`, theo dõi `dmesg -T | grep -i -E 'oom|killed process'`.
- Nếu vẫn OOM hoặc chat quá chậm: giảm tải đồng thời, hoặc chuyển Ollama sang server riêng (không được cấp phát trong phạm vi tài liệu này) và trỏ `ai-service` tới `OLLAMA_URL` mới.

## 10. Lưu trữ bền vững và backup/restore

- File kết quả cận lâm sàng: `Storage__DiagnosticResults=/var/lib/medflow/diagnostic-results` (container) ↔ host `/opt/medflow/data/diagnostic-results` (bind mount). Rebuild/recreate container không mất file. Dữ liệu hiện là **demo-simulated** (file upload kết quả cận lâm sàng); vẫn cần backup trước khi public thật.
- Ollama: volume `medflow_ollama-data` (có thể tạo lại model từ GGUF/Modelfile, không bắt buộc backup).

Backup:

```bash
sudo tar -czf /opt/backup/medflow-diagnostic-results-$(date +%F).tar.gz \
  -C /opt/medflow/data diagnostic-results
# Hoặc đồng bộ sang máy khác:
rsync -a /opt/medflow/data/diagnostic-results/ backup-host:/backup/medflow/diagnostic-results/
```

Restore:

```bash
sudo tar -xzf /opt/backup/medflow-diagnostic-results-<date>.tar.gz -C /opt/medflow/data
sudo chown -R 1654:1654 /opt/medflow/data/diagnostic-results
```

Database: dùng RDS automated snapshot / manual snapshot trước thay đổi lớn; hoặc `pg_dump` định kỳ (chạy bằng user đọc phù hợp, nối TLS `sslmode=verify-full sslrootcert=/opt/medflow/certs/global-bundle.pem`). Không chạy lại migration/seed trên RDS hiện tại.

Kiểm tra phân quyền tải file (đã đọc source, không sửa business logic):
- `DiagnosticResultFilesController` gắn `[Authorize]`; upload chỉ role `DIAGNOSTIC_STAFF`.
- `DiagnosticResultFileService`: upload/list/download/delete kiểm tra role + hospital + phạm vi phòng CLS (staff) hoặc quyền sở hữu visit (doctor/patient); mỗi lần download ghi audit `DIAGNOSTIC_RESULT_FILE_VIEWED`; response không lộ storage key/đường dẫn.
- `DiagnosticResultEntryService.DownloadDiagnosticReportFileAsync`: PATIENT chỉ xem visit của mình và chỉ khi kết quả đã finalized; DOCTOR cùng hospital; DIAGNOSTIC_STAFF cùng hospital + phạm vi phòng; ghi audit.

## 11. Cập nhật code sau này

```bash
cd /opt/medflow
git pull --ff-only
./scripts/deploy.sh backend      # build lại image backend/ai + up -d
./scripts/deploy.sh frontend     # npm ci + build + rsync + reload nginx
```

- Nếu có migration mới trong repo: rà soát và chạy thủ công bằng tài khoản `medflow` qua đường TLS, **không** chạy lại `002..068`/seed; script `database/scripts/create_app_user.sql` đã cấu hình default privileges nên bảng mới do `medflow` tạo sẽ tự cấp quyền cho `medflow_app`.
- Nếu thêm biến môi trường mới: cập nhật `.env.prod.example` + `.env.prod` (vẫn `chmod 600`).

## 12. Checklist kiểm tra sau triển khai (Task 8)

- [ ] `curl https://medflowai.online` trả React app; SPA route load lại không 404.
- [ ] Đăng nhập / đăng ký / nhận OTP qua Gmail SMTP hoạt động (kiểm tra log `backend` nếu lỗi SMTP).
- [ ] Đặt lịch khám (patient) thành công; luồng bác sĩ / lễ tân / CLS / dược sĩ / admin hoạt động theo role.
- [ ] AI chat (`/api/v1/ai/chat`) trả gợi ý chuyên khoa + thẻ bác sĩ; kiểm tra `/health` AI có `nlp_loaded=true`, `ml_loaded=true`, `llm_provider=ollama`, `llm_model=medflow-gemma4:e4b-v1`; thử 1 câu hỏi triệu chứng và 1 câu hỏi cấp cứu (cảnh báo 115).
- [ ] SePay QR: tạo QR thành công; webhook `POST https://medflowai.online/api/v1/payments/sepay/webhook` với header `Authorization: Apikey <SePay__WebhookApiKey>` được xác thực (SePay phải gọi được HTTPS công khai).
- [ ] SignalR `/hubs/clinical`: kết nối WebSocket qua HTTPS thành công, thông báo realtime nhận được (kiểm tra nginx `/hubs/` upgrade và timeout).
- [ ] Upload/tải file kết quả CLS hoạt động; kiểm tra file nằm trong `/opt/medflow/data/diagnostic-results`.
- [ ] Kiểm tra tài nguyên: `docker stats --no-stream`, `free -h`, `df -h`, `dmesg -T | grep -i oom`.
- [ ] Restart container (`docker compose ... restart backend ai-service`) rồi kiểm tra file kết quả cận lâm sàng và dữ liệu vẫn còn (bind mount + RDS).
- [ ] **Đổi hoặc vô hiệu hóa toàn bộ tài khoản demo** (mật khẩu seed `Demo@12345`) trước khi public.
- [ ] `ss -tlnp` xác nhận chỉ `80/443` public; `5000/8000/11434` chỉ loopback; security group không mở `5432`.
- [ ] `.env.prod` quyền `600`, không có secret trong `git status`; RDS TLS dùng `VerifyFull` không dùng `Trust Server Certificate=true`.

## 13. Ghi chú bảo mật

- Không commit `.env.prod`, `certs/*.pem`, `data/`, models, `node_modules`, `dist`. Chỉ commit `.env.prod.example` với placeholder.
- Secret production chỉ nằm trong `.env.prod` trên EC2 (hoặc secret manager nếu bổ sung sau); luân chuyển `Jwt__Secret`, `Auth__OtpSecret`, `Identity__HashKey`, `SePay__WebhookApiKey`, mật khẩu SMTP/DB/eKYC khi có lộ lọt.
- Tài khoản seed có mật khẩu `Demo@12345` (15 tài khoản demo) phải đổi hoặc vô hiệu hóa trước khi mở public; dữ liệu hiện là demo-simulated.
- `Ekyc__*` credentials chỉ đặt qua env; không lưu DB, không commit.
- Giữ `ASPNETCORE_ENVIRONMENT=Production`, `DemoClock__Enabled=false`; health `/health` không lộ thông tin nội bộ.
- Nếu Cloudflare proxy: bật SSL Full (strict), cân nhắc real IP để rate limit theo IP người dùng thật.
