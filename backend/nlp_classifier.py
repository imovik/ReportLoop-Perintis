import csv
import os
import re
import time
from typing import Any, Dict, List, Tuple

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import FeatureUnion, Pipeline

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
KAGGLE_CURATED_CSV = os.path.join(SCRIPT_DIR, "kaggle_curated_campus_facilities.csv")
CONFIDENCE_THRESHOLD = 0.60

CAMPUS_TYPO_MAP: Dict[str, str] = {
    "proyektr": "proyektor", "proyktor": "proyektor", "infocus": "proyektor",
    "matot": "mati total", "mti": "mati", "gdung": "gedung", "kulia": "kuliah",
    "kulih": "kuliah", "bcor": "bocor", "netess": "netes", "wfi": "wifi",
    "wi-fi": "wifi", "kmpus": "kampus", "perpus": "perpustakaan",
    "nyambng": "nyambung", "bgt": "banget", "stopkntak": "stop kontak",
    "stopkontak": "stop kontak", "jringan": "jaringan", "konslt": "konslet",
    "konslet": "korsleting listrik", "lmpu": "lampu", "koridr": "koridor",
    "glp": "gelap", "monitr": "monitor", "kbl": "kabel", "rsk": "rusak",
    "pntu": "pintu", "kls": "kelas", "pth": "patah", "dsen": "dosen",
    "dngin": "dingin", "kntin": "kantin", "ilng": "hilang", "ilangg": "hilang",
    "pdhl": "padahal", "pnh": "penuh", "krsi": "kursi", "musola": "mushola",
    "knc": "kunci", "komptr": "komputer", "plfon": "plafon", "jbol": "jebol",
    "ujan": "hujan", "mct": "macet", "bnyk": "banyak", "lstrk": "listrik",
    "toilt": "toilet", "wc": "toilet", "cowo": "pria", "cwe": "wanita",
    "mmpet": "mampet", "lntai": "lantai", "tmpat": "tempat", "smpah": "sampah",
    "dpn": "depan", "ktr": "kotor", "bks": "bekas", "blm": "belum",
    "psing": "pesing", "wstafl": "wastafel", "got": "selokan", "slokan": "selokan",
    "sbn": "sabun", "kmr": "kamar", "mndi": "mandi", "prkiran": "parkiran",
    "mtr": "motor", "hlm": "helm", "stpam": "satpam", "grbang": "gerbang",
    "sarpras": "sarana prasarana", "lt": "lantai", "d": "di", "sm": "sama",
    "ga": "tidak", "gak": "tidak", "trs": "terus", "dr": "dari", "td": "tadi",
    "pgi": "pagi", "kmrn": "kemarin", "org": "orang", "yg": "yang", "jd": "jadi",
    "k": "ke", "tlg": "tolong", "bnerin": "benerin", "gsc": "gedung student center",
    "jti": "gedung teknik informatika",
}

URGENT_KEYWORDS = (
    "korsleting", "konslet", "terbakar", "kebakaran", "asap", "kabel terkelupas",
    "plafon ambruk", "plafon jebol", "banjir", "meluap", "gas bocor", "pencurian",
    "maling", "dicuri", "hilang", "pagar jebol", "terkunci", "tersengat", "listrik padam"
)

