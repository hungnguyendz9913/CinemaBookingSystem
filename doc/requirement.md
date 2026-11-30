# Software Requirements — Cinema Ticket Booking System

> Tài liệu đặc tả yêu cầu của đồ án học phần Phát triển ứng dụng Web.
> Nguồn: [web-project-short.pdf](https://drive.google.com/file/d/1-Ustz2Vgd2yeDJLJx6so6jfZPs45EFhr/view), 6 trang, SE@FIT.
> Tài liệu này diễn giải đề gốc để phục vụ triển khai và nghiệm thu; khi có khác biệt, đề gốc và xác nhận của giảng viên được ưu tiên. Các mã yêu cầu dưới đây do nhóm đặt để truy vết, không phải mã của đề gốc.

## 1. Mục tiêu và phạm vi

Xây dựng hệ thống đặt vé xem phim trực tuyến cho một chuỗi rạp tại Việt Nam, vận dụng kiến thức phân tích, thiết kế, lập trình, kiểm thử, bảo mật và triển khai ứng dụng web.

- Quy mô: 4–5 sinh viên, tổng thời lượng 160 giờ cho cả nhóm.
- Một ứng dụng React SPA và ba dịch vụ Express theo kiến trúc hướng dịch vụ (SOA): Core Service, Payment Service và Notification Service.
- Giao tiếp qua RESTful API dạng JSON có đặc tả OpenAPI; mỗi dịch vụ chỉ đọc/ghi cơ sở dữ liệu của chính mình.
- Chạy được bằng `docker compose up` và có bản triển khai cloud với URL công khai.
- Giao diện responsive, component module hóa và tái sử dụng; áp dụng hooks, lifecycle, side effects, component thuần khiết, Flux với Context và useReducer, đồng bộ dữ liệu, biểu mẫu và định tuyến SPA.
- Áp dụng API chuẩn HTTP, kiểm chứng đầu vào, logging, tài liệu API tự động, xác thực/phân quyền và bảo mật server-to-server.
- Phân biệt CSR và SSR, lựa chọn phù hợp và so sánh bằng số liệu đo được.

## 2. Vai trò và phân quyền

| Vai trò | Phạm vi và quyền chính |
| --- | --- |
| Guest | Xem phim, lịch chiếu, tìm kiếm; đặt vé không cần tài khoản; tra cứu và hủy vé bằng mã đặt chỗ. |
| Customer | Đã đăng ký và xác thực email; có quyền của guest; quản lý hồ sơ, xem lịch sử đặt vé, tự điền thông tin đặt vé. |
| Staff | Gắn với một cụm rạp; soát vé và xem danh sách khán giả của các suất chiếu thuộc cụm rạp mình. |
| Manager | Quản lý một cụm rạp; có quyền của staff; quản lý suất chiếu, xem đặt chỗ và báo cáo của cụm rạp mình. |
| Admin | Toàn quyền quản lý cụm rạp, phòng chiếu, phim, bảng giá, suất chiếu, đặt chỗ, người dùng và báo cáo. |

Phân quyền và giới hạn phạm vi cụm rạp phải được thực thi tại server, không chỉ ẩn/hiện chức năng trên giao diện.

## 3. Yêu cầu chức năng bắt buộc

| ID | Nhóm chức năng | Yêu cầu |
| --- | --- | --- |
| FR-01 | Khám phá phim | Xem phim và lịch chiếu; tìm kiếm phim/suất chiếu có gợi ý tự động (autocomplete). |
| FR-02 | Bộ lọc | Lọc theo rạp, ngày, định dạng 2D/3D/IMAX và khung giờ. |
| FR-03 | Sơ đồ ghế | Hiển thị sơ đồ phòng chiếu trực quan; chọn ghế thường, VIP, ghế đôi. |
| FR-04 | Đồng bộ ghế | Trạng thái ghế được đồng bộ liên tục trong lúc chọn; kiểm soát giữ ghế, chống giữ ghế ảo. |
| FR-05 | Đặt vé | Chọn suất chiếu, ghế, bắp nước; nhập hoặc kiểm tra thông tin đặt vé trước thanh toán. |
| FR-06 | Guest checkout | Đặt vé không cần tài khoản, nhập thông tin liên hệ và tra cứu bằng mã đặt chỗ. |
| FR-07 | Thanh toán | Tích hợp dịch vụ thanh toán giả lập theo luồng đặt vé. |
| FR-08 | Vé điện tử | Gửi vé điện tử có mã QR qua email sau khi đặt vé thành công. |
| FR-09 | Tra cứu và hủy vé | Tra cứu bằng mã đặt chỗ, hủy vé theo chính sách; bảo vệ thông tin và quyền sở hữu. |
| FR-10 | Tài khoản | Đăng ký, xác thực email, đăng nhập, đăng xuất, quản lý hồ sơ và xem lịch sử đặt vé; hỗ trợ bảo mật phiên theo mục 6. |
| FR-11 | Quản lý rạp | Admin quản lý cụm rạp, phòng chiếu và sơ đồ ghế. |
| FR-12 | Quản lý phim | Admin quản lý thể loại và phim. |
| FR-13 | Giá và bắp nước | Admin cấu hình bảng giá và combo bắp nước. |
| FR-14 | Quản lý suất chiếu | Admin/manager quản lý suất chiếu theo quyền; gán phòng chiếu, mở bán, bắt đầu và kết thúc suất chiếu. |
| FR-15 | Quản lý đặt chỗ | Admin quản lý đặt chỗ toàn hệ thống; manager xem đặt chỗ trong phạm vi cụm rạp. |
| FR-16 | Quản lý người dùng | Admin quản lý người dùng và quyền theo vai trò. |
| FR-17 | Soát vé | Staff/manager soát vé (check-in), xem danh sách khán giả trong phạm vi cụm rạp. |
| FR-18 | Báo cáo | Thống kê doanh thu, số vé bán, tỷ lệ lấp đầy theo phim, rạp và thời gian; manager giới hạn theo cụm rạp, admin xem toàn hệ thống. |

Các quy tắc chi tiết như thời hạn giữ ghế, chính sách hủy vé và quy tắc ghế lẻ cần được đặc tả trong giai đoạn phân tích nghiệp vụ; đề ngắn không cung cấp đầy đủ thông số cụ thể. Quy tắc ghế lẻ và tính giá được đề nhắc tới trong yêu cầu unit test.

## 4. Năm luồng nghiệp vụ chính

| ID | Luồng | Trình tự theo đề |
| --- | --- | --- |
| UC-01 | Thiết lập hệ thống | Admin đăng nhập → tạo cụm rạp → tạo phòng chiếu và sơ đồ ghế → nhập thể loại, phim → cấu hình bảng giá, combo bắp nước → lập lịch suất chiếu. |
| UC-02 | Đăng ký tài khoản | Đăng ký → xác thực email → đăng nhập → xem lịch sử đặt vé. |
| UC-03 | Đặt vé (customer) | Tìm phim/suất chiếu → chọn suất chiếu → chọn ghế → chọn bắp nước → kiểm tra thông tin → thanh toán → nhận vé điện tử. |
| UC-04 | Đặt vé (guest) | Tìm phim/suất chiếu → chọn suất chiếu → chọn ghế → chọn bắp nước → nhập thông tin không cần tài khoản → thanh toán → nhận vé điện tử → tra cứu bằng mã đặt chỗ. |
| UC-05 | Vận hành suất chiếu | Manager tạo suất chiếu → gán phòng chiếu → mở bán (`on_sale`) → khán giả đặt vé → staff soát vé → bắt đầu (`started`) → kết thúc (`completed`). |

Cả năm luồng phải được kiểm thử end-to-end và trình bày trong video demo.

## 5. Công nghệ và ràng buộc kiến trúc

### 5.1 Technology stack theo đề

| Thành phần | Công nghệ | Ghi chú |
| --- | --- | --- |
| Frontend | React 19, Vite, JavaScript (ES2023, JSX) | TypeScript được phép nếu cả nhóm thống nhất. |
| Routing | React Router 8, Data Router | Route object, loader, action, nested routes; không dùng framework mode cho SPA chính. |
| Server state | TanStack Query 5 | Cache và đồng bộ dữ liệu server. |
| Client state | Context + useReducer | Flux, phân biệt server state, URL, Context và local state. |
| UI | HTML5, CSS3 (Flexbox, Grid), Tailwind CSS 4, shadcn/ui, Recharts | Sao chép component shadcn/ui vào source và tùy biến. |
| Forms | react-hook-form, zod, @hookform/resolvers | Có thể thay react-hook-form bằng Formik. |
| Backend | Node.js 22 LTS trở lên, Express.js 5 | ES Modules (`"type": "module"`). |
| Database | PostgreSQL 17, Knex 3 | Query builder, migrations, seeds. ORM/query builder khác cần giảng viên đồng ý. |
| Validation và API docs | zod 4 dùng chung FE/BE, zod-to-openapi, swagger-ui-express, Redocly CLI | Tự sinh OpenAPI 3.1 từ schema. |
| Auth/security | bcrypt, jose, cookie-parser, helmet, cors, express-rate-limit | Chi tiết mục 6. |
| Logging | pino, pino-http | JSON logs, request ID. |
| Email và vé QR | Nodemailer, qrcode, Mailpit | Mailpit giả lập hộp thư để demo. |
| Testing | Vitest, Supertest, React Testing Library, Playwright | Chi tiết mục 7. |
| Deployment | Git/GitHub, Docker, Docker Compose, GitHub Actions | Vercel (SPA); Render hoặc DigitalOcean (services, PostgreSQL). |

**Lưu ý phiên bản:** React Router 8 là phiên bản ghi nguyên trong đề. Cần xác minh package thực tế và hỏi giảng viên nếu không thể cài phiên bản yêu cầu; không tự ý đổi phiên bản trong đặc tả này. Các công nghệ không nêu trong đề (ví dụ pnpm Workspace) là quyết định triển khai của nhóm và cần ghi ở tài liệu kiến trúc/setup riêng.

### 5.2 Ràng buộc kiến trúc và API

- **ARC-01:** Một React SPA render phía client (CSR). Không dùng Next.js hoặc React Router framework mode cho phần chính; SSR chỉ dùng cho trang chia sẻ.
- **ARC-02:** Ba dịch vụ Express: Core, Payment, Notification. Kiến trúc SOA và tổ chức MVC là tiêu chí đánh giá.
- **ARC-03:** Các dịch vụ trao đổi qua RESTful API JSON được mô tả bằng OpenAPI; SPA không truy cập database trực tiếp.
- **ARC-04:** Mỗi dịch vụ chỉ đọc/ghi database của mình; không đọc/ghi trực tiếp dữ liệu thuộc sở hữu dịch vụ khác.
- **ARC-05:** API sử dụng đúng phương thức HTTP, status code; hỗ trợ phân trang, lọc, kiểm chứng dữ liệu đầu vào tại server; tài liệu OpenAPI luôn khớp source code và được cập nhật tự động.
- **ARC-06:** Không lưu bí mật trong source; cấu hình qua environment variables, chỉ commit `.env.example`. Không đưa bí mật vào biến `VITE_*` vì các biến này được nhúng vào client bundle.
- **ARC-07:** UI tiếng Việt có dấu; mã nguồn, tên bảng/cột, endpoint và JSON fields dùng tiếng Anh. Hiển thị thời gian `Asia/Ho_Chi_Minh`, tiền tệ VND.

## 6. Yêu cầu bảo mật bắt buộc

Mỗi mục phải có biện pháp trong mã nguồn, kiểm thử và ghi kết quả trong báo cáo.

| ID | Hạng mục | Biện pháp bắt buộc | Kiểm thử theo đề |
| --- | --- | --- | --- |
| SEC-01 | JWT | Access token hạn 15 phút, chỉ giữ trong bộ nhớ; khóa ký từ env ≥ 32 byte; kiểm tra chữ ký, `iss`, `aud`, `exp`, danh sách thuật toán cho phép. | Sửa payload, token hết hạn, `alg: none` → 401. |
| SEC-02 | Refresh token | Chuỗi ngẫu nhiên lưu dạng băm; cookie `HttpOnly`, `Secure`, `SameSite=Strict`, giới hạn `Path`; rotation, phát hiện reuse và thu hồi cả token family; thu hồi khi logout, đổi mật khẩu, khóa tài khoản. | Dùng lại token cũ → 401 và thu hồi các phiên cùng họ. |
| SEC-03 | Authorization, IDOR | `authorize`, `scopeToCinema` trên các endpoint cần bảo vệ; kiểm tra quyền sở hữu booking/ticket, trả 404 cho tài nguyên của người khác. | Customer gọi API admin; manager rạp A sửa dữ liệu rạp B; đổi mã đặt chỗ trên URL. |
| SEC-04 | Injection, XSS | Knex parameter binding; allowlist cột sort; Zod validate mọi input; React escape, không dùng `dangerouslySetInnerHTML` với dữ liệu người dùng; escape dữ liệu SSR và email. | Input SQL injection vào `q`, `sort`; `<script>` trong tên phim và họ tên. |
| SEC-05 | CSRF, CORS | API dùng Authorization header; kiểm tra Origin cho `/auth/refresh`, `/auth/logout`; CORS chỉ cho phép origin cấu hình, không wildcard khi credentials bật. | Origin lạ bị từ chối; form từ trang khác gọi refresh → 403. |
| SEC-06 | DoS | Rate limit toàn cục và từng route nhạy cảm (login, forgot password, tra cứu, giữ ghế, soát vé); giới hạn body; `pageSize ≤ 100`; PostgreSQL `statement_timeout`; timeout giữa dịch vụ; chống giữ ghế ảo. | Login liên tục → 429; body quá lớn → 413. |
| SEC-07 | Server-to-server | API key so sánh constant-time; webhook HMAC có timestamp và event ID chống giả mạo/replay; service token ký Ed25519, `aud`, `scope`, hạn 60 giây; bí mật riêng theo môi trường. | Webhook sai chữ ký hoặc quá 5 phút → 401; service token sai `aud` → 401. |
| SEC-08 | Response/data exposure | DTO allowlist; che bớt PII ở trang tra cứu; không lộ stack trace hoặc lỗi DB; Helmet (CSP, HSTS, nosniff); HTTPS; `Cache-Control: no-store` cho dữ liệu cá nhân. | Response không có `password_hash`, `token_hash`; kiểm tra nội dung lỗi 500. |
| SEC-09 | Secrets và dependencies | Env variables; không commit `.env`; không log mật khẩu, token, API key; `npm audit` trong CI. | Rà Git history, logs, tìm secrets trong thư mục `dist` của SPA. |

## 7. Yêu cầu kiểm thử và chất lượng

CI phải chạy toàn bộ kiểm thử trên mỗi Pull Request.

| ID | Loại | Công cụ | Mức tối thiểu |
| --- | --- | --- | --- |
| QA-01 | Unit | Vitest | Mỗi module ≥ 8 trường hợp; kiểm thử hàm thuần khiết như reducer, quy tắc ghế lẻ, tính giá, xác minh chữ ký và Zod schemas. |
| QA-02 | API integration | Vitest + Supertest + test DB riêng | Mỗi endpoint chính có ít nhất 1 trường hợp thành công và 1 trường hợp lỗi (400/401/403/404/409/422). |
| QA-03 | Component | React Testing Library | Tối thiểu 2 component; đề nêu biểu mẫu (validation và server errors), SeatMap, DataTable. |
| QA-04 | E2E | Playwright | Năm luồng nghiệp vụ mục 4; chạy trên Docker Compose. |
| QA-05 | Security | Kiểm thử mục 6 và `npm audit` | Ghi kết quả từng mục vào báo cáo. |
| QA-06 | Coverage | Báo cáo coverage | `services/api` tối thiểu 60% theo cách gọi trong đề; đính kèm báo cáo cuối. |
| QA-07 | CI | GitHub Actions | Chạy toàn bộ tests trên mỗi PR. |

Cần làm rõ cách áp dụng ngưỡng coverage `services/api` nếu repository chia thành ba thư mục dịch vụ khác tên; không nên dùng cách chia thư mục để bỏ qua yêu cầu coverage. Khi sử dụng pnpm, xác nhận cách thực hiện yêu cầu audit tương đương hoặc giữ đúng lệnh audit mà giảng viên yêu cầu.

## 8. Yêu cầu hiệu năng

| ID | Hạng mục | Yêu cầu |
| --- | --- | --- |
| PERF-01 | Database | Index cho cột filter/sort/join; phân trang mọi danh sách; tránh N+1; Knex connection pool. |
| PERF-02 | HTTP | Nén response bằng compression. |
| PERF-03 | Frontend | Lazy load theo route; initial bundle ≤ 250 KB gzip. |
| PERF-04 | Images | Poster `loading="lazy"`, kích thước cố định để tránh layout shift. |
| PERF-05 | Client cache | TanStack Query, tránh API calls không cần thiết. |
| PERF-06 | API danh sách | Dưới 200 ms với dữ liệu mẫu. |
| PERF-07 | API trạng thái ghế | Dưới 100 ms với dữ liệu mẫu. |
| PERF-08 | Lighthouse | Performance trang chủ desktop ≥ 80. |

Báo cáo cuối phải có kết quả hiệu năng, bao gồm `EXPLAIN ANALYZE` và Lighthouse. Đo tải bằng autocannon cho API lịch chiếu và trạng thái ghế là yêu cầu mở rộng.

## 9. Giao diện và khả năng sử dụng

- **UI-01:** Phân cấp thị giác, tiêu đề và nút chính nổi bật, căn lề, khoảng trắng, nhất quán component shadcn/ui và thang khoảng cách.
- **UI-02:** Phản hồi tức thì với loading, thông báo thành công/lỗi; xác nhận trước thao tác không thể hoàn tác.
- **UI-03:** Trang khách hàng mobile-first và responsive tại 360, 768, 1280 px; trang quản trị dùng tốt từ máy tính bảng trở lên.
- **UI-04:** Form có label và lỗi cạnh trường nhập; contrast WCAG AA; chức năng chính dùng được bằng bàn phím; ảnh có alt.
- **UI-05:** Định dạng thống nhất bằng Intl, ví dụ `95.000 ₫`, `20/12/2026`, `19:30`; múi giờ `Asia/Ho_Chi_Minh`.
- **UI-06:** Tổ chức component tái sử dụng, hooks, state và data flow phù hợp; dùng HTML/CSS Flexbox/Grid và Tailwind.

## 10. Vận hành, DevOps và tài liệu

- **OPS-01:** Kiểm chứng environment configuration khi khởi động; health check từng dịch vụ.
- **OPS-02:** Structured JSON logging, request ID xuyên dịch vụ.
- **OPS-03:** Đặc tả OpenAPI luôn khớp source code; mỗi service và mỗi module có README ngắn mô tả chức năng, endpoint, bảng dữ liệu, cách test.
- **OPS-04:** `docker compose up` chạy hệ thống, tự tạo database và nạp dữ liệu mẫu.
- **OPS-05:** Cloud deployment với URL công khai của SPA và Swagger UI; bảo mật HTTPS theo mục 6.
- **OPS-06:** Sử dụng Git/GitHub; có nhánh, lịch sử commit và Pull Request của tất cả thành viên; GitHub Actions kiểm thử tự động.
- **OPS-07:** README root hướng dẫn cài đặt, environment variables và tài khoản demo từng vai trò.

## 11. Tính năng mở rộng (không bắt buộc)

Đề nêu các ví dụ sau, có thể làm sau khi đáp ứng phần bắt buộc:

- **EXT-01:** Cập nhật trạng thái ghế real-time bằng WebSocket. Việc đồng bộ liên tục trạng thái ghế vẫn là yêu cầu bắt buộc; WebSocket chỉ là phương án mở rộng.
- **EXT-02:** Tích hợp cổng thanh toán thật (thay cho hoặc bổ sung dịch vụ giả lập).
- **EXT-03:** Trợ lý ảo sử dụng LLM.
- **EXT-04:** Đăng nhập Google.
- **EXT-05:** Đo tải đơn giản bằng autocannon cho API lịch chiếu và trạng thái ghế, đưa kết quả vào báo cáo.

## 12. Sản phẩm nộp

### 12.1 Repository và triển khai

- Link kho mã nguồn, cấp quyền cho giảng viên; đủ lịch sử commit/PR của thành viên.
- README cài đặt, biến môi trường, tài khoản demo từng vai trò.
- URL cloud công khai (SPA, Swagger UI).
- Hệ thống chạy bằng Docker Compose, tự tạo database và seed dữ liệu mẫu.

### 12.2 Báo cáo PDF

1. Giới thiệu, phân tích yêu cầu (user stories, use cases chính).
2. Sơ đồ kiến trúc, phân tích lựa chọn SOA, so sánh CSR/SSR bằng số liệu đo được.
3. Thiết kế API: quy ước và trích đoạn OpenAPI; thiết kế database: ERD, mô tả bảng, constraints, indexes.
4. Kiến trúc frontend: cây route, sơ đồ component chính, luồng Flux của booking, vị trí lưu server state, URL state, Context và local state.
5. Mô tả chức năng chính với screenshot desktop/mobile.
6. Bảo mật: kết quả từng mục kiểm thử và so sánh các kỹ thuật server-to-server.
7. Testing và coverage; hiệu năng (`EXPLAIN ANALYZE`, Lighthouse).
8. Quy trình làm việc: phân công, thống kê commit/PR, khó khăn và bài học kinh nghiệm.

### 12.3 Video demo

Tối đa 15 phút; trình bày 5 luồng nghiệp vụ chính (mục 4) trên bản triển khai.

## 13. Tiêu chí đánh giá

| Tiêu chí | Tỷ lệ | Nội dung |
| --- | ---: | --- |
| Chức năng | 40% | Phạm vi chức năng và các luồng nghiệp vụ chính. |
| Kiến trúc API, tài liệu | 15% | SOA, MVC, REST conventions, validation, OpenAPI khớp source. |
| Kiến trúc frontend | 10% | Components, hooks, quản lý state, router, đồng bộ dữ liệu. |
| Bảo mật, kiểm thử | 15% | Biện pháp bảo mật, kết quả kiểm thử, kiểm thử tự động. |
| Giao diện, responsive | 5% | Nguyên lý thiết kế, nhất quán, đúng 3 kích thước màn hình. |
| Quy trình, triển khai | 10% | Git branches/PR/commits, Docker, CI/CD, cloud. |
| Báo cáo, demo | 5% | Báo cáo, trình bày, trả lời câu hỏi. |
| Điểm cộng | Tối đa +10% | Tính năng mở rộng hoàn thành tốt. |

Điểm cá nhân = điểm nhóm × hệ số đóng góp (0–1,2); điểm cuối không vượt quá 10. Hệ số dựa trên đóng góp thực tế, lịch sử commit/PR và trả lời khi demo.

## 14. Truy vết về đề gốc

| Phần tài liệu này | Mục đề gốc |
| --- | --- |
| Mục 1–5 | 1, 2, 2.1, 2.2, 2.3 (trang 1–3) |
| Mục 6 | 3.1 (trang 3–4) |
| Mục 7 | 3.2 (trang 4) |
| Mục 8 | 3.3 (trang 4–5) |
| Mục 9 | 3.4 (trang 5) |
| Mục 10 | 3.5, 4.1 và các ràng buộc chung |
| Mục 11 | 2 và 3.3 |
| Mục 12 | 4.1 (trang 5) |
| Mục 13 | 4.2 (trang 6) |