import type { HelpDoc } from '../model.ts'

export const dashboardPageDoc: HelpDoc = {
  pageId: 'Dashboard',
  title: 'Dashboard (Việc hôm nay)',
  summary:
    'Cho bạn thấy ngay hôm nay cần xử lý gì: bài đăng lỗi, kênh chưa có bài, kênh sắp hết bài. Bên dưới là lịch đăng 7 ngày tới, video gần đây, tình trạng từng kênh và số video đã tạo.',
  verifiedAt: '2026-12-07',
  requires: [
    {
      label: 'Kênh để theo dõi: YouTube hoặc tài khoản Pippit đã kết nối',
      fixPage: 'Cài đặt',
      fixHint: 'Chưa có kênh thì khối “Cần xử lý” báo “Chưa kết nối kênh nào”. Số liệu lấy từ các bài đã hẹn giờ/đã đăng ở YouTube và Pippit (giờ Việt Nam, GMT+7).',
    },
  ],
  start: [
    {
      title: 'Xem việc cần xử lý',
      do: 'Nhìn khối “Cần xử lý” ở đầu trang. Việc gấp nhất nằm trên cùng: bài đăng lỗi, rồi kênh chưa có bài hôm nay, rồi kênh sắp hết bài.',
    },
    {
      title: 'Bấm nút ở cuối dòng',
      do: '“Lên lịch” mở trang lên lịch đúng nền tảng của kênh; “Xem lịch đăng” mở trang Lịch sử để xem bài bị lỗi.',
      result: 'Chuyển thẳng sang trang tương ứng.',
    },
    {
      title: 'Lấp ngày trống',
      do: 'Trong “Lịch đăng 7 ngày tới”, bấm “Lên lịch” ở ngày trống rồi chọn YouTube hoặc Pippit.',
    },
  ],
  areas: [
    {
      id: 'tien-do-phat-song',
      name: 'Cần xử lý',
      what: 'Danh sách việc trong ngày, hiện 4 việc đầu (bấm “Xem thêm” để mở hết). Bài đăng lỗi được nhắc trong 2 ngày. Khối này chỉ báo xanh “Không có việc cần xử lý” khi đã tải đủ dữ liệu.',
    },
    {
      id: 'lich-7-ngay',
      name: 'Lịch đăng 7 ngày tới',
      what: 'Các bài theo từng ngày, kèm nền tảng (YT, TT, FB) và giờ. Bài lỗi có nền đỏ, gạch ngang và không tính vào số bài chờ đăng; rê chuột để xem lý do. “Xem cả tháng” mở trang Lịch sử.',
    },
    {
      id: 'du-an-gan-day',
      name: 'Video gần đây',
      what: '4 video hoàn chỉnh mới nhất (chưa có thì hiện clip lẻ). Bấm ảnh để phát, bấm biểu tượng thư mục để mở file trong Windows Explorer.',
    },
    {
      id: 'ma-tran-kenh',
      name: 'Kênh',
      what: 'Mỗi kênh một dòng, kênh cần chú ý nằm trên: “Chưa có bài” (hôm nay chưa có bài nào), “Sắp hết bài” (chỉ có bài cho hôm nay), “Đủ bài”. “Xem chi tiết kênh” mở bảng tình trạng từng kênh.',
      tip: 'Giữ lịch đệm từ vài ngày trở lên để không đứt mạch đăng khi gặp sự cố.',
    },
    {
      id: 'san-luong',
      name: 'Video đã tạo 7 ngày qua',
      what: 'Số video làm ra mỗi ngày. “Hoàn chỉnh” chỉ tính video ghép xong; “Tất cả clip” tính cả clip lẻ và phân đoạn Veo.',
    },
  ],
  concepts: [
    { term: 'Thanh đầu app: “N việc đang chạy”', meaning: 'Số job Flow, lượt Muse Studio và node Muse Canvas đang chạy, hiện ở mọi trang; tự ẩn khi không có việc. Bấm để xem từng việc.' },
    { term: 'Thanh đầu app: Flow và credit', meaning: 'Flow đã kết nối chưa và số dư đọc được gần nhất (có thể cũ hơn số trên trang Flow). Bấm để “Đọc lại số dư” hoặc xem cách kết nối.' },
    { term: 'Thanh đầu app: biểu tượng sóng và số ms', meaning: 'Độ trễ mạng tới Google Flow, đo 15 giây một lần: dưới 150 ms là tốt, 150–400 ms hơi chậm, trên 400 ms là chậm. Đây là độ trễ, không phải tốc độ tải lên. Bấm để xem thêm Meta Muse và máy chủ nội bộ.' },
    { term: 'Hôm nay có N bài', meaning: 'Gồm cả bài đã lên và bài hẹn giờ lát nữa mới lên trong ngày.' },
    { term: 'Kênh', meaning: 'Một kênh YouTube hoặc một Fanpage/tài khoản Pippit mà app theo dõi lịch đăng.' },
  ],
  problems: [
    {
      symptom: 'Báo “Không tải được …” ở đầu trang',
      fix: 'App chưa kết nối được máy chủ nội bộ (thường do vừa mở app). Trang tự thử lại sau vài giây; bạn có thể bấm “Thử lại ngay”. Nếu không hết, tắt và mở lại app.',
    },
    {
      symptom: 'Hiện “Chưa kết nối kênh nào”',
      fix: 'Kết nối kênh YouTube hoặc tài khoản Pippit (có Fanpage) trong Cài đặt, rồi bấm “Làm mới”.',
      link: 'Cài đặt',
    },
    {
      symptom: 'Số liệu không cập nhật',
      fix: 'Bấm “Làm mới” ở góc trên để lấy dữ liệu mới nhất từ YouTube và Pippit.',
    },
    {
      symptom: 'Kênh báo “Chưa có bài” dù bạn đã đăng',
      fix: 'Dashboard chỉ tính bài đăng/hẹn giờ qua app (YouTube, Pippit) theo giờ Việt Nam. Bài đăng thủ công ngoài app không được tính.',
    },
    {
      symptom: 'Chưa có video nào trong “Video gần đây”',
      fix: 'Làm video ở Chiến dịch AI, Canvas AI hoặc Recap & Audio trước.',
      link: 'Chiến dịch AI',
    },
  ],
  related: ['Canvas AI', 'Veo Studio', 'Lên lịch Youtube', 'Lên lịch Pippit', 'Lịch sử'],
  changes: [
    { date: '2026-12-07', text: 'Thanh đầu app: thêm số việc đang chạy, trạng thái Flow kèm credit và độ trễ mạng, hiện ở mọi trang.' },
    { date: '2026-12-07', text: 'Dashboard làm lại: khối “Cần xử lý” lên đầu trang, báo rõ khi không tải được dữ liệu (trước đây có thể hiện nhầm “Đã đủ bài”), thêm mức “Sắp hết bài” và bài đăng lỗi.' },
  ],
}
