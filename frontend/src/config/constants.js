// ==========================================================================
// ReportLoop - Konstanta aplikasi (versi React)
// Dipindah dari frontend/js/config/constants.js. Perbedaan: alamat backend dan
// Google Client ID dibaca dari env var Vite. Override localStorage dipertahankan
// sebagai cadangan debug (tanpa build ulang).
// ==========================================================================

export const CAMPUS_CENTER = [-6.4088, 108.282];

function readOverride(key) {
  try {
    return localStorage.getItem(key);
  } catch (_) {
    return null; // penyimpanan tidak tersedia
  }
}

// Urutan: override localStorage ('reportloop.apiBase'), env VITE_API_BASE_URL, lalu bawaan lokal.
function resolveApiBase() {
  const custom = readOverride('reportloop.apiBase');
  if (custom && /^https?:\/\//.test(custom)) return custom.replace(/\/+$/, '');
  return (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
}
export const FASTAPI_BASE_URL = resolveApiBase();
export const IS_LOCAL_HOST = ['localhost', '127.0.0.1', ''].includes(window.location.hostname);

// Google OAuth 2.0 (Google Identity Services).
// Urutan: override localStorage ('reportloop.googleClientId'), env VITE_GOOGLE_CLIENT_ID.
function resolveGoogleClientId() {
  const custom = readOverride('reportloop.googleClientId');
  if (custom && custom.trim()) return custom.trim();
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim();
}
export const GOOGLE_CLIENT_ID = resolveGoogleClientId();

// Batas area geofencing kampus Politeknik Negeri Indramayu
// Zona tetap: poligon area kampus dari OpenStreetMap (way 577826286), format [lat, lng].
// Laporan di luar poligon ini ditolak.
export const CAMPUS_BOUNDARY = [
  [-6.4077025, 108.2799465],
  [-6.4086941, 108.2800055],
  [-6.4096536, 108.2800753],
  [-6.409627, 108.2820494],
  [-6.4087165, 108.2821911],
  [-6.4086164, 108.2827406],
  [-6.4072707, 108.2827414],
  [-6.4073363, 108.2817589],
  [-6.4076297, 108.2817432],
  [-6.4076223, 108.2809755],
];

// Radius deteksi laporan duplikat (meter)
export const DUPLICATE_RADIUS_METERS = 15.0;

// Batas ukuran berkas foto profil setelah dipotong (200 KB)
export const MAX_AVATAR_BYTES = 200 * 1024;

// Tempat bernama di kampus. Sumber yang sama dengan titik cepat di form laporan.
// Nama dan titik tengah gedung dari OpenStreetMap.
export const CAMPUS_PLACES = [
  { id: 'direktorat', name: 'Direktorat', short: 'Direktorat', lat: -6.40827, lng: 108.28155 },
  { id: 'informatika', name: 'Gedung Teknik Informatika', short: 'Informatika', lat: -6.40798, lng: 108.28104 },
  { id: 'mesin', name: 'Gedung Praktik Teknik Mesin dan Manufaktur', short: 'Teknik Mesin', lat: -6.40886, lng: 108.28071 },
  { id: 'pendingin', name: 'Gedung Praktik Teknik Pendingin dan Tata Udara', short: 'Pendingin', lat: -6.40887, lng: 108.28102 },
  { id: 'ruang-kelas', name: 'Ruang Kelas', short: 'Ruang kelas', lat: -6.40826, lng: 108.28064 },
  { id: 'student-center', name: 'Student Center Tower', short: 'Student Center', lat: -6.40914, lng: 108.28164 },
  { id: 'kantin', name: 'Kantin', short: 'Kantin', lat: -6.40779, lng: 108.28055 },
];

// Titik laporan dianggap berada di sebuah tempat bila jaraknya tidak lebih dari ini (meter)
export const PLACE_MATCH_RADIUS_METERS = 80;
export const PLACE_FALLBACK_NAME = 'Area kampus';

// Aturan kata kunci untuk simulasi klasifikasi NLP
export const NLP_RULES = {
  Infrastructure: ['keran', 'lampu', 'bocor', 'ac', 'proyektor', 'pintu', 'kursi', 'listrik', 'pipa', 'banjir', 'patah', 'mati', 'padam', 'stopkontak', 'atap', 'kamar mandi'],
  Cleanliness: ['sampah', 'kotor', 'bau', 'toilet', 'genangan', 'saluran', 'limbah', 'meluap', 'jorok', 'bersih', 'tumpuk'],
  Security: ['gembok', 'pagar', 'gelap', 'gerbang', 'kunci', 'rawan', 'cctv', 'satpam', 'hilang', 'maling', 'terbuka'],
};

// Penanda mode data di header. Titik menandai status nyata (demo atau terhubung),
// tanpa kedip. Label teks selalu menyertai warna.
export const API_MODE_STYLES = {
  live: {
    dot: 'w-2.5 h-2.5 rounded-full bg-green-300',
    label: 'Terhubung ke FastAPI',
  },
  demo: {
    dot: 'w-2.5 h-2.5 rounded-full bg-amber-300',
    label: 'Mode demo',
  },
};
