// ============================================================================
// CẤU HÌNH GOOGLE SHEETS (ĐÃ GẮN SẴN FILE LERNEN DEUTSCH - TAB A1)
// ============================================================================
const SHEET_ID = "1HfkTVyow-pBYq5V4AzXurkSMwSjN9cwbz62hKZy3JZg";
const SHEET_GID = "1542166450";

const CSV_URLS = [
  `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${SHEET_GID}`,
  `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&headers=1&gid=${SHEET_GID}`
];
const STORAGE_KEY = "deutsch_flashcards_progress_v1";
const QUIZ_INTERVAL = 5; // Cứ 5 từ vựng sẽ xuất hiện 1 thẻ chọn đáp án

// Trạng thái ứng dụng
let allCards = [];
let filteredCards = [];
let currentIndex = 0;
let currentView = "flashcard"; // "flashcard" | "typing" | "quiz"
let previousStudyView = "flashcard";
let typingChecked = false;
let hintStep = 0;

// Trạng thái chu kỳ 5 từ & thẻ trắc nghiệm
let studiedCountInCycle = 0;
let recentBatchCards = [];
let activeQuiz = null; // { targetCard, direction, options, answered, isStandalone }

let progressMap = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
const imageCache = new Map();

// Tham chiếu DOM
const elWorkspace = document.getElementById("workspace-wrapper");
const elMoodPill = document.getElementById("mood-status-pill");
const elCycleBadge = document.getElementById("quiz-cycle-badge");
const elMode = document.getElementById("mode-select");
const elKapitelGroup = document.getElementById("kapitel-group");
const elKapitel = document.getElementById("kapitel-select");
const elTopic = document.getElementById("topic-select");
const elPos = document.getElementById("pos-select");
const elSearch = document.getElementById("search-input");
const elCard = document.getElementById("flashcard");

const elFlashcardStage = document.getElementById("flashcard-stage");
const elTypingStage = document.getElementById("typing-stage");
const elQuizStage = document.getElementById("quiz-stage");
const elMainActions = document.getElementById("main-actions");

const elTabFlashcard = document.getElementById("tab-flashcard");
const elTabTyping = document.getElementById("tab-typing");
const elTabQuiz = document.getElementById("tab-quiz");

const elTypingInput = document.getElementById("typing-input");
const elTypingFeedback = document.getElementById("typing-feedback");

// ============================================================================
// 0. ĐIỀU KHIỂN BIỂU CẢM NỀN (CƯỜI / GIẬN / TRUNG TÍNH)
// ============================================================================
function setMood(mood, labelText) {
  elWorkspace.classList.remove("mood-neutral", "mood-happy", "mood-angry");
  void elWorkspace.offsetWidth;

  if (mood === "happy") {
    elWorkspace.classList.add("mood-happy");
    elMoodPill.textContent = labelText || "😄 Tuyệt vời! Chính xác";
  } else if (mood === "angry") {
    elWorkspace.classList.add("mood-angry");
    elMoodPill.textContent = labelText || "😠 Chưa đúng rồi! Ôn lại nhé";
  } else {
    elWorkspace.classList.add("mood-neutral");
    elMoodPill.textContent = labelText || "😌 Đang học";
  }
}

function updateCycleBadge() {
  elCycleBadge.textContent = `🎯 Đố vui sau: ${studiedCountInCycle} / ${QUIZ_INTERVAL} từ`;
}

// ============================================================================
// 1. PARSER CSV CHUẨN RFC-4180 + XỬ LÝ Ô GỘP (MERGED CELLS)
// ============================================================================
function parseCSV(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (inQuotes) {
      if (char === '"' && nextChar === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        cell += char;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
      } else if (char === ",") {
        row.push(cell.trim());
        cell = "";
      } else if (char === "\r" && nextChar === "\n") {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = "";
        i++;
      } else if (char === "\n" || char === "\r") {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = "";
      } else {
        cell += char;
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows;
}

function cleanLabel(str) {
  return (str || "").replace(/\s+/g, " ").trim();
}

function isKapitelHeader(str) {
  return /^kapitel\b/i.test(cleanLabel(str));
}

function transformSheetRows(rows) {
  const cards = [];
  let currentKapitel = "KAPITEL 01";
  let currentTopic = "CHUNG";

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.length < 5) continue;

    const colA = cleanLabel(r[0]);
    const colB = cleanLabel(r[1]);
    const colC = cleanLabel(r[2]);

    if (colA) {
      currentKapitel = colA.toUpperCase().startsWith("KAPITEL") ? colA.toUpperCase() : colA;
      if (!colB) currentTopic = "CHUNG";
    } else if (isKapitelHeader(colB)) {
      currentKapitel = colB.toUpperCase();
      currentTopic = "CHUNG";
    } else if (isKapitelHeader(colC)) {
      currentKapitel = colC.toUpperCase();
      currentTopic = "CHUNG";
    }

    if (colB && !isKapitelHeader(colB) && colB.toUpperCase() !== "STT") {
      currentTopic = colB;
    }

    const article = cleanLabel(r[3]);
    const word = cleanLabel(r[4]);
    const plural = cleanLabel(r[5]);
    const ipaRaw = cleanLabel(r[7]);
    const wortart = cleanLabel(r[8]);
    const example = cleanLabel(r[9]);
    const meaningAI = cleanLabel(r[10]);
    const meaning = cleanLabel(r[11]);
    const customImage = cleanLabel(r[17]);

    if (!word || word === "Neue" || word === "Từ mới") continue;

    const ipa = ipaRaw.toLowerCase().includes("lỗi") ? "" : ipaRaw;
    const id = `${currentKapitel}__${article}__${word}`;

    cards.push({
      id,
      kapitel: currentKapitel,
      topic: currentTopic,
      article,
      word,
      plural,
      ipa,
      wortart,
      example,
      meaning: meaning || meaningAI || "(Chưa có nghĩa)",
      meaningAI: meaning && meaningAI && meaning !== meaningAI ? meaningAI : "",
      customImage
    });
  }

  return cards;
}

