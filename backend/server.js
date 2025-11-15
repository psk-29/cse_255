const express = require("express");
const mysql = require("mysql2");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const cors = require("cors");
const bodyParser = require("body-parser");
const dotenv = require("dotenv");
const axios = require("axios");
const { questions: bundledQuestions } = require("./src/data/questions.js");


dotenv.config();

const app = express();
app.use(cors());
app.use(bodyParser.json());

// MySQL Connection
const db = mysql.createConnection({
  host: "localhost",
  user: "root",
  password: process.env.DB_PASSWORD || "prem",
  database: "quiz_app",
});

db.connect((err) => {
  if (err) {
    console.error("❌ MySQL Connection Error:", err);
    process.exit(1);
  }
  console.log("✅ MySQL Connected");
});

const SECRET = process.env.JWT_SECRET || "mysecretkey";

app.post("/register", async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ message: "All fields are required" });
  }
  db.query("SELECT * FROM users WHERE email = ?", [email], async (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    if (result.length > 0) return res.status(400).json({ message: "User already exists" });
    try {
      const hashed = await bcrypt.hash(password, 10);
      db.query(
        "INSERT INTO users (name, email, password) VALUES (?, ?, ?)",
        [name, email, hashed],
        (err) => {
          if (err) return res.status(500).json({ error: err.message });
          res.json({ message: "✅ Registered successfully" });
        }
      );
    } catch (hashErr) {
      console.error("Hashing Error:", hashErr);
      return res.status(500).json({ error: "Password hashing failed" });
    }
  });
});

app.post("/login", (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ message: "Email and password required" });
  db.query("SELECT * FROM users WHERE email = ?", [email], async (err, result) => {
    if (err) return res.status(500).json({ error: "Database error" });
    if (result.length === 0) return res.status(400).json({ message: "User not found" });
    const user = result[0];
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.status(400).json({ message: "Invalid credentials" });
    const token = jwt.sign({ id: user.id, email: user.email }, SECRET, { expiresIn: "1h" });
    res.json({
      message: "✅ Login successful",
      token,
      user: { id: user.id, name: user.name, email: user.email },
    });
  });
});

// ----------------- Quiz Results -----------------
app.post("/quiz_results", (req, res) => {
  const token = req.headers["authorization"];
  if (!token) return res.status(401).json({ message: "No token provided" });
  jwt.verify(token, SECRET, (err, decoded) => {
    if (err) return res.status(403).json({ message: "Invalid token" });
    const { subject, correctCount, incorrectCount, totalQuestions } = req.body;
    if (typeof correctCount !== "number" || typeof totalQuestions !== "number") {
      return res.status(400).json({ message: "Invalid result data" });
    }
    const score_percentage = Math.round((correctCount / totalQuestions) * 100);
    db.query(
      "INSERT INTO quiz_results (user_id, subject, correct_count, incorrect_count, total_questions, score_percentage) VALUES (?, ?, ?, ?, ?, ?)",
      [decoded.id, subject, correctCount, incorrectCount, totalQuestions, score_percentage],
      (err) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ message: "✅ Result saved" });
      }
    );
  });
});

async function getRecentStats(userId, topic = null, window = 10) {
  return new Promise((resolve, reject) => {
    let sql, params;
    if (topic) {
      sql = `SELECT * FROM attempts WHERE user_id = ? AND subject = ? ORDER BY created_at DESC LIMIT ?`;
      params = [userId, topic, window];
    } else {
      sql = `SELECT * FROM attempts WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`;
      params = [userId, window];
    }
    db.query(sql, params, (err, rows) => {
      if (err) return reject(err);
      if (!rows || rows.length === 0) {
        return resolve({
          accuracy: 0.0,
          mean_time: 0.0,
          streak: 0,
          topic_attempts: 0,
          recent_qids: []
        });
      }
      const recent_qids = rows.map(r => String(r.qid));
      const total = rows.length;
      const correctCount = rows.reduce((acc, r) => acc + (r.correct ? 1 : 0), 0);
      const accuracy = correctCount / total;
      const mean_time = rows.reduce((acc, r) => acc + (r.response_time || 0), 0) / total;
      let streak = 0;
      for (const r of rows) {
        if (r.correct) streak += 1;
        else break;
      }
      const topic_attempts = topic ? rows.filter(r => r.subject === topic).length : 0;
      resolve({ accuracy, mean_time, streak, topic_attempts, recent_qids });
    });
  });
}