POLINDRA_DOMAIN_CORPUS: List[Tuple[str, str]] = [
    # Infrastructure
    ("Lampu lorong lantai 2 mati total dan berkedip", "Infrastructure"),
    ("Keran air kamar mandi bocor deras dan keran patah", "Infrastructure"),
    ("Stop kontak listrik korsleting dan mengeluarkan percikan api", "Infrastructure"),
    ("AC ruang kelas gedung teknik informatika tidak dingin dan mati", "Infrastructure"),
    ("Atap plafon koridor bocor saat hujan dan air menetes ke lantai", "Infrastructure"),
    ("Proyektor ruang kuliah rusak tidak menampilkan gambar ke layar", "Infrastructure"),
    ("WiFi kampus putus nyambung dan jaringan internet lambat", "Infrastructure"),
    ("Kursi kuliah dan meja belajar patah bautnya lepas", "Infrastructure"),
    ("Engsel pintu ruang kelas rusak susah ditutup dan macet", "Infrastructure"),
    ("Pipa saluran air wastafel bocor merembes ke dinding", "Infrastructure"),
    ("Kipas angin di kantin mati total dan berbunyi keras", "Infrastructure"),
    ("Komputer laboratorium jaringan tidak mau menyala", "Infrastructure"),
    ("Listrik ruang praktik teknik mesin padam sebagian", "Infrastructure"),
    ("Kaca jendela ruang kelas retak dan bingkai keropos", "Infrastructure"),
    ("Dispenser air minum di gedung student center rusak", "Infrastructure"),
    ("Lampu sorot lapangan dan koridor direktorat padam", "Infrastructure"),
    ("Sound system dan mikrofon aula tidak keluar suara", "Infrastructure"),
    ("Saklar lampu ruang dosen patah dan tidak berfungsi", "Infrastructure"),
    ("AC gedung teknik pendingin bocor meneteskan air", "Infrastructure"),
    ("Keramik lantai lorong terangkat dan pecah membahayakan", "Infrastructure"),
    ("Kabel jaringan LAN di ruang lab terputus", "Infrastructure"),
    ("Papan tulis whiteboard ruang kelas pecah penyangganya", "Infrastructure"),
    ("Pompa air gedung kuliah mati sehingga air tidak mengalir", "Infrastructure"),
    ("Atap kanopi parkiran mahasiswa berlubang dan bocor", "Infrastructure"),
    ("Hand dryer pengering tangan di toilet rusak mati total", "Infrastructure"),
    ("Lampu indikator darurat tangga gedung mati", "Infrastructure"),
    ("Handle pintu kaca direktorat lepas dan longgar", "Infrastructure"),
    ("Proyektor laboratorium pemrograman buram dan mati sendiri", "Infrastructure"),
    ("Stop kontak meja dosen terbakar dan bau gosong", "Infrastructure"),
    ("AC ruang baca perpustakaan panas tidak keluar angin dingin", "Infrastructure"),
    ("Keran tempat wudhu mushola patah air terus mengalir", "Infrastructure"),
    ("Wifi di area student center tower tidak bisa terkoneksi", "Infrastructure"),
    ("Plafon gypsum ruang kelas menggantung hampir jatuh", "Infrastructure"),
    ("Pipa pembuangan AC tersumbat sehingga air meluber", "Infrastructure"),
    ("Monitor PC praktikum berkedip dan kabel power rusak", "Infrastructure"),
    ("Pintu toilet tidak bisa dikunci karena grendel patah", "Infrastructure"),

    # Cleanliness
    ("Bak sampah penuh meluap dan menimbulkan bau tidak sedap", "Cleanliness"),
    ("Toilet kotor bau pesing menyengat dan belum dibersihkan", "Cleanliness"),
    ("Lantai koridor becek penuh lumpur dan sampah berserakan", "Cleanliness"),
    ("Saluran air toilet mampet dan air kotor menggenang", "Cleanliness"),
    ("Tempat sampah di depan kantin menumpuk banyak lalat", "Cleanliness"),
    ("Wastafel kamar mandi kotor penuh sisa makanan dan tersumbat", "Cleanliness"),
    ("Selokan samping gedung kuliah mampet penuh sampah plastik", "Cleanliness"),
    ("Debu tebal menumpuk di meja dan kursi ruang kelas", "Cleanliness"),
    ("Genangan air limbah berbau busuk di belakang kantin", "Cleanliness"),
    ("Sabun cuci tangan dan tisu di toilet mahasiswa habis", "Cleanliness"),
    ("Banyak puntung rokok dan gelas plastik berserakan di taman", "Cleanliness"),
    ("Lantai kamar mandi berlumut licin dan jorok", "Cleanliness"),
    ("Tumpukan kardus bekas dan sampah menumpuk di tangga darurat", "Cleanliness"),
    ("Toilet pria lantai 2 mampet meluap bau pesing banget", "Cleanliness"),
    ("Ceceran minyak dan sisa makanan mengotori meja kantin", "Cleanliness"),
    ("Got selokan parkiran tersumbat daun kering dan sampah", "Cleanliness"),
    ("Kloset toilet wanita tersumbat tidak bisa disiram", "Cleanliness"),
    ("Bau sampah menyengat di dekat pos pembuangan sementara", "Cleanliness"),
    ("Lantai mushola kotor berdebu dan mukena berbau apek", "Cleanliness"),
    ("Genangan air hujan bercampur lumpur di jalur pejalan kaki", "Cleanliness"),
    ("Tempat sampah organik dan anorganik meluber ke jalan", "Cleanliness"),
    ("Kaca jendela koridor sangat kotor penuh debu dan noda", "Cleanliness"),
    ("Saluran pembuangan air hujan di atap tersumbat sampah", "Cleanliness"),
    ("Banyak tikus dan kecoa berkeliaran di saluran air kotor", "Cleanliness"),
    ("Sisa sampah acara mahasiswa di student center belum diangkut", "Cleanliness"),
    ("Urinoir kamar mandi mampet dan bau tidak sedap", "Cleanliness"),
    ("Air keran toilet keruh kecokelatan dan berbau", "Cleanliness"),
    ("Lantai koridor gedung teknik mesin penuh bercak oli kotor", "Cleanliness"),
    ("Sampah botol minuman berserakan di bawah kursi kelas", "Cleanliness"),
    ("Pantry dosen kotor dan saluran cuci piring tersumbat", "Cleanliness"),
    ("Bau limbah dapur kantin menyebar ke ruang kelas terdekat", "Cleanliness"),
    ("Toilet lantai 1 kotor bekas jejak sepatu berlumpur", "Cleanliness"),
    ("Tempat sampah di koridor jti penuh sesak belum dikosongkan", "Cleanliness"),
    ("Genangan air kotor di depan pintu masuk laboratorium", "Cleanliness"),
    ("Debu bekas renovasi belum dibersihkan dari ruang kuliah", "Cleanliness"),
    ("Saluran air wastafel laboratorium mampet dan bau", "Cleanliness"),

    # Security
    ("Gembok pagar parkir rusak dan pintu gerbang tidak terkunci", "Security"),
    ("Area parkir belakang gelap gulita rawan pencurian helm", "Security"),
    ("CCTV lorong lantai 2 mati dan tidak merekam", "Security"),
    ("Helm mahasiswa hilang dicuri di parkiran motor belakang", "Security"),
    ("Pagar pembatas kampus bagian belakang jebol dan terbuka", "Security"),
    ("Pos satpam gerbang samping kosong tanpa penjagaan malam", "Security"),
    ("Kunci pintu ruang laboratorium komputer hilang dan pintu terbuka", "Security"),
    ("Orang tidak dikenal mencurigakan masuk ke area gedung kuliah", "Security"),
    ("Lampu penerangan jalan parkiran mati total sehingga gelap rawan maling", "Security"),
    ("Kaca jendela pos jaga pecah dan kunci gerbang macet", "Security"),
    ("Alat pemadam api ringan APAR di lorong hilang dari dudukannya", "Security"),
    ("Pintu gerbang belakang kampus dibiarkan terbuka malam hari", "Security"),
    ("Kehilangan tas dan barang berharga di ruang tunggu mahasiswa", "Security"),
    ("Kamera pengawas CCTV parkiran motor mengarah ke tembok", "Security"),
    ("Palang pintu portal masuk kampus rusak tidak menutup", "Security"),
    ("Akses masuk gedung praktikum terbuka bebas di luar jam kuliah", "Security"),
    ("Sepeda motor mahasiswa hampir dicuri kunci kontak dirusak", "Security"),
    ("Penerangan area belakang student center gelap rawan kejahatan", "Security"),
    ("Kunci gembok gudang penyimpanan alat praktikum dipotong", "Security"),
    ("CCTV di depan ruang server dan direktorat mati total", "Security"),
    ("Pagar kawat batas kampus rubuh memudahkan orang luar masuk", "Security"),
    ("Pintu darurat gedung terbuka dari luar tanpa alarm keamanan", "Security"),
    ("Barang praktikum di bengkel teknik mesin hilang saat malam", "Security"),
    ("Area parkir sepeda tidak ada pengawasan satpam dan gelap", "Security"),
    ("Kaca pintu ruang rapat pecah diduga dibobol", "Security"),
    ("Terdapat orang mencurigakan berkeliaran di sekitar parkiran motor", "Security"),
    ("Kunci loker mahasiswa rusak paksa dan isi barang hilang", "Security"),
    ("Lampu jalan menuju gerbang keluar padam sehingga rawan kecelakaan", "Security"),
    ("Sensor keamanan dan alarm pintu laboratorium tidak aktif", "Security"),
    ("Gerbang utama kampus tidak dikunci saat hari libur", "Security"),
    ("Pencurian spion dan helm sering terjadi di parkiran timur", "Security"),
    ("CCTV koridor gedung teknik informatika rusak tidak tampil", "Security"),
    ("Tembok pagar belakang kampus retak dan mudah dipanjat", "Security"),
    ("Tidak ada petugas keamanan berjaga di area parkir sore hari", "Security"),
    ("Kabel CCTV di lorong diputus oleh orang tidak dikenal", "Security"),
    ("Kehilangan jaket dan helm di parkiran dekat kantin", "Security"),
]