// ============================================================================
// 2. CHUYỂN ĐỔI CHẾ ĐỘ LẬT THẺ / GÕ KIỂM TRA / TRẮC NGHIỆM
// ============================================================================
function switchView(view) {
  currentView = view;
  if (view === "flashcard" || view === "typing") {
    previousStudyView = view;
  }

  elTabFlashcard.classList.toggle("active", view === "flashcard");
  elTabTyping.classList.toggle("active", view === "typing");
  elTabQuiz.classList.toggle("active", view === "quiz");

  elFlashcardStage.classList.toggle("hidden", view !== "flashcard");
  elTypingStage.classList.toggle("hidden", view !== "typing");
  elQuizStage.classList.toggle("hidden", view !== "quiz");
  elMainActions.classList.toggle("hidden", view === "quiz");

  if (view === "quiz") {
    startQuizCard(true);
  } else {
    activeQuiz = null;
    renderCard();
  }
}

elTabFlashcard.addEventListener("click", () => switchView("flashcard"));
elTabTyping.addEventListener("click", () => switchView("typing"));
elTabQuiz.addEventListener("click", () => switchView("quiz"));

// ============================================================================
// 3. THẺ CHỌN ĐÁP ÁN SAU MỖI 5 TỪ (VIỆT -> ĐỨC HOẶC ĐỨC -> VIỆT)
// ============================================================================
function getFullGerman(card) {
  return card.article ? `${card.article} ${card.word}` : card.word;
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildQuizQuestion(isStandalone = false) {
  const pool = filteredCards.length ? filteredCards : allCards;
  if (!pool.length) return null;

  // Chọn từ mục tiêu từ nhóm 5 từ vừa học (nếu có), hoặc ngẫu nhiên trong danh sách lọc
  const candidates = (!isStandalone && recentBatchCards.length) ? recentBatchCards : pool;
  const targetCard = candidates[Math.floor(Math.random() * candidates.length)];

  // Ngẫu nhiên chiều hỏi: "VI_TO_DE" (đưa Việt chọn Đức) hoặc "DE_TO_VI" (đưa Đức chọn Việt)
  const direction = Math.random() < 0.5 ? "VI_TO_DE" : "DE_TO_VI";

  // Ưu tiên lấy đáp án nhiễu cùng từ loại hoặc cùng Kapitel để tăng độ thực tế
  const sameTypePool = pool.filter(c => c.id !== targetCard.id && c.wortart === targetCard.wortart);
  const fallbackPool = allCards.filter(c => c.id !== targetCard.id);
  const distractorSource = shuffleArray(sameTypePool.length >= 3 ? sameTypePool : fallbackPool);

  const usedLabels = new Set();
  const getLabel = (c) => (direction === "VI_TO_DE" ? getFullGerman(c) : c.meaning);

  const correctLabel = getLabel(targetCard);
  usedLabels.add(correctLabel.toLowerCase());

  const options = [{ card: targetCard, label: correctLabel, isCorrect: true }];

  for (const cand of distractorSource) {
    if (options.length >= 4) break;
    const lbl = getLabel(cand);
    if (!lbl || usedLabels.has(lbl.toLowerCase())) continue;
    usedLabels.add(lbl.toLowerCase());
    options.push({ card: cand, label: lbl, isCorrect: false });
  }

  return {
    targetCard,
    direction,
    options: shuffleArray(options),
    answered: false,
    isStandalone
  };
}

function startQuizCard(isStandalone = false) {
  const q = buildQuizQuestion(isStandalone);
  if (!q) return;

  activeQuiz = q;
  setMood("neutral", "🎯 Thử thách chọn đáp án!");

  // Ẩn tạm các mặt kia và hiện mặt trắc nghiệm
  elFlashcardStage.classList.add("hidden");
  elTypingStage.classList.add("hidden");
  elQuizStage.classList.remove("hidden");
  elMainActions.classList.add("hidden");

  document.getElementById("quiz-badge").textContent = isStandalone
    ? "🎯 LUYỆN TRẮC NGHIỆM"
    : "🎯 KIỂM TRA NHANH SAU 5 TỪ";

  document.getElementById("quiz-pos").textContent = q.targetCard.wortart || "Từ vựng";

  const elDirectionBadge = document.getElementById("quiz-direction-badge");
  const elInstruction = document.getElementById("quiz-instruction");
  const elQuestionText = document.getElementById("quiz-question-text");
  const elSubHint = document.getElementById("quiz-sub-hint");
  const elBtnSpeak = document.getElementById("btn-quiz-speak");

  if (q.direction === "VI_TO_DE") {
    elDirectionBadge.textContent = "🇻🇳 Nghĩa Việt → 🇩🇪 Tiếng Đức";
    elInstruction.textContent = "Chọn từ tiếng Đức đúng với nghĩa tiếng Việt dưới đây:";
    elQuestionText.textContent = q.targetCard.meaning;
    elQuestionText.className = "quiz-question-text";
    elSubHint.textContent = q.targetCard.meaningAI ? `Gợi ý: ${q.targetCard.meaningAI}` : "";
    elBtnSpeak.classList.add("hidden");
  } else {
    elDirectionBadge.textContent = "🇩🇪 Tiếng Đức → 🇻🇳 Nghĩa Việt";
    elInstruction.textContent = "Từ tiếng Đức dưới đây có nghĩa là gì?";
    elQuestionText.textContent = getFullGerman(q.targetCard);
    elQuestionText.className = `quiz-question-text ${getWordColorClass(q.targetCard)}`;
    elSubHint.textContent = q.targetCard.ipa ? `[ ${q.targetCard.ipa} ]` : "";
    elBtnSpeak.classList.remove("hidden");

    const speakPhrase = q.targetCard.article
      ? `${q.targetCard.article.split("/")[0]} ${q.targetCard.word}`
      : q.targetCard.word;
    speakGerman(speakPhrase, 1.0);
  }

  // Render 4 nút đáp án A, B, C, D
  const letters = ["A", "B", "C", "D"];
  const elOptions = document.getElementById("quiz-options");
  elOptions.innerHTML = "";

  q.options.forEach((opt, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "quiz-opt-btn";
    btn.dataset.index = idx;
    btn.innerHTML = `<span class="opt-key">${letters[idx]}</span><span>${opt.label}</span>`;
    btn.addEventListener("click", () => handleQuizAnswer(idx));
    elOptions.appendChild(btn);
  });

  document.getElementById("quiz-result").classList.add("hidden");
  document.getElementById("btn-quiz-continue").classList.add("hidden");
  document.getElementById("btn-quiz-skip").textContent = isStandalone ? "Đổi câu khác ↻" : "Bỏ qua thẻ này";
}

function handleQuizAnswer(selectedIndex) {
  if (!activeQuiz || activeQuiz.answered) return;
  activeQuiz.answered = true;

  const chosen = activeQuiz.options[selectedIndex];
  const isRight = chosen.isCorrect;
  const target = activeQuiz.targetCard;

  const buttons = document.querySelectorAll(".quiz-opt-btn");
  buttons.forEach((btn, idx) => {
    btn.disabled = true;
    const opt = activeQuiz.options[idx];
    if (opt.isCorrect) {
      btn.classList.add("opt-correct");
    } else if (idx === selectedIndex) {
      btn.classList.add("opt-wrong");
    }
  });

  const elResult = document.getElementById("quiz-result");
  const elResultTitle = document.getElementById("quiz-result-title");
  const elResultDetail = document.getElementById("quiz-result-detail");
  const elResultExample = document.getElementById("quiz-result-example");

  elResult.classList.remove("hidden", "qr-correct", "qr-wrong");

  if (isRight) {
    elResult.classList.add("qr-correct");
    elResultTitle.textContent = "🎉 Chính xác! Bạn nhớ từ rất tốt.";
    progressMap[target.id] = "known";
    setMood("happy", "😄 Trả lời đúng rồi! Xuất sắc");
  } else {
    elResult.classList.add("qr-wrong");
    elResultTitle.textContent = "❌ Chưa đúng rồi! Từ này đã được lưu vào mục Cần ôn lại.";
    progressMap[target.id] = "again";
    setMood("angry", "😠 Sai mất rồi! Ghi nhớ lại nhé");
  }

  localStorage.setItem(STORAGE_KEY, JSON.stringify(progressMap));

  elResultDetail.textContent = `${getFullGerman(target)} = ${target.meaning}`;
  elResultExample.textContent = target.example ? `Ví dụ: ${target.example}` : "";

  const speakPhrase = target.article ? `${target.article.split("/")[0]} ${target.word}` : target.word;
  speakGerman(speakPhrase, 1.0);

  const btnContinue = document.getElementById("btn-quiz-continue");
  btnContinue.textContent = activeQuiz.isStandalone ? "Câu tiếp theo →" : "Tiếp tục học →";
  btnContinue.classList.remove("hidden");
}

function finishQuizAndResume() {
  const wasStandalone = activeQuiz?.isStandalone;
  activeQuiz = null;
  studiedCountInCycle = 0;
  recentBatchCards = [];
  updateCycleBadge();

  if (wasStandalone || currentView === "quiz") {
    startQuizCard(true);
    return;
  }

  elQuizStage.classList.add("hidden");
  elMainActions.classList.remove("hidden");
  elFlashcardStage.classList.toggle("hidden", previousStudyView !== "flashcard");
  elTypingStage.classList.toggle("hidden", previousStudyView !== "typing");

  if (filteredCards.length) {
    currentIndex = (currentIndex + 1) % filteredCards.length;
  }
  renderCard();
}

document.getElementById("btn-quiz-speak").addEventListener("click", () => {
  if (!activeQuiz) return;
  const target = activeQuiz.targetCard;
  const speakPhrase = target.article ? `${target.article.split("/")[0]} ${target.word}` : target.word;
  speakGerman(speakPhrase, 1.0);
});

document.getElementById("btn-quiz-continue").addEventListener("click", finishQuizAndResume);
document.getElementById("btn-quiz-skip").addEventListener("click", finishQuizAndResume);

// ============================================================================
// 4. BỘ LỌC THEO KAPITEL / CHỦ ĐỀ / TỪ LOẠI
// ============================================================================
function populateFilters() {
  const kapitels = [...new Set(allCards.map(c => c.kapitel))];
  elKapitel.innerHTML = `<option value="ALL">Tất cả Kapitel (${kapitels.length})</option>`;
  kapitels.forEach(k => {
    const opt = document.createElement("option");
    opt.value = k;
    opt.textContent = k;
    elKapitel.appendChild(opt);
  });

  updateTopicOptions();
}

function updateTopicOptions() {
  const mode = elMode.value;
  const selectedKapitel = elKapitel.value;

  const source = (mode === "kapitel" && selectedKapitel !== "ALL")
    ? allCards.filter(c => c.kapitel === selectedKapitel)
    : allCards;

  const topics = [...new Set(source.map(c => c.topic))];
  const prevTopic = elTopic.value;

  elTopic.innerHTML = `<option value="ALL">Tất cả chủ đề (${topics.length})</option>`;
  topics.forEach(t => {
    const opt = document.createElement("option");
    opt.value = t;
    opt.textContent = t;
    elTopic.appendChild(opt);
  });

  if (topics.includes(prevTopic)) {
    elTopic.value = prevTopic;
  }
}

function applyFilters() {
  const mode = elMode.value;
  const kapitel = elKapitel.value;
  const topic = elTopic.value;
  const pos = elPos.value;
  const keyword = elSearch.value.trim().toLowerCase();

  elKapitelGroup.style.display = mode === "topic" ? "none" : "flex";

  filteredCards = allCards.filter(card => {
    if (mode === "review" && progressMap[card.id] !== "again") return false;
    if (mode !== "topic" && kapitel !== "ALL" && card.kapitel !== kapitel) return false;
    if (topic !== "ALL" && card.topic !== topic) return false;

    if (pos !== "ALL") {
      if (pos === "OTHER") {
        if (["Nomen", "Verb", "Adj", "Adv"].includes(card.wortart)) return false;
      } else if (card.wortart !== pos) {
        return false;
      }
    }

    if (keyword) {
      const hay = `${card.article} ${card.word} ${card.meaning} ${card.meaningAI}`.toLowerCase();
      if (!hay.includes(keyword)) return false;
    }

    return true;
  });

  currentIndex = 0;
  studiedCountInCycle = 0;
  recentBatchCards = [];
  updateCycleBadge();

  if (currentView === "quiz") {
    startQuizCard(true);
  } else {
    activeQuiz = null;
    elQuizStage.classList.add("hidden");
    elMainActions.classList.remove("hidden");
    elFlashcardStage.classList.toggle("hidden", currentView !== "flashcard");
    elTypingStage.classList.toggle("hidden", currentView !== "typing");
    renderCard();
  }
}

// ============================================================================
// 5. HIỂN THỊ THẺ, PHÂN MÀU GIỚI/ĐỘNG TỪ & ẢNH MINH HỌA
// ============================================================================
function getCardThemeClass(card) {
  const art = card.article.toLowerCase();
  if (art === "der") return "theme-der";
  if (art === "die") return "theme-die";
  if (art === "das") return "theme-das";
  if (art.includes("/")) return "theme-dual";
  if (card.wortart === "Verb") return "theme-verb";
  return "theme-other";
}

function getWordColorClass(card) {
  const art = card.article.toLowerCase();
  if (art === "der") return "color-der";
  if (art === "die") return "color-die";
  if (art === "das") return "color-das";
  if (art.includes("/")) return "color-dual";
  if (card.wortart === "Verb") return "color-verb";
  return "color-other";
}

function highlightWordInExample(example, word) {
  if (!example) return "Chưa có câu ví dụ.";
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(${escaped})`, "gi");
  return example.replace(regex, "<mark>$1</mark>");
}

async function fetchWikiImage(card) {
  if (card.customImage) return card.customImage;
  if (imageCache.has(card.id)) return imageCache.get(card.id);

  const skipPos = ["Pronomen", "Adv", "Thán từ"];
  if (skipPos.includes(card.wortart) || card.word.length < 3) {
    imageCache.set(card.id, null);
    return null;
  }

  try {
    const query = card.word.replace(/^(sich)\s+/i, "").trim();
    const url = `https://de.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(query)}&prop=pageimages&format=json&pithumbsize=400&origin=*&redirects=1`;
    const res = await fetch(url);
    const data = await res.json();
    const pages = data?.query?.pages || {};
    const firstPage = Object.values(pages)[0];
    const thumb = firstPage?.thumbnail?.source || null;
    imageCache.set(card.id, thumb);
    return thumb;
  } catch {
    imageCache.set(card.id, null);
    return null;
  }
}

