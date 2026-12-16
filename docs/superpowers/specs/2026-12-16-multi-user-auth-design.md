# Thiết kế: Đa người dùng và đăng nhập (giai đoạn 1)

Ngày: 2026-12-16 · Trạng thái: chờ chủ sản phẩm duyệt

## 1. Mục đích và lý do

VocabFlow đang là ứng dụng một người dùng, chạy trên một máy, không đăng nhập (đặc tả gốc: "Local-only, single
user, no auth"). Chủ sản phẩm muốn biến nó thành **sản phẩm công khai, ai cũng đăng ký được, sau này host trên
AWS**. Mỗi người có tài khoản riêng và toàn bộ tiến độ học riêng.

Công việc chia làm ba giai đoạn, làm tuần tự. Tài liệu này chỉ thiết kế **giai đoạn 1**:

| Giai đoạn | Nội dung                                                                                                  |
| --------- | --------------------------------------------------------------------------------------------------------- |
| **1**     | Tài khoản (email + mật khẩu, Google), phân quyền admin, tách mọi dữ liệu học theo người dùng. Vẫn SQLite. |
| 2         | Sẵn sàng cho người lạ: xác minh email, quên mật khẩu qua email, giới hạn đăng nhập sai, xóa tài khoản.    |
| 3         | Lên AWS: PostgreSQL, Amazon SES, HTTPS, tên miền.                                                         |

## 2. Quyết định đã chốt

Do chủ sản phẩm quyết trong hội thoại:

- Đăng nhập bằng **email + mật khẩu** và **Google**.
- Sản phẩm **công khai**, ai cũng tự đăng ký; host trên AWS sau.
- **Chỉ admin và người được admin cấp quyền mới dùng được AI** (vì AI chạy bằng khóa OpenAI của chủ sản phẩm).
- **Tự viết phần xác thực**, không dùng Better Auth hay Auth.js (xem mục 6).

Do người thiết kế đề xuất, chủ sản phẩm chưa phản đối (đánh dấu để duyệt lại):

- Chia ba giai đoạn như bảng trên.
- **Thư viện 106 mục hiện có thành kho chung, chỉ admin sửa.** Mục từ người dùng tự thêm hoặc nhập là của riêng họ.
- **Người đầu tiên đăng ký trở thành admin và nhận toàn bộ dữ liệu học hiện có** (với điều kiện ở mục 7.6).
- Không gửi email trong giai đoạn 1: quên mật khẩu thì đăng nhập bằng Google hoặc nhờ admin đặt lại.
- Cùng một email đã được Google xác minh thì gộp vào cùng một tài khoản.

## 3. Mục tiêu

1. Đăng ký, đăng nhập, đăng xuất bằng email + mật khẩu; đăng nhập/đăng ký bằng Google; đổi mật khẩu; đặt mật khẩu
   cho tài khoản chỉ có Google.
2. Mọi dữ liệu học (lịch ôn, trạng thái từ, từ yếu, phiên học, lượt làm bài, XP, thành tích, cài đặt, hồ sơ, bộ
   sưu tập, lộ trình, hội thoại AI, lịch sử nhập, sao lưu) thuộc về đúng một người dùng.
3. Hai vai trò: `USER` và `ADMIN`. Admin có trang quản lý người dùng: xem danh sách, cấp/thu quyền AI, khóa/mở
   tài khoản, đặt lại mật khẩu, phong/gỡ admin.
4. Dữ liệu hiện có trong `data/vocabflow.db` được giữ nguyên và chuyển cho tài khoản admin đầu tiên.
5. Mọi tính năng học hiện có chạy y như cũ sau khi đăng nhập. Toàn bộ test hiện có vẫn xanh (sửa cho có người dùng).
6. Ứng dụng vẫn chạy đầy đủ khi thiếu cấu hình Google (nút Google ẩn) và khi thiếu khóa OpenAI.

## 4. Không làm trong giai đoạn 1

Gửi email (xác minh, quên mật khẩu); giới hạn số lần đăng nhập sai; xóa tài khoản do người dùng tự làm; trang
quyền riêng tư; PostgreSQL; deploy AWS; HTTPS; xác thực hai lớp; nhà cung cấp đăng nhập khác ngoài Google; nhóm,
tổ chức, chia sẻ dữ liệu giữa người dùng; bảng xếp hạng; hồ sơ công khai.

Vì giai đoạn 1 chưa có giới hạn đăng nhập sai và chưa có HTTPS, **không được mở ra Internet trước khi xong giai
đoạn 2 và 3**. README phải ghi rõ điều này.

## 5. Coi là thất bại dù vẫn "chạy được"

- Một người dùng đọc hoặc sửa được dữ liệu học, mục từ riêng, hội thoại AI, sao lưu… của người khác, qua bất kỳ
  trang, API, tham số id hay đường tắt nào.
- Một người chưa được cấp quyền kích hoạt được một lệnh gọi AI tốn tiền (kể cả qua nhập từ, bổ sung từ, bài đọc,
  chấm câu, gia sư).
- Mất hoặc hỏng dữ liệu học hiện có khi nâng cấp.
- Mật khẩu, mã băm, token phiên, mã OAuth xuất hiện trong log, sao lưu, phản hồi API hay mã phía trình duyệt.
- Đăng nhập Google chiếm được một tài khoản mật khẩu chỉ nhờ trùng email chưa xác minh.
- Người lạ trở thành admin trên bản cài công khai.

## 6. Các hướng đã cân nhắc

| Hướng                                    | Ưu                                                                                        | Nhược                                                                                                    | Kết quả                |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------- |
| A. Better Auth 1.7                       | Có sẵn mật khẩu, Google, gộp tài khoản, phiên DB, admin, rate limit; hợp Next 16/Prisma 7 | Thêm thư viện còn mới, bảng riêng phải ghép vào schema                                                   | Người thiết kế đề xuất |
| **B. Tự viết (`fetch` + `node:crypto`)** | Toàn quyền kiểm soát, ít phụ thuộc, hiểu rõ từng dòng                                     | Tự chịu mọi chi tiết bảo mật: CSRF, xoay vòng phiên, quy tắc gộp tài khoản, chống dò                     | **Chủ sản phẩm chọn**  |
| C. Auth.js v5                            | Phổ biến                                                                                  | Vẫn beta; không khuyến khích mật khẩu và buộc phiên JWT khi dùng mật khẩu; mặc định chặn gộp email trùng | Loại                   |

Hệ quả của hướng B: phần bảo mật phải nằm gọn trong một module nhỏ (`src/server/auth/**`), có test đơn vị cho từng
quy tắc ở mục 7, và không thêm thư viện: giao thức OAuth với Google viết tay bằng `fetch` (ban đầu định dùng Arctic, nhưng
npm đánh dấu gói này "không còn được hỗ trợ" nên bỏ, 2026-12-16), băm mật khẩu bằng **`node:crypto` scrypt**.

## 7. Thiết kế

### 7.1 Ràng buộc kỹ thuật phải tôn trọng

- Next.js 16: file chặn yêu cầu tên là `src/proxy.ts` (không còn `middleware.ts`). Proxy chỉ kiểm tra lạc quan (có
  cookie phiên hay không) để chuyển hướng; **việc kiểm tra thật nằm ở tầng server gần dữ liệu** (theo hướng dẫn
  `node_modules/next/dist/docs/app/guides/authentication.md`).
- Quy ước hiện có (CLAUDE.md): route bọc bằng `route()`, body kiểm bằng Zod, mọi ghi đi qua `withWriteLock()` và
  `prisma.$transaction` khi nhiều bảng, log không chứa nội dung người học hay bí mật.
- Giai đoạn 3 sẽ chuyển sang PostgreSQL: code mới không dùng tính năng chỉ SQLite có. Ràng buộc unique không dựa
  vào cột nullable (vì NULL không trùng nhau trong cả hai hệ).
- Bí mật chỉ ở biến môi trường: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `APP_URL`, `ADMIN_EMAIL`. Không cần
  khóa ký phiên: token phiên là chuỗi ngẫu nhiên, CSDL chỉ lưu bản băm. Thêm vào `.env.example` với giá trị trống và chú thích.

### 7.2 Bảng mới

```prisma
model User {
  id            String    @id @default(cuid())
  email         String    @unique          // luôn lưu chữ thường, đã trim
  emailVerified DateTime?                  // đặt khi Google xác nhận email; giai đoạn 2 thêm xác minh qua thư
  name          String?
  image         String?                    // ảnh từ Google, chỉ là URL
  passwordHash  String?                    // null nếu chỉ dùng Google
  role          String    @default("USER") // USER | ADMIN
  aiAccess      Boolean   @default(false)  // admin luôn được coi là có quyền
  disabledAt    DateTime?                  // bị khóa: không đăng nhập được, phiên bị hủy
  claimedAt     DateTime?                  // null chỉ với tài khoản "chủ cũ" chưa được nhận (mục 7.6)
  createdAt     DateTime  @default(now())
  lastLoginAt   DateTime?
}

model OAuthAccount {
  id                String   @id @default(cuid())
  userId            String
  provider          String   // "google"
  providerAccountId String   // Google "sub"
  createdAt         DateTime @default(now())
  @@unique([provider, providerAccountId])
  @@index([userId])
}

model AuthSession {
  id         String   @id      // SHA-256 (hex) của token ngẫu nhiên; token gốc chỉ nằm trong cookie
  userId     String
  createdAt  DateTime @default(now())
  expiresAt  DateTime
  lastSeenAt DateTime @default(now())
  userAgent  String?  // cắt 200 ký tự, chỉ để người dùng nhận ra thiết bị
  @@index([userId])
}

model SystemSetting {  // cấu hình toàn hệ thống, chỉ admin sửa
  key       String   @id
  value     Json
  updatedAt DateTime @updatedAt
}
```

Mọi quan hệ tới `User` dùng `onDelete: Cascade`.

### 7.3 Tách dữ liệu hiện có theo người dùng

| Bảng                                                                                                     | Thay đổi                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UserProfile`                                                                                            | Khóa chính `id Int = 1` → `userId`. Mỗi người một hồ sơ, tạo khi đăng ký với giá trị mặc định hiện có.                                                                                                                                                                                                                                                                                                |
| `Setting`                                                                                                | Khóa `key` → `@@id([userId, key])`. Chứa cài đặt cá nhân và `progress.refreshedDay`.                                                                                                                                                                                                                                                                                                                  |
| `SystemSetting` (mới)                                                                                    | Nhận các trường AI toàn hệ thống từ `appSettingsSchema` (mục 7.8).                                                                                                                                                                                                                                                                                                                                    |
| `RoadmapCategory`                                                                                        | Giữ làm danh mục chung (tên, mặc định). Bật/tắt, ưu tiên, mục tiêu chuyển sang bảng mới `UserCategoryPref(userId, categoryKey)`; thiếu dòng thì dùng mặc định.                                                                                                                                                                                                                                        |
| `Vocabulary`                                                                                             | Thêm `ownerId String?` (null = kho chung) và `ownerScope String` (`"shared"` hoặc userId). `normalizedKey @unique` → `@@unique([ownerScope, normalizedKey])`. Chuyển mọi trường thuộc người học sang `VocabularyProgress`: `queuedAt`, `introducedAt`, `knownAt`, `isFavorite`, `personalNotes`, `sourceContext`. `archivedAt` và trạng thái ARCHIVED giữ ở mục từ (việc của người quản lý nội dung). |
| `VocabularyProgress`                                                                                     | Khóa `vocabularyId` → `@@id([userId, vocabularyId])`; nhận thêm sáu trường trên và `hiddenAt DateTime?` ("đừng cho tôi học từ này nữa", riêng từng người). Yêu thích, ghi chú cá nhân, ngữ cảnh gặp từ, ẩn từ đều sửa được trên cả mục kho chung, vì chúng là của người học chứ không phải của mục từ.                                                                                                |
| `Flashcard`                                                                                              | Thêm `userId`; `@@unique([senseId, kind])` → `@@unique([userId, senseId, kind])`. Thẻ tạo khi người đó được giới thiệu từ (`ensureCardsForVocabulary` nhận userId).                                                                                                                                                                                                                                   |
| `ReviewLog`, `ExerciseAttempt`                                                                           | Thêm `userId`; `clientRequestId @unique` → `@@unique([userId, clientRequestId])`.                                                                                                                                                                                                                                                                                                                     |
| `LearningSession`                                                                                        | Thêm `userId`. `LearningSessionItem` thuộc theo phiên.                                                                                                                                                                                                                                                                                                                                                |
| `DailyProgress`                                                                                          | `dayKey @id` → `@@id([userId, dayKey])`.                                                                                                                                                                                                                                                                                                                                                              |
| `XpEvent`                                                                                                | Thêm `userId`; `key @unique` → `@@unique([userId, key])`.                                                                                                                                                                                                                                                                                                                                             |
| `Achievement`                                                                                            | Giữ làm danh mục chung. `UserAchievement` → `@@id([userId, achievementKey])`.                                                                                                                                                                                                                                                                                                                         |
| `Tag`                                                                                                    | Thêm `ownerScope` như `Vocabulary`; `name @unique` → `@@unique([ownerScope, name])`. Người dùng thấy tag chung và tag của mình; tag tạo trên mục riêng là riêng.                                                                                                                                                                                                                                      |
| `Topic`                                                                                                  | Giữ chung, do admin quản lý. Người dùng chỉ chọn chủ đề có sẵn cho mục riêng, không tạo mới (tránh lộ dữ liệu riêng qua tên chủ đề).                                                                                                                                                                                                                                                                  |
| `Collection`                                                                                             | Thêm `userId`; `name @unique` → `@@unique([userId, name])`. `CollectionItem` thuộc theo bộ sưu tập.                                                                                                                                                                                                                                                                                                   |
| `Exercise`                                                                                               | Thêm `userId String?`: bài AI sinh cho một người thuộc người đó; null là bài dùng chung.                                                                                                                                                                                                                                                                                                              |
| `AIConversation`, `ImportJob`                                                                            | Thêm `userId`. `AIMessage`, `ImportJobItem` thuộc theo cha.                                                                                                                                                                                                                                                                                                                                           |
| `AIUsageLog`                                                                                             | Thêm `userId` (ai gây ra chi phí). Ngân sách ngày/tháng vẫn tính trên tổng hệ thống.                                                                                                                                                                                                                                                                                                                  |
| `AIResponseCache`                                                                                        | Thêm `userId`; userId nằm trong đầu vào của khóa băm, để câu trả lời của người này không bao giờ trả cho người khác.                                                                                                                                                                                                                                                                                  |
| Nội dung mục từ (`VocabularySense`, ví dụ, đồng nghĩa, collocation, họ từ, ghi chú, phát âm, tag, topic) | Không đổi: thuộc theo mục từ.                                                                                                                                                                                                                                                                                                                                                                         |

### 7.4 Quy tắc truy cập dữ liệu

- **Một điểm vào duy nhất:** `requireUser()` trong `src/server/auth/current-user.ts` đọc cookie, tra
  `AuthSession`, trả `{ id, role, aiAccess, ... }` hoặc ném `AppError("UNAUTHORIZED")` (401). Thêm mã lỗi
  `UNAUTHORIZED` và `FORBIDDEN` (403) vào bảng ánh xạ của `route()`.
- **Truyền rõ ràng:** mọi service đọc/ghi dữ liệu người học nhận `userId` làm tham số đầu tiên và luôn lọc theo nó.
  Không dùng "người dùng hiện tại" ngầm qua biến toàn cục hay AsyncLocalStorage, để code review thấy được.
- **Truy cập theo id phải kiểm chủ sở hữu:** tìm theo `{ id, userId }`, không tìm theo `id` rồi mới so. Không thấy
  thì trả 404 (không lộ là bản ghi tồn tại).
- **Mục từ người dùng nhìn thấy:** kho chung (`ownerId = null`) **ở trạng thái READY và chưa lưu trữ**, cộng mọi mục
  của chính họ. Admin thấy cả mục kho chung chưa READY hoặc đã lưu trữ. Sửa nội dung, xóa, lưu trữ, bổ sung bằng AI,
  đánh "đã xác minh": kho chung chỉ admin; mục riêng chỉ chủ sở hữu. Trường cá nhân ở `VocabularyProgress` (yêu
  thích, ghi chú, ngữ cảnh, ẩn) thì ai cũng sửa được cho chính mình trên mọi mục họ nhìn thấy.
- **Nhập hoặc thêm nhanh một từ đã có trong kho chung (và người dùng nhìn thấy nó):** không tạo bản riêng trùng. Từ
  đó được xếp vào hàng học của người dùng, ngữ cảnh họ dán vào lưu thành `sourceContext` của họ; ví dụ hay nội dung
  khác họ gửi kèm bị bỏ, và bản nháp nhập hiện rõ "đã có trong kho chung". Nếu mục kho chung trùng tên nhưng họ không
  nhìn thấy (chưa READY hoặc đã lưu trữ) thì tạo mục riêng như từ mới. Admin nhập thì vào kho chung.
- **Bảo vệ lịch sử học khi admin sửa kho chung:** khi đã có bất kỳ người dùng nào có thẻ hoặc lượt ôn trên một mục
  kho chung, admin không được xóa hẳn mục đó và không được xóa một nghĩa có thẻ (vì xóa dây chuyền sẽ mất lịch ôn của
  mọi người). Admin chỉ được sửa nội dung, thêm nghĩa, hoặc lưu trữ. Mục kho chung bị lưu trữ không còn được giới
  thiệu cho người mới, nhưng ai đã học thì thẻ vẫn ôn tiếp bình thường. Mục riêng: chủ sở hữu xóa được như hiện nay.
- **Trang:** layout của nhóm `(app)` và `(focus)` gọi `requireUser()`; chưa đăng nhập thì chuyển về `/login?next=…`
  (chỉ nhận đường dẫn nội bộ bắt đầu bằng `/`).
- **API công khai** (không cần đăng nhập): `/api/health`, các route trong `/api/auth/**`.
- **Admin:** `requireAdmin()` cho `/api/admin/**`, trang `/admin`, sửa kho chung, `SystemSetting`.
- **Quyền AI:** `requireAiAccess(user)` được gọi trong tầng runtime AI (`src/server/ai/runtime.ts`), là chốt chặn
  chung cho mọi tính năng gọi AI, không phụ thuộc từng route nhớ kiểm tra. Quyền = `role === "ADMIN" || aiAccess`.
  Thiếu quyền thì 403 với mã `AI_NOT_ALLOWED`; giao diện ẩn hoặc vô hiệu các nút AI và hiện "Tài khoản của bạn chưa
  được cấp quyền dùng AI".

### 7.5 Xác thực

**Mật khẩu**

- Băm bằng `crypto.scrypt` (N=2^15, r=8, p=1, salt 16 byte, khóa 64 byte), lưu dạng
  `scrypt$N$r$p$saltB64$hashB64`. So sánh bằng `timingSafeEqual`. Định dạng có tham số để sau này tăng độ khó.
- Mật khẩu 10–128 ký tự. Không có quy tắc phức tạp khác.
- Đăng nhập sai trả cùng một thông báo cho "không có email" và "sai mật khẩu", và vẫn chạy băm với mã giả khi không
  có người dùng (thời gian phản hồi như nhau).

**Phiên đăng nhập**

- Token 32 byte ngẫu nhiên (`crypto.randomBytes`), mã hóa base64url, đặt trong cookie `vf_session`:
  `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` khi `APP_URL` là https. Thời hạn 30 ngày, tự gia hạn khi còn dưới
  15 ngày và có hoạt động. CSDL chỉ lưu SHA-256 của token.
- Tạo phiên mới (token mới) mỗi lần đăng nhập. Đăng xuất xóa dòng phiên và cookie.
- Đổi mật khẩu, bị khóa, hoặc admin đặt lại mật khẩu: hủy mọi phiên khác của người đó.
- `lastSeenAt` cập nhật tối đa một lần mỗi 5 phút mỗi phiên, để không ghi CSDL mỗi yêu cầu.
- Trang tài khoản liệt kê các phiên đang mở (thiết bị, lần cuối hoạt động) và cho đăng xuất từng phiên.

**Chống giả mạo yêu cầu (CSRF)**

- Mọi yêu cầu ghi (`POST`, `PUT`, `PATCH`, `DELETE`) tới `/api/**` phải có header `Origin` trùng với `APP_URL`
  (hoặc trùng host của yêu cầu khi `APP_URL` trống trong môi trường dev). Kiểm trong `route()` để không route nào
  lọt. Cộng thêm `SameSite=Lax`.

**Google (OAuth 2.0 + OpenID Connect, viết tay bằng `fetch`)**

- `GET /api/auth/google` tạo `state` và PKCE `codeVerifier`, lưu vào cookie ngắn hạn (10 phút, HttpOnly), cùng
  `next`, rồi chuyển hướng sang Google với scope `openid email profile`.
- `GET /api/auth/google/callback` kiểm `state`, đổi `code` lấy token, đọc ID token. Chỉ chấp nhận khi
  `email_verified === true`.
- Quy tắc gộp tài khoản, theo thứ tự:
  1. Đã có `OAuthAccount(google, sub)` → đăng nhập người đó.
  2. Có `User` cùng email → gắn tài khoản Google vào người đó, đặt `emailVerified`, đăng nhập. An toàn vì Google đã
     xác minh email, và người đăng ký mật khẩu trước đó chưa từng chứng minh sở hữu email (giai đoạn 1 không có xác
     minh qua thư). Để chặn chiếm tài khoản ngược lại (ai đó đăng ký mật khẩu bằng email của người khác trước), khi
     gắn theo bước này **xóa `passwordHash` nếu tài khoản chưa có `emailVerified`** và hủy mọi phiên cũ; chủ thật
     đặt mật khẩu mới sau khi vào bằng Google.
  3. Không có → tạo `User` mới (`emailVerified` = now, không mật khẩu) + `OAuthAccount`, tạo hồ sơ và cài đặt mặc định.
- Thiếu `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` thì route trả 404 và nút Google không hiện.
- Redirect URI: `${APP_URL}/api/auth/google/callback`. Google chỉ chấp nhận `http://localhost…` hoặc https với tên
  miền thật; README ghi rõ và có hướng dẫn tạo OAuth client.

**Đăng ký bằng email**

- Mở cho mọi người. Tạo `User` (`emailVerified` = null), hồ sơ và cài đặt mặc định, đăng nhập luôn.
- Từ chối email thuộc đuôi `.invalid` (dành cho tài khoản chủ cũ).

### 7.6 Chuyển dữ liệu hiện có và admin đầu tiên

- Một migration Prisma duy nhất cho giai đoạn này. Nó tạo bảng mới, thêm cột, và tạo sẵn một người dùng "chủ cũ":
  `id = "legacy-owner"`, `email = "owner@vocabflow.invalid"`, `role = ADMIN`, `claimedAt = null`, không mật khẩu.
  Mọi dòng dữ liệu học hiện có được gán `userId = "legacy-owner"`; `queuedAt/introducedAt/knownAt` được chép sang
  `VocabularyProgress` của người đó; mọi mục từ hiện có thành kho chung.
- Cài mới (CSDL trống) vẫn tạo người dùng này, nên luồng giống hệt.
- **Nhận tài khoản chủ cũ bằng mã cài đặt:** khi còn tài khoản `claimedAt = null`, server sinh một mã cài đặt ngẫu
  nhiên dùng một lần, chỉ in ra console của server lúc khởi động (không ghi vào log file, không trả qua API; lưu băm
  trong `SystemSetting`, đổi mã mỗi lần khởi động). Trang `/register` có ô "Mã cài đặt (chỉ dành cho quản trị viên)".
  Đăng ký (email hoặc Google) kèm đúng mã thì nhận tài khoản chủ cũ: đặt email, mật khẩu hoặc liên kết Google,
  `claimedAt = now`, mã bị hủy. Từ đó người này là admin và sở hữu dữ liệu cũ. Đăng ký không có mã thành người dùng
  thường. Chỉ ai đọc được console server mới thành admin được, kể cả khi chưa có xác minh email.
- **`ADMIN_EMAIL` (tùy chọn) siết thêm:** nếu đặt, chỉ email đó dùng được mã cài đặt.
- **Lệnh dự phòng:** `pnpm admin:promote <email>` chạy trên máy chủ để phong admin cho một tài khoản đã có (khi lỡ mất
  mã, hoặc admin cuối cùng bị khóa).
- SQLite phải dựng lại các bảng đổi khóa chính, việc này **xóa trigger trên bảng đó**. Migration phải tạo lại đủ các
  trigger trong `20261216024947_integrity_checks` (READY cần completeness 100, rating, state, priority) và có test
  chứng minh trigger còn hoạt động sau migration.
- Trước khi chạy migration, `pnpm db:migrate` chép `data/*.db` thành `data/backups/pre-auth-<thời gian>.db`. Kiểm
  thử migration trên một bản chép của CSDL thật, không bao giờ trên chính `data/vocabflow.db`.
- Seed (`pnpm db:seed`) chỉ ghi kho chung và danh mục, không tạo dữ liệu người học.

### 7.7 Giao diện

- `/login`: email, mật khẩu, nút "Đăng nhập bằng Google" (nếu có cấu hình), liên kết sang đăng ký. Chú thích quên
  mật khẩu: "Đăng nhập bằng Google hoặc liên hệ quản trị viên".
- `/register`: tên, email, mật khẩu, nhập lại mật khẩu, nút Google.
- `/account`: đổi tên, đổi/đặt mật khẩu, tài khoản Google đã liên kết, phiên đang mở, quyền AI hiện tại.
- `/admin` (chỉ admin): bảng người dùng (email, vai trò, quyền AI, ngày tạo, lần đăng nhập cuối, trạng thái), tìm
  kiếm, cấp/thu quyền AI, khóa/mở, đặt mật khẩu tạm, phong/gỡ admin. Không cho admin tự gỡ quyền hay tự khóa nếu là
  admin cuối cùng.
- Thanh bên: tên và ảnh người dùng, menu "Tài khoản", "Quản trị" (admin), "Đăng xuất".
- Trang `/` cho người chưa đăng nhập chuyển về `/login`. Chưa cần trang giới thiệu công khai.
- Cài đặt: phần AI cấu hình hệ thống (giá token, ngân sách, model) chuyển sang `/admin`; người dùng chỉ còn
  bật/tắt AI cho chính mình (có hiệu lực khi được cấp quyền).
- Mỗi trang mới có trạng thái tải, rỗng và lỗi như các trang hiện có; giao diện tiếng Anh như phần còn lại của app.

### 7.8 Các phần khác bị ảnh hưởng

- **Cài đặt:** tách `appSettingsSchema` thành phần cá nhân (mục tiêu ngày, FSRS, phát âm, gợi ý, múi giờ, giao diện,
  nhắc học, bật AI cho mình, quy tắc phân loại) và `systemSettingsSchema` (provider, model, giá token, ngân sách,
  giới hạn token, thời gian chờ). Mỗi người có múi giờ riêng; ngày học tính theo múi giờ người đó.
- **Làm mới tiến độ hằng ngày** (`refreshProgressIfStale`, `refreshAllProgress`) chạy theo từng người khi người đó
  dùng app, không quét mọi người.
- **Sao lưu:** người dùng xuất và khôi phục (gộp/thay thế) **chỉ dữ liệu của mình**, cộng mục từ riêng của mình;
  file không chứa email, mật khẩu, phiên, liên kết OAuth của ai. Bản an toàn trước khi khôi phục vẫn giữ. Định dạng
  sao lưu tăng phiên bản; khôi phục vẫn nhận file định dạng một người dùng cũ (`data/backups/*.json`) và đưa toàn bộ
  dữ liệu học vào tài khoản đang đăng nhập. Mục từ trong file cũ: nếu người khôi phục là admin thì vào kho chung (gộp
  fill-only như hiện nay), người thường thì thành mục riêng. Không có "sao lưu toàn hệ thống" qua giao diện: chuyển
  máy trong giai đoạn 1 bằng cách chép file CSDL (README hướng dẫn), giai đoạn 3 sẽ có script chuyển SQLite →
  PostgreSQL riêng.
- **Xuất CSV/JSON, thống kê, lộ trình, lịch, kỷ lục, mục tiêu tuần, thành tích, nhắc học:** lọc theo người dùng.
- **Log:** thêm `userId` vào log yêu cầu; không bao giờ log email, mật khẩu, token, cookie.
- **Docker / compose:** thêm biến môi trường mới; vẫn chỉ nghe `127.0.0.1` trong giai đoạn 1.
- **Tài liệu:** README (cấu hình Google, `ADMIN_EMAIL`, cảnh báo chưa mở Internet), `DECISIONS.md` (ghi quyết định tự
  viết xác thực và kho chung), `PROGRESS.md`, `TESTING.md`, cập nhật CLAUDE.md (bỏ "no auth", thêm quy tắc userId).

### 7.9 Kiểm thử

- **Đơn vị:** băm và kiểm mật khẩu; tạo/kiểm/hết hạn/gia hạn phiên; kiểm Origin; quy tắc gộp Google (đủ ba nhánh,
  kể cả xóa mật khẩu chưa xác minh); quy tắc nhận tài khoản chủ cũ (có/không mã, sai mã, mã dùng lại, có/không `ADMIN_EMAIL`, qua Google);
  kiểm `next` chỉ nhận đường dẫn nội bộ; quyền AI.
- **Tích hợp, cô lập dữ liệu (bắt buộc):** tạo hai người dùng A và B. Với **mỗi** route API có tham số id hoặc trả
  dữ liệu học, B gọi bằng id của A phải nhận 404/403 và không thay đổi gì; danh sách của B không chứa dữ liệu của A.
  Test liệt kê route tự động từ `src/app/api/**/route.ts`, để route mới thêm sau mà thiếu test thì test hỏng.
- **Tích hợp, kho chung:** admin không xóa được mục hay nghĩa đã có người học; mục lưu trữ vẫn ôn được với người đã
  học; người thường không thấy mục kho chung chưa READY; yêu thích/ghi chú của A trên mục chung không hiện với B.
- **Tích hợp AI:** người chưa được cấp quyền gọi mọi route AI đều nhận 403 `AI_NOT_ALLOWED`, và provider mock ghi
  nhận không có lệnh gọi nào.
- **Migration:** chạy trên một bản chép của CSDL có dữ liệu mẫu; mọi dòng sang tài khoản chủ cũ; trigger còn chạy;
  số liệu học trước và sau giống nhau.
- **Test hiện có:** giữ nguyên ý nghĩa; helper tạo sẵn một người dùng và phiên.
- **Playwright:** đăng ký, đăng xuất, đăng nhập; chưa đăng nhập bị chuyển về `/login`; hai người trong hai trình
  duyệt không thấy tiến độ của nhau; admin cấp quyền AI và người kia thấy nút AI hoạt động (mock). Không test Google
  thật (không gọi dịch vụ ngoài); test luồng callback bằng ID token giả qua provider được tiêm vào.
- `pnpm verify` và `pnpm test:e2e` xanh. Docker build và chạy được.

## 8. Các quyết định do người thiết kế tự chốt sau vòng review

Người review đọc bản trước và nêu bảy điểm; người thiết kế đã tự quyết cả bảy (chủ sản phẩm duyệt lại):

1. Yêu thích, ghi chú cá nhân, ngữ cảnh gặp từ và "ẩn từ" là của từng người, kể cả trên mục kho chung.
2. Không có sao lưu toàn hệ thống qua giao diện; chuyển máy bằng chép file CSDL.
3. Nhận quyền admin bằng mã cài đặt in ở console server, thay vì "người đăng ký đầu tiên".
4. Admin không được xóa mục hay nghĩa kho chung đã có người học; chỉ sửa, thêm, lưu trữ.
5. Thêm hoặc nhập từ đã có trong kho chung chỉ xếp vào hàng học (giữ ngữ cảnh); người thường chỉ thấy mục chung READY.
6. Tag có phạm vi riêng như mục từ; chủ đề là danh mục chung do admin quản lý.
7. Sao lưu cũ vẫn khôi phục được vào tài khoản đang đăng nhập.

## 9. Để người xây dựng tự quyết

Tên file và cách chia module trong `src/server/auth/**`; cách tổ chức migration SQL (một hay vài bước trong cùng
một migration); giao diện chi tiết các trang mới theo hệ thống shadcn/ui hiện có; cách viết helper test; thứ tự
chuyển từng service sang nhận `userId`.
