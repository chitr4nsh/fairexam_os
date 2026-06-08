# 🎓 FairExam OS — AI-Powered Online Examination System

<p align="center">
  <img src="exam_pro/app/webroot/img/logo.png" alt="FairExam OS" width="200"/>
</p>

<p align="center">
  <strong>Next-generation online examination platform with 8-layer AI proctoring</strong><br/>
  Built on CakePHP 2.x | Powered by Google Gemini AI | Face Detection | Audio Monitoring
</p>

---

## 🛡️ AI Proctoring Features (8 Layers)

| Layer | Feature | Technology |
|-------|---------|-----------|
| 1 | Copy-Paste & Right-Click Block | JavaScript |
| 2 | Fullscreen Kiosk Enforcement | HTML5 Fullscreen API |
| 3 | Webcam Face Detection | face-api.js (TensorFlow.js) |
| 4 | Audio / Multiple Voice Detection | Web Audio API |
| 5 | Suspicion Score & Risk Badge | JavaScript |
| 6 | IP Address Tracking | PHP / MySQL |
| 7 | Real-time Cheat Event Log | AJAX + MySQL |
| 8 | 🤖 Automatic AI Viva | Google Gemini API + Web Speech API |

---

## ⚙️ Requirements

- **XAMPP** (PHP 5.6+ & MySQL 5.6+) — https://www.apachefriends.org/
- **PHP extensions:** `curl`, `mbstring`, `intl`, `gd`
- **Browser:** Chrome or Firefox (for webcam/mic/speech APIs)
- **Gemini API Key** (free) — https://aistudio.google.com/apikey

---

## 🚀 How to Run (Step-by-Step)

### Step 1 — Start MySQL

```bash
# On Windows with XAMPP:
C:\xampp\mysql\bin\mysqld.exe --defaults-file=C:\xampp\mysql\bin\my.ini --standalone
```

Or just open **XAMPP Control Panel** and click **Start** next to MySQL.

---

### Step 2 — Import the Database

```bash
C:\xampp\mysql\bin\mysql.exe -u root -p -e "CREATE DATABASE tameasy_exam_pro CHARACTER SET utf8;"
C:\xampp\mysql\bin\mysql.exe -u root -p tameasy_exam_pro < Database/exam_pro.sql
```

Then create a MySQL user:
```sql
CREATE USER 'tameasy_user'@'localhost' IDENTIFIED BY 'your_password';
GRANT ALL PRIVILEGES ON tameasy_exam_pro.* TO 'tameasy_user'@'localhost';
FLUSH PRIVILEGES;
```

---

### Step 3 — Configure Database

```bash
cd exam_pro/app/Config
copy database.example.php database.php
```

Edit `database.php` and fill in your MySQL username and password.

---

### Step 4 — Configure Gemini AI (for AI Viva)

```bash
cd exam_pro/app/Config
copy gemini.example.php gemini.php
```

Edit `gemini.php` and add your Gemini API key:
```php
Configure::write('Gemini.apiKey', 'YOUR_KEY_HERE');
```

Get a free key at: https://aistudio.google.com/apikey

---

### Step 5 — Run the PHP Server

```bash
# Navigate to project root
cd c:\path\to\Exam-Pro\exam_pro

# Start CakePHP built-in server
C:\xampp\php\php.exe lib/Cake/Console/cake.php server -H localhost -p 8000
```

---

### Step 6 — Open in Browser

| URL | Description |
|-----|-------------|
| http://localhost:8000 | Homepage |
| http://localhost:8000/admin | Admin Panel |
| http://localhost:8000/crm/login | Student Login |

---

## 🔐 Default Credentials

> ⚠️ **Change these after first login!**

| Role | Username | Password |
|------|----------|----------|
| Admin | admin@admin.com | admin@123 |
| Student | Register via homepage | — |

---

## 📁 Project Structure

```
Exam-Pro/
├── Database/
│   └── exam_pro.sql              ← Full database dump
├── exam_pro/
│   ├── app/
│   │   ├── Config/
│   │   │   ├── database.example.php   ← Copy → database.php
│   │   │   └── gemini.example.php     ← Copy → gemini.php
│   │   ├── Controller/
│   │   │   ├── ExamsController.php
│   │   │   ├── AjaxcontentsController.php
│   │   │   └── VivaController.php     ← AI Viva proxy
│   │   ├── View/Exams/
│   │   │   └── crm_start.ctp          ← Exam UI with proctoring
│   │   └── Plugin/Admin/              ← Admin panel
│   └── app/webroot/js/proctor/
│       ├── proctor.js                 ← AI proctoring engine
│       ├── face-api.min.js            ← Face detection library
│       └── models/                    ← TinyFaceDetector AI models
└── README.md
```

---

## 🗄️ Additional Database Tables (AI Proctoring)

Run these after importing the main SQL:

```sql
CREATE TABLE IF NOT EXISTS exam_cheat_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  exam_result_id INT NOT NULL,
  student_id INT NOT NULL,
  event_type VARCHAR(50) NOT NULL,
  event_time DATETIME,
  details TEXT,
  created DATETIME
);

CREATE TABLE IF NOT EXISTS exam_viva_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  exam_result_id INT NOT NULL,
  student_id INT NOT NULL,
  question_1 TEXT, answer_1 TEXT, score_1 INT DEFAULT 0,
  question_2 TEXT, answer_2 TEXT, score_2 INT DEFAULT 0,
  question_3 TEXT, answer_3 TEXT, score_3 INT DEFAULT 0,
  total_viva_score INT DEFAULT 0,
  viva_verdict VARCHAR(10) DEFAULT 'Pending',
  triggered_by VARCHAR(100),
  created DATETIME
);

ALTER TABLE exam_results
  ADD COLUMN IF NOT EXISTS start_ip VARCHAR(50) NULL,
  ADD COLUMN IF NOT EXISTS submit_ip VARCHAR(50) NULL,
  ADD COLUMN IF NOT EXISTS cheat_score INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS viva_held CHAR(1) DEFAULT '0',
  ADD COLUMN IF NOT EXISTS viva_score INT DEFAULT 0;
```

---

## 📜 License

MIT License — Free for educational and personal use.

---

<p align="center">Made with ❤️ — FairExam OS | AI-Powered Examination Platform</p>