async function renderCard(preserveMood = false) {
  elCard.classList.remove("is-flipped");
  if (!preserveMood) {
    setMood("neutral");
  }

  const total = filteredCards.length;
  const knownCount = filteredCards.filter(c => progressMap[c.id] === "known").length;
  document.getElementById("card-counter").textContent = total ? `Thẻ ${currentIndex + 1} / ${total}` : "0 / 0";
  document.getElementById("mastered-counter").textContent = `Đã thuộc: ${knownCount} / ${total}`;
  document.getElementById("progress-fill").style.width = total ? `${((currentIndex + 1) / total) * 100}%` : "0%";

  elCard.className = "flashcard";

  if (!total) {
    document.getElementById("front-article").textContent = "";
    document.getElementById("front-word").textContent = "Không có thẻ phù hợp";
    document.getElementById("front-plural").textContent = "Hãy thử đổi bộ lọc Kapitel hoặc Chủ đề";
    document.getElementById("front-ipa").textContent = "";
    document.getElementById("type-meaning").textContent = "Không có thẻ phù hợp";
    return;
  }

  const card = filteredCards[currentIndex];
  elCard.classList.add(getCardThemeClass(card));

  // --- Cập nhật Mặt Lật Thẻ ---
  document.getElementById("front-kapitel").textContent = card.kapitel;
  document.getElementById("front-topic").textContent = card.topic;
  document.getElementById("front-pos").textContent = card.wortart || "Từ vựng";
  document.getElementById("front-article").textContent = card.article;
  document.getElementById("front-word").textContent = card.word;
  document.getElementById("front-plural").textContent = card.plural ? `Số nhiều: ${card.plural}` : "";
  document.getElementById("front-ipa").textContent = card.ipa ? `[ ${card.ipa} ]` : "";

  document.getElementById("back-word-mini").textContent = `${card.article ? card.article + " " : ""}${card.word}`;
  document.getElementById("back-pos").textContent = card.wortart || "Từ vựng";
  document.getElementById("back-meaning").textContent = card.meaning;
  document.getElementById("back-meaning-ai").textContent = card.meaningAI ? `Gợi ý AI: ${card.meaningAI}` : "";
  document.getElementById("back-example").innerHTML = highlightWordInExample(card.example, card.word);

  // --- Cập nhật Mặt Gõ Kiểm Tra ---
  typingChecked = false;
  hintStep = 0;
  document.getElementById("type-kapitel").textContent = card.kapitel;
  document.getElementById("type-topic").textContent = card.topic;
  document.getElementById("type-pos").textContent = card.wortart || "Từ vựng";
  document.getElementById("type-meaning").textContent = card.meaning;
  document.getElementById("type-meaning-ai").textContent = card.meaningAI ? `Gợi ý thêm: ${card.meaningAI}` : "";
  document.getElementById("type-plural-hint").textContent =
    card.wortart === "Nomen" && card.plural ? `Dạng số nhiều: ${card.plural}` : "";

  elTypingInput.value = "";
  elTypingInput.className = "";
  elTypingInput.placeholder = card.article
    ? "Gõ mạo từ + danh từ (VD: der Name)..."
    : "Gõ từ hoặc cụm từ tiếng Đức...";
  elTypingFeedback.classList.add("hidden");

  if (currentView === "typing") {
    setTimeout(() => elTypingInput.focus(), 50);
  }

  // Tải ảnh minh họa nếu có
  const imgBox = document.getElementById("image-box");
  const imgEl = document.getElementById("card-image");
  imgBox.classList.add("hidden");

  const imgUrl = await fetchWikiImage(card);
  if (imgUrl && filteredCards[currentIndex]?.id === card.id) {
    imgEl.src = imgUrl;
    imgBox.classList.remove("hidden");
  }
}

