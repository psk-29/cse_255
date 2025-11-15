
import React, { useState, useEffect } from "react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { questions as localQuestions } from "./data/questions.js"; 

export default function AdaptiveMCQWebsite() {
  const PAGES = {
    HOME: "home",
    REGISTER: "register",
    LOGIN: "login",
    DASHBOARD: "dashboard",
    QUIZ: "quiz",
    RESULTS: "results",
  };

  const SUBJECTS = [
    "Object-Oriented Programming",
    "Database Management Systems",
    "Computer Architecture and Organization",
    "Operating Systems",
  ];

  
  const [currentPage, setCurrentPage] = useState(PAGES.HOME);
  const [authUser, setAuthUser] = useState(() => {
    const saved = localStorage.getItem("authUser");
    return saved ? JSON.parse(saved) : null;
  });
  const [flash, setFlash] = useState(null);

  useEffect(() => {
    if (authUser) localStorage.setItem("authUser", JSON.stringify(authUser));
    else localStorage.removeItem("authUser");
  }, [authUser]);

  
  const [regName, setRegName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");

  
  const TOTAL_QUESTIONS = 40;
  const difficulties = ["Easy", "Medium", "Hard"];
  const [selectedSubjects, setSelectedSubjects] = useState(SUBJECTS);
  const [quizStarted, setQuizStarted] = useState(false);
  const [currentQuestion, setCurrentQuestion] = useState(null);
  const [questionHistory, setQuestionHistory] = useState([]);
  const [qNumber, setQNumber] = useState(0);
  const [correctCount, setCorrectCount] = useState(0);
  const [incorrectCount, setIncorrectCount] = useState(0);
  const [currentDifficulty, setCurrentDifficulty] = useState("Medium");
  const [perSectionScores, setPerSectionScores] = useState({});
  const [selectedAnswer, setSelectedAnswer] = useState(null);
  const [showFeedback, setShowFeedback] = useState(false);
  const [loadingAI, setLoadingAI] = useState(false);


  function adjustDifficulty(wasCorrect) {
    const idx = difficulties.indexOf(currentDifficulty);
    if (wasCorrect) return difficulties[Math.min(difficulties.length - 1, idx + 1)];
    return difficulties[Math.max(0, idx - 1)];
  }

  function saveResult(percent) {
    try {
      const history = JSON.parse(localStorage.getItem("quizHistory") || "[]");
      history.push({ date: new Date().toISOString(), score: percent });
      localStorage.setItem("quizHistory", JSON.stringify(history));
    } catch (e) {
      console.error("Failed to save quiz history", e);
    }
  }

  
  const pickLocalQuestion = (subject, difficulty) => {
    const pool = localQuestions.filter(q =>
      (!subject || q.category === subject) &&
      (!difficulty || String(q.difficulty).toLowerCase() === String(difficulty).toLowerCase())
    );
    const pick = pool.length ? pool[Math.floor(Math.random() * pool.length)] :
                 (localQuestions.length ? localQuestions[Math.floor(Math.random() * localQuestions.length)] : null);

    if (pick) {
      const options = pick.options || [];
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
      id: "dummy",
      subject: subject || "General",
      difficulty: "Medium",
      text: "No local question available.",
      options: ["A", "B", "C", "D"],
      correctIndex: 0
    };
  };


  const fetchAIQuestion = async (subject, difficulty) => {
    // Prefer backend endpoints; fallback to localQuestions only if backend unreachable
  
    return pickLocalQuestion(subject, difficulty);
  };

  // --- Start Quiz: call backend /start-quiz ---
  async function startQuiz({ subjects = SUBJECTS } = {}) {
    setSelectedSubjects(subjects);
    setQuizStarted(true);
    setQuestionHistory([]);
    setQNumber(0);
    setCorrectCount(0);
    setIncorrectCount(0);
    setCurrentDifficulty("Medium");
    setPerSectionScores({});
    setLoadingAI(true);

    try {
      const randomSubject = subjects[Math.floor(Math.random() * subjects.length)];
      const resp = await fetch("http://localhost:5000/start-quiz", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: authUser?.id || null, subject: randomSubject }),
      });
      if (!resp.ok) {
        const firstQuestion = await fetchAIQuestion(randomSubject, "Medium");
        setCurrentQuestion(firstQuestion);
      } else {
        const data = await resp.json();
        setCurrentQuestion(data.question);
      }
      setQNumber(1);
      setCurrentPage(PAGES.QUIZ);
    } catch (err) {
      console.error("Failed to start quiz", err);
      const randomSubject = subjects[Math.floor(Math.random() * subjects.length)];
      const firstQuestion = await fetchAIQuestion(randomSubject, "Medium");
      setCurrentQuestion(firstQuestion);
      setQNumber(1);
      setCurrentPage(PAGES.QUIZ);
    } finally {
      setLoadingAI(false);
    }
  }

  // --- Submit Answer: send to backend /submit-answer and get next question ---
  async function submitAnswer(idx) {
    if (!currentQuestion || showFeedback || loadingAI) return;

    const wasCorrect = idx === currentQuestion.correctIndex;
    const newCorrectCount = correctCount + (wasCorrect ? 1 : 0);
    const newIncorrectCount = incorrectCount + (wasCorrect ? 0 : 1);
    const newQNumber = qNumber + 1;

    // Update history and scores
    const newHistory = [
      ...questionHistory,
      {
        id: currentQuestion.id,
        subject: currentQuestion.subject,
        difficulty: currentQuestion.difficulty,
        selectedIndex: idx,
        correct: wasCorrect,
      }
    ];
    setQuestionHistory(newHistory);
    setCorrectCount(newCorrectCount);
    setIncorrectCount(newIncorrectCount);

    setPerSectionScores((prev) => {
      const cur = { ...(prev[currentQuestion.subject] || { correct: 0, total: 0 }) };
      cur.total += 1;
      if (wasCorrect) cur.correct += 1;
      return { ...prev, [currentQuestion.subject]: cur };
    });

    const nextDifficulty = adjustDifficulty(wasCorrect);
    setSelectedAnswer(idx);
    setShowFeedback(true);

    const startTime = Date.now();
    setTimeout(async () => {
      setShowFeedback(false);
      setSelectedAnswer(null);

      if (newQNumber > TOTAL_QUESTIONS) {
        const percent = Math.round((newCorrectCount / TOTAL_QUESTIONS) * 100);
        saveResult(percent);
        setQuizStarted(false);
        setCurrentQuestion(null);
        setCurrentPage(PAGES.RESULTS);
        return;
      }

      setLoadingAI(true);
      try {
        const payload = {
          userId: authUser?.id || null,
          qid: currentQuestion.id,
          subject: currentQuestion.subject,
          difficulty: currentQuestion.difficulty,
          selectedIndex: idx,
          correct: wasCorrect,
          responseTime: (Date.now() - startTime) / 1000 // seconds
        };
        const resp = await fetch("http://localhost:5000/submit-answer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!resp.ok) {
          const randomSubject = selectedSubjects[Math.floor(Math.random() * selectedSubjects.length)];
          const nextQ = await fetchAIQuestion(randomSubject, nextDifficulty);
          setCurrentQuestion(nextQ);
          setQNumber(newQNumber);
        } else {
          const data = await resp.json();
          const nextQ = data.nextQuestion;
          if (data.predictedDifficulty) setCurrentDifficulty(data.predictedDifficulty);
          setCurrentQuestion(nextQ);
          setQNumber(newQNumber);
        }
      } catch (err) {
        console.error("Failed to load next question from server:", err);
        const randomSubject = selectedSubjects[Math.floor(Math.random() * selectedSubjects.length)];
        const nextQ = await fetchAIQuestion(randomSubject, nextDifficulty);
        setCurrentQuestion(nextQ);
        setQNumber(newQNumber);
      } finally {
        setLoadingAI(false);
      }
    }, 800);
  }
  
  async function handleRegister(e) {
    e.preventDefault();
    if (!regName || !regEmail || !regPassword) {
      setFlash({ type: "error", text: "Please fill all fields." });
      return;
    }

    try {
      const res = await fetch("http://localhost:5000/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: regName, email: regEmail, password: regPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFlash({ type: "error", text: data.message || "Registration failed." });
        return;
      }

      setFlash({ type: "success", text: "Registered! You can now log in." });
      setRegName("");
      setRegEmail("");
      setRegPassword("");
      setCurrentPage(PAGES.LOGIN);
    } catch (err) {
      console.error(err);
      setFlash({ type: "error", text: "Server error. Check backend." });
    }
  }

  async function handleLogin(e) {
    e.preventDefault();
    if (!loginEmail || !loginPassword) {
      setFlash({ type: "error", text: "Please enter email and password." });
      return;
    }

    try {
      const res = await fetch("http://localhost:5000/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFlash({ type: "error", text: data.message || "Login failed." });
        return;
      }

      if (data.token) {
        localStorage.setItem("token", data.token);
      }
      if (data.user) {
        setAuthUser(data.user);
      }

      setFlash({ type: "success", text: `Welcome back, ${data.user?.name || "User"}!` });
      setLoginEmail("");
      setLoginPassword("");
      setCurrentPage(PAGES.DASHBOARD);
    } catch (err) {
      console.error(err);
      setFlash({ type: "error", text: "Server error. Check backend." });
    }
  }

  function handleLogout() {
    localStorage.removeItem("token");
    localStorage.removeItem("authUser");
    setAuthUser(null);
    setCurrentPage(PAGES.HOME);
  }


  const Header = () => (
    <header className="bg-indigo-600 text-white p-4 flex justify-between items-center">
      <div className="text-lg font-semibold">Adaptive MCQ</div>
      <nav className="space-x-3">
        {authUser ? (
          <>
            <span>Hi, {authUser.name}</span>
            <button onClick={() => setCurrentPage(PAGES.DASHBOARD)} className="underline">
              Dashboard
            </button>
            <button onClick={handleLogout} className="bg-white text-indigo-600 px-3 py-1 rounded ml-2">
              Logout
            </button>
          </>
        ) : (
          <>
            <button onClick={() => { setFlash(null); setCurrentPage(PAGES.LOGIN); }}>
              Log in
            </button>
            <button onClick={() => setCurrentPage(PAGES.REGISTER)} className="ml-2 bg-white text-indigo-600 px-3 py-1 rounded">
              Register
            </button>
          </>
        )}
      </nav>
    </header>
  );

  const HomePage = () => (
    <div className="p-8 max-w-4xl mx-auto">
      <h1 className="text-3xl font-bold mb-4">Welcome to Adaptive MCQ</h1>
      <p className="mb-6">AI-powered adaptive quizzes</p>
      <div className="flex gap-4">
        <button onClick={() => setCurrentPage(PAGES.REGISTER)} className="bg-indigo-600 text-white px-4 py-2 rounded">Register</button>
        <button onClick={() => setCurrentPage(PAGES.LOGIN)} className="border px-4 py-2 rounded">Log In</button>
      </div>
    </div>
  );

  const RegisterPage = () => (
    <div className="p-8 max-w-md mx-auto">
      <h2 className="text-2xl font-semibold mb-4">Create Account</h2>
      {flash && (
        <div className={`p-3 mb-3 rounded ${flash.type === "error" ? "bg-red-100 text-red-800" : "bg-green-100 text-green-800"}`}>
          {flash.text}
        </div>
      )}
      <form onSubmit={handleRegister} className="space-y-3">
        <div>
          <label className="block">Full name</label>
          <input value={regName} onChange={(e) => setRegName(e.target.value)} className="w-full border p-2 rounded" />
        </div>
        <div>
          <label className="block">Email</label>
          <input value={regEmail} onChange={(e) => setRegEmail(e.target.value)} className="w-full border p-2 rounded" />
        </div>
        <div>
          <label className="block">Password</label>
          <input value={regPassword} onChange={(e) => setRegPassword(e.target.value)} type="password" className="w-full border p-2 rounded" />
        </div>
        <div className="flex gap-2">
          <button className="bg-indigo-600 text-white px-4 py-2 rounded" type="submit">Create account</button>
          <button type="button" onClick={() => setCurrentPage(PAGES.LOGIN)} className="px-4 py-2 border rounded">Have account? Log in</button>
        </div>
      </form>
    </div>
  );

  const LoginPage = () => (
    <div className="p-8 max-w-md mx-auto">
      <h2 className="text-2xl font-semibold mb-4">Log in</h2>
      {flash && <div className={`p-3 mb-3 rounded ${flash.type === "error" ? "bg-red-100 text-red-800" : "bg-green-100 text-green-800"}`}>{flash.text}</div>}
      <form onSubmit={handleLogin} className="space-y-3">
        <div>
          <label className="block">Email</label>
          <input value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} className="w-full border p-2 rounded" />
        </div>
        <div>
          <label className="block">Password</label>
          <input value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} type="password" className="w-full border p-2 rounded" />
        </div>
        <div className="flex gap-2">
          <button className="bg-indigo-600 text-white px-4 py-2 rounded" type="submit">Log in</button>
          <button type="button" onClick={() => setCurrentPage(PAGES.REGISTER)} className="px-4 py-2 border rounded">Create account</button>
        </div>
      </form>
    </div>
  );

  const DashboardPage = () => {
    const quizHistory = JSON.parse(localStorage.getItem("quizHistory") || "[]");
    const insights = {
      quizzesTaken: quizHistory.length,
      averageScore: quizHistory.length ? Math.round(quizHistory.reduce((acc, q) => acc + (q.score || q.score === 0 ? q.score : 0), 0) / quizHistory.length) : 0,
      accuracy: correctCount + incorrectCount === 0 ? 0 : Math.round((correctCount / (correctCount + incorrectCount)) * 100),
    };

    return (
      <div className="p-6 max-w-5xl mx-auto">
        <h2 className="text-2xl font-semibold mb-3">Welcome back, {authUser?.name || "Student"}</h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          <div className="col-span-2 bg-white p-4 rounded shadow">
            <h3 className="font-semibold">Learning Insights</h3>
            <div className="mt-3 p-3 bg-gray-50 rounded">
              Quizzes Taken: {insights.quizzesTaken}<br />
              Avg Score: {insights.averageScore}%<br />
              Accuracy: {insights.accuracy}%
            </div>

            <div className="mt-4">
              <h4 className="font-semibold mb-2">Past Quiz Scores</h4>
              {quizHistory.length > 0 ? (
                <ResponsiveContainer width="100%" height={250}>
                  <LineChart data={quizHistory}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis 
                      dataKey="date" 
                      tickFormatter={(d) => new Date(d).toLocaleDateString()} 
                    />
                    <YAxis domain={[0, 100]} />
                    <Tooltip 
                      labelFormatter={(d) => `Date: ${new Date(d).toLocaleString()}`} 
                    />
                    <Line 
                      type="monotone" 
                      dataKey="score" 
                      stroke="#4f46e5" 
                      strokeWidth={2} 
                    />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <p className="text-gray-500">No quizzes taken yet.</p>
              )}
            </div>
          </div>

          <div className="bg-white p-4 rounded shadow">
            <h3 className="font-semibold">Quick Actions</h3>
            <button 
              onClick={() => startQuiz({ subjects: SUBJECTS })} 
              className="mt-3 bg-indigo-600 text-white px-4 py-2 rounded w-full"
            >
              Start AI Quiz (All Subjects)
            </button>
          </div>
        </div>

        <div className="bg-white p-4 rounded shadow">
          <h3 className="font-semibold mb-2">Available Subjects</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {SUBJECTS.map((s) => (
              <div key={s} className="p-3 border rounded flex justify-between items-center">
                <div>
                  <div className="font-medium">{s}</div>
                  <div className="text-sm text-gray-500">AI Powered Questions</div>
                </div>
                <button 
                  onClick={() => startQuiz({ subjects: [s] })} 
                  className="px-3 py-1 bg-indigo-600 text-white rounded"
                >
                  Start Quiz
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  };

  const QuizPage = () => {
    if (loadingAI) {
      return (
        <div className="p-8 text-center">
          <div className="text-xl">🧠 Loading question...</div>
          <div className="mt-2 text-gray-500">Please wait</div>
        </div>
      );
    }

    if (!currentQuestion) return <div className="p-8">Preparing question…</div>;

    const progressPercent = Math.round((qNumber / TOTAL_QUESTIONS) * 100);
    let progressColor = "bg-red-500";
    if (progressPercent > 33) progressColor = "bg-yellow-500";
    if (progressPercent > 66) progressColor = "bg-green-500";

    return (
      <div className="p-6 max-w-3xl mx-auto">
        <div className="flex justify-between items-center mb-4">
          <div>
            <h3 className="text-xl font-semibold">Adaptive Quiz in progress</h3>
            <div className="text-sm text-gray-600">Question {qNumber} of {TOTAL_QUESTIONS}</div>
          </div>
          <div className="text-right text-sm">
            <div>Correct: {correctCount}</div>
            <div>Incorrect: {incorrectCount}</div>
          </div>
        </div>

        <div className="h-3 bg-gray-300 rounded mb-4">
          <div 
            className={`h-3 rounded transition-all duration-500 ${progressColor}`} 
            style={{ width: `${progressPercent}%` }} 
          />
        </div>

        <div className="bg-white p-6 rounded shadow">
          <div className="mb-2 text-sm text-gray-500 flex items-center gap-2">
            Category: {currentQuestion.subject} • Difficulty:{" "}
            <span className={`px-2 py-0.5 rounded text-white font-semibold ${
              currentQuestion.difficulty === "Easy" ? "bg-green-500" : 
              currentQuestion.difficulty === "Medium" ? "bg-yellow-500" : "bg-red-500"
            }`}>
              {currentQuestion.difficulty}
            </span>
            <span className="ml-2 px-2 py-0.5 bg-blue-100 text-blue-800 text-xs rounded">Adaptive</span>
          </div>

          <div className="font-medium mb-4">{currentQuestion.text}</div>

          <div className="grid grid-cols-1 gap-3">
            {currentQuestion.options.map((opt, idx) => {
              let bgClass = "";
              if (showFeedback) {
                if (idx === currentQuestion.correctIndex) bgClass = "bg-green-100 border-green-500";
                else if (idx === selectedAnswer && selectedAnswer !== currentQuestion.correctIndex) 
                  bgClass = "bg-red-100 border-red-500";
              }
              return (
                <button
                  key={idx}
                  onClick={() => submitAnswer(idx)}
                  disabled={showFeedback}
                  className={`text-left p-3 border rounded hover:bg-gray-50 transition-colors duration-300 
                    ${bgClass} ${showFeedback ? "cursor-not-allowed opacity-80" : ""}`}
                >
                  <div className="font-medium">{String.fromCharCode(65 + idx)}. {opt}</div>
                </button>
              );
            })}
          </div>

          <div className="mt-4 text-sm text-gray-500">
            Tip: Correct answers increase difficulty; incorrect answers decrease it.
          </div>
        </div>
      </div>
    );
  };

  const ResultsPage = () => {
    const totalCorrect = questionHistory.filter((q) => q.correct).length;
    const totalIncorrect = TOTAL_QUESTIONS - totalCorrect;

    useEffect(() => {
      if (!authUser) return;

      async function saveResultToServer() {
        try {
          const token = localStorage.getItem("token");
          await fetch("http://localhost:5000/quiz_results", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: token,
            },
            body: JSON.stringify({
              subject: selectedSubjects.join(", "),
              correctCount: totalCorrect,
              incorrectCount: totalIncorrect,
              totalQuestions: TOTAL_QUESTIONS,
            }),
          });
        } catch (err) {
          console.error("❌ Failed to save results to server:", err);
        }
      }

      saveResultToServer();
    }, [authUser, selectedSubjects, totalCorrect, totalIncorrect]);

    return (
      <div className="p-6 max-w-4xl mx-auto">
        <h2 className="text-2xl font-semibold mb-3">Results</h2>
        <div className="bg-white p-4 rounded shadow">
          <div className="text-lg">
            You answered {totalCorrect} out of {TOTAL_QUESTIONS} correctly.
          </div>
          <div className="mt-3">
            <h4 className="font-semibold">Section scores</h4>
            <div className="mt-2 grid grid-cols-2 gap-3">
              {SUBJECTS.map((s) => {
                const sec = perSectionScores[s] || { correct: 0, total: 0 };
                const pct = sec.total === 0 ? 0 : Math.round((sec.correct / sec.total) * 100);
                return (
                  <div key={s} className="p-3 border rounded">
                    <div className="font-medium">{s}</div>
                    <div className="text-sm text-gray-600">
                      {sec.correct} / {sec.total} ({pct}%)
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 flex gap-2">
            <button
              className="px-3 py-1 border rounded"
              onClick={() => setCurrentPage(PAGES.DASHBOARD)}
            >
              Back to dashboard
            </button>
            <button
              className="px-3 py-1 bg-indigo-600 text-white rounded"
              onClick={() => startQuiz({ subjects: selectedSubjects })}
            >
              Retry Quiz
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-gray-100">
      <Header />
      <main>
        {currentPage === PAGES.HOME && <HomePage />}
        {currentPage === PAGES.REGISTER && <RegisterPage />}
        {currentPage === PAGES.LOGIN && <LoginPage />}
        {currentPage === PAGES.DASHBOARD && authUser && <DashboardPage />}
        {currentPage === PAGES.DASHBOARD && !authUser && (
          <div className="p-8">Please log in to see your dashboard.</div>
        )}
        {currentPage === PAGES.QUIZ && quizStarted && <QuizPage />}
        {currentPage === PAGES.RESULTS && <ResultsPage />}
      </main>
    </div>
  );
}
