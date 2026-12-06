import type { HelpDoc } from '../model.ts'

export const museStudioDoc: HelpDoc = {
  pageId: 'Muse Studio',
  title: 'Muse Studio (Dự án GPT + Muse)',
  summary:
    'Làm video nhiều đoạn bằng Meta Muse theo dự án: ChatGPT lên Hồ sơ khóa (nhân vật, bối cảnh) và kịch bản từng đoạn, bạn gửi từng đoạn sang Muse trong đoạn chat riêng (Side Chat) của dự án để Muse giữ mạch. Dự án đổi được tài khoản Muse: mỗi tài khoản có Side Chat riêng của dự án, và nhiều dự án chạy song song được. App tải về mọi video Muse trả — clip từng đoạn và cả bản hoàn chỉnh Muse tự ráp — và cho bạn chat thẳng với Muse để sửa từng clip.',
  verifiedAt: '2026-12-06',
  requires: [
    {
      label: 'Ít nhất một tài khoản Muse đã đăng nhập',
      fixPage: 'Cài đặt',
      fixHint: 'Cài đặt → tab “Muse AI (Meta)” → “(+) Thêm tài khoản Muse”, đăng nhập Meta/Muse trong cửa sổ Chrome vừa mở.',
    },
    {
      label: 'Tài khoản ChatGPT (để GPT lên kịch bản)',
      fixPage: 'Cài đặt',
      fixHint: 'Cài đặt → Tạo ảnh AI → ChatGPT. Không có ChatGPT vẫn tự viết kịch bản tay được.',
    },
  ],
  start: [
    {
      title: 'Tạo dự án và chọn tài khoản Muse',
      do: 'Bấm “Dự án mới”, đặt tên. App gắn sẵn tài khoản Muse đầu tiên đang “Sẵn sàng”; đổi bất cứ lúc nào ở ô “Tài khoản Muse” đầu trang (trừ khi dự án đang chạy một lượt).',
      result: 'Dự án hiện trong ô chọn dự án kèm tên tài khoản Muse.',
    },
    {
      title: 'Nhờ GPT lên kịch bản',
      do: 'Nhập Ý tưởng, Phong cách, Số đoạn × thời lượng (5–15 giây/đoạn), thêm ảnh tham chiếu nếu có, rồi bấm “Nhờ GPT lên kịch bản”.',
      result: 'Hồ sơ khóa và các thẻ Đoạn 1, 2, 3… hiện ra; sửa tay được ngay.',
    },
    {
      title: 'Gửi từng đoạn sang Muse',
      do: 'Bấm “Gửi sang Muse ▶” ở Đoạn 1 (tạo Side Chat mới, tự gửi kèm ảnh tham chiếu), chờ xong rồi gửi tiếp Đoạn 2, 3… Mỗi lần gửi tốn một lượt Muse; đang chờ thì không gửi được lượt khác.',
      result: 'Clip hiện ở khung xem và trong dòng thời gian; nếu Muse tự ráp bản hoàn chỉnh, nút “★ Bản hoàn chỉnh” xuất hiện.',
    },
    {
      title: 'Sửa bằng chat',
      do: 'Bấm “Yêu cầu sửa clip này” dưới một clip rồi gõ yêu cầu (giọng, ánh sáng…) và “Gửi ▶”. Hoặc nhắn thẳng “ráp cả 3 đoạn thành bản hoàn chỉnh”.',
      result: 'Clip sửa thành phiên bản mới (v2, v3…) của đúng đoạn đó.',
    },
  ],
  areas: [
    {
      id: 'trang-thai-ket-noi',
      name: 'Đầu trang: dự án, tài khoản Muse và lối tắt',
      what: 'Ô chọn dự án (mỗi dự án ghi kèm tài khoản Muse đang dùng, “· 2 chat” khi đã làm trên nhiều tài khoản, “(đang chạy)”), “Dự án mới”, đổi tên, xóa, và chip “Đang chạy: …” của các dự án khác đang chạy (bấm để mở). Ô “Tài khoản Muse”: mỗi tài khoản ghi “· đã có chat” (dự án đã có Side Chat trên tài khoản đó) hoặc “· chat mới”; đổi được bất cứ lúc nào trừ khi dự án đang chạy một lượt, có hỏi xác nhận. Cạnh đó: trạng thái “Sẵn sàng / Đang chạy / Hết phiên” và nút “Chat mới” (bỏ Side Chat của dự án trên tài khoản này để lượt sau mở chat mới). Huy hiệu kết nối của tài khoản đang dùng (bấm để kiểm tra lại), “Mở Muse Chrome”, “Thư mục video”, “Cài đặt”.',
      tip: 'Đổi sang tài khoản chưa có chat: lượt sau mở Side Chat mới và tự gửi kèm ảnh tham chiếu + Hồ sơ khóa, vì Muse ở chat mới không nhớ các đoạn trước. Quay lại tài khoản cũ thì dùng tiếp chat cũ.',
    },
    {
      id: 'gpt-ke-hoach',
      name: 'Ý tưởng & GPT lên kịch bản',
      what: 'Ý tưởng, Phong cách, Số đoạn × giây/đoạn, ảnh/video tham chiếu (nút “+” hoặc kéo thả vào khung; chỉ tự gửi kèm ở lượt đầu tiên — Đoạn 1), nút “Nhờ GPT lên kịch bản” và chip số tài khoản ChatGPT đang rảnh. Khi đã có kịch bản, khung này thu thành một dòng tóm tắt (ý tưởng · số đoạn × giây · ảnh tham chiếu); bấm vào dòng đó để mở lại. Đã có video ở các đoạn mà lên lại kịch bản thì app hỏi xác nhận; video cũ vẫn còn trong dòng thời gian.',
    },
    {
      id: 'ho-so-khoa',
      name: 'Hồ sơ khóa (Nhân vật & Bối cảnh)',
      what: 'Bible GPT viết: nhân vật (vị trí cố định, chất giọng), bối cảnh & ánh sáng, đạo cụ, âm thanh. Mặc định thu gọn thành một dòng xem trước kèm số ký tự; bấm để mở và sửa tay. GPT đọc lại khi sửa hay viết tiếp đoạn.',
    },
    {
      id: 'cac-doan',
      name: 'Các đoạn',
      what: 'Danh sách thu gọn: mỗi đoạn một hàng gồm tên, nút “Gửi sang Muse ▶”, thời lượng và các chip; bấm “Đoạn k” để mở/thu (mặc định chỉ mở đoạn đầu tiên chưa có video), “Mở hết” / “Thu hết” ở đầu danh sách. Đoạn đang mở: tiêu đề, thời lượng, kịch bản (ô tự giãn theo nội dung, sửa trực tiếp, tự lưu), chip trạng thái (“Chưa gửi” / “Đang tạo…” / “Đã có v1, v2 ✓”), chip nhịp thoại (“Nhịp thoại ổn” / “Thoại sát ngưỡng” / “Thoại quá dày”, ngưỡng 3,5 âm tiết/giây trong mỗi mốc [aa–bbs]), nút “GPT sửa đoạn này”, “Xóa”. Chip nhịp thoại chỉ hiện ở hàng thu gọn khi thoại sát ngưỡng hoặc quá dày. Cuối danh sách: “Thêm đoạn”, “Nhờ GPT viết tiếp đoạn mới” (GPT đọc Hồ sơ khóa, 2 đoạn gần nhất và nhận xét gần đây của Muse).',
      tip: 'Thoại quá dày làm Muse nói vội hoặc cắt chữ: rút gọn lời thoại hoặc tăng thời lượng đoạn.',
    },
    {
      id: 'khung-xem',
      name: 'Khung xem video',
      what: 'Nút “★ Bản hoàn chỉnh” (bản Muse ráp mới nhất; có nhiều bản thì chọn trong danh sách) và các nút Đ1, Đ2… (clip phiên bản chính của từng đoạn). Đoạn có nhiều phiên bản hiện v1, v2… — bấm để xem, bấm đúp để đặt làm phiên bản chính (★). “Sao chép đường dẫn”, “Mở thư mục video”.',
    },
    {
      id: 'hoi-thoai',
      name: 'Hội thoại với Muse',
      what: 'Dòng thời gian từng lượt: tin bạn gửi (nhãn Đoạn k, Chat, hoặc “↪ Trả lời […]”), mọi nhận xét chữ của Muse và các video Muse trả kèm thời lượng và loại (“Clip Đoạn k”, “Bản gộp Muse”, “Chưa phân loại”). Dưới mỗi video: “Yêu cầu sửa clip này” (trích đúng clip đó khi gửi) và “Đổi phân loại…” (chuyển thành bản gộp hoặc gắn vào đoạn khác nếu app đoán sai).',
    },
    {
      id: 'chat-dao-dien',
      name: 'Chat đạo diễn',
      what: 'Ô nhắn thẳng cho Muse trong Side Chat của dự án (Ctrl+Enter để gửi), “Đính kèm” ảnh/video cho riêng lượt này, thanh trích dẫn khi đang sửa một clip (bấm × để bỏ), “Đọc lại từ chat (0 lượt)” và “Gửi ▶”.',
    },
  ],
  concepts: [
    { term: 'Side Chat', meaning: 'Đoạn chat riêng trên Muse dành cho một dự án. Mọi đoạn gửi vào cùng chat này để Muse nhớ nhân vật, bối cảnh và các đoạn trước; app không bao giờ gửi vào chat chính.' },
    { term: 'Đổi tài khoản trong dự án', meaning: 'Dự án dùng một tài khoản Muse tại một thời điểm và nhớ Side Chat riêng trên từng tài khoản đã dùng. Mỗi lượt ghi tài khoản của nó (hiện trên dòng thời gian khi dự án dùng nhiều tài khoản); “Đọc lại lượt này” đọc đúng chat của lượt đó. App không tự đổi tài khoản khi lỗi.' },
    { term: 'Chạy song song', meaning: 'Nhiều dự án chạy cùng lúc được, kể cả trên cùng một tài khoản (mỗi dự án một Side Chat). Mỗi dự án vẫn chỉ chạy một lượt một lúc.' },
    { term: 'Bản hoàn chỉnh (bản gộp)', meaning: 'Video dài Muse tự ráp từ các đoạn. App nhận ra theo độ dài (từ khoảng 1,5 lần một đoạn) hoặc tên file; đoán sai thì “Đổi phân loại…”.' },
    { term: 'Đọc lại từ chat', meaning: 'Đọc lại lịch sử Side Chat để tải video / tin Muse gửi muộn hoặc sau khi mất kết nối. Không gửi gì tới Muse nên không tốn lượt.' },
  ],
  problems: [
    {
      symptom: 'Nút “Yêu cầu sửa clip này” bị tắt: “Clip này nằm trong chat của tài khoản …”',
      cause: 'Clip được tạo trong Side Chat của tài khoản khác; Muse ở chat đang dùng không thấy clip đó.',
      fix: 'Chuyển dự án về đúng tài khoản ghi trong thông báo rồi trích sửa. Hoặc tải clip lên bằng “Đính kèm” và nhắn như chat thường.',
    },
    {
      symptom: 'Banner vàng “… lượt bị ngắt khi đang chờ Muse”',
      cause: 'App tắt hoặc mất kết nối sau khi đã gửi; Muse có thể vẫn đang (hoặc đã) tạo video.',
      fix: 'Bấm “Đọc lại kết quả từ chat (0 tốn lượt)”. Đừng gửi lại đoạn đó — mỗi lần gửi tốn thêm một lượt. Muse chưa xong thì đợi vài phút rồi đọc lại.',
    },
    {
      symptom: 'Báo “Tài khoản … đã hết phiên — vào Cài đặt đăng nhập lại…”',
      fix: 'Vào Cài đặt → Muse AI (Meta), bấm “Đăng nhập lại” trên đúng tài khoản đó, rồi quay lại gửi tiếp — dự án vẫn dùng Side Chat cũ.',
      link: 'Cài đặt',
    },
    {
      symptom: 'Báo “Dự án chưa gắn tài khoản Muse — chọn một tài khoản ở đầu trang.”',
      fix: 'Chọn tài khoản ở ô “Tài khoản Muse” đầu trang. Chưa có tài khoản thì thêm ở Cài đặt → Muse AI (Meta).',
      link: 'Cài đặt',
    },
    {
      symptom: 'Báo “Dự án đang chạy một lượt khác — chờ Muse trả xong rồi gửi tiếp.”',
      fix: 'Mỗi dự án chỉ chạy một lượt một lúc. Đợi khung tiến trình trong dòng thời gian biến mất rồi gửi tiếp.',
    },
    {
      symptom: 'Muse trả lời chữ mà không có video',
      cause: 'Muse hỏi lại, từ chối hoặc hết hạn mức; câu trả lời hiện nguyên văn trong dòng thời gian.',
      fix: 'Đọc câu trả lời rồi nhắn lại qua ô chat (ví dụ trả lời câu hỏi của Muse), hoặc sửa kịch bản đoạn đó cho rõ.',
    },
    {
      symptom: 'Video bị xếp nhầm (clip đoạn thành bản gộp hoặc ngược lại)',
      fix: 'Dùng “Đổi phân loại…” dưới video trong dòng thời gian để chuyển thành bản gộp hoặc gắn vào đúng đoạn.',
    },
    {
      symptom: 'ChatGPT báo bận / tạm giới hạn khi bấm “Nhờ GPT lên kịch bản”',
      fix: 'Đợi theo thời gian báo hoặc thêm tài khoản ChatGPT ở Cài đặt. Vẫn có thể tự viết kịch bản vào các thẻ Đoạn.',
      link: 'Cài đặt',
    },
  ],
  related: ['Cài đặt', 'Canvas AI', 'Chiến dịch AI'],
  changes: [
    { date: '2026-12-06', text: 'Đổi được tài khoản Muse trong một dự án: mỗi tài khoản giữ Side Chat riêng của dự án (quay lại thì chat tiếp), tài khoản mới tự gửi kèm ảnh tham chiếu + Hồ sơ khóa. Nhiều dự án chạy song song, kể cả trên cùng tài khoản; chip “Đang chạy” để nhảy giữa các dự án. Nút “Đặt lại phiên” đổi thành “Chat mới”.' },
    { date: '2026-12-06', text: 'Muse Studio gọn hơn: trang vừa khít màn hình (cột kịch bản tự cuộn, video + hội thoại cố định, ô chat luôn ở đáy), ý tưởng và Hồ sơ khóa thu thành một dòng, các đoạn dạng danh sách thu gọn, ô chữ tự giãn không còn thanh cuộn riêng.' },
    { date: '2026-12-06', text: 'Muse Studio thành không gian Dự án GPT + Muse: GPT lên kịch bản từng đoạn, mỗi dự án một tài khoản Muse và một Side Chat cố định, hứng cả clip đoạn lẫn bản hoàn chỉnh Muse ráp, trích đúng clip để sửa, đọc lại từ chat không tốn lượt.' },
    { date: '2026-12-06', text: 'Gỡ phần tạo video (prompt, tùy chọn, media tham chiếu, xem trước) và thư viện video khỏi Muse Studio để tái thiết; chỉ còn thanh cấu hình.' },
    { date: '2026-12-06', text: 'Gỡ bỏ giao diện Dây chuyền 3 Muse khỏi Muse Studio.' },
    { date: '2026-11-24', text: 'Thêm dây chuyền ba vai Muse, duyệt theo tập, dựng theo cảnh và tải bộ asset.' },
    { date: '2026-11-15', text: 'Tạo video kết nối thẳng tới Muse, không còn điều khiển cửa sổ Chrome; ảnh/video tham chiếu được gửi kèm prompt.' },
    { date: '2026-11-15', text: 'Chọn được tài khoản Muse để tạo video, hoặc để “Tự động” luân phiên nhiều tài khoản.' },
    { date: '2026-11-12', text: 'Muse Studio có tài liệu hướng dẫn lần đầu.' },
  ],
}
