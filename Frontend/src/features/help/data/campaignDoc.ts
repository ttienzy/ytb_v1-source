import type { HelpDoc } from '../model.ts'

export const campaignDoc: HelpDoc = {
  pageId: 'Chiến dịch AI',
  title: 'Chiến dịch AI (video quảng cáo thời trang)',
  summary:
    'Biến ảnh áo thật và ảnh người mẫu thành video quảng cáo dọc, qua 3 chặng: (1) Sản phẩm, (2) Nhân vật và kịch bản, (3) Clip và video. Thanh “Tiếp theo” ở đầu trang luôn cho biết việc cần làm. Chỉ bước tạo clip mới tốn credit Flow.',
  verifiedAt: '2026-12-07',
  requires: [
    {
      label: 'Tài khoản ChatGPT (tạo ảnh)',
      fixPage: 'Cài đặt',
      fixHint: 'Ảnh mẫu nhân vật, ảnh bối cảnh và khung chốt cảnh được vẽ qua tài khoản ChatGPT web (hoặc Muse nếu bạn chọn).',
    },
    {
      label: 'Gemini đã đăng nhập (đọc ảnh áo, viết kịch bản)',
      fixPage: 'Cài đặt',
      fixHint: '“Hồ sơ áo” do Gemini đọc từ ảnh thật; kịch bản cũng do Gemini viết.',
    },
    {
      label: 'Mục Clip: extension Flow đang chạy và đã đăng nhập Google Flow',
      fixPage: 'Veo Studio',
      fixHint: 'Clip được tạo bằng Omni 1.2 (Ingredients) trong Google Flow, tốn credit thật.',
    },
    {
      label: 'Mục Ghép và xuất: giọng đọc (khi dùng lời thoại), Thư viện nhạc (tùy chọn)',
      fixPage: 'Voices',
      fixHint: 'Chế độ “Giọng đọc + Nhạc” cần chọn một giọng; “Chỉ nhạc nền” và “Tắt tiếng” thì không. Thư viện nhạc trống thì không dùng được nhạc nền.',
    },
  ],
  start: [
    {
      title: 'Làm theo thanh “Tiếp theo”',
      do: 'Thanh ngay dưới ba chặng luôn ghi một việc cần làm. Bấm “Tới đó” để mở đúng chỗ. Làm xong thì thanh tự chuyển sang việc kế.',
    },
    {
      title: 'Chặng 1: Sản phẩm',
      do: 'Tải ảnh áo thật, bấm “Phân tích bằng Gemini” để có Hồ sơ áo, rồi điền Brief và chọn kiểu video.',
    },
    {
      title: 'Chặng 2: Nhân vật và kịch bản',
      do: 'Chọn ảnh nhân vật, tạo và duyệt ảnh mẫu nhân vật, thêm cảnh quay, tạo và duyệt khung chốt từng cảnh, rồi bấm “Viết kịch bản”.',
    },
    {
      title: 'Chặng 3: Clip và video',
      do: 'Tạo clip từng shot (tốn credit, nên thử 360p trước), duyệt clip, chọn âm thanh rồi “Ghép video hoàn chỉnh”.',
      result: 'Có video hoàn chỉnh để tải; tạo thêm biến thể mở đầu không tốn credit.',
    },
  ],
  areas: [
    {
      id: 'danh-sach-chien-dich',
      name: 'Đầu trang: chọn chiến dịch, ba chặng, việc tiếp theo',
      what: 'Bấm tên chiến dịch để đổi, tìm hoặc tạo chiến dịch mới. Menu ⋯ có “Đổi tên”, “Đặt trần credit”, “Xóa chiến dịch”. Ba chặng ghi việc còn lại của từng chặng. Mỗi chặng chia thành vài mục gập được; mục xong rồi chỉ chiếm một dòng.',
      how: [
        'Trần credit: nhập số nguyên không âm; lần chạy vượt trần sẽ bị chặn. Để trống = không giới hạn.',
        'Đổi ảnh hay thông tin đã lưu thì các bước sau ghi “Đầu vào đã đổi”. Kết quả không bị xóa; làm lại bước nào là tùy bạn.',
        'Đang sửa dở mà chuyển chặng hoặc sang trang khác thì phần sửa vẫn còn, mục đó gắn nhãn “Chưa lưu”. Đổi sang chiến dịch khác thì app hỏi trước.',
      ],
    },
    {
      id: 'khoi-1-san-pham',
      name: 'Chặng 1: Sản phẩm',
      what: 'Ảnh sản phẩm: mặt trước, mặt sau, chi tiết/logo, nhãn. Ảnh “Mặt trước” dùng cho ảnh mẫu nhân vật và khung chốt; ảnh “Chi tiết / logo” dùng cho shot cận; Gemini xem tất cả. Sau đó là “Hồ sơ áo” (loại sản phẩm, chất liệu nhìn thấy, họa tiết, cổ áo, có logo/chữ in…).',
      how: [
        'Sửa hồ sơ rồi “Lưu chỉnh sửa”; điểm rủi ro tính lại sau khi lưu và giới hạn mức chuyển động của các shot.',
      ],
    },
    {
      id: 'khoi-2-nhan-vat-canh',
      name: 'Chặng 2: Nhân vật và Cảnh quay',
      what: 'Một ảnh nhân vật rõ mặt và tóc; Thư viện nhân vật dùng lại giữa các chiến dịch. “Ảnh mẫu nhân vật” là ảnh tham chiếu nhân dạng + trang phục trên nền trơn (mặt 3 góc, trang phục 3 góc), phải duyệt. “Các cảnh” là 1–3 nơi quay, mỗi cảnh có tên, nơi quay, thời điểm, ánh sáng, không khí và việc người mẫu làm; mỗi cảnh có một ảnh bối cảnh không người.',
      how: [
        'Chọn “Gọi nhân vật là” (Nữ / Nam / Không ghi giới tính) để prompt gọi đúng.',
        'Tick “Ảnh nhân vật là người thật” nếu đúng: app cảnh báo vì Flow có bộ lọc người nổi tiếng, clip có thể bị chặn.',
        'Thêm cảnh bằng mẫu nhanh, “Cảnh trống” hoặc “Gợi ý bằng Gemini” (gợi ý đúng số cảnh của format), rồi “Lưu”.',
        'Sửa một cảnh chỉ ảnh hưởng ảnh bối cảnh, khung chốt và clip của cảnh đó.',
      ],
      tip: 'Mỗi cảnh chỉ ghi một nơi; áo trắng nên chọn nền có chiều sâu và tương phản, không phải tường trắng phẳng.',
    },
    {
      id: 'khoi-3-format-kich-ban',
      name: 'Brief, kiểu video (chặng 1) và Kịch bản (chặng 2)',
      what: 'Brief (đối tượng, dịp mặc, giá, khuyến mãi, ngôn ngữ, nền tảng đăng). “Kiểu video” là bản thiết kế có sẵn: Fit check / OOTD, Cận chi tiết trước, 1 món nhiều cách phối, 1 set 3 dịp, GRWM rút gọn; mỗi format ghi số cảnh, số shot và tổng giây. “Kịch bản” do Gemini viết một lượt theo khung format: ý tưởng, kiểu hook, chữ mở màn, và với từng shot là các beat (hành động theo thời gian), biểu cảm, lời thoại, chữ trên màn hình; cuối cùng là caption, hashtag và kêu gọi hành động.',
      how: [
        'Đổi kiểu video hoặc brief thì nên bấm “Viết lại” kịch bản.',
        'Từng shot sửa được: cảnh, thời lượng, chuyển động, ảnh áo dùng cho clip, góc máy, ống kính, chuyển động máy, beat.',
        'Bộ đếm lời thoại tính theo âm tiết (khoảng 3,7 âm tiết mỗi giây); vượt mức sẽ có cảnh báo.',
        'Sửa lời thoại và chữ không ảnh hưởng clip; sửa cảnh, thời lượng, máy quay, beat, chuyển động hay ảnh áo thì clip nên làm lại.',
      ],
    },
    {
      id: 'khoi-4-khung-chot',
      name: 'Chặng 2: Khung chốt cảnh',
      what: 'Mỗi cảnh một ảnh người mẫu mặc đúng áo đứng trong bối cảnh, ghép từ ảnh mẫu nhân vật, ảnh áo thật và ảnh bối cảnh. Duyệt một lần mỗi cảnh; bản duyệt là ảnh tham chiếu bối cảnh của mọi clip trong cảnh đó. “Tỉ lệ video” ở đây dùng chung cho ảnh bối cảnh, khung chốt và clip.',
      how: [
        'Từ chối thì nhập lý do (ví dụ “mặt khác ảnh mẫu nhân vật”); ghi chú được gắn vào prompt lần tạo lại.',
        '“Prompt và ảnh tham chiếu sẽ gửi” cho xem đúng thứ sẽ gửi cho ChatGPT.',
      ],
    },
    {
      id: 'khoi-5-clip',
      name: 'Chặng 3: Clip (tốn credit Flow)',
      what: 'Omni 1.2 nhận 3 ảnh theo vai: ảnh mẫu nhân vật, ảnh áo thật, khung chốt của cảnh mà shot dùng; các beat thành mốc thời gian [0–2s]… trong prompt cùng máy quay, diễn xuất và âm thanh. Chọn thời lượng 3–15 giây và độ phân giải. Giá: 360p khoảng 1 credit/giây tới 10 giây rồi 2 credit/giây; 720p khoảng 3 credit/giây tới 10 giây rồi 6 credit/giây.',
      how: [
        '“Tạo lại (tốn credit)” và “Tạo clip … shot này” là các lệnh gửi lên Flow. App không bao giờ tự gửi lại.',
        'Nếu Flow hủy request nhưng video vẫn có thể đã được tạo, clip báo “Chưa rõ kết quả — KHÔNG gửi lại”. Hãy kiểm tra trong Flow thay vì tạo lại.',
        '“Xác nhận chưa gửi”: xác nhận một lần chạy chưa hề gửi lên Flow thì mới chạy lại được.',
        'Duyệt lại khung chốt của một cảnh chỉ ảnh hưởng clip của cảnh đó.',
      ],
      tip: 'Dùng 360p (rẻ) để thử chuyển động, hài lòng rồi mới tạo 720p. 720p có thể tạo thẳng, không bắt buộc qua 360p.',
    },
    {
      id: 'khoi-6-ghep-xuat',
      name: 'Chặng 3: Ghép và xuất',
      what: 'Chế độ âm thanh (Giọng đọc + Nhạc, Chỉ nhạc nền, Tắt tiếng), Phụ đề (chữ viền + đổ bóng, hộp đen hoặc không phụ đề), Kiểu dựng (“Giữ trọn từng shot” là mặc định; “Cắt nhanh theo nhịp nhạc” cho video ngắn hơn tổng thời lượng clip), Chuyển cảnh, Nhạc nền. Bật sẵn “Chữ hook mở màn” và “Nhãn “Hình ảnh tạo bằng AI””; chọn được kiểu kết video. Sau khi ghép có “Tạo biến thể mở đầu” (0 credit) để thử nhiều câu mở màn.',
      how: [
        '“Ghép video hoàn chỉnh” tạo video; “Ghép lại video” khi bạn đổi tùy chọn.',
        'Menu tải có bản chính và các bản phụ (bản xóa watermark, bản tách nhạc nền). Bản phụ tạo một lần (0 credit), lần sau tải ngay.',
        '“Tạo gói đăng” cho caption + hashtag + dòng khai báo AI để dán khi đăng, kèm checklist theo nền tảng đăng chọn ở Brief.',
      ],
    },
  ],
  concepts: [
    { term: 'Kiểu video', meaning: 'Bản thiết kế của một kiểu video quảng cáo: số cảnh, danh sách shot với vai, thời lượng và máy quay. Kịch bản chỉ điền nội dung vào khung này.' },
    { term: 'Ảnh mẫu nhân vật', meaning: 'Một ảnh nền trơn có mặt nhân vật 3 góc và trang phục 3 góc. Là chuẩn nhận dạng cho mọi bước sau.' },
    { term: 'Cảnh / Khung chốt cảnh', meaning: 'Cảnh là một nơi quay; khung chốt là ảnh người mẫu đứng trong cảnh đó, khóa mặt, áo, nơi quay và ánh sáng cho mọi clip của cảnh.' },
    { term: 'Shot / Beat', meaning: 'Shot là một clip 3–15 giây; beat là từng nhịp hành động bên trong shot, thành mốc thời gian trong prompt clip.' },
    { term: 'Duyệt (cổng)', meaning: 'Bước bạn xác nhận ảnh/clip đạt thì bước sau mới dùng; từ chối kèm lý do để tạo lại.' },
    { term: 'Đầu vào đã đổi', meaning: 'Kết quả được tạo từ đầu vào cũ. Không bị xóa, chỉ được đánh dấu để bạn quyết định có tạo lại không.' },
    { term: 'Trần credit', meaning: 'Hạn mức credit Flow tối đa cho một chiến dịch; lần chạy vượt hạn mức bị chặn.' },
  ],
  problems: [
    {
      symptom: 'Báo “Không tải được dữ liệu chiến dịch”',
      fix: 'App chưa nối được máy chủ nội bộ (thường do vừa mở app). Trang tự thử lại sau vài giây; dữ liệu không mất.',
    },
    {
      symptom: 'Mục Clip báo “Google Flow chưa kết nối”',
      fix: 'Mở tab Google Flow đã đăng nhập trong Chrome và kiểm tra extension trước khi tạo clip.',
      link: 'Veo Studio',
    },
    {
      symptom: 'Mục ghi “Chờ …” hoặc “Còn thiếu …”',
      fix: 'Mục đó cần kết quả của mục trước (ví dụ khung chốt cần ảnh mẫu nhân vật đã duyệt và hồ sơ áo). Làm theo thanh “Tiếp theo”.',
    },
    {
      symptom: 'Clip báo “Chưa rõ kết quả — KHÔNG gửi lại”',
      cause: 'Flow có thể hủy request nhưng vẫn tạo video.',
      fix: 'Mở Google Flow kiểm tra xem video đã có chưa. Chỉ tạo lại khi chắc chắn chưa có để khỏi mất credit hai lần.',
      link: 'Veo Studio',
    },
    {
      symptom: 'Clip lỗi vì bộ lọc người nổi tiếng',
      cause: 'Flow nhận diện khuôn mặt người thật trong ảnh tham chiếu.',
      fix: 'Đừng chạy lại y nguyên. Dùng nhân vật AI (ảnh tạo mới, không phải ảnh người thật), tạo lại ảnh mẫu nhân vật và khung chốt.',
    },
    {
      symptom: 'Lần chạy bị chặn vì vượt trần credit',
      fix: 'Bấm ô “Credit Flow đã dùng” ở đầu trang để tăng hạn mức hoặc để trống không giới hạn.',
    },
    {
      symptom: 'Ảnh tạo ra bị méo logo hoặc sai mặt',
      fix: 'Từ chối ảnh kèm lý do cụ thể để ghi chú đi vào prompt lần tạo lại; kiểm tra ảnh chi tiết/logo ở chặng 1 đã rõ chưa.',
    },
    {
      symptom: 'Kịch bản lỗi “JSON của Gemini không hợp lệ”',
      fix: 'App đã tự sửa và thử lại một lần; nếu vẫn lỗi, bấm “Viết kịch bản” lần nữa.',
    },
    {
      symptom: 'Không ghép được vì thiếu giọng đọc hoặc nhạc',
      fix: 'Chọn một giọng ở mục Ghép và xuất, hoặc chuyển sang “Chỉ nhạc nền” / “Tắt tiếng”. Nếu danh sách nhạc trống, thêm nhạc ở Thư viện nhạc.',
      link: 'Thư viện nhạc',
    },
    {
      symptom: 'Báo “Backend chưa cập nhật”',
      fix: 'Khởi động lại bằng npm start để backend nạp bản mới.',
    },
    {
      symptom: 'Ảnh bối cảnh báo “ChatGPT không tạo ảnh cho yêu cầu này mà trả lời bằng chữ”',
      cause: 'ChatGPT hiểu nhầm yêu cầu (ví dụ thành sửa ảnh) nên trả lời bằng chữ thay vì vẽ. Tài khoản vẫn dùng được.',
      fix: 'Bấm “Tạo ảnh” lại. Nếu vẫn lỗi, viết “Nơi quay” ngắn gọn, chỉ tả nơi (không nhắc áo hay người mẫu).',
    },
    {
      symptom: 'Tạo ảnh báo ChatGPT “tạm chặn vì hoạt động bất thường”',
      cause: 'ChatGPT chặn ngắn hạn khi tài khoản gửi nhiều yêu cầu tạo ảnh liên tục.',
      fix: 'Chờ vài phút rồi bấm tạo lại. Không cần thêm tài khoản.',
    },
    {
      symptom: 'Mục Kịch bản báo kịch bản tạo ở phiên bản cũ',
      cause: 'Chiến dịch tạo trước khi có Format giữ kịch bản dạng cũ, không sửa được trong khung shot mới.',
      fix: 'Chọn một kiểu video rồi bấm “Viết lại”. Bản cũ vẫn được giữ.',
    },
    {
      symptom: 'Bản xóa watermark không dùng được',
      fix: 'Công cụ xóa watermark chưa sẵn sàng trên máy; xem hướng dẫn ở trang Xóa Watermark.',
      link: 'Xóa Watermark',
    },
  ],
  related: ['Veo Studio', 'Canvas AI', 'Voices', 'Thư viện nhạc', 'Cài đặt', 'Lên lịch Youtube'],
  changes: [
    { date: '2026-12-07', text: 'Chiến dịch AI gọn lại: thanh “Tiếp theo” chỉ việc cần làm, các mục xong tự gọn thành một dòng, chọn chiến dịch ngay ở tên. Chuyển chặng hay sang trang khác không còn mất chữ đang sửa; sổ chạy hiện đúng giờ; “Cast sheet” đổi tên thành “Ảnh mẫu nhân vật”, “Cũ” thành “Đầu vào đã đổi”.' },
    { date: '2026-11-25', text: 'Chiến dịch AI 2.0: gộp thành 3 Chặng chuẩn Marketing Thời trang, thêm Thẻ Góc Bán Hàng (gấp gọn thông số kỹ thuật), công tắc ảnh ChatGPT | Muse, Direct Look Mode (bỏ qua bước vẽ phòng trống), Track Motion Trend Clone (3–15s) & Ma trận GMV Max, gỡ bắt buộc Voiceover, CTA Overlay / Loop, Safe-Zone TikTok Shop và Hook Multiplier (0 credit).' },
    { date: '2026-11-14', text: 'Sửa: mở khối Format & Kịch bản của chiến dịch cũ không còn làm trắng màn hình; ảnh bối cảnh không còn bị ChatGPT từ chối; thông báo lỗi tạo ảnh nói đúng lý do.' },
    { date: '2026-11-14', text: 'Quy trình mới 6 khối: chọn format quảng cáo, nhiều cảnh, cast sheet nền trơn, khung chốt theo cảnh, kịch bản một lượt, clip theo beat; video có chữ mở màn, thẻ kết, nhãn AI và gói đăng. Bỏ bước vẽ bảng phân cảnh từng shot.' },
    { date: '2026-11-12', text: 'Chiến dịch AI có tài liệu hướng dẫn lần đầu.' },
  ],
}