def normalize_text(text: str) -> str:
    t = str(text or "").lower().strip()
    t = re.sub(r"([a-zA-Z])\1{2,}", r"\1", t)
    t = re.sub(r"(\w+)2\b", r"\1", t)
    tokens = re.findall(r"[a-z0-9\-]+|[^\w\s]", t)
    return " ".join(CAMPUS_TYPO_MAP.get(tok, tok) for tok in tokens)


def detect_urgency(normalized_text: str) -> str:
    if any(kw in normalized_text for kw in URGENT_KEYWORDS):
        return "Tinggi"
    if any(kw in normalized_text for kw in ("mati", "bocor", "rusak", "mampet", "meluap", "gelap", "hilang")):
        return "Sedang"
    return "Rendah"


def _load_training_corpus() -> Tuple[List[str], List[str], str]:
    texts = [normalize_text(t) for t, _ in POLINDRA_DOMAIN_CORPUS]
    labels = [lbl for _, lbl in POLINDRA_DOMAIN_CORPUS]
    source_tag = "polindra-curated-corpus"

    if os.path.exists(KAGGLE_CURATED_CSV):
        try:
            with open(KAGGLE_CURATED_CSV, "r", encoding="utf-8") as f:
                reader = csv.DictReader(f)
                added = 0
                for row in reader:
                    lbl = (row.get("label") or "").strip()
                    txt = (row.get("clean_text") or row.get("text") or "").strip()
                    if lbl in {"Infrastructure", "Cleanliness", "Security"} and txt:
                        texts.append(normalize_text(txt))
                        labels.append(lbl)
                        added += 1
                if added > 0:
                    source_tag = f"hybrid-kaggle-({added})+polindra"
        except Exception:
            pass
    return texts, labels, source_tag


