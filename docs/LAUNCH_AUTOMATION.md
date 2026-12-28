# أتمتة الإطلاق — Supabase + Firebase + Railway + Cloudflare (`sooqflare.com`)

## 1. ما تم تجهيزه تلقائيًا بالكود (بدون تدخل يدوي)
- **Supabase Database (مع دعم Pooler):** `PrismaService` يقرأ `DATABASE_URL` من البيئة فقط (يدعم Supabase Transaction/Session Pooler عبر `?pgbouncer=true`) مع إغلاق آمن وفحص صحة فعلي (`SELECT 1`).
- **Supabase Storage + CDN لصور الإعلانات:** `StorageService` يرفع الصور إلى Bucket `listing-images` عبر `SUPABASE_URL` و`SUPABASE_SERVICE_ROLE_KEY`، ويدعم `SUPABASE_CDN_URL` (مثل `https://cdn.sooqflare.com`) لتقديم روابط الصور عبر Cloudflare CDN، ويرجع HTTP 503 نظيفًا وحالة `degraded` بـ `/health` إذا كانت المفاتيح غير مضبوطة.
- **Firebase Cloud Messaging (FCM HTTP v1):** `FcmService` يرسل إشعارات Push بمفتاح الخدمة من البيئة فقط (`FIREBASE_SERVICE_ACCOUNT_JSON` أو المتغيرات الثلاثة المقسّمة) ويرجع حالة `degraded` نظيفة عند غياب المفاتيح، وFlutter يسجّل توكن الجهاز تلقائيًا على `POST /notifications/push-token` بعد تسجيل الدخول.
- **Cloudflare + CORS الإنتاج (`sooqflare.com`):** `api/src/core/cors.config.ts` يقيّد CORS في `NODE_ENV=production` بنطاقات `sooqflare.com` فقط (`https://sooqflare.com`, `https://www.sooqflare.com`, `https://admin.sooqflare.com`, `https://api.sooqflare.com` أو `CORS_ORIGINS`).
- **Railway:** `railway.toml` + `api/railway.toml` + `api/Dockerfile` + `apps/web/railway.toml` + `apps/web/Dockerfile` مع `GET /health` في الـ API و`/admin` في الويب وقالب `.env.production.example` بدون أي قيم حقيقية.

---

## 2. خطة الدومين وDNS على Cloudflare (`sooqflare.com`)

### سجلات DNS المطلوبة
| السجل | النوع | الاسم (Host) | الوجهة (Target) | Cloudflare Proxy | الغرض |
|---|---|---|---|---|---|
| API | `CNAME` | `api` (`api.sooqflare.com`) | رابط Railway Custom Domain لخدمة `api` | Proxied (سحابة برتقالية) | واجهة الباك إند NestJS |
| لوحة الأدمن | `CNAME` | `admin` (`admin.sooqflare.com`) | رابط Railway Custom Domain لخدمة `web` | Proxied (سحابة برتقالية) | لوحة إدارة Next.js (`/admin`) |
| الجذر | `CNAME` (Flattening) | `@` (`sooqflare.com`) | رابط Railway Custom Domain لخدمة `web` | Proxied (سحابة برتقالية) | الموقع الرئيسي |
| `www` | `CNAME` | `www` (`www.sooqflare.com`) | `sooqflare.com` | Proxied (سحابة برتقالية) | تحويل/عرض الموقع مع `www` |
| CDN الصور (اختياري) | `CNAME` | `cdn` (`cdn.sooqflare.com`) | `<project-ref>.supabase.co` | Proxied (سحابة برتقالية) | تسريع وتخزين صور Supabase Storage عبر `SUPABASE_CDN_URL` |