// Select question by difficulty and subject from bundledQuestions
function selectQuestionByDifficulty(difficulty, subject, excludeList = []) {
  const pool = bundledQuestions.filter(q =>
    String(q.difficulty).toLowerCase() === String(difficulty).toLowerCase() &&
    (subject ? q.category === subject : true) &&
    !excludeList.includes(String(q.id))
  );
  if (pool.length > 0) {
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const options = Array.isArray(pick.options) ? pick.options : pick.options || [];
    const correctIndex = options.findIndex(o => String(o).trim() === String(pick.answer).trim());
    return {
      id: String(pick.id),
      subject: pick.category,
      difficulty: pick.difficulty,
      text: pick.question,
      options,
      correctIndex: correctIndex >= 0 ? correctIndex : 0
    };
  }
  return {
    id: `fallback-${Date.now()}`,
    subject: subject || "General",
    difficulty,
    text: "No matching question found; please try a different subject or difficulty.",
    options: ["A","B","C","D"],
    correctIndex: 0
  };
}

// START QUIZ: returns first question (medium by default)
app.post("/start-quiz", async (req, res) => {
  try {
    const { userId = null, subject = null } = req.body || {};
    const difficulty = "Medium";
    const q = selectQuestionByDifficulty(difficulty, subject, []);
    return res.json({ question: q });
  } catch (err) {
    console.error("start-quiz error:", err);
    return res.status(500).json({ error: "Failed to start quiz" });
  }
});

// SUBMIT ANSWER: log attempt, call model service, select next question
app.post("/submit-answer", async (req, res) => {
  try {
    const {
      userId = null,
      qid,
      subject,
      difficulty,
      selectedIndex,
      correct,
      responseTime
    } = req.body;

    if (!qid || typeof selectedIndex === "undefined" || typeof correct === "undefined") {
      return res.status(400).json({ error: "qid, selectedIndex and correct required" });
    }

    // insert into attempts
    const insertSql = `INSERT INTO attempts (user_id, qid, subject, difficulty, selected_index, correct, response_time)
                       VALUES (?, ?, ?, ?, ?, ?, ?)`;
    db.query(insertSql, [userId, qid, subject, difficulty, selectedIndex, correct ? 1 : 0, responseTime || 0], (err) => {
      if (err) console.error("DB insert attempt error:", err);
    });

    // compute feature vector
    const stats = await getRecentStats(userId, subject, 10);

    // call model service
    let predicted = { difficulty: "Medium", confidence: 0 };
    try {
      const resp = await axios.post(MODEL_URL, {
        accuracy: stats.accuracy,
        mean_time: stats.mean_time,
        streak: stats.streak,
        topic_attempts: stats.topic_attempts
      }, { timeout: 1500 });
      predicted = resp.data || predicted;
    } catch (err) {
      console.warn("Model service unavailable, falling back:", err.message);
      const ordering = ["Easy","Medium","Hard"];
      const idx = ordering.indexOf(difficulty) >= 0 ? ordering.indexOf(difficulty) : 1;
      const fallback = correct ? ordering[Math.min(ordering.length-1, idx+1)] : ordering[Math.max(0, idx-1)];
      predicted = { difficulty: fallback, confidence: 0 };
    }

    // log model input/outcome
    const logSql = `INSERT INTO model_logs (user_id, qid, accuracy, mean_time, streak, topic_attempts, predicted_difficulty, actual_correct)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
    db.query(logSql, [userId, qid, stats.accuracy, stats.mean_time, stats.streak, stats.topic_attempts, predicted.difficulty, correct ? 1 : 0], (err) => {
      if (err) console.error("DB insert model_log error:", err);
    });

    // pick next question
    const exclude = stats.recent_qids || [];
    if (qid) exclude.push(String(qid));
    const nextQ = selectQuestionByDifficulty(predicted.difficulty, subject, exclude);

    return res.json({ nextQuestion: nextQ, predictedDifficulty: predicted.difficulty, confidence: predicted.confidence || 0 });
  } catch (err) {
    console.error("submit-answer error:", err);
    return res.status(500).json({ error: "submit-answer failed" });
  }
});

// Start Server
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`🚀 Server running on http://localhost:${PORT}`));