// ============================================================================
// 6. LOGIC CHẤM ĐIỂM MẶT GÕ KIỂM TRA
// ============================================================================
function normalizeSpaces(str) {
  return str.trim().replace(/\s+/g, " ");
}

function getAcceptedAnswers(card) {
  const word = normalizeSpaces(card.word);
  if (!card.article) return [word];

  const articles = card.article.split("/").map(a => a.trim()).filter(Boolean);
  const list = articles.map(a => `${a} ${word}`);
  list.push(`${card.article} ${word}`);
  return [...new Set(list)];
}

function showTypingFeedback(statusType, titleText, userTyped, card, autoMark) {
  typingChecked = true;

  elTypingInput.classList.remove("input-correct", "input-warn", "input-wrong");
  elTypingFeedback.classList.remove("hidden", "fb-correct", "fb-warn", "fb-wrong");

  if (statusType === "correct") {
    elTypingInput.classList.add("input-correct");
    elTypingFeedback.classList.add("fb-correct");
    setMood("happy", "😄 Chính xác! Tuyệt vời");
  } else if (statusType === "warn") {
    elTypingInput.classList.add("input-warn");
    elTypingFeedback.classList.add("fb-warn");
    setMood("angry", "😠 Gần đúng — Chú ý mạo từ / viết hoa!");
  } else {
    elTypingInput.classList.add("input-wrong");
    elTypingFeedback.classList.add("fb-wrong");
    setMood("angry", "😠 Sai mất rồi! Thử lại nhé");
  }

  document.getElementById("feedback-status").textContent = titleText;

  const fullCorrect = card.article ? `${card.article} ${card.word}` : card.word;
  const elCorrectWord = document.getElementById("feedback-correct-word");
  elCorrectWord.textContent = fullCorrect;
  elCorrectWord.className = `feedback-correct-word ${getWordColorClass(card)}`;

  document.getElementById("feedback-ipa").textContent = card.ipa ? `[ ${card.ipa} ]` : "";
  document.getElementById("feedback-user-typed").textContent = userTyped
    ? `Bạn đã gõ: "${userTyped}"`
    : "Bạn chưa nhập đáp án.";
  document.getElementById("feedback-example").textContent = card.example
    ? `Ví dụ: ${card.example}`
    : "";

  const speakPhrase = card.article ? `${card.article.split("/")[0]} ${card.word}` : card.word;
  speakGerman(speakPhrase, 1.0);

  if (autoMark) {
    progressMap[card.id] = autoMark;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progressMap));
    const total = filteredCards.length;
    const knownCount = filteredCards.filter(c => progressMap[c.id] === "known").length;
    document.getElementById("mastered-counter").textContent = `Đã thuộc: ${knownCount} / ${total}`;
  }
}