### إعدادات SSL والأمان على Cloudflare
- **SSL/TLS Encryption Mode:** **Full (strict)** (لأن Railway وSupabase يقدمان شهادات TLS صالحة).
- **Always Use HTTPS:** مفعّل (On).
- **Automatic HTTPS Rewrites:** مفعّل (On).
- **Minimum TLS Version:** TLS 1.2 أو أعلى، مع تفعيل **HSTS** بعد التأكد من عمل كل النطاقات الفرعية عبر HTTPS.
- **Cache Rule (اختياري لـ `cdn.sooqflare.com`):** تخزين مؤقت لـ `/storage/v1/object/public/*` مع احترام رؤوس `Cache-Control`.

---

## 3. الخطوات التي تحتاج حسابات أنس فقط (4 خطوات)

> **حالة النشر الحالية:** الكود، صور Docker، مطابقة متغيرات البيئة، وفحص `/health` بدون مفاتيح تم التحقق منها محليًا فقط. **لم يتم النشر الفعلي على Supabase/Firebase/Railway/Cloudflare بعد** لأن إنشاء المشاريع وربط الدومين يتطلب تسجيل دخول أنس.

### الخطوة 1: حساب Supabase (قاعدة البيانات + تخزين الصور)
1. سجّل دخولك إلى [Supabase](https://supabase.com) وأنشئ مشروعًا باسم `maydan`.
2. من **Settings → Database → Connection string** انسخ رابط **Transaction Pooler** (`:6543?pgbouncer=true&connection_limit=1&sslmode=require`) لـ `DATABASE_URL` ورابط **Direct** (`:5432`) لـ `DIRECT_URL`.
3. من **Settings → API** انسخ `Project URL` (`SUPABASE_URL`) و`service_role` key (`SUPABASE_SERVICE_ROLE_KEY`).
4. من **Storage** أنشئ Bucket عام باسم `listing-images`.

### الخطوة 2: حساب Firebase (إشعارات Push)
1. سجّل دخولك إلى [Firebase Console](https://console.firebase.google.com) وأنشئ مشروعًا باسم `maydan`.
2. من **Project Settings → Service accounts → Generate new private key** نزّل ملف JSON وضعه في `FIREBASE_SERVICE_ACCOUNT_JSON`.
3. أضف تطبيق Android (`com.maydan`) وتطبيق iOS ونزّل `google-services.json` و`GoogleService-Info.plist` لبناء تطبيق الموبايل.

### الخطوة 3: حساب Railway (استضافة API + الويب تلقائيًا من GitHub)
1. سجّل دخولك إلى [Railway](https://railway.app) واربط مستودع `anasOmari/maydan` (فرع `main`).
2. أنشئ خدمتين:
   - **`api`** (Root Directory = `api`): أضف Custom Domain `api.sooqflare.com` والصق متغيرات البيئة من `.env.production.example` (`NODE_ENV=production`, `JWT_SECRET`, `CORS_ORIGINS`, `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, `SUPABASE_CDN_URL`, `FIREBASE_SERVICE_ACCOUNT_JSON`).
   - **`web`** (Root Directory = `apps/web`): أضف Custom Domains `admin.sooqflare.com` و`sooqflare.com` و`www.sooqflare.com`، واضبط `NEXT_PUBLIC_API_URL=https://api.sooqflare.com`.
3. نفّذ `npx prisma migrate deploy` مرة واحدة ضد `DIRECT_URL`.

### الخطوة 4: حساب Cloudflare (ربط `sooqflare.com`)
1. سجّل دخولك إلى [Cloudflare](https://dash.cloudflare.com) وافتح منطقة `sooqflare.com`.
2. أضف سجلات `CNAME` في الجدول أعلاه (`api`, `admin`, `@`, `www` واختياريًا `cdn`) بالوجهات التي يعطيها Railway (وSupabase لـ `cdn`).
3. اضبط **SSL/TLS → Full (strict)** وفعّل **Always Use HTTPS**، ثم تحقّق من `GET https://api.sooqflare.com/health` → يجب أن يعيد `{"status":"ok","database":"up","services":{"storage":{"status":"ready"},"push":{"status":"ready"}}}`.
