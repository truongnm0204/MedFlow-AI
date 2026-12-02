import { Activity, Eye, FlaskConical, HeartPulse, Mic, Smile } from 'lucide-react';

import type {
  Doctor,
  HeroBannerSlide,
  HospitalNewsItem,
  HospitalStat,
  JourneyStep,
  Specialty,
} from '../types/home.types';

const iconClassName = 'h-6 w-6 text-primary';

export const MOCK_SPECIALTIES: Specialty[] = [
  {
    id: 'gastro',
    name: 'Nội Tiêu Hóa & Nội Soi',
    desc: 'Nội soi dạ dày - đại tràng không đau, tầm soát ung thư sớm',
    doctors: 0,
    price: 'Theo bảng giá cơ sở',
    tag: 'Khám chuyên khoa',
    icon: <FlaskConical aria-hidden="true" className={iconClassName} />,
  },
  {
    id: 'cardio',
    name: 'Tim Mạch Can Thiệp',
    desc: 'Siêu âm tim Doppler màu, Holter điện tim 24h, kiểm soát huyết áp',
    doctors: 0,
    price: 'Theo bảng giá cơ sở',
    tag: 'Bác sĩ CKII trực',
    icon: <HeartPulse aria-hidden="true" className={iconClassName} />,
  },
  {
    id: 'ent',
    name: 'Tai Mũi Họng Công Nghệ Cao',
    desc: 'Nội soi ống mềm HD không đau, tầm soát vòm họng & thanh quản',
    doctors: 0,
    price: 'Theo bảng giá cơ sở',
    tag: 'Khám chuyên khoa',
    icon: <Mic aria-hidden="true" className={iconClassName} />,
  },
  {
    id: 'pediatrics',
    name: 'Nhi Khoa Kỹ Thuật Cao',
    desc: 'Khám hô hấp, dinh dưỡng, tiêm chủng dịch vụ không chờ đợi',
    doctors: 0,
    price: 'Theo bảng giá cơ sở',
    tag: 'Không gian thân thiện',
    icon: <Smile aria-hidden="true" className={iconClassName} />,
  },
  {
    id: 'ortho',
    name: 'Cơ Xương Khớp & Phục Hồi',
    desc: 'Siêu âm khớp, tiêm nội khớp dưới hướng dẫn siêu âm',
    doctors: 0,
    price: 'Theo bảng giá cơ sở',
    tag: 'Khám chuyên khoa',
    icon: <Activity aria-hidden="true" className={iconClassName} />,
  },
  {
    id: 'eye',
    name: 'Mắt & Khúc Xạ Kỹ Thuật Số',
    desc: 'Đo khúc xạ tự động, chụp cắt lớp võng mạc OCT, điều trị khô mắt',
    doctors: 0,
    price: 'Theo bảng giá cơ sở',
    tag: 'Máy đo kỹ thuật số',
    icon: <Eye aria-hidden="true" className={iconClassName} />,
  },
];

export const HERO_SLIDES: HeroBannerSlide[] = [
  {
    id: 'slide-portal',
    title: 'Đặt Lịch Khám Chuyên Khoa Nhanh Chóng, Không Chờ Đợi',
    subtitle:
      'Kết nối trực tiếp đội ngũ Tiến sĩ, Bác sĩ CKII đầu ngành. Minh bạch chi phí theo biểu phí cơ sở và theo dõi hồ sơ bệnh án điện tử xuyên suốt.',
    imageUrl: '/assets/home/hero-banner-1.jpg',
    imageAlt: 'Không gian sảnh tiếp đón hiện đại tại Bệnh viện MedFlowAI',
    primaryCtaLabel: 'Đặt lịch khám ngay',
    primaryCtaTo: '/booking',
    secondaryCtaLabel: 'Xem lịch bác sĩ',
    secondaryCtaTo: '/doctors',
  },
  {
    id: 'slide-experts',
    title: 'Chẩn Đoán Chính Xác Cùng Đội Ngũ Bác Sĩ Chuyên Khoa II',
    subtitle:
      'Hơn 55 chuyên gia lâm sàng và cận lâm sàng giàu kinh nghiệm trực tiếp thăm khám, tư vấn phác đồ cá thể hóa và theo dõi điều trị.',
    imageUrl: '/assets/home/hero-banner-2.jpg',
    imageAlt: 'Đội ngũ bác sĩ chuyên khoa tại Bệnh viện MedFlowAI',
    primaryCtaLabel: 'Tra cứu bác sĩ',
    primaryCtaTo: '/doctors',
    secondaryCtaLabel: 'Danh mục dịch vụ',
    secondaryCtaTo: '/services',
  },
  {
    id: 'slide-digital',
    title: 'Khám Chữa Bệnh Số Hóa Từ Đặt Hẹn Đến Trả Kết Quả EMR',
    subtitle:
      'Quy trình ngoại trú tinh gọn không giấy tờ, công khai biểu phí và tra cứu kết quả cận lâm sàng trực tuyến mọi lúc mọi nơi.',
    imageUrl: '/assets/home/hero-banner-3.jpg',
    imageAlt: 'Phòng khám và trung tâm chẩn đoán công nghệ cao tại MedFlowAI',
    primaryCtaLabel: 'Khám phá bảng giá',
    primaryCtaTo: '/services',
    secondaryCtaLabel: 'Quy trình 4 bước',
    secondaryCtaTo: '#about',
  },
];