_TRAIN_TEXTS, _TRAIN_LABELS, _CORPUS_SOURCE = _load_training_corpus()

_MODEL = Pipeline([
    ("features", FeatureUnion([
        ("word", TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True)),
        ("char", TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), sublinear_tf=True)),
    ])),
    ("clf", LogisticRegression(C=3.0, max_iter=1000, class_weight="balanced", random_state=42)),
])
_MODEL.fit(_TRAIN_TEXTS, _TRAIN_LABELS)


def classify_issue_detailed(title: str, description: str) -> Dict[str, Any]:
    t0 = time.perf_counter()
    clean = normalize_text(f"{title} {description}".strip())
    proba = _MODEL.predict_proba([clean])[0]
    classes = [str(c) for c in _MODEL.classes_]
    best_idx = int(np.argmax(proba))
    pred = classes[best_idx]
    confidence = round(float(proba[best_idx]), 4)
    latency_ms = round((time.perf_counter() - t0) * 1000, 3)

    return {
        "category": pred,
        "confidence": confidence,
        "is_low_confidence": confidence < CONFIDENCE_THRESHOLD,
        "urgency": detect_urgency(clean),
        "normalized_text": clean,
        "scores": {classes[i]: round(float(proba[i]), 4) for i in range(len(classes))},
        "model_architecture": "Hybrid Word+Char TF-IDF + LogisticRegression",
        "corpus_source": _CORPUS_SOURCE,
        "latency_ms": latency_ms,
    }


def classify_issue(title: str, description: str) -> Tuple[str, float]:
    res = classify_issue_detailed(title, description)
    return str(res["category"]), float(res["confidence"])
