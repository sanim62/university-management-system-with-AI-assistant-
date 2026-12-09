<div align="center">

<img src="docs/assets/banner.svg" alt="KUET University Management System with a RAG Assistant" width="100%"/>

<br/>

**A full-stack university platform that combines academic administration with a grounded, source-citing AI assistant.**

<br/>

![React](https://img.shields.io/badge/React-18-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![Vite](https://img.shields.io/badge/Vite-5-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-Express-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-pgvector-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Hosted_DB-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-Embeddings-009688?style=for-the-badge&logo=fastapi&logoColor=white)
![Gemini](https://img.shields.io/badge/Google-Gemini-8E75B2?style=for-the-badge&logo=googlegemini&logoColor=white)

[Overview](#-overview) ·
[Features](#-features) ·
[Architecture](#-architecture) ·
[Getting Started](#-getting-started) ·
[Configuration](#-configuration) ·
[API](#-api-overview) ·
[Security](#-security) ·
[Roadmap](#-roadmap)

</div>

---

## 📖 Overview

The **University Management System (UMS)** is built for Khulna University of Engineering & Technology (KUET). It brings the everyday workflows of a university into one place: identity-verified registration, published results, class attendance, official notices, lab equipment, and role-based administration.

What sets it apart is its **RAG (Retrieval-Augmented Generation) assistant**. Instead of letting a language model guess, the assistant first retrieves the relevant passages from documents the university has actually published, then asks Gemini to write an answer from those passages only. Every answer lists its sources, and when the system is not confident it says so rather than inventing a reply.

> **Design principles**
> - **Grounded, not guessed:** answers come from retrieved university documents, and citations are built from database metadata, never by the model.
> - **Private by construction:** access rules are enforced in SQL on the server, so a student can only ever reach their own results, attendance and department documents.
> - **Trustworthy documents:** official notices pass through a reviewer and carry a tamper-evident seal with a public verification code.
> - **Graceful under failure:** caching, multi-key Gemini fallback and optional reranking keep the system usable when a dependency is slow or down.

---

## ✨ Features

### 🤖 AI Assistant (RAG)

| Capability | How it works |
|---|---|
| **Conversational follow-ups** | Recent turns are sent with each question and Gemini rewrites follow-ups into standalone queries |
| **Hybrid retrieval** | pgvector cosine similarity (HNSW index) combined with PostgreSQL full-text search, weighted 70 / 30 |
| **Cross-encoder reranking** | A self-hosted reranker re-scores 24 candidates and keeps the best 6; falls back to hybrid order if unavailable |
| **Confidence fallback** | If the best score is below the threshold, Gemini is never called and the user gets an honest "not enough information" reply |
| **Source citations** | Document title, type and relevance are assembled from retrieval metadata |
| **Semantic answer cache** | Near-duplicate questions are answered without a Gemini call, scoped by role and department |
| **Role and department filtering** | Restricted and department-only documents never reach the model for people who may not see them |
| **Save as PDF** | Any answer can be exported through the browser's print dialog, with Bangla text supported |

### 🎓 Academics

- **Results management:** courses, offerings with up to two teachers, and result batches that move through `draft → locked → published`. Grades are uploaded from CSV, GPA and CGPA are calculated in SQL, and students are notified on publish.
- **Attendance:** teachers record classes per course part, with regular and extra classes and drop handling. Students see their percentage and exam eligibility per course, and automatic warnings go out when a student drops into a warning band.
- **Student administration:** status, section, department correction, academic info, and bulk promotion to the next term.

### 🧑‍🤝‍🧑 Class representatives (CR / ACR)

- **Chosen by the class, appointed by the department admin:** a class without sections has one CR and one ACR; a class split into sections A and B has its own CR and ACR in each. The admin promotes the registered student by roll and returns them to a normal student at the end of the term. Promoting the batch to the next term ends the roles automatically.
- **Class notices:** a CR or ACR publishes **CT, Lab, Project and Class** notices from separate sections. A notice reaches only the students of their own department, session, term and section, optionally narrowed to a roll range such as one lab group, and each recipient is notified. Students read them under **Class Notices**, filtered by type.
- **Teacher view:** a **CR & ACR** page lists the representatives of the classes a teacher is assigned to, with roll, name, section, mobile, WhatsApp and Gmail. Empty seats are shown as not assigned yet.
- **CR / ACR profile:** a representative keeps their mobile, WhatsApp and Gmail up to date. Name, roll and section come from the university record and are read-only.

### 🎓 Advisors, supervisors and projects

- **Advisors:** the department admin promotes a teacher to advisor and places students under them by department, batch and roll. An advisor searches one of their students by roll and sees name, roll, current CGPA, batch, current term and status (active or inactive).
- **Supervisors:** the department admin promotes teachers to supervisor of the **System Development Project** (default term 3-2, groups of two students) or the **Thesis** (one student, two parts: default terms 4-1 and 4-2), or both. The terms can be changed per department. Students can only be placed under a teacher who has already been promoted.
- **Project forms:** in the term break the admin releases a form to the active students of a batch. Students send the project title, key points and one or more domains. The admin adds the domains for each form, and can add more later. After the answers arrive, the admin places each student or group under a supervisor.
- **Weekly record, online:** each week has a **progress report** written by the students (previous week, current week, plan for next week) and a **meeting record** filled by the supervisor (visited or not visited, date, performance of poor, average, good or excellent, and a comment). The students see the comment. The number of weeks is open: anyone in the group or the supervisor presses **Add week**. A reviewed report is locked until the supervisor reopens it. Thesis part 2 starts again from week 1.

### 🧑‍💼 Staff positions and lab rooms

- **Positions for registered staff:** a person registers as **Staff**, then the administrative admin gives the account a position in a department: **Lab Assistant** (for one lab room), **Medical Assistant** or **Department Staff**, with the person's mobile number.
- **Lab rooms:** each department has a list of lab rooms. Equipment is imported into a lab room, and a lab assistant sees and handles borrow requests only for the rooms assigned to them. New rooms typed during an import are added to the list.

### 🩺 Absence issue

- **Two kinds of request**, sent from the student's **Absence Issue** menu. **Medical Absence** takes the student's name, the courses missed, the dates, the medical paper (PDF, JPG or PNG) and a mail. **Other Absence Issue** has the same fields without the upload.
- **Courses come from the system:** the student can only pick offerings of their own department, session and term, shown with their teachers.
- **Automatic routing:** the mail goes to the department head and to the student's advisor, found from the department-head and advisor assignments. The medical paper also goes to the department's medical assistant. Course teachers are found from the course offerings.
- **Decisions:** the department head and the advisor read the mail and approve or decline (a decline needs a reason). Once both have approved, every course teacher is notified with the student's roll and the approval. Only the medical assistant reviews the paper, with a comment, and the teachers' notice never waits for that review.

### 📄 Documents and notices

- **Direct publishing:** text or PDF/DOCX/TXT files are chunked, embedded and stored, and the matching audience is notified immediately.
- **Document verification:** a notice is routed to the department head (or to a fallback category rule), reviewed, and approved or rejected. Approval seals the document and publishes it. Nobody can verify their own upload.
- **Public verification page:** anyone can enter a code like `KUET-XXXX-XXXX-XXXX` to confirm a document is genuine, and logged-in users can check that a file they hold matches the approved original.

### 🔬 Labs and equipment

- **Semantic equipment search** with typo-tolerant type-ahead suggestions.
- **Demand tracking:** searches that find nothing are grouped, counted by unique student, shown to admins, and automatically closed with a notification when the item is added.
- **Borrow workflow:** `requested → approved → borrowed → returned`, with a roll-number check at handover and stock updated at the physical handover and return.
- **Bulk import:** Gemini turns a messy inventory sheet into structured equipment records.

### 🛡️ Administration

- **Three admin tiers** (main, department, administrative) with capabilities enforced on the server.
- **Pre-verification records** so only real members of the university can register.
- **Analytics dashboard:** total queries, distinct users, unanswered rate, average relevance, cache hit rate, most-asked questions and recent unanswered questions.
- **Targeted notifications** by department, session and term, plus interest-based matching against what a user has asked before.

---

## 🏗️ Architecture

```mermaid
flowchart LR
    subgraph Client["Browser"]
        UI["React + Vite SPA"]
    end

    subgraph Backend["Node.js API (Express)"]
        MW["JWT auth and role scope"]
        RT["Routes and services"]
    end

    subgraph ML["Python microservice (FastAPI)"]
        EMB["Embeddings<br/>all-MiniLM-L6-v2"]
        RR["Reranker<br/>cross-encoder"]
    end

    DB[("PostgreSQL + pgvector<br/>Supabase")]
    LLM["Google Gemini API"]
    MAIL["SMTP"]

    UI -->|"HTTPS /api"| MW --> RT
    RT --> DB
    RT -->|"/embed, /rerank"| EMB
    RT --> RR
    RT -->|"rewrite, answer, extract"| LLM
    RT -->|"verification codes"| MAIL
```

### RAG query pipeline

```mermaid
flowchart TD
    Q["User question"] --> E1["Embed the raw question"]
    E1 --> C{"Cache hit?<br/>same role and department"}
    C -- "yes" --> R1["Return cached answer<br/>0 Gemini calls"]
    C -- "no" --> RW["Rewrite as a standalone query<br/>Gemini, best effort"]
    RW --> E2["Embed rewritten query"]
    E2 --> H["Hybrid retrieval in SQL<br/>vector 0.7 + keyword 0.3<br/>role, department filters<br/>top 24 candidates"]
    H --> T{"Top score at least 0.25?"}
    T -- "no" --> F["Fallback message<br/>logged as unanswered"]
    T -- "yes" --> RK["Cross-encoder rerank<br/>keep best 6"]
    RK --> G["Gemini answers from the chunks only"]
    G --> S["Sources built from metadata"]
    S --> O["Answer, cache, log"]
```

### Document ingestion

Every kind of document (notices, syllabi, policies, exam questions, publications, equipment descriptions and approved verified documents) goes through one shared pipeline: **extract text → split into ~800-character overlapping chunks → embed in one batch → store in a single transaction → notify the audience**.

---

## 🧰 Tech Stack

| Layer | Technology |
|---|---|
| **Frontend** | React 18, Vite 5, React Router 6 |
| **Backend** | Node.js, Express 4, `pg`, `multer`, `nodemailer`, `csv-parse`, `pdf-parse`, `mammoth` |
| **Database** | PostgreSQL on Supabase with the `pgvector` extension (HNSW and GIN indexes) |
| **Embeddings** | Sentence-Transformers `all-MiniLM-L6-v2` (384 dimensions), self-hosted |
| **Reranking** | Cross-encoder `ms-marco-MiniLM-L-6-v2`, self-hosted |
| **Generation** | Google Gemini API (model set through `GEMINI_MODEL`) |
| **Keyword search** | PostgreSQL full-text search (`tsvector` and `ts_rank`), not literal BM25 |
| **Security** | JWT sessions, bcrypt (cost 12), HMAC-SHA256 document seals |
| **Languages** | JavaScript, SQL, Python |

---

## 👥 Roles and Access

A **CR / ACR** is an ordinary student account with an extra role that the department admin grants for one term, so everything a student can do still applies.

| Capability | Student | CR / ACR | Faculty | Staff | Main admin | Department admin | Administrative admin |
|---|:--:|:--:|:--:|:--:|:--:|:--:|:--:|
| Ask the AI assistant | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| View own results and attendance | ✅ | ✅ | | | | | |
| Read class notices | ✅ | ✅ | | | | | |
| Publish class notices, edit own CR contact details | | ✅ | | | | | |
| Take attendance | | | ✅ | | | | |
| Search own advisees (advisor), review weekly reports (supervisor) | | | ✅ | | | | |
| Submit the project form and weekly reports | ✅ | ✅ | | | | | |
| See CR and ACR contact details | | | ✅ | | | | |
| Review and verify documents | | | ✅ | ✅ | ✅ | ✅ | ✅ |
| Borrow Desk | | | ✅ | ✅ | ✅ | ✅ | ✅ |
| Manage students, results | | | | | ✅ | own department | |
| Promote and demote CR / ACR | | | | | ✅ | own department | |
| Appoint advisors and supervisors, release project forms, place groups | | | | | ✅ | own department | |
| Give staff positions, manage lab rooms | | | | | ✅ | | ✅ |
| Send an absence request | ✅ | ✅ | | | | | |
| Approve or decline absence mails (department head, advisor) | | | ✅ | | | | |
| Review medical papers (medical assistant), handle lab borrow requests (lab assistant) | | | | ✅ | | | |
| Equipment import | | | | | ✅ | own department | university level |
| Analytics and equipment demand | | | | | ✅ | | ✅ |
| Department heads and routing rules | | | | | ✅ | | ✅ |
| Appoint or remove admins | | | | | ✅ | | |

Roles and admin levels are re-read from the database on every request, so removing an admin takes effect immediately instead of waiting for a token to expire. All limits are enforced on the server; the UI only hides what a person cannot use.

---

## 🚀 Getting Started

### Prerequisites

- **Node.js** 18 or newer
- **Python** 3.10 or newer
- A **Supabase** project (or any PostgreSQL with the `pgvector` extension)
- A **Google Gemini API key**

### 1. Clone the repository

```bash
git clone https://github.com/TASNIM-AHMED-EVON/University-Management-System.git
cd University-Management-System
```

### 2. Set up the database

In the Supabase SQL editor, run the files **in this order**:

```text
db/schema.sql
db/migrations/002_equipment_demand.sql
db/migrations/003_analytics.sql
db/migrations/004_answer_cache.sql
db/migrations/005_academic_structure.sql
db/migrations/006_academic_results.sql
db/migrations/007_attendance.sql
db/migrations/008_document_verification.sql
db/migrations/009_department_heads.sql
db/migrations/010_admin_levels.sql
db/migrations/011_borrow_workflow.sql
db/migrations/012_class_representatives.sql
db/migrations/013_advisors_and_projects.sql
db/migrations/014_staff_positions_and_absence.sql
```

### 3. Start the embedding and rerank service

```bash
cd embedding-service
python3 -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000
```

The first start downloads the models once and caches them locally.

### 4. Start the backend

```bash
cd server
cp .env.example .env              # then fill in the values (see Configuration)
npm install
npm start                         # or: npm run dev
```

The API listens on `http://localhost:4000`.

### 5. Start the frontend

```bash
cd client
npm install
npm run dev
```

Open `http://localhost:5173`. In development Vite proxies `/api` to the backend.

### 6. Create the first admin

Admins cannot register themselves, by design. Create the first (main) admin directly in the database.

```bash
# run inside server/ to generate a bcrypt hash
node -e "require('bcrypt').hash('your-password', 12).then(console.log)"
```

```sql
INSERT INTO users (full_name, email, password_hash, role, is_verified)
VALUES ('Admin Name', 'admin@kuet.ac.bd', '<bcrypt-hash>', 'admin', TRUE);
```

An admin row with no `admin_level` is a **main admin**. From there you can add pre-verification records, publish notices, upload result sheets, and appoint other admins from existing faculty or staff accounts.

> **Tip:** if `SMTP_HOST` is empty, verification codes are printed in the server console, which is handy for local testing.

---

## ⚙️ Configuration

All server settings live in `server/.env` (see [`server/.env.example`](server/.env.example)).

| Variable | Required | Description |
|---|:--:|---|
| `DATABASE_URL` | ✅ | PostgreSQL connection string |
| `JWT_SECRET` | ✅ | Secret used to sign login tokens |
| `GEMINI_API_KEY` / `GEMINI_API_KEYS` | ✅ | One key, or comma-separated keys; the next key is tried on quota errors |
| `GEMINI_MODEL` | | Gemini model name (defaults to `gemini-1.5-flash`) |
| `EMBEDDING_SERVICE_URL` | | Defaults to `http://localhost:8000/embed` |
| `RERANK_SERVICE_URL` | | Defaults to `http://localhost:8000/rerank` |
| `VERIFICATION_SEAL_SECRET` | | Signs document seals; falls back to `JWT_SECRET`. Keep it stable |
| `ALLOWED_EMAIL_DOMAIN` | | Defaults to `kuet.ac.bd` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | | Email delivery; leave `SMTP_HOST` empty to log codes to the console |
| `PORT` | | API port (defaults to `4000`) |

For a production frontend build, set `VITE_API_URL` (for example `https://your-backend.example.com/api`). Without it the client calls `/api`.

### Tuning the assistant

These constants live in `server/src/routes/query.js` and the services folder.

| Setting | Default | Effect |
|---|---|---|
| `CONFIDENCE_THRESHOLD` | `0.25` | Below this best score the assistant declines to answer |
| `CANDIDATE_POOL` / `FINAL_CHUNKS` | `24` / `6` | Chunks retrieved, then kept after reranking |
| Score weights | `0.7` semantic, `0.3` keyword | Balance between meaning and exact words |
| Cache similarity / lifetime | `0.92` / 12 hours | When a cached answer may be reused |
| Chunk size / overlap | `800` / `120` characters | How documents are split |

---

## 🔌 API Overview

All routes are prefixed with `/api`. Protected routes expect `Authorization: Bearer <token>`.

| Prefix | Purpose |
|---|---|
| `/auth` | Register, verify email code, resend code, login |
| `/query` | Ask the AI assistant |
| `/documents` | Publish text or files directly into the knowledge base |
| `/verification` | Categories, routing rules, department heads, review workflow, public code check |
| `/results` | Courses, offerings, result batches, student transcript |
| `/attendance` | Classes, rosters, summaries, student attendance |
| `/class-reps` | CR / ACR role, admin promote and demote, teacher's CR list, CR contact details |
| `/class-notices` | Publish, read and remove CT, Lab, Project and Class notices |
| `/advisors` | Advisors, placing students under them, and an advisor's own student search |
| `/project-admin` | Supervisors, project terms, project forms, placing groups under supervisors |
| `/projects` | Project forms for students, supervised projects, weekly reports and reviews |
| `/staff-positions` | Lab rooms, staff positions (lab, medical, department staff), the logged-in person's own positions |
| `/absence` | Absence requests, head / advisor decisions, medical paper review, paper downloads |
| `/equipment` | Search, suggestions, bulk import, borrow requests |
| `/notifications` | List and mark notifications as read |
| `/analytics` | Assistant usage statistics (main and administrative admins) |
| `/admin` | Pre-verification, student management, promotion, admin accounts |
| `/reference` | Public dropdown data (departments, halls, positions) |

A `GET /health` endpoint is available on both the API and the embedding service.

---

## 🗂️ Project Structure

```text
.
├── client/                         # React + Vite frontend
│   └── src/
│       ├── api/client.js           # fetch wrapper, auth header, uploads, downloads
│       ├── pages/                  # Login, Register, Dashboard and feature panels
│       │   └── admin/              # One page per admin capability
│       └── utils/answerPdf.js      # "Save answer as PDF"
├── server/                         # Node.js + Express backend
│   └── src/
│       ├── config/db.js            # PostgreSQL pool
│       ├── middleware/auth.js      # JWT, live role and admin-scope checks
│       ├── routes/                 # auth, query, documents, results, attendance, classReps, classNotices, ...
│       ├── services/               # embedding, Gemini, rerank, cache, ingestion, matcher,
│       │                           # borrow, attendance notifier, verification seal/router, class reps
│       └── utils/                  # chunker, text extractor, mailer, suggestions
├── embedding-service/              # FastAPI: /embed, /rerank, /health
├── db/
│   ├── schema.sql                  # base schema with pgvector
│   └── migrations/                 # 002 to 014, run in order
└── docs/assets/                    # README artwork
```

---

## 🔐 Security

- **Parameterised SQL** everywhere; no user input is concatenated into queries.
- **bcrypt** password hashing (cost factor 12) and **JWT** sessions that expire after 7 days.
- **Identity verification:** registration requires a KUET email, a matching pre-verification record and a one-time code that expires after 15 minutes.
- **Server-side authorisation** with a live role check on each request and row-level scoping in SQL.
- **Verified documents:** SHA-256 file hashes, an HMAC-signed seal, file-signature checks on upload, a 15 MB limit, and `nosniff` and `no-store` headers on downloads.
- **Medical papers:** only PDF, JPG and PNG files up to 8 MB, checked by file signature, and opened only by the student, the head or advisor of that request, and the department's medical assistant (`nosniff` and `no-store` headers).
- **Concurrency safety:** transactions and row locks protect approvals, borrow handovers and stock counts.
- **Class representatives:** the audience of a class notice is read from the CR's own assignment on the server, never from the request. The role stops counting as soon as the student leaves that class, term or section, and a class can never have more than one CR and one ACR per section.

> **Before going to production:** restrict CORS to your frontend origin, add rate limiting on login and code verification, prefer `httpOnly` cookies over `localStorage` for tokens, and replace `rejectUnauthorized: false` in `config/db.js` with your database provider's CA certificate.

---

## 🗺️ Roadmap

- [ ] Multilingual embedding model for stronger Bangla retrieval
- [ ] Exam question generator built on ingested past papers (`doc_type = 'exam_question'`)
- [ ] Research and advisor matcher built on ingested publications
- [ ] OCR for scanned documents
- [ ] Streaming answers with real progress in the chat
- [ ] URL-based routing for dashboard pages
- [ ] Automated tests for the SQL access rules and workflows
- [ ] Rate limiting and cookie-based sessions

---

## 🤝 Contributing

Contributions are welcome. Please open an issue to discuss a change first, then submit a pull request from a feature branch. Keep migrations additive and numbered in sequence (`015_...sql`).

## 📜 License

No license file is included yet. Add one (for example MIT) before accepting outside contributions.

## 👤 Authors

| | |
|---|---|
| **Tasnim Ahmed Evon** | Computer Science and Technology, KUET · [@TASNIM-AHMED-EVON](https://github.com/TASNIM-AHMED-EVON) |
| **Collaborator** | [@sanim62](https://github.com/sanim62) |

<div align="center">
<br/>
<sub>Built with React, Node.js, PostgreSQL and pgvector, FastAPI and Gemini.</sub>
</div>

<!--
Add screenshots after deployment, for example:
![Dashboard](docs/assets/dashboard.png)
![AI Assistant](docs/assets/assistant.png)
-->
