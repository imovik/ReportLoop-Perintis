# ReportLoop — Team Perintis (STACK 2026)

## Third-Party Datasets, Open-Source Resources & AI Disclosure

- **Primary Campus Complaint Dataset:** Adapted from [Indonesian Campus Complaints Dataset by Yogagustirachmadi (Kaggle)](https://www.kaggle.com/datasets/yogagustirachmadi/indonesian-campus-complaints), curated and mapped into three operational categories (`Infrastructure`, `Cleanliness`, `Security`) alongside a custom Politeknik Negeri Indramayu (Polindra) slang/typo normalization dictionary (`CAMPUS_TYPO_MAP`).
- **Spatial Campus Boundary Data:** Campus geofence polygon sourced from [OpenStreetMap Way 577826286 (Politeknik Negeri Indramayu)](https://www.openstreetmap.org/way/577826286) under Open Database License (ODbL).
- **Core Open-Source Libraries:** FastAPI (MIT), Uvicorn (BSD-3-Clause), Psycopg 3 (LGPL-3.0), PostgreSQL 16 & PostGIS (PostgreSQL/GPLv2), React & Vite (MIT), Tailwind CSS (MIT), Leaflet.js (BSD-2-Clause), Pillow (HPND), and Scikit-learn (BSD-3-Clause).
- **Regulatory Alignment:** Designed in alignment with Indonesian Law No. 27 of 2022 on Personal Data Protection (UU PDP).
- **Material AI Assistance Disclosure:** Large Language Models (LLMs) were used for boilerplate scaffolding, OpenAPI schema verification, and controlled synthetic Indonesian campus complaint augmentation to balance class distribution across `Infrastructure`, `Cleanliness`, and `Security`. All generated samples and code modules were manually reviewed, deduplicated, and verified by Tim Perintis prior to evaluation (`nlp_evaluation_typo_tuned.json`).