function checkTypingAnswer() {
  const card = filteredCards[currentIndex];
  if (!card) return;

  const userRaw = normalizeSpaces(elTypingInput.value);
  const accepted = getAcceptedAnswers(card);
  const wordOnly = normalizeSpaces(card.word);

  if (accepted.includes(userRaw)) {
    showTypingFeedback("correct", "✅ Chính xác hoàn toàn! Đã lưu vào mục Đã thuộc.", userRaw, card, "known");
    return;
  }

  if (accepted.some(ans => ans.toLowerCase() === userRaw.toLowerCase())) {
    const msg = card.wortart === "Nomen"
      ? "⚠️ Đúng từ, nhưng danh từ tiếng Đức bắt buộc phải viết hoa chữ cái đầu!"
      : "⚠️ Đúng từ, nhưng chưa chuẩn viết hoa/thường.";
    showTypingFeedback("warn", msg, userRaw, card, "again");
    return;
  }

  if (card.article && userRaw.toLowerCase() === wordOnly.toLowerCase()) {
    showTypingFeedback(
      "warn",
      `⚠️ Đúng từ "${card.word}" nhưng bạn thiếu mạo từ (${card.article})!`,
      userRaw,
      card,
      "again"
    );
    return;
  }

  showTypingFeedback(
    "wrong",
    "❌ Chưa chính xác — Thẻ đã được đưa vào danh sách Cần ôn lại.",
    userRaw,
    card,
    "again"
  );
}

