import type { HelpDoc } from '../model.ts'

export const campaignDoc: HelpDoc = {
  pageId: 'Chiến dịch AI',
  title: 'Chiến dịch AI · Ads Factory (Dây chuyền đa sản phẩm · Flow Omni 1.2)',
  summary:
    'Vận hành sản xuất video quảng cáo theo mô hình Factory (dây chuyền đa sản phẩm): cột trái là Băng chuyền theo dõi toàn bộ SP 1, SP 2, SP 3… realtime; cột phải là Bàn thao tác 1 trang cuộn liền mạch (không chia tab 1/2/3). Trong lúc SP 1 render Google Flow, bạn nạp ảnh, chỉnh USP và viết kịch bản cho SP 2, SP 3 song song. Sau khi Flow xong, video chờ bạn đánh giá trước khi tự bấm ghép FFmpeg.',
  verifiedAt: '2026-12-10',
  requires: [
    {
      label: 'AI viết kịch bản & phân tích ảnh (Gemini / ChatGPT trong Cài đặt)',
      fixPage: 'Cài đặt',
      fixHint: 'Dùng để đọc ảnh sản phẩm gợi ý USP và viết kịch bản theo mốc giây (0 credit Flow).',
    },
    {
      label: 'Google Flow đã đăng nhập & extension đang kết nối',
      fixPage: 'Veo Studio',
      fixHint: 'Video được tạo trực tiếp bằng Google Flow Omni 1.2 (Ingredients, 3–15s), có xác nhận credit trước khi gửi.',
    },
    {
      label: 'Giọng đọc VieNeu & Thư viện nhạc (tùy chọn)',
      fixPage: 'Voices',
      fixHint: 'Mặc định giữ âm thanh gốc từ Flow; chỉ cần chọn giọng nếu bạn chuyển sang chế độ Giọng đọc TTS + Nhạc.',
    },
  ],
  start: [
    {
      title: 'Bước 1: Sản phẩm & Chiến lược',
      do: 'Tải 1–5 ảnh sản phẩm đa góc → bấm “AI đọc ảnh & gợi ý” → giữ mặc định “Chỉ sản phẩm (Không mặt)” và gói 15 giây (hoặc chọn 20s/30s/45s nối khung) → Lưu & sang Bước 2.',
    },
    {
      title: 'Bước 2: Kịch bản & Video Flow',
      do: 'Bấm “Viết kịch bản bằng AI” (0 credit), chỉnh câu chữ nếu cần, chọn 360p (rẻ) hoặc 720p (nét), rồi bấm tạo video hoặc “Chạy liền một mạch”. Bạn cũng có thể tải clip quay thật (.mp4) vào bất kỳ đoạn nào.',
    },
    {
      title: 'Bước 3: Hậu kỳ & Đăng bài',
      do: 'Chọn âm thanh (giữ âm gốc Flow hoặc TTS/BGM), phụ đề, CTA → bấm “Ghép video hoàn chỉnh” (0 credit), nhân bản thêm 3–5 biến thể Hook A/B test, rồi đẩy thẳng sang Lên lịch Pippit.',
      result: 'Có video hoàn chỉnh + biến thể Hook A/B test + Caption/Hashtag sẵn sàng đăng.',
    },
  ],
  areas: [
    {
      id: 'buoc-1-san-pham',
      name: 'Bước 1: Sản phẩm & Chiến lược',
      what: 'Nạp 1–5 ảnh sản phẩm thật theo vai (Ảnh chính, Góc khác, Cận chi tiết, Bối cảnh). Chế độ nhân vật mặc định là “Chỉ sản phẩm (Không mặt)” dùng tối đa 3 ảnh sản phẩm đa góc để né 100% lỗi PROMINENT_PEOPLE trên Google Flow.',
      how: [
        'Bấm “AI đọc ảnh & gợi ý” để AI tự điền tên sản phẩm, ngành hàng, USP, nỗi đau và đối tượng mục tiêu.',
        'Chọn gói thời lượng: 15s mặc định chạy 1 đoạn thẳng không cắt ghép; 20s (2×10s), 30s (2×15s), 45s (3×15s) hoặc Tùy chỉnh chạy nối frame cuối tuần tự.',
        'Bật “Có nhân vật (KOC)” chỉ khi cần mẫu xuất hiện (có thể chọn nhanh từ Thư viện nhân vật).',
      ],
    },
    {
      id: 'buoc-2-san-xuat',
      name: 'Bước 2: Kịch bản & Video tuần tự',
      what: 'AI chia kịch bản theo đúng số đoạn và thời lượng đã chọn. Với chiến dịch nhiều đoạn, hệ thống khóa Đoạn 2+ cho tới khi Đoạn 1 hoàn thành và tự trích frame cuối làm Ảnh tham chiếu #1.',
      how: [
        'Chọn 360p (rẻ để test nhanh) hoặc 720p (nét để đăng luôn).',
        'Có thể chạy từng đoạn để kiểm tra trước, hoặc bấm “Chạy liền một mạch” để hệ thống tự nối tuần tự D1 → trích frame cuối → D2 → D3.',
        'Dùng nút “Tải clip thật” để ghép clip quay điện thoại thật vào Đoạn 1, rồi để Flow AI tự nối tiếp Đoạn 2 từ frame cuối clip thật.',
      ],
    },
    {
      id: 'buoc-3-hau-ky',
      name: 'Bước 3: Hậu kỳ, Nhân bản Hook & Đăng bài',
      what: 'Ghép video cục bộ bằng FFmpeg (0 credit Flow), giữ âm thanh gốc từ Flow hoặc thay bằng giọng đọc VieNeu + nhạc nền, tự cắt nhẹ 0,08s điểm nối tránh khựng khung, xem thử Safe-Zone TikTok/Reels.',
      how: [
        'Dùng “Tạo biến thể mở đầu (0 credit)” để tạo 3–5 biến thể Hook 0–1,2s + CTA khác nhau trên cùng bộ clip đã tạo.',
        'Sao chép nhanh Caption + Hashtag hoặc bấm “Đẩy sang Lên lịch Pippit” để lên lịch đăng hàng loạt.',
      ],
    },
  ],
  concepts: [
    { term: 'Chỉ sản phẩm (Không mặt)', meaning: 'Gửi tối đa 3 ảnh sản phẩm thật đa góc cho Flow Omni 1.2, không dùng mặt người để tránh bị bộ lọc người nổi tiếng chặn.' },
    { term: 'Nối frame cuối tuần tự', meaning: 'Khi video dài hơn 15 giây, Đoạn 1 chạy xong sẽ tự trích khung hình cuối cùng làm Ảnh #1 cho Đoạn 2 giúp ánh sáng, bối cảnh và vị trí sản phẩm khớp mượt.' },
    { term: 'Hybrid Real + AI Ads', meaning: 'Tải video quay thật bằng điện thoại vào một đoạn bất kỳ, hệ thống vẫn tự trích frame cuối để đoạn AI tiếp theo nối tiếp tự nhiên.' },
    { term: 'Hook Multiplier', meaning: 'Tạo nhiều biến thể video mở màn 0–1,2s và CTA khác nhau từ cùng bộ clip gốc mà không tốn thêm credit Flow.' },
  ],
  problems: [
    {
      symptom: 'Báo “Google Flow chưa kết nối extension”',
      fix: 'Mở tab Google Flow đã đăng nhập trên Chrome và kiểm tra biểu tượng extension ở thanh trên cùng.',
      link: 'Veo Studio',
    },
    {
      symptom: 'Đoạn 2 báo “Chờ Đoạn 1 hoàn thành”',
      cause: 'Cơ chế nối khung tuần tự yêu cầu có frame cuối thực tế của Đoạn 1 trước khi chạy Đoạn 2.',
      fix: 'Chạy xong Đoạn 1 trước, tải clip thật vào Đoạn 1, hoặc bấm “Chạy liền một mạch” ở thanh trên.',
    },
    {
      symptom: 'Clip báo “Chưa rõ kết quả”',
      cause: 'Yêu cầu có thể đã lên Google Flow nhưng mất kết nối giữa chừng.',
      fix: 'Kiểm tra tab Google Flow trước; chỉ bấm “Xác nhận chưa gửi” khi chắc chắn chưa có video để tránh mất credit 2 lần.',
    },
  ],
  related: ['Veo Studio', 'Lên lịch Pippit', 'Voices', 'Thư viện nhạc', 'Cài đặt'],
  changes: [
    {
      date: '2026-12-10',
      text: 'Chế độ Ads Factory: Bỏ chia tab 1/2/3, chuyển sang Băng chuyền đa sản phẩm (trái) + Bàn thao tác liền mạch (phải), nạp nhanh SP (mặc định tự phân tích USP để chỉnh tay + tùy chọn tự viết kịch bản), đẩy hàng loạt vào hàng đợi Flow và giữ bước kiểm duyệt clip trước khi ghép FFmpeg.',
    },
  ],
}
