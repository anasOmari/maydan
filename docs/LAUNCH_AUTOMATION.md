# أتمتة الإطلاق — Supabase + Firebase + Railway (T31)

## 1. ما تم تجهيزه تلقائيًا بالكود (بدون تدخل يدوي)
- **Supabase Database (مع دعم Pooler):** `PrismaService` يقرأ `DATABASE_URL` من البيئة فقط (يدعم Supabase Transaction/Session Pooler عبر `?pgbouncer=true`) ويغلق الاتصالات بأمان (`OnModuleDestroy`) مع فحص صحة فعلي (`SELECT 1`).
- **Supabase Storage لصور الإعلانات:** `StorageService` يرفع الصور تلقائيًا إلى Bucket في Supabase عبر `SUPABASE_URL` و`SUPABASE_SERVICE_ROLE_KEY` و`SUPABASE_STORAGE_BUCKET` (افتراضيًا `listing-images`) بدون أي أسرار بالكود، مع fallback محلي تلقائي في التطوير وCI.
- **Firebase Cloud Messaging (FCM HTTP v1):** `FcmService` يوقّع JWT للوصول إلى FCM v1 عبر `FIREBASE_SERVICE_ACCOUNT_JSON` (أو المتغيرات الثلاثة المقسّمة) من البيئة فقط، و`NotificationsService.create` يرسل الإشعار تلقائيًا لكل جهاز مسجّل.
- **تسجيل توكن الجهاز من Flutter:** `Api.registerPushToken` + `features/notifications` (Feature-First + Riverpod) يسجّل توكن الجهاز تلقائيًا على `POST /notifications/push-token` بعد تسجيل الدخول.
- **Railway:** `railway.toml` + `api/railway.toml` + `api/Dockerfile` + `apps/web/railway.toml` + `apps/web/Dockerfile` مع `GET /health` في الـ API و`/admin` في الويب، وقالب متغيرات البيئة في `.env.production.example` بدون أي قيم حقيقية.

---

## 2. الخطوات التي تحتاج حسابات أنس فقط (3 خطوات)

> **حالة النشر الحالية:** الكود والإعدادات جاهزة ومختبرة محليًا، **ولم يتم النشر الفعلي على Railway/Supabase/Firebase بعد** لأن إنشاء المشاريع ونسخ المفاتيح يتطلب تسجيل دخول أنس.

### الخطوة 1: حساب Supabase (قاعدة البيانات + تخزين الصور)
1. سجّل دخولك إلى [Supabase](https://supabase.com) وأنشئ مشروعًا جديدًا باسم `maydan`.
2. من **Settings → Database → Connection string** انسخ:
   - رابط **Transaction Pooler** (منفذ `6543` مع `?pgbouncer=true&connection_limit=1&sslmode=require`) لوضعه في `DATABASE_URL`.
   - رابط **Direct / Session** (منفذ `5432`) لتشغيل `npx prisma migrate deploy` مرة أولى.
3. من **Settings → API** انسخ `Project URL` (`SUPABASE_URL`) و`service_role` key (`SUPABASE_SERVICE_ROLE_KEY`).
4. من **Storage** أنشئ Bucket عام باسم `listing-images` (القراءة عامة للصور، والرفع محصور بالباك إند فقط).

### الخطوة 2: حساب Firebase (إشعارات Push)
1. سجّل دخولك إلى [Firebase Console](https://console.firebase.google.com) وأنشئ مشروعًا جديدًا باسم `maydan`.
2. من **Project Settings → Service accounts → Generate new private key** نزّل ملف JSON وضعه في متغير البيئة `FIREBASE_SERVICE_ACCOUNT_JSON` (كما هو أو Base64).
3. لتفعيل استلام الإشعارات على أجهزة Android/iOS، أضف تطبيق Android (`com.maydan`) وتطبيق iOS ونزّل `google-services.json` و`GoogleService-Info.plist` في مجلد التطبيق عند بناء الإصدار.

### الخطوة 3: حساب Railway (استضافة API + لوحة الأدمن تلقائيًا من GitHub)
1. سجّل دخولك إلى [Railway](https://railway.app) وأنشئ مشروعًا جديدًا واربطه بمستودع GitHub: `anasOmari/maydan` (فرع `main`).
2. أنشئ خدمتين داخل المشروع (كل push على `main` ينشر تلقائيًا):
   - **خدمة `api`:** Root Directory = `api` (يقرأ `api/railway.toml` و`api/Dockerfile` ويفحص `GET /health`). الصق متغيرات البيئة من `.env.production.example` (`NODE_ENV`, `JWT_SECRET`, `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, `FIREBASE_SERVICE_ACCOUNT_JSON`).
   - **خدمة `web`:** Root Directory = `apps/web` (يقرأ `apps/web/railway.toml` و`apps/web/Dockerfile`). أضف `NEXT_PUBLIC_API_URL=<رابط خدمة api على Railway>`.
3. بعد أول نشر، نفّذ هجرة قاعدة البيانات مرة واحدة ضد رابط Supabase المباشر (`DIRECT_URL`) ثم تحقّق من `GET https://<api-domain>/health` → يجب أن يعيد `{"status":"ok","database":"up"}`.