document.getElementById("btn-check-answer").addEventListener("click", () => {
  if (!typingChecked) {
    checkTypingAnswer();
  } else {
    advanceToNextCard();
  }
});

elTypingInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    if (!typingChecked) {
      checkTypingAnswer();
    } else {
      advanceToNextCard();
    }
  }
});

document.querySelectorAll(".umlaut-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    const ch = btn.dataset.char;
    const start = elTypingInput.selectionStart ?? elTypingInput.value.length;
    const end = elTypingInput.selectionEnd ?? elTypingInput.value.length;
    const val = elTypingInput.value;
    elTypingInput.value = val.slice(0, start) + ch + val.slice(end);
    elTypingInput.focus();
    elTypingInput.setSelectionRange(start + ch.length, start + ch.length);
  });
});

document.getElementById("btn-type-listen").addEventListener("click", () => {
  const card = filteredCards[currentIndex];
  if (!card) return;
  const speakPhrase = card.article ? `${card.article.split("/")[0]} ${card.word}` : card.word;
  speakGerman(speakPhrase, 0.9);
  elTypingInput.focus();
});

document.getElementById("btn-type-hint").addEventListener("click", () => {
  const card = filteredCards[currentIndex];
  if (!card) return;
  const fullTarget = card.article ? `${card.article.split("/")[0]} ${card.word}` : card.word;
  hintStep = Math.min(hintStep + 2, fullTarget.length);
  elTypingInput.value = fullTarget.slice(0, hintStep);
  elTypingInput.focus();
});