export const HOSPITAL_STATS: HospitalStat[] = [
  {
    value: '55+',
    label: 'Chuyên gia & Bác sĩ CKII',
    detail: 'Đội ngũ Tiến sĩ, Bác sĩ đầu ngành trực tiếp thăm khám',
  },
  {
    value: '1.000+',
    label: 'Lượt khám mỗi ngày',
    detail: 'Điều phối hàng đợi thông minh, giảm tối đa thời gian chờ',
  },
  {
    value: '15+',
    label: 'Chuyên khoa & Trung tâm CLS',
    detail: 'Trang thiết bị chẩn đoán hình ảnh & xét nghiệm chuẩn ISO 15189',
  },
  {
    value: '100%',
    label: 'Minh bạch viện phí',
    detail: 'Niêm yết công khai, thanh toán VietQR & xuất hóa đơn điện tử',
  },
];

export const HOSPITAL_NEWS: HospitalNewsItem[] = [
  {
    id: 'news-1',
    category: 'LỊCH KHÁM CHUYÊN GIA',
    date: '02/12/2026',
    title: 'Mở rộng khung giờ khám chuyên gia Nội Tiêu Hóa & Tim Mạch cả Thứ 7, Chủ Nhật',
    summary:
      'Đáp ứng nhu cầu khám ngoài giờ hành chính, bệnh nhân có thể đặt lịch trực tuyến trước từ 07:00 – 20:00 mỗi ngày và nhận số thứ tự ưu tiên qua QR.',
    imageUrl: '/assets/home/hero-banner-3.jpg',
    href: '/booking',
  },
  {
    id: 'news-2',
    category: 'CÔNG NGHỆ Y TẾ',
    date: '29/11/2026',
    title: 'Đồng bộ kết quả cận lâm sàng PACS/LIS trực tiếp vào Hồ sơ bệnh án điện tử EMR',
    summary:
      'Người bệnh xem ngay kết quả xét nghiệm máu, siêu âm và đơn thuốc điện tử ngay sau khi bác sĩ ký số.',
    href: '/medical-records',
  },
  {
    id: 'news-3',
    category: 'HƯỚNG DẪN NGƯỜI BỆNH',
    date: '25/11/2026',
    title: 'Quy trình check-in bằng mã QR & thanh toán VietQR không chờ đợi tại quầy',
    summary:
      'Hướng dẫn 4 bước hoàn tất tiếp nhận và nhận phòng khám chỉ trong vài giây khi đến viện.',
    href: '#about',
  },
  {
    id: 'news-4',
    category: 'TẦM SOÁT SỨC KHỎE',
    date: '20/11/2026',
    title: 'Công khai biểu phí dịch vụ khám chuyên khoa & gói tầm soát ngoại trú',
    summary:
      'Tra cứu trước chi phí khám, xét nghiệm và hỗ trợ đầy đủ chứng từ thanh toán bảo hiểm tư nhân.',
    href: '/services',
  },
];

export const MOCK_DOCTORS: Doctor[] = [
  {
    id: 'doc1',
    name: 'TS. BS. Nguyễn Văn Hùng',
    role: 'Trưởng Khoa Nội Tiêu Hóa',
    degree: 'Tiến sĩ Y Khoa',
    hospital: 'Khối Nội Tiêu Hóa',
    earliestSlot: '',
    fee: '',
    rating: '',
    avatar: 'VH',
    avatarUrl: '/assets/admin-doctors/list-01.png',
  },
  {
    id: 'doc2',
    name: 'BS. CKII Trần Mai Anh',
    role: 'Chuyên gia Tim Mạch Can Thiệp',
    degree: 'Bác sĩ Chuyên khoa II',
    hospital: 'Khối Tim Mạch',
    earliestSlot: '',
    fee: '',
    rating: '',
    avatar: 'MA',
    avatarUrl: '/assets/admin-doctors/list-02.png',
  },
  {
    id: 'doc3',
    name: 'ThS. BS. Lê Thu Hà',
    role: 'Phó Khoa Tai Mũi Họng',
    degree: 'Thạc sĩ Y Khoa',
    hospital: 'Khối Tai Mũi Họng',
    earliestSlot: '',
    fee: '',
    rating: '',
    avatar: 'TH',
    avatarUrl: '/assets/admin-doctors/list-03.png',
  },
  {
    id: 'doc4',
    name: 'BS. CKI Phạm Quang Minh',
    role: 'Bác sĩ Nhi Kỹ Thuật Cao',
    degree: 'Bác sĩ Chuyên khoa I',
    hospital: 'Khối Nhi Ngoại Trú',
    earliestSlot: '',
    fee: '',
    rating: '',
    avatar: 'QM',
    avatarUrl: '/assets/admin-doctors/list-04.png',
  },
];

export const JOURNEY_STEPS: JourneyStep[] = [
  {
    step: '01',
    title: 'Đặt Hẹn Online',
    desc: 'Chọn bác sĩ, chuyên khoa và khung giờ trống mong muốn trực tuyến.',
  },
  {
    step: '02',
    title: 'Nhận Số Tại Quầy',
    desc: 'Số thứ tự do hệ thống tự phân tại quầy tiếp nhận; bệnh nhân không tự chọn điểm cận lâm sàng.',
  },
  {
    step: '03',
    title: 'Khám & CLS Số',
    desc: 'Bác sĩ thăm khám kỹ lưỡng, chỉ định xét nghiệm & chẩn đoán hình ảnh đồng bộ.',
  },
  {
    step: '04',
    title: 'VietQR & Đơn Số',
    desc: 'Thanh toán qua mã QR động và tra cứu kết quả hồ sơ bệnh án EMR trực tuyến.',
  },
];