document.getElementById("btn-type-reveal").addEventListener("click", () => {
  const card = filteredCards[currentIndex];
  if (!card) return;
  showTypingFeedback("wrong", "👁️ Đã hiện đáp án (Đánh dấu Cần ôn lại)", normalizeSpaces(elTypingInput.value), card, "again");
});

document.getElementById("btn-feedback-speak").addEventListener("click", () => {
  const card = filteredCards[currentIndex];
  if (!card) return;
  const speakPhrase = card.article ? `${card.article.split("/")[0]} ${card.word}` : card.word;
  speakGerman(speakPhrase, 1.0);
});

// ============================================================================
// 7. PHÁT ÂM TIẾNG ĐỨC (WEB SPEECH API)
// ============================================================================
function speakGerman(text, rate = 1.0) {
  if (!("speechSynthesis" in window) || !text) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "de-DE";
  utterance.rate = rate;

  const voices = window.speechSynthesis.getVoices();
  const deVoice = voices.find(v => v.lang.startsWith("de"));
  if (deVoice) utterance.voice = deVoice;

  window.speechSynthesis.speak(utterance);
}

// ============================================================================
// 8. ĐIỀU HƯỚNG TIẾN TỚI & KÍCH HOẠT THẺ CHỌN ĐÁP ÁN SAU MỖI 5 TỪ
// ============================================================================
function advanceToNextCard() {
  if (!filteredCards.length) return;

  const completedCard = filteredCards[currentIndex];
  if (completedCard) {
    studiedCountInCycle++;
    if (!recentBatchCards.some(c => c.id === completedCard.id)) {
      recentBatchCards.push(completedCard);
    }
    updateCycleBadge();
  }

  // Cứ đủ 5 từ vựng sẽ bật thẻ chọn đáp án (Việt -> Đức hoặc Đức -> Việt)
  if (studiedCountInCycle >= QUIZ_INTERVAL && allCards.length >= 2) {
    startQuizCard(false);
    return;
  }

  currentIndex = (currentIndex + 1) % filteredCards.length;
  renderCard();
}

elCard.addEventListener("click", () => elCard.classList.toggle("is-flipped"));

document.getElementById("btn-speak-normal").addEventListener("click", () => {
  const card = filteredCards[currentIndex];
  if (!card) return;
  const fullPhrase = card.article ? `${card.article.split("/")[0]} ${card.word}` : card.word;
  speakGerman(fullPhrase, 1.0);
});

document.getElementById("btn-speak-slow").addEventListener("click", () => {
  const card = filteredCards[currentIndex];
  if (!card) return;
  const fullPhrase = card.article ? `${card.article.split("/")[0]} ${card.word}` : card.word;
  speakGerman(fullPhrase, 0.7);
});

document.getElementById("btn-speak-example").addEventListener("click", () => {
  const card = filteredCards[currentIndex];
  if (card?.example) speakGerman(card.example, 0.95);
});

document.getElementById("btn-prev").addEventListener("click", () => {
  if (!filteredCards.length) return;
  currentIndex = (currentIndex - 1 + filteredCards.length) % filteredCards.length;
  renderCard();
});

document.getElementById("btn-next").addEventListener("click", advanceToNextCard);

document.getElementById("btn-shuffle").addEventListener("click", () => {
  for (let i = filteredCards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [filteredCards[i], filteredCards[j]] = [filteredCards[j], filteredCards[i]];
  }
  currentIndex = 0;
  renderCard();
});

function markCard(status) {
  const card = filteredCards[currentIndex];
  if (!card) return;
  progressMap[card.id] = status;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(progressMap));

  if (status === "known") {
    setMood("happy", "😄 Đã thuộc! Giỏi lắm");
  } else {
    setMood("angry", "😠 Cần ôn lại từ này!");
  }

  setTimeout(() => {
    advanceToNextCard();
  }, 650);
}

document.getElementById("btn-known").addEventListener("click", () => markCard("known"));
document.getElementById("btn-again").addEventListener("click", () => markCard("again"));

elMode.addEventListener("change", () => {
  updateTopicOptions();
  applyFilters();
});
elKapitel.addEventListener("change", () => {
  updateTopicOptions();
  applyFilters();
});
elTopic.addEventListener("change", applyFilters);
elPos.addEventListener("change", applyFilters);
elSearch.addEventListener("input", applyFilters);

// Phím tắt bàn phím
document.addEventListener("keydown", (e) => {
  const activeTag = document.activeElement?.tagName;
  if (activeTag === "INPUT" || activeTag === "SELECT") return;

  // Khi đang mở Thẻ Chọn Đáp Án: nhấn 1-4 hoặc A-D để chọn đáp án, Enter để đi tiếp
  if (activeQuiz) {
    const keyMap = { "1": 0, "2": 1, "3": 2, "4": 3, "a": 0, "b": 1, "c": 2, "d": 3 };
    const idx = keyMap[e.key.toLowerCase()];
    if (idx !== undefined && !activeQuiz.answered) {
      e.preventDefault();
      handleQuizAnswer(idx);
      return;
    }
    if ((e.key === "Enter" || e.code === "ArrowRight") && activeQuiz.answered) {
      e.preventDefault();
      finishQuizAndResume();
      return;
    }
    return;
  }

  if (e.code === "Space" && currentView === "flashcard") {
    e.preventDefault();
    elCard.classList.toggle("is-flipped");
  } else if (e.code === "ArrowRight") {
    advanceToNextCard();
  } else if (e.code === "ArrowLeft") {
    document.getElementById("btn-prev").click();
  } else if (e.key.toLowerCase() === "a") {
    document.getElementById("btn-speak-normal").click();
  }
});

document.getElementById("csv-file-input").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    allCards = transformSheetRows(parseCSV(ev.target.result));
    const kCount = new Set(allCards.map(c => c.kapitel)).size;
    const tCount = new Set(allCards.map(c => c.topic)).size;
    document.getElementById("stats-summary").textContent =
      `Đã nạp ${allCards.length} từ vựng (${kCount} Kapitel, ${tCount} chủ đề) từ file CSV`;
    populateFilters();
    applyFilters();
  };
  reader.readAsText(file, "UTF-8");
});

// ============================================================================
// 9. KHỞI CHẠY & TẢI DỮ LIỆU TỪ GOOGLE SHEETS
// ============================================================================
async function fetchSheetCSV() {
  for (const url of CSV_URLS) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const text = await res.text();
      if (text && !text.trim().startsWith("<!DOCTYPE html")) {
        return text;
      }
    } catch {
      // Thử URL dự phòng tiếp theo
    }
  }
  throw new Error("Không thể tải dữ liệu từ Google Sheets");
}

async function init() {
  try {
    const csvText = await fetchSheetCSV();
    allCards = transformSheetRows(parseCSV(csvText));
    const kCount = new Set(allCards.map(c => c.kapitel)).size;
    const tCount = new Set(allCards.map(c => c.topic)).size;
    document.getElementById("stats-summary").textContent =
      `Đồng bộ thành công ${allCards.length} từ vựng (${kCount} Kapitel, ${tCount} chủ đề) từ Google Sheets`;
    populateFilters();
    applyFilters();
  } catch (err) {
    document.getElementById("stats-summary").textContent =
      "Lỗi tải tự động — Hãy kiểm tra quyền chia sẻ công khai của Sheet hoặc nạp CSV bên dưới.";
    console.error(err);
  }
}

init();
